import { onScopeDispose } from 'vue';

/** For a page that isn't being drawn, which gets no animation frame. */
const FALLBACK_MS = 100;

const root = document.documentElement;

function isDark(): boolean {
  const { theme } = root.dataset;
  return (
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  );
}

/** Ends the fades that a change of theme has just started, so every colour has its new value at once. */
function endTransitions(): void {
  for (const animation of document.getAnimations())
    if ('transitionProperty' in animation) animation.finish();
}

/**
 * Text copied from a dark page has the light theme's colours, so it isn't pale when pasted into Word. The browser writes
 * the page's colours after the event, so the page is light (data-copying, in tokens.css) until just before the next frame
 * is drawn. A timeout alone would let a light frame show, and text whose colour fades would be copied pale.
 */
export function useLightCopy(): void {
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function restore(): void {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    if (root.dataset.copying === undefined) return;
    delete root.dataset.copying;
    endTransitions();
  }

  function onCopy(event: ClipboardEvent): void {
    // The summary editor writes its own. A selection in a field counts as collapsed, and is copied as plain text.
    if (event.defaultPrevented || !isDark() || window.getSelection()?.isCollapsed !== false) return;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    root.dataset.copying = '';
    endTransitions();
    frame = requestAnimationFrame(restore);
    timer = setTimeout(restore, FALLBACK_MS);
  }

  document.addEventListener('copy', onCopy);
  document.addEventListener('cut', onCopy);
  onScopeDispose(() => {
    document.removeEventListener('copy', onCopy);
    document.removeEventListener('cut', onCopy);
    restore();
  });
}
