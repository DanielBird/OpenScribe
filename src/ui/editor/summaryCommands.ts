// What the editor's buttons do to the document (Phase 46): **Add theme**, **Remove theme**, **Remove quote**. Each is
// one change, so one Ctrl+Z takes it back.
import {
  Selection,
  TextSelection,
  type Command,
  type Transaction,
} from '@tiptap/pm/state';

/** The end of the text above `pos`, after a change: where the caret goes when what it was in has gone. */
export const textAbove = (tr: Transaction, pos: number) =>
  Selection.findFrom(tr.doc.resolve(pos), -1, true) ?? Selection.atStart(tr.doc);

/** The position of the document's child of a type, or -1. */
function sectionAt(doc: Parameters<Command>[0]['doc'], type: string): number {
  let found = -1;
  doc.forEach((child, offset) => {
    if (child.type.name === type) found = offset;
  });
  return found;
}

/** **Add theme**: an empty theme at the end, with the caret in its name. */
export const addTheme: Command = (state, dispatch) => {
  const at = sectionAt(state.doc, 'themes');
  if (at < 0) return false;
  if (dispatch) {
    const themes = state.doc.nodeAt(at)!;
    const end = at + themes.nodeSize - 1;
    const tr = state.tr.insert(end, state.schema.nodes.theme!.createAndFill()!);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 2)).scrollIntoView());
  }
  return true;
};

/** **Remove theme** for the theme at `pos`, with its quotes. The caret goes to the next theme, or the text above. */
export function removeThemeAt(pos: number): Command {
  return (state, dispatch) => {
    const theme = state.doc.nodeAt(pos);
    if (theme?.type.name !== 'theme') return false;
    if (dispatch) {
      const tr = state.tr.delete(pos, pos + theme.nodeSize);
      const $pos = tr.doc.resolve(pos);
      const caret =
        ($pos.nodeAfter && Selection.findFrom($pos, 1, true)) ||
        Selection.findFrom($pos, -1, true) ||
        Selection.atStart(tr.doc);
      dispatch(tr.setSelection(caret).scrollIntoView());
    }
    return true;
  };
}

/** **Remove quote** for the quote at `pos`. The caret goes to the end of the text above. */
export function removeQuoteAt(pos: number): Command {
  return (state, dispatch) => {
    const quote = state.doc.nodeAt(pos);
    if (quote?.type.name !== 'quote') return false;
    if (dispatch) {
      const tr = state.tr.delete(pos, pos + quote.nodeSize);
      dispatch(tr.setSelection(textAbove(tr, pos)).scrollIntoView());
    }
    return true;
  };
}
