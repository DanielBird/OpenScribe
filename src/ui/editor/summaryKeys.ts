// The keys between the fields of a summary (Phase 46, decisions 7–10). Inside a text, Tiptap's own keys do: Return
// starts a paragraph or the next list item, Shift+Return breaks the line. Here are the keys at a field's edges, where
// ProseMirror alone would do nothing, join, or leave the editor. Each is a ProseMirror command, so it can be tried on
// an EditorState; `SummaryKeys` binds them.
import { Extension } from '@tiptap/core';
import { keymap } from '@tiptap/pm/keymap';
import { chainCommands } from '@tiptap/pm/commands';
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import { liftListItem, sinkListItem } from '@tiptap/pm/schema-list';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Command,
  type EditorState,
} from '@tiptap/pm/state';
import { fieldAt, textRange, type Field } from './fields';
import { isField, isRemovable } from './nodeKinds';
import { removeQuoteAt, textAbove } from './summaryCommands';

/** The caret, when there is one and it is in a field. */
function caretField(state: EditorState): { $caret: ResolvedPos; field: Field } | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) return null;
  const field = fieldAt(selection.$head);
  return field ? { $caret: selection.$head, field } : null;
}

/** The place nearest to `pos`, looking one way: a line's start or end, or a quote. `textOnly` skips the quotes. */
const near = (doc: ProseMirrorNode, pos: number, dir: -1 | 1, textOnly = false) =>
  Selection.findFrom(doc.resolve(pos), dir, textOnly);

/** The entry a field belongs to when it is a theme or a detail row, with nothing in it. */
function emptyEntry(
  $caret: ResolvedPos,
  field: Field,
): { node: ProseMirrorNode; pos: number } | null {
  const depth = field.depth - 1;
  const entry = $caret.node(depth);
  const blank = entry.children.every((child) => isField(child) && child.textContent === '');
  if (!blank || !isRemovable(entry)) return null;
  return { node: entry, pos: $caret.before(depth) };
}

/**
 * Return in a one-line field (decision 7): on to the start of the next field. At the end of a detail's value it adds a
 * row below; at the end of a respondent's name, their first detail if they have none.
 */
export const enterInLine: Command = (state, dispatch) => {
  const { selection, schema } = state;
  const field = fieldAt(selection.$from);
  if (!field || !field.node.isTextblock || !selection.$from.sameParent(selection.$to)) return false;
  if (!dispatch) return true;
  const tr = state.tr.deleteSelection();
  const $caret = tr.selection.$head;
  const afterField = $caret.after();
  const name = field.node.type.name;
  const atEnd = $caret.parentOffset === $caret.parent.content.size;
  const hasDetails = $caret.node($caret.depth - 1).childCount > 1;
  if (atEnd && (name === 'value' || (name === 'respondentName' && !hasDetails))) {
    // Below this row, or below the name.
    const at = name === 'value' ? tr.doc.resolve(afterField).after() : afterField;
    tr.insert(at, schema.nodes.attribute!.createAndFill()!);
    tr.setSelection(TextSelection.create(tr.doc, at + 2));
  } else {
    tr.setSelection(near(tr.doc, afterField, 1, true) ?? tr.selection);
  }
  dispatch(tr.scrollIntoView());
  return true;
};

/**
 * Backspace at the start of a field (decision 8) joins nothing. An empty theme or detail row goes; a quote just above
 * is selected first; otherwise the caret goes to the end of the field above. A list item or a heading at the very
 * start becomes a paragraph first, as in any editor.
 */
export const backspaceAtStart: Command = (state, dispatch) => {
  const at = caretField(state);
  if (!at) return false;
  const { $caret, field } = at;
  const [start] = textRange(field);
  if ($caret.pos !== start) return false;
  const line = $caret.parent;
  if (line.type.name === 'heading') {
    dispatch?.(state.tr.setBlockType($caret.pos, $caret.pos, state.schema.nodes.paragraph!));
    return true;
  }
  if ($caret.depth > field.depth + 1) {
    // In a list item.
    return liftListItem(state.schema.nodes.listItem!)(state, dispatch);
  }
  if (!dispatch) return true;
  const entry = emptyEntry($caret, field);
  if (entry) {
    const tr = state.tr.delete(entry.pos, entry.pos + entry.node.nodeSize);
    dispatch(tr.setSelection(textAbove(tr, entry.pos)).scrollIntoView());
    return true;
  }
  const above = near(state.doc, field.pos, -1);
  if (above) dispatch(state.tr.setSelection(above).scrollIntoView());
  return true;
};

/** Whether a quote is selected: the arrow keys stop on one. */
export const isQuoteSelected = (state: EditorState) =>
  state.selection instanceof NodeSelection && state.selection.node.type.name === 'quote';

/** Backspace or Delete on a selected quote removes it, as **Remove quote** does: the caret goes to the text above. */
export const removeSelectedQuote: Command = (state, dispatch) => {
  const { selection } = state;
  return selection instanceof NodeSelection && removeQuoteAt(selection.from)(state, dispatch);
};

/**
 * Return on a selected quote goes on to the start of the next text, as in a one-line field (decision 7). Left to
 * Tiptap, it would open a line for a quote after it, the only line the schema has there, even at 3 quotes.
 */
export const enterOnQuote: Command = (state, dispatch) => {
  if (!isQuoteSelected(state)) return false;
  const next = near(state.doc, state.selection.to, 1, true);
  if (next && dispatch) dispatch(state.tr.setSelection(next).scrollIntoView());
  return true;
};

export type Direction = 'up' | 'down' | 'left' | 'right';

/** Whether the caret is at a line's top or bottom edge. The editor's view measures it; tests stand in for it. */
export type AtEdge = (dir: Direction) => boolean;

/**
 * An arrow key at a field's edge (decision 9): on to the end of the field above or the start of the one below,
 * stopping on a quote. Up and Down act on the field's first or last line, Left and Right at its very start or end.
 * `onLeaveTop` is called for Up or Left at the document's start (the title is above it).
 */
export function arrowAcross(dir: Direction, atEdge: AtEdge, onLeaveTop: () => void): Command {
  const back = dir === 'up' || dir === 'left';
  const step = back ? -1 : 1;
  return (state, dispatch) => {
    const { selection, doc } = state;
    let from: number;
    if (selection instanceof NodeSelection) {
      from = back ? selection.from : selection.to;
    } else {
      const at = caretField(state);
      if (!at) return false;
      const [start, end] = textRange(at.field);
      const { $caret } = at;
      const edge = back ? start : end;
      const onEdge =
        dir === 'left' || dir === 'right'
          ? $caret.pos === edge
          : $caret.start() <= edge && edge <= $caret.end() && atEdge(dir);
      if (!onEdge) return false;
      from = back ? at.field.pos : at.field.pos + at.field.node.nodeSize;
    }
    const next = near(doc, from, step);
    if (!next) {
      if (back) onLeaveTop();
      return back;
    }
    dispatch?.(state.tr.setSelection(next).scrollIntoView());
    return true;
  };
}

/** Tab and Shift+Tab in a list item move it in or out, and never leave the editor from there (decision 10). */
export function tabInList(out: boolean): Command {
  return (state, dispatch) => {
    const item = state.schema.nodes.listItem!;
    const { $from } = state.selection;
    let inItem = false;
    for (let depth = $from.depth; depth > 0; depth--) inItem ||= $from.node(depth).type === item;
    if (!inItem) return false;
    (out ? liftListItem(item) : sinkListItem(item))(state, dispatch);
    return true;
  };
}

export interface SummaryKeysOptions {
  /** Escape: to **Done**, so the keyboard is never caught in the text. */
  onEscape: () => void;
  /** Up or Left at the document's start: to the title. */
  onLeaveTop: () => void;
}

/** The keys above. Below the guard (acrossFields.ts), above Tiptap's own. */
export const SummaryKeys = Extension.create<SummaryKeysOptions>({
  name: 'summaryKeys',
  priority: 1000,

  addOptions: () => ({ onEscape: () => undefined, onLeaveTop: () => undefined }),

  addProseMirrorPlugins() {
    const { onEscape, onLeaveTop } = this.options;
    const editor = this.editor;
    const atEdge: AtEdge = (dir) =>
      editor.view.endOfTextblock(dir === 'up' ? 'up' : dir === 'down' ? 'down' : dir);
    const arrow = (dir: Direction) => arrowAcross(dir, atEdge, onLeaveTop);
    const enter = chainCommands(enterOnQuote, enterInLine);
    return [
      keymap({
        Enter: enter,
        'Shift-Enter': enter,
        'Mod-Enter': enter,
        Backspace: (state, dispatch) =>
          removeSelectedQuote(state, dispatch) || backspaceAtStart(state, dispatch),
        Delete: removeSelectedQuote,
        ArrowUp: arrow('up'),
        ArrowDown: arrow('down'),
        ArrowLeft: arrow('left'),
        ArrowRight: arrow('right'),
        Tab: tabInList(false),
        'Shift-Tab': tabInList(true),
        Escape: () => {
          onEscape();
          return true;
        },
      }),
      // A quote is the transcript's words (T13): typing on a selected one does nothing, as a paste does
      // (summaryPaste.ts). Left to ProseMirror, the quote would go and the letter start a line for a new one.
      new Plugin({
        key: new PluginKey('summaryKeysQuote'),
        props: { handleTextInput: (view) => isQuoteSelected(view.state) },
      }),
    ];
  },
});
