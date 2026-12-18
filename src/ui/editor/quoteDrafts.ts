// **Add quote** in the summary's document (Phase 46 decision 22, D60). It opens a line under the question's or theme's
// quotes, where the quote's words are typed or pasted. When the caret leaves that line, the words are looked for in
// the session, and a quote takes the line's place: the transcript's own words when they are found (T13), the words as
// typed otherwise, which its card then marks. The line itself is never saved (summaryDoc.ts).
//
// Undo: opening the line, and taking away an empty one, aren't steps of their own. Typing in it is, and so is the quote
// taking its place: one Ctrl+Z gives the line back with its words.
import { Extension, type Editor } from '@tiptap/core';
import { closeHistory, isHistoryTransaction } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  Plugin,
  PluginKey,
  TextSelection,
  type Command,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { SummaryQuote } from '../../domain/summary';
import { cleanBlockText } from '../../domain/summaryEdit';
import { SUMMARY_LIMITS } from '../../features/summary/check';
import { holdsQuotes } from './nodeKinds';

/** The transcript's turn and words for words typed as a quote, or `null` when the session doesn't have them. */
export type FindQuote = (words: string) => SummaryQuote | null;

/** A question or a theme, and where it starts. */
interface Entry {
  node: ProseMirrorNode;
  pos: number;
}

/** The question or theme the selection starts in: in its texts, on one of its quotes, or in its line for a quote. */
export function entryAt(state: EditorState): Entry | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const node = $from.node(depth);
    if (holdsQuotes(node)) return { node, pos: $from.before(depth) };
  }
  return null;
}

const isDraft = (node: ProseMirrorNode | null | undefined) => node?.type.name === 'quoteDraft';

/** Whether **Add quote** can be used: in a question or theme with fewer than 3 quotes and no line open for one. */
export function canAddQuote(state: EditorState): boolean {
  const entry = entryAt(state);
  if (!entry || isDraft(entry.node.lastChild)) return false;
  let quotes = 0;
  entry.node.forEach((child) => (quotes += Number(child.type.name === 'quote')));
  return quotes < SUMMARY_LIMITS.quotesPerEntry;
}

/** The meta of the transaction that opens a line for a quote: only **Add quote** does (`QuoteDrafts`). */
const OPENS_LINE = 'opensQuoteLine';

/** **Add quote**: an empty line after the entry's quotes, with the caret in it. Not a step of the undo history. */
export const addQuoteDraft: Command = (state, dispatch) => {
  if (!canAddQuote(state)) return false;
  if (dispatch) {
    const { node, pos } = entryAt(state)!;
    const at = pos + node.nodeSize - 1;
    const tr = state.tr.insert(at, state.schema.nodes.quoteDraft!.create());
    tr.setSelection(TextSelection.create(tr.doc, at + 1))
      .setMeta('addToHistory', false)
      .setMeta(OPENS_LINE, true);
    dispatch(closeHistory(tr).scrollIntoView());
  }
  return true;
};

/** The meta of a transaction in which a line became its quote: whether its words were found in the transcript. */
export const QUOTE_ADDED = 'quoteAdded';
export interface QuoteAdded {
  found: boolean;
}

/**
 * Turns the line for a quote at `pos` into the quote, in `tr`: one step of the undo history, a group of its own. A line
 * with no words goes, outside the history.
 */
export function commitDraft(tr: Transaction, pos: number, findQuote: FindQuote): Transaction {
  const draft = tr.doc.nodeAt(pos);
  if (!isDraft(draft)) return tr;
  const words = cleanBlockText(draft!.textContent).trim();
  if (words === '') {
    return tr.delete(pos, pos + draft!.nodeSize).setMeta('addToHistory', false);
  }
  const found = findQuote(words);
  const quote = tr.doc.type.schema.nodes.quote!.create({
    entry: found ?? { turnId: '', text: words },
  });
  const added: QuoteAdded = { found: found !== null };
  return closeHistory(tr.replaceWith(pos, pos + draft!.nodeSize, quote)).setMeta(
    QUOTE_ADDED,
    added,
  );
}

/** Where the line for a quote around a position starts, or `null`. */
function draftAround(state: EditorState): number | null {
  const { $head } = state.selection;
  return isDraft($head.parent) ? $head.before() : null;
}

/** The first line for a quote in the document, or `null`. */
function firstDraft(doc: ProseMirrorNode): number | null {
  let found: number | null = null;
  doc.descendants((node, pos) => {
    if (found === null && isDraft(node)) found = pos;
    return found === null && !node.isTextblock;
  });
  return found;
}

/** How many lines for a quote the document has. */
function draftCount(doc: ProseMirrorNode): number {
  let n = 0;
  doc.descendants((node) => {
    n += Number(isDraft(node));
    return !node.isTextblock;
  });
  return n;
}

/**
 * Whether a change may be made: it opens no line for a quote, unless it is **Add quote**'s or an undo or a redo. The
 * schema allows the line after any quote, so ProseMirror would otherwise open one by itself for text or Return put
 * where a quote is selected: past 3 quotes, or in the quote's place. The keys stop those (summaryKeys.ts); this
 * catches the rest, such as an input method.
 */
export function opensNoLine(tr: Transaction, before: EditorState): boolean {
  return (
    !tr.docChanged ||
    tr.getMeta(OPENS_LINE) === true ||
    isHistoryTransaction(tr) ||
    draftCount(tr.doc) <= draftCount(before.doc)
  );
}

/** Every line for a quote made into its quote, each a change of its own. */
export function commitAllDrafts(view: EditorView, findQuote: FindQuote): void {
  for (let pos = firstDraft(view.state.doc); pos !== null; pos = firstDraft(view.state.doc)) {
    view.dispatch(commitDraft(view.state.tr, pos, findQuote));
  }
}

/** **Add quote** from a button: the caret goes into the new line. */
export function addQuote(editor: Editor): boolean {
  const { view } = editor;
  if (!addQuoteDraft(view.state, view.dispatch)) return false;
  view.focus();
  return true;
}

export interface QuoteDraftsOptions {
  findQuote: FindQuote;
}

/** Makes a line for a quote into the quote when the selection has left it, or the document loses focus. */
export const QuoteDrafts = Extension.create<QuoteDraftsOptions>({
  name: 'quoteDrafts',

  addOptions: () => ({ findQuote: () => null }),

  addProseMirrorPlugins() {
    const { findQuote } = this.options;
    return [
      new Plugin({
        key: new PluginKey('quoteDrafts'),
        filterTransaction: opensNoLine,
        appendTransaction(trs, before, after) {
          const was = draftAround(before);
          // After an undo or a redo the line stays, until the caret has been in it and left, or the focus goes.
          if (was === null || trs.some(isHistoryTransaction)) return null;
          let pos: number | null = was;
          for (const tr of trs) {
            const mapped = tr.mapping.mapResult(pos, 1);
            pos = mapped.deleted ? null : mapped.pos;
            if (pos === null) return null;
          }
          const draft = after.doc.nodeAt(pos);
          if (!isDraft(draft)) return null;
          // A selection that still takes in some of it, to be deleted or typed over, hasn't left it.
          const { from, to } = after.selection;
          const touches = from < pos + draft!.nodeSize && to > pos;
          return touches ? null : commitDraft(after.tr, pos, findQuote);
        },
        props: {
          handleDOMEvents: {
            // Not when the window loses focus: the words may be being copied from somewhere else.
            blur: (view) => {
              if (view.dom.ownerDocument.hasFocus()) commitAllDrafts(view, findQuote);
              return false;
            },
          },
        },
      }),
    ];
  },
});
