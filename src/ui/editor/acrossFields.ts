// The guard (Phase 46 decision 5, DECISIONS.md D76). Left to itself, ProseMirror deletes a selection that runs from one
// field into another by joining its two ends, and what was between them goes: research questions and respondents too.
// Here such a selection is cleared field by field instead, on every path that would delete it, and a last check
// refuses any change that loses a question or a respondent all the same.
import { Extension } from '@tiptap/core';
import { Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  AllSelection,
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import type { EditorView } from '@tiptap/pm/view';
import { cleanBlockText } from '../../domain/summaryEdit';
import { fieldAt, textRange } from './fields';
import { isField, isFixed, isRemovable } from './nodeKinds';

/** Whether a selection covers more than one field: Ctrl+A, or text from one field into another. */
export function crossesFields(selection: Selection): boolean {
  if (selection instanceof AllSelection) return true;
  if (!(selection instanceof TextSelection)) return false;
  return fieldAt(selection.$from)?.pos !== fieldAt(selection.$to)?.pos;
}

/** A text field with nothing in it but an empty paragraph. */
const isBlank = (field: ProseMirrorNode) =>
  field.childCount === 1 &&
  field.firstChild!.type.name === 'paragraph' &&
  field.firstChild!.content.size === 0;

/**
 * Clears a selection that covers more than one field, field by field: the selected text goes and each field stays,
 * emptied to one paragraph if all of it was selected. Quotes inside go, and so does a theme, a detail row or a quote
 * being typed out when all its text is inside. Questions and respondents always stay.
 *
 * `keepStart` when something will be put in the selection's place (typing, a paste, an input method): the entry the
 * selection starts in then stays, emptied, to take it. The caret is left where the selection started, or at the end of
 * the field above when that is gone.
 *
 * False, with nothing done, for any other selection.
 */
export function clearAcrossFields(tr: Transaction, keepStart = false): boolean {
  const { selection, doc } = tr;
  if (!crossesFields(selection)) return false;
  const { from, to } = selection;
  const inside = (node: ProseMirrorNode, pos: number) => {
    const [start, end] = textRange({ node, pos });
    return from <= start && to >= end;
  };
  const holdsStart = (node: ProseMirrorNode, pos: number) =>
    pos < from && from < pos + node.nodeSize;

  const edits: (() => void)[] = [];
  let startRemoved = false;
  doc.nodesBetween(from, to, (node, pos) => {
    const { name } = node.type;
    if (name === 'quote') {
      edits.push(() => tr.delete(pos, pos + node.nodeSize));
      return false;
    }
    if (isRemovable(node)) {
      // A theme's name and description, a row's field and value, or the draft itself.
      const texts = isField(node)
        ? [[node, pos] as const]
        : [0, 1].map((i) => [node.child(i), pos + 1 + node.content.child(0).nodeSize * i] as const);
      const starts = holdsStart(node, pos);
      if (texts.every(([text, at]) => inside(text, at)) && !(keepStart && starts)) {
        edits.push(() => tr.delete(pos, pos + node.nodeSize));
        startRemoved ||= starts;
        return false;
      }
    }
    if (!isField(node)) return true;

    const [start, end] = textRange({ node, pos });
    if (from <= start && to >= end) {
      if (node.inlineContent) {
        if (start < end) edits.push(() => tr.delete(start, end));
      } else if (!isBlank(node)) {
        const paragraph = doc.type.schema.nodes.paragraph!.create();
        edits.push(() => tr.replaceWith(pos + 1, pos + node.nodeSize - 1, paragraph));
      }
    } else if (holdsStart(node, pos)) {
      edits.push(() => tr.delete(from, end));
    } else if (to > start) {
      // From the field's start, so what is left of a paragraph or an item stays one, and doesn't join the block that
      // was above it.
      edits.push(() => tr.delete(pos + 1, to));
    }
    return false;
  });
  // Last first, so the positions found above stay right.
  for (const edit of edits.reverse()) edit();

  const $caret = tr.doc.resolve(tr.mapping.map(from, -1));
  const caret = $caret.parent.inlineContent
    ? TextSelection.create(tr.doc, $caret.pos)
    : Selection.findFrom($caret, startRemoved ? -1 : 1, true);
  tr.setSelection(caret ?? Selection.atStart(tr.doc));
  // Undo groups changes by where they are. This marks the caret, so what is put there next is undone with the rest.
  if (keepStart) tr.step(new ReplaceStep(tr.selection.from, tr.selection.from, Slice.empty));
  // Tiptap's own clean-up after Ctrl+A and a delete isn't needed: every field already has its line.
  tr.setMeta('preventClearDocument', true);
  return true;
}

/** The entries that can't be removed (the research questions and the respondents), in order. */
function entriesOf(doc: ProseMirrorNode): unknown[] {
  const entries: unknown[] = [];
  doc.descendants((node) => {
    if (isFixed(node)) entries.push(node.attrs.entry);
    // None is in a text or a quote, or in another of them.
    return !isFixed(node) && !isField(node) && !node.isAtom;
  });
  return entries;
}

/** Whether `after` has the same questions and respondents as `before`, in the same order: the last check. */
export function keepsEntries(before: ProseMirrorNode, after: ProseMirrorNode): boolean {
  const was = entriesOf(before);
  const now = entriesOf(after);
  return was.length === now.length && was.every((entry, i) => Object.is(entry, now[i]));
}

/**
 * Whether a selection is one the schema allows. Ctrl+click selects the paragraph, then climbs to its parent without
 * asking whether that can be selected: a finding, a question, all the questions.
 */
const isAllowed = (selection: Selection) =>
  !(selection instanceof NodeSelection) || NodeSelection.isSelectable(selection.node);

/** Clears the selection if it covers more than one field, then `put` adds to the same change. */
function clear(view: EditorView, put?: (tr: Transaction) => void): boolean {
  const { tr } = view.state;
  if (!clearAcrossFields(tr, put !== undefined)) return false;
  put?.(tr);
  view.dispatch(tr.scrollIntoView());
  return true;
}

/** Keys that delete a selection, whatever modifiers come with them. */
const DELETING_KEYS: ReadonlySet<string> = new Set(['Backspace', 'Delete', 'Enter']);

/** The guard on every way into the document. Its priority puts it before Tiptap's own keys. */
export const AcrossFields = Extension.create({
  name: 'acrossFields',
  priority: 10_000,

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('acrossFields'),
        filterTransaction: (tr, state) =>
          isAllowed(tr.selection) && (!tr.docChanged || keepsEntries(state.doc, tr.doc)),
        props: {
          handleKeyDown: (view, event) => DELETING_KEYS.has(event.key) && clear(view),
          handleTextInput: (view, _from, _to, text) => clear(view, (tr) => tr.insertText(text)),
          handlePaste: (view, _event, slice) =>
            slice.size > 0 && clear(view, (tr) => tr.replaceSelection(slice)),
          // ProseMirror loses the text when it moves it out of several fields: such a selection isn't dragged.
          // Cut and paste moves it. Other drops: summaryPaste.ts.
          handleDrop: (view, _event, _slice, moved) => moved && crossesFields(view.state.selection),
          handleDOMEvents: {
            cut: (view, event) => {
              const data = event.clipboardData;
              if (!data || !crossesFields(view.state.selection)) return false;
              const { dom, text } = view.serializeForClipboard(view.state.selection.content());
              event.preventDefault();
              data.clearData();
              data.setData('text/html', dom.innerHTML);
              data.setData('text/plain', text);
              return clear(view);
            },
            // An input method changes the page before ProseMirror hears of it: clear first, then let it go on.
            compositionstart: (view) => {
              clear(view, () => undefined);
              return false;
            },
            // What the browser would do itself: the emoji panel, dictation, the context menu's Delete.
            beforeinput: (view, event) => {
              const { inputType } = event;
              if (!event.cancelable || !/^(insert|delete)/.test(inputType)) return false;
              const text = cleanBlockText(
                event.data ?? event.dataTransfer?.getData('text/plain') ?? '',
              );
              const done = text ? clear(view, (tr) => tr.insertText(text)) : clear(view);
              if (done) event.preventDefault();
              return done;
            },
          },
        },
      }),
    ];
  },
});
