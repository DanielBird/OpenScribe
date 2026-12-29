import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue';
import {
  mentionAt,
  mentionRows,
  type MentionRow,
  type NameableSession,
} from '../../domain/mentions';
import { plural } from '../../domain/text';
import { insertText } from '../insertText';

/** How long the typing must pause before screen readers hear how many sessions match. */
export const ANNOUNCE_MS = 500;

/**
 * The sessions offered while a mention is typed in the question box (Phase 49). Typing an `@` opens the list, and it
 * shows while the caret is in that mention and something matches. Escape, a choice, or an edit outside the mention
 * ends it until another `@` is typed.
 */
export function useMentionList(opts: {
  box: Readonly<Ref<HTMLTextAreaElement | null>>;
  /** The box's model, which can change without typing: a question sent, another project. */
  draft: () => string;
  sessions: () => readonly NameableSession[];
}) {
  /** Where the `@` that opened the list is. */
  const opened = ref<number | null>(null);
  /** The mention at the caret, if the box has focus and no text is selected. */
  const atCaret = shallowRef<ReturnType<typeof mentionAt>>(null);

  /** Reads the box, not its model, which follows it only after a render. */
  function read(): void {
    const box = opts.box.value;
    if (!box) return;
    const typing = document.activeElement === box && box.selectionStart === box.selectionEnd;
    atCaret.value = typing ? mentionAt(box.value, box.selectionStart) : null;
  }

  const query = computed(() =>
    atCaret.value && atCaret.value.start === opened.value ? atCaret.value.query : null,
  );
  const rows = computed<MentionRow[]>(() =>
    query.value === null ? [] : mentionRows(query.value, opts.sessions()),
  );

  /** The session the arrow keys reached, until the query changes. */
  const movedTo = ref<string | null>(null);
  watch(query, () => (movedTo.value = null), { flush: 'sync' });
  /** The row Enter chooses; `null` when the list is closed. */
  const active = computed(
    () => rows.value.find((row) => row.session.id === movedTo.value) ?? rows.value[0] ?? null,
  );

  function move(by: 1 | -1): void {
    const all = rows.value;
    const index = all.findIndex((row) => row === active.value);
    movedTo.value = all[(index + by + all.length) % all.length]?.session.id ?? null;
  }

  // --- Typing ---------------------------------------------------------------------------------------

  /** After an edit. `typed` is what was typed, if it was: a pasted `@` doesn't open the list. */
  function edited(typed: string | null): void {
    read();
    const start = atCaret.value?.start ?? null;
    if (typed === '@' && atCaret.value?.query === '') opened.value = start;
    else if (start !== opened.value) opened.value = null;
  }

  function onInput(event: Event): void {
    const { isComposing, inputType, data } = event as InputEvent;
    if (!isComposing) edited(inputType === 'insertText' ? data : null);
  }

  function onCompositionEnd(event: CompositionEvent): void {
    edited(event.data);
  }

  // After a render, when the box has the new text. Typing gets here too, even before `onInput`: the browser runs
  // microtasks between v-model's listener and ours. That is harmless, since only `onInput` opens the list.
  watch(opts.draft, () => edited(null), { flush: 'post' });

  // --- Choosing -------------------------------------------------------------------------------------

  /** Puts the label and a space in place of the `@` and what was typed after it. */
  function choose(row: MentionRow): void {
    const box = opts.box.value;
    if (!box || !atCaret.value) return;
    const { start, query: typed } = atCaret.value;
    const end = start + 1 + typed.length;
    opened.value = null;
    // A space that already follows is replaced too, so there is only one.
    box.setSelectionRange(start, box.value[end] === ' ' ? end + 1 : end);
    insertText(box, `@${row.session.label} `);
  }

  /** Returns whether the list used the key. */
  function onKeydown(event: KeyboardEvent): boolean {
    read(); // `selectionchange` comes a moment after the caret moves
    if (!active.value) return false;
    if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return false;
    switch (event.key) {
      case 'ArrowDown':
        move(1);
        break;
      case 'ArrowUp':
        move(-1);
        break;
      case 'Enter':
      case 'Tab':
        choose(active.value);
        break;
      case 'Escape':
        opened.value = null;
        break;
      default:
        return false;
    }
    event.preventDefault();
    return true;
  }

  // --- For screen readers ---------------------------------------------------------------------------

  const found = computed(() => {
    const n = rows.value.length;
    if (n === 0) return '';
    const sessions = plural(n, 'session');
    if (query.value === '') return sessions;
    return `${sessions} ${n === 1 ? 'matches' : 'match'}`;
  });
  const announcement = ref('');
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch([found, query], () => {
    clearTimeout(timer);
    if (found.value === '') announcement.value = '';
    else timer = setTimeout(() => (announcement.value = found.value), ANNOUNCE_MS);
  });
  onScopeDispose(() => clearTimeout(timer));

  return { rows, active, announcement, read, onInput, onCompositionEnd, onKeydown, choose };
}
