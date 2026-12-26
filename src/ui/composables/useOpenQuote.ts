import { nextTick, ref } from 'vue';
import { play, prefersReducedMotion, TIMING } from '../motion';

/** An open quote shows at least this many lines, and always one more than its snippet. */
const OPEN_LINES = 3;

/** `closing`: shrinking back, with its whole turn still shown until it has. */
export type QuoteState = 'shut' | 'open' | 'closing';

const lineHeight = (el: HTMLElement) => parseFloat(getComputedStyle(el).lineHeight) || 0;

/** How far down an open quote its snippet's words start: it is scrolled that far. */
const wordsTop = (el: HTMLElement) => el.querySelector<HTMLElement>('.before')?.offsetHeight ?? 0;

function cancelMotion(el: HTMLElement | null): void {
  for (const animation of el?.getAnimations({ subtree: true }) ?? []) animation.cancel();
}

/**
 * Which quote of the search results shows its whole turn, one at a time, and the motion of opening and closing it.
 * Quotes are named by their element's id. That element is SearchHit's `.snippet`: this measures it and its `.before`,
 * `.after` and `.quote-text`, so the two change together.
 */
export function useOpenQuote() {
  /** The quote showing its whole turn. Opening another closes it. */
  const open = ref<string | null>(null);
  /** The quote shrinking back, which keeps its whole turn until it has. */
  const closing = ref<string | null>(null);
  /** Whether the open quote is longer than it is tall, so it scrolls and can take focus. */
  const scrolls = ref(false);

  function stateOf(id: string): QuoteState {
    if (open.value === id) return 'open';
    return closing.value === id ? 'closing' : 'shut';
  }

  /** Back to the size of what it shows, at once. */
  function release(id: string): void {
    const el = document.getElementById(id);
    cancelMotion(el);
    el?.style.removeProperty('height');
  }

  /** A quote still shrinking from an earlier click shows its snippet at once. */
  function endClosing(): void {
    const id = closing.value;
    closing.value = null;
    if (id !== null) release(id);
  }

  /**
   * Shuts the quotes named, or any, at once. For when the results change: an element may be kept for the new ones, so it
   * mustn't keep the height it was opened to.
   */
  function close(ids?: ReadonlySet<string>): void {
    if (closing.value !== null && (ids?.has(closing.value) ?? true)) endClosing();
    const id = open.value;
    if (id === null || !(ids?.has(id) ?? true)) return;
    open.value = null;
    scrolls.value = false;
    release(id);
  }

  /**
   * Opens or closes a quote, without moving its snippet's words: the box grows below them, scrolled past the turn
   * before them, as the turn after them fades in where the `…` was. Closing does the reverse, gliding back to the
   * words first if the box was scrolled. The quote closing and the one opening move together.
   */
  async function toggle(quote: string): Promise<void> {
    const motion = !prefersReducedMotion();
    if (closing.value !== null) {
      endClosing();
      await nextTick();
    }
    const shut = open.value;
    const opening = shut === quote ? null : quote;
    const shutEl = shut === null ? null : document.getElementById(shut);
    const openEl = opening === null ? null : document.getElementById(opening);
    cancelMotion(shutEl);
    cancelMotion(openEl);
    const snippetHeight = openEl?.offsetHeight ?? 0;

    let shutFrom = 0;
    let shutTo = 0;
    let scrolled = 0;
    if (shutEl) {
      shutFrom = shutEl.offsetHeight;
      scrolled = shutEl.scrollTop - wordsTop(shutEl);
      // Its snippet alone, to measure; it shows the whole turn again before anything is painted.
      shutEl.style.removeProperty('height');
      open.value = null;
      await nextTick();
      shutTo = shutEl.offsetHeight;
    }

    open.value = opening;
    closing.value = motion ? shut : null;
    scrolls.value = false;
    await nextTick();

    if (openEl) {
      const top = wordsTop(openEl);
      const line = lineHeight(openEl);
      const lines = line > 0 ? Math.max(OPEN_LINES, Math.round(snippetHeight / line) + 1) : 0;
      const height = Math.min(openEl.scrollHeight - top, lines * line);
      openEl.style.height = `${height}px`;
      openEl.scrollTop = top;
      scrolls.value = openEl.scrollHeight > height;
      // Measured at its new size, so the hit's end comes into view as well.
      openEl
        .closest('li')
        ?.scrollIntoView({ block: 'nearest', behavior: motion ? 'smooth' : 'auto' });
      if (motion) {
        play(openEl, [{ height: `${snippetHeight}px` }, { height: `${height}px` }]);
        const after = openEl.querySelector('.after');
        if (after) play(after, [{ opacity: 0 }, { opacity: 1 }]);
      }
    }

    if (shutEl && motion) {
      const animation = play(shutEl, [{ height: `${shutFrom}px` }, { height: `${shutTo}px` }]);
      // Scrolled to the words (there is room now, at its animated height), shown where the reader had scrolled to.
      shutEl.scrollTop = wordsTop(shutEl);
      const text = shutEl.querySelector('.quote-text');
      if (text && scrolled !== 0) {
        play(text, [{ transform: `translateY(${-scrolled}px)` }, { transform: 'none' }]);
      }
      const after = shutEl.querySelector('.after');
      if (after) play(after, [{ opacity: 1 }, { opacity: 0 }], { ...TIMING, fill: 'forwards' });
      // Finished, or cancelled by the next click.
      const end = () => {
        if (closing.value === shut) endClosing();
      };
      void animation.finished.then(end, end);
    }
  }

  return { stateOf, scrolls, toggle, close };
}
