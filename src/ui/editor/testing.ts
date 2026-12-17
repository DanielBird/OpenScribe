// For specs outside src/ui/editor/, which can't import Tiptap (AGENTS.md rule 4): what they do to an editor.
import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { TextSelection } from '@tiptap/pm/state';

/** The caret `offset` characters into the first `text` in the document, with the editor focused. */
export function placeEditorCaret(editor: Editor, text: string, offset = 0): void {
  const { state } = editor.view;
  let at = -1;
  state.doc.descendants((node, pos) => {
    const i = at < 0 && node.isText ? node.text!.indexOf(text) : -1;
    if (i >= 0) at = pos + i + offset;
  });
  if (at < 0) throw new Error(`No "${text}" in the document`);
  editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, at)));
  editor.view.focus();
}

/** The next change is an undo of its own, as when it comes seconds after the last. */
export function startNewUndo(editor: Editor): void {
  editor.view.dispatch(closeHistory(editor.view.state.tr));
}
