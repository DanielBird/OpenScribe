// The formatting a summary's text can have (Phase 46, decisions 12–14): bold, italic, bulleted and numbered lists, and
// nothing else. The toolbar (EditorToolbar.vue) and the keys run the same commands, and both are refused where the
// formatting has no place: in a one-line field, and for a list, in a selection that isn't inside one text (the guard,
// acrossFields.ts, covers typing, not commands).
import { Extension, isMarkActive, type Editor } from '@tiptap/core';
import type { EditorState } from '@tiptap/pm/state';
import { fieldAt } from './summaryKeys';

export type Format = 'bold' | 'italic' | 'bulletList' | 'orderedList';

const isList = (format: Format) => format === 'bulletList' || format === 'orderedList';

/** Whether the selection is inside one text with paragraphs (decision 3): only there can a list be made. */
export function inOneText(state: EditorState): boolean {
  const { $from, $to } = state.selection;
  const field = fieldAt($from);
  return !!field && !field.node.isTextblock && field.pos === fieldAt($to)?.pos;
}

/** The kind of the list nearest around the selection's start, or `null`. */
function listAround(state: EditorState): Format | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth--) {
    const name = $from.node(depth).type.name;
    if (name === 'bulletList' || name === 'orderedList') return name;
  }
  return null;
}

/** Whether the text at the selection has the formatting: what the toolbar shows pressed. */
export function isFormatted(state: EditorState, format: Format): boolean {
  return isList(format) ? listAround(state) === format : isMarkActive(state, format);
}

const TOGGLE = {
  bold: 'toggleBold',
  italic: 'toggleItalic',
  bulletList: 'toggleBulletList',
  orderedList: 'toggleOrderedList',
} as const;

/** Whether the formatting can be turned on or off at the selection. */
export function canFormat(editor: Editor, format: Format): boolean {
  if (isList(format) && !inOneText(editor.state)) return false;
  return editor.can()[TOGGLE[format]]();
}

/** Turns the formatting on or off at the selection, with the caret back in the document. False if it can't be. */
export function toggleFormat(editor: Editor, format: Format): boolean {
  if (!canFormat(editor, format)) return false;
  return editor.chain().focus()[TOGGLE[format]]().run();
}

/**
 * The keys for the formatting (decision 14), in place of Tiptap's own, so they are refused where the buttons are. Each
 * key is taken even when nothing can be done: the browser would otherwise make its own bold, or an underline, which
 * the summary doesn't have.
 */
export const SummaryFormat = Extension.create({
  name: 'summaryFormat',
  priority: 200,

  addKeyboardShortcuts() {
    const run = (format: Format) => () => {
      toggleFormat(this.editor, format);
      return true;
    };
    return {
      'Mod-b': run('bold'),
      'Mod-B': run('bold'),
      'Mod-i': run('italic'),
      'Mod-I': run('italic'),
      'Mod-Shift-8': run('bulletList'),
      'Mod-Shift-7': run('orderedList'),
      'Mod-u': () => true,
      'Mod-U': () => true,
    };
  },
});
