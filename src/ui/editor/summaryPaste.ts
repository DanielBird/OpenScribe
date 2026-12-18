// Paste and drop in the summary's document (Phase 46 decision 21). What comes in keeps its bold, italic, lists,
// paragraphs and line breaks, and nothing else: a heading becomes a paragraph, a link its words. Plain text is read as
// the summary's own text is (`parseText`), so a model's list arrives as a list. A one-line field takes it all as one
// line. Text copied from the summary itself arrives as text: a quote, a theme or a question never comes back as one.
//
// These are ProseMirror's own hooks, so the guard (acrossFields.ts) and ProseMirror's paste both get what is made here.
import { Extension } from '@tiptap/core';
import {
  Fragment,
  Slice,
  type Node as ProseMirrorNode,
  type ResolvedPos,
  type Schema,
} from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { parseText } from '../../domain/richText';
import { cleanBlockText } from '../../domain/summaryEdit';
import { crossesFields } from './acrossFields';
import { blockNode } from './summaryDoc';
import { fieldAt } from './summaryKeys';

/** The nodes a text is made of. Every other node is the summary's own: a section, an entry, a field, a quote. */
const TEXT_NODES: ReadonlySet<string> = new Set([
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'listItem',
  'text',
  'hardBreak',
]);

const isOwn = (node: ProseMirrorNode) => !TEXT_NODES.has(node.type.name);

/** Whether a position is in a field of one line, where neither paragraphs nor formatting go. */
const inLine = ($pos: ResolvedPos) => fieldAt($pos)?.node.isTextblock ?? false;

/** A heading as a paragraph (decision 12: none are made here). */
function withoutHeadings(fragment: Fragment, schema: Schema): Fragment {
  const nodes: ProseMirrorNode[] = [];
  fragment.forEach((node) =>
    nodes.push(
      node.type.name === 'heading' ? schema.nodes.paragraph!.create(null, node.content) : node,
    ),
  );
  return Fragment.from(nodes);
}

/** The text in a fragment of the summary's own nodes, as blocks: a quote as a paragraph of its words. */
function textBlocks(fragment: Fragment, schema: Schema): ProseMirrorNode[] {
  const { paragraph } = schema.nodes;
  const blocks: ProseMirrorNode[] = [];
  let inline: ProseMirrorNode[] = [];
  const endLine = () => {
    if (inline.length > 0) blocks.push(paragraph!.create(null, inline));
    inline = [];
  };
  fragment.forEach((node) => {
    if (node.isInline) {
      inline.push(node);
      return;
    }
    endLine();
    if (node.type.name === 'quote') {
      const words = (node.attrs.entry as { text?: string } | null)?.text ?? '';
      if (words) blocks.push(paragraph!.create(null, schema.text(words)));
    } else if (!isOwn(node)) {
      blocks.push(node.type.name === 'heading' ? paragraph!.create(null, node.content) : node);
    } else if (node.isTextblock) {
      if (node.content.size > 0) blocks.push(paragraph!.create(null, node.content));
    } else {
      blocks.push(...textBlocks(node.content, schema));
    }
  });
  endLine();
  return blocks;
}

/**
 * What is pasted or dropped, as text: the summary's own nodes around it taken away, any inside it made into their text,
 * and headings into paragraphs. Bold, italic, line breaks and lists stay; the schema has nothing else.
 */
export function normaliseSlice(slice: Slice, schema: Schema): Slice {
  let { content, openStart, openEnd } = slice;
  // A copy from inside one field comes with the field and its entry around it.
  while (content.childCount === 1 && isOwn(content.firstChild!) && openStart > 0 && openEnd > 0) {
    content = content.firstChild!.content;
    openStart--;
    openEnd--;
  }
  let own = false;
  content.forEach((node) => (own ||= isOwn(node)));
  if (!own) return new Slice(withoutHeadings(content, schema), openStart, openEnd);
  const blocks = textBlocks(content, schema);
  return blocks.length > 0 ? Slice.maxOpen(Fragment.from(blocks)) : Slice.empty;
}

/** A slice as one line of plain text, for a one-line field. */
export function lineSlice(slice: Slice, schema: Schema): Slice {
  const flat = normaliseSlice(slice, schema).content;
  const line = cleanBlockText(flat.textBetween(0, flat.size, ' ', ' ')).trim();
  return line ? new Slice(Fragment.from(schema.text(line)), 0, 0) : Slice.empty;
}

/** Plain text as it would be in the summary's file (`parseText`), or as one line in a one-line field. */
export function textSlice(text: string, $context: ResolvedPos, schema: Schema): Slice {
  if (inLine($context)) {
    const line = cleanBlockText(text).trim();
    return line ? new Slice(Fragment.from(schema.text(line)), 0, 0) : Slice.empty;
  }
  const blocks = parseText(text).map((block) => schema.nodeFromJSON(blockNode(block)));
  return blocks.length > 0 ? Slice.maxOpen(Fragment.from(blocks)) : Slice.empty;
}

/**
 * HTML copied from this editor (ProseMirror marks it with `data-pm-slice`) without what is drawn but isn't text: a
 * section's heading, a question's wording. Without the mark, the nodes it was copied from aren't made again.
 */
export function fromOwnCopy(html: string): string {
  if (!html.includes('data-pm-slice')) return html;
  // An inert document: nothing in it runs or loads.
  const page = new DOMParser().parseFromString(html, 'text/html');
  for (const el of page.body.querySelectorAll('[contenteditable="false"]')) el.remove();
  for (const el of page.body.querySelectorAll('[data-pm-slice]'))
    el.removeAttribute('data-pm-slice');
  return page.body.innerHTML;
}

/** Word's plain text for its lists: a symbol and a tab before each item. As `- `, so `parseText` reads a list. */
export function fromWordText(text: string): string {
  return text.replace(/^([ \t]*)[·o§▪\uF0B7\uF0A7]\t+/gm, '$1- ');
}

/** A drop into a one-line field: the text as one line where it is dropped, moved from where it was if it was dragged. */
function dropInLine(view: EditorView, $target: ResolvedPos, slice: Slice, moved: boolean): void {
  const { state } = view;
  const line = lineSlice(slice, state.schema);
  if (line.size === 0) return;
  const tr = state.tr;
  if (moved) tr.deleteSelection();
  const pos = tr.mapping.map($target.pos);
  tr.replace(pos, pos, line);
  view.dispatch(
    tr.setSelection(TextSelection.create(tr.doc, pos, pos + line.size)).scrollIntoView(),
  );
  view.focus();
}

/** Paste and drop, before the guard. */
export const SummaryPaste = Extension.create({
  name: 'summaryPaste',
  priority: 20_000,

  addProseMirrorPlugins() {
    /** A drop is being read, not a paste: its slice is made one line where it lands, not where the selection is. */
    let dropping = false;
    return [
      new Plugin({
        key: new PluginKey('summaryPaste'),
        props: {
          transformPastedHTML: fromOwnCopy,
          clipboardTextParser: (text, $context, _plain, view) =>
            textSlice(text, $context, view.state.schema),
          transformPasted: (slice, view) => {
            const { schema, selection } = view.state;
            return !dropping && inLine(selection.$from)
              ? lineSlice(slice, schema)
              : normaliseSlice(slice, schema);
          },
          handlePaste: (view, event, slice) => {
            const { selection } = view.state;
            // A quote stays a quote: nothing is pasted over it.
            if (selection instanceof NodeSelection) return true;
            const data = event.clipboardData;
            const html = data?.getData('text/html') ?? '';
            const text = data?.getData('text/plain') ?? '';
            // Word marks its lists in its own way, which ProseMirror doesn't read. Its plain text keeps them.
            if (/mso-list/i.test(html) && text) {
              view.pasteText(fromWordText(text));
              return true;
            }
            // Across fields, the guard clears the selection first.
            if (crossesFields(selection)) return false;
            // ProseMirror's own paste, done here so no other extension's (the numbered list's) reads the text again.
            if (slice.size > 0) {
              view.dispatch(
                view.state.tr
                  .replaceSelection(slice)
                  .scrollIntoView()
                  .setMeta('paste', true)
                  .setMeta('uiEvent', 'paste'),
              );
            }
            return true;
          },
          handleDrop: (view, event, slice, moved) => {
            dropping = false;
            // A quote is moved by Remove quote and Add quote, not by dragging; a selection across fields isn't moved.
            if (view.dragging && view.state.selection instanceof NodeSelection) return true;
            if (moved && crossesFields(view.state.selection)) return true;
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (!at) return true;
            const $target = view.state.doc.resolve(at.pos);
            if (!fieldAt($target)) return true;
            if (!inLine($target)) return false;
            dropInLine(view, $target, slice, moved);
            return true;
          },
          handleDOMEvents: {
            paste: () => {
              dropping = false;
              return false;
            },
            drop: () => {
              dropping = true;
              return false;
            },
          },
        },
      }),
    ];
  },
});
