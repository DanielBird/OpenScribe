// A summary's title while it is edited (Phase 46 decision 2): a field of its own above the document, one line of
// `plaintext-only` text with the browser's own undo. Its text goes in and comes out as `textContent`, never as HTML.
// Enter and ↓ go on into the document, and Escape to **Done**.
import { computed, watch, type Ref } from 'vue';
import { cleanBlockText, leaveBlock, setBlockText } from '../../domain/summaryEdit';
import { useSummaryEditStore } from '../../stores/summaryEdit';

const TITLE = { kind: 'title' } as const;

export function useTitleField(options: {
  sessionId: () => string;
  /** The title shown when the summary has none: the session's. */
  fallback: () => string;
  el: Readonly<Ref<HTMLElement | null>>;
  /** **Done**, where Escape goes. */
  done: Readonly<Ref<HTMLElement | null>>;
  /** Enter or ↓: into the document. */
  onDown: () => void;
}) {
  const edit = useSummaryEditStore();
  const editing = computed(() => edit.isEditing(options.sessionId()));
  const title = computed(() => edit.summaryOf(options.sessionId())?.title || options.fallback());
  const isKnownTheme = (name: string) => edit.isKnownTheme(name);

  /** The title when the caret came in: an emptied title gets it back. */
  let textOnFocus = '';

  // While it is typed in, the page is the truth and isn't set (the caret would jump), unless the summary was replaced
  // from outside (**Reload**).
  let shownGeneration = -1;
  watch(
    () => [title.value, edit.generation, options.el.value] as const,
    ([text, generation, el]) => {
      if (!el) return;
      const typing = editing.value && document.activeElement === el;
      if (el.textContent !== text && (!typing || generation !== shownGeneration)) {
        el.textContent = text;
      }
      shownGeneration = generation;
    },
    { immediate: true, flush: 'post' },
  );

  const attrs = computed(() =>
    editing.value
      ? {
          contenteditable: 'plaintext-only' as const,
          role: 'textbox',
          'aria-label': 'Title',
          spellcheck: true,
        }
      : { tabindex: -1 },
  );

  function onFocus(): void {
    textOnFocus = options.el.value?.textContent ?? '';
  }

  function onInput(): void {
    const draft = edit.draft;
    const el = options.el.value;
    if (draft && el) edit.change(setBlockText(draft, TITLE, el.textContent ?? '', isKnownTheme));
  }

  function onBlur(): void {
    const draft = edit.draft;
    const el = options.el.value;
    if (!draft || !el) return;
    const next = leaveBlock(draft, TITLE, textOnFocus, isKnownTheme);
    edit.change(next);
    if (el.textContent !== next.title) el.textContent = next.title;
  }

  /** Pasted text on one line. `insertText` keeps Ctrl+Z working, and fires `input` itself. */
  function onPaste(event: ClipboardEvent): void {
    event.preventDefault();
    const text = cleanBlockText(event.clipboardData?.getData('text/plain') ?? '');
    if (typeof document.execCommand === 'function') document.execCommand('insertText', false, text);
  }

  function onKeydown(event: KeyboardEvent): void {
    if (event.isComposing) return;
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      options.onDown();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      options.done.value?.focus();
    }
  }

  const events = computed(() =>
    editing.value
      ? { focus: onFocus, input: onInput, blur: onBlur, paste: onPaste, keydown: onKeydown }
      : {},
  );

  /** The caret at the title's end: ↑ at the document's start comes here. */
  function focusEnd(): void {
    const el = options.el.value;
    if (!el) return;
    el.focus();
    document.getSelection()?.selectAllChildren(el);
    document.getSelection()?.collapseToEnd();
  }

  return { attrs, events, focusEnd };
}
