// The summary's editor (Phase 46, DECISIONS.md D76): a Tiptap editor made from a summary, which hands each change back
// as a whole new summary. Made once: a summary replaced from outside (**Edit**, **Reload**) gets a new editor, and so a
// new undo history (SessionSummary keys SummaryEditor by the store's `generation`).
import { Editor } from '@tiptap/vue-3';
import { onBeforeUnmount } from 'vue';
import type { SessionSummary } from '../../domain/summary';
import type { IsKnownTheme } from '../../domain/summaryEdit';
import { addTheme } from './summaryCommands';
import { docToSummary, summaryToDoc } from './summaryDoc';
import { summaryExtensions, type SummaryViewOptions } from './summaryView';

/** Room kept clear when the caret is scrolled into view: the summary's pinned actions are at the top (px). */
const SCROLL_MARGIN = { top: 80, bottom: 16, left: 0, right: 0 };

export interface SummaryEditorOptions extends SummaryViewOptions {
  /** The summary the document is made from. */
  summary: SessionSummary;
  /** The summary as it is now, which has what the document doesn't show (the title), or `null` once it has gone. */
  current: () => SessionSummary | null;
  isKnownTheme: IsKnownTheme;
  /** Each change to the document, as the summary it makes. */
  onChange: (next: SessionSummary) => void;
}

export function useSummaryEditor(options: SummaryEditorOptions) {
  const editor = new Editor({
    extensions: summaryExtensions({
      onEscape: options.onEscape,
      onLeaveTop: options.onLeaveTop,
      findQuote: options.findQuote,
      onAnnounce: options.onAnnounce,
    }),
    content: summaryToDoc(options.summary),
    // ProseMirror's few rules are in SummaryEditor.vue: nothing is added to the page's head.
    injectCSS: false,
    editorProps: {
      attributes: {
        class: 'summary-document',
        role: 'textbox',
        'aria-label': 'Summary',
        'aria-multiline': 'true',
      },
      scrollMargin: SCROLL_MARGIN,
      scrollThreshold: SCROLL_MARGIN,
    },
  });
  /** The document as made, which `docToSummary` compares with, so a text that wasn't changed keeps its string. */
  const loaded = editor.state.doc;

  editor.on('update', () => {
    const current = options.current();
    if (current) {
      options.onChange(docToSummary(editor.state.doc, loaded, current, options.isKnownTheme));
    }
  });
  onBeforeUnmount(() => editor.destroy());

  return {
    editor,
    /** The caret at the document's start, as from the title. */
    focusStart: () => editor.commands.focus('start'),
    addTheme: () => {
      addTheme(editor.state, editor.view.dispatch);
      editor.view.focus();
    },
  };
}
