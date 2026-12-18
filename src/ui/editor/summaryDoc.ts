// A session summary as the editor's document, and back (Phase 46, DECISIONS.md D76). A node keeps the object it was made
// from as its `entry`, so what the document doesn't show goes back into the file as it was.
import type { JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import {
  formatText,
  parseText,
  type Inline,
  type ListBlock,
  type TextBlock,
} from '../../domain/richText';
import {
  NOT_DISCUSSED,
  type ResearchQuestionFinding,
  type Respondent,
  type RespondentAttribute,
  type SessionSummary,
  type SummaryQuote,
  type SummaryTheme,
} from '../../domain/summary';
import { cleanBlockText, type IsKnownTheme } from '../../domain/summaryEdit';

// --- summary to document ------------------------------------------------------------------------------------

const MARKS: Record<Inline['kind'], JSONContent['marks']> = {
  text: [],
  bold: [{ type: 'bold' }],
  italic: [{ type: 'italic' }],
  boldItalic: [{ type: 'bold' }, { type: 'italic' }],
};

function inlineNodes(inlines: readonly Inline[]): JSONContent[] {
  return inlines.flatMap(({ kind, text }) =>
    text
      .split(/(\n)/)
      .filter(Boolean)
      .map((part) =>
        part === '\n'
          ? { type: 'hardBreak', marks: MARKS[kind] }
          : { type: 'text', text: part, marks: MARKS[kind] },
      ),
  );
}

const listNode = (list: ListBlock): JSONContent => ({
  type: list.ordered ? 'orderedList' : 'bulletList',
  attrs: list.ordered ? { start: list.start } : {},
  content: list.items.map(({ inlines, lists }) => ({
    type: 'listItem',
    content: [{ type: 'paragraph', content: inlineNodes(inlines) }, ...lists.map(listNode)],
  })),
});

/** A block of text as the document's node: a paragraph, a heading or a list. */
export function blockNode(block: TextBlock): JSONContent {
  if (block.kind === 'list') return listNode(block);
  const content = inlineNodes(block.inlines);
  return block.kind === 'heading'
    ? { type: 'heading', attrs: { level: block.level }, content }
    : { type: 'paragraph', content };
}

/** A text with paragraphs and lists. It always has a line to type in. */
function textNode(type: string, text: string): JSONContent {
  const blocks = parseText(text).map(blockNode);
  return { type, content: blocks.length > 0 ? blocks : [{ type: 'paragraph' }] };
}

function lineNode(type: string, text: string): JSONContent {
  const line = cleanBlockText(text);
  return { type, content: line ? [{ type: 'text', text: line }] : [] };
}

const quoteNode = (entry: SummaryQuote): JSONContent => ({ type: 'quote', attrs: { entry } });

/** The summary as a document. Its title isn't in it: that is a field of its own. */
export function summaryToDoc(summary: SessionSummary): JSONContent {
  return {
    type: 'doc',
    attrs: { entry: summary },
    content: [
      textNode('synopsis', summary.synopsis),
      textNode('overview', summary.overview),
      {
        type: 'respondents',
        content: summary.respondents.map((entry) => ({
          type: 'respondent',
          attrs: { entry },
          content: [
            lineNode('respondentName', entry.label),
            ...entry.attributes.map((a) => ({
              type: 'attribute',
              attrs: { entry: a },
              content: [lineNode('field', a.field), lineNode('value', a.value)],
            })),
          ],
        })),
      },
      {
        type: 'questions',
        content: summary.researchQuestions.map((entry) => ({
          type: 'question',
          attrs: { entry },
          content: [
            // The editor shows these words as a hint, so nobody has to delete them first.
            textNode('finding', entry.finding.trim() === NOT_DISCUSSED ? '' : entry.finding),
            ...entry.quotes.map(quoteNode),
          ],
        })),
      },
      {
        type: 'themes',
        content: summary.themes.map((entry) => ({
          type: 'theme',
          attrs: { entry },
          content: [
            lineNode('themeName', entry.name),
            textNode('themeDescription', entry.description),
            ...entry.quotes.map(quoteNode),
          ],
        })),
      },
    ],
  };
}

// --- document to summary ------------------------------------------------------------------------------------

function inlinesOf(node: ProseMirrorNode): Inline[] {
  return node.children.map((child) => {
    const bold = child.marks.some((mark) => mark.type.name === 'bold');
    const italic = child.marks.some((mark) => mark.type.name === 'italic');
    return {
      kind: bold && italic ? 'boldItalic' : bold ? 'bold' : italic ? 'italic' : 'text',
      text: child.type.name === 'hardBreak' ? '\n' : (child.text ?? ''),
    };
  });
}

function listOf(node: ProseMirrorNode): ListBlock {
  const ordered = node.type.name === 'orderedList';
  return {
    kind: 'list',
    ordered,
    start: ordered ? (node.attrs.start as number) : 1,
    items: node.children.map((item) => {
      const [text, ...lists] = item.children;
      return { inlines: text ? inlinesOf(text) : [], lists: lists.map(listOf) };
    }),
  };
}

function blockOf(node: ProseMirrorNode): TextBlock {
  switch (node.type.name) {
    case 'heading':
      return { kind: 'heading', level: node.attrs.level as number, inlines: inlinesOf(node) };
    case 'bulletList':
    case 'orderedList':
      return listOf(node);
    default:
      return { kind: 'paragraph', inlines: inlinesOf(node) };
  }
}

/** A field's text as it is saved: of one line, or with its paragraphs and lists. */
const textOf = (field: ProseMirrorNode) =>
  field.type.inlineContent ? field.textContent.trim() : formatText(field.children.map(blockOf));

const childOf = (node: ProseMirrorNode | undefined, type: string) =>
  node?.children.find((child) => child.type.name === type);

const entryOf = <T>(node: ProseMirrorNode) => node.attrs.entry as T | null;

/**
 * `next`, or the first of `earlier` with the same fields (or items), so that what didn't change stays the same object.
 * Entries inside it have been through this already, so comparing them by identity is enough.
 */
function keep<T extends object>(next: T, ...earlier: (T | null | undefined)[]): T {
  const fields = Object.entries(next);
  const same = earlier.find(
    (e) =>
      e &&
      Object.keys(e).length === fields.length &&
      fields.every(([key, value]) => Object.is(value, (e as Record<string, unknown>)[key])),
  );
  return same ?? next;
}

const NEW_ATTRIBUTE: RespondentAttribute = { field: '', value: '', turnIds: [] };
const NEW_THEME: SummaryTheme = {
  name: '',
  description: '',
  turnIds: [],
  isNew: true,
  quotes: [],
};

/**
 * The summary the document says. `loaded` is the document as `summaryToDoc` made it, and `current` the summary as it
 * was last saved from here, which has the title.
 *
 * A text that reads as it did when it was loaded keeps its string, so editing one leaves the others' Markdown as the
 * model wrote it. Everything that is as it was in `current`, or when loaded, is the same object, the summary included.
 */
export function docToSummary(
  doc: ProseMirrorNode,
  loaded: ProseMirrorNode,
  current: SessionSummary,
  isKnownTheme: IsKnownTheme,
): SessionSummary {
  /** The nodes as they were loaded, by the entry they were made from. */
  const before = new Map<unknown, ProseMirrorNode>();
  loaded.descendants((node) => {
    if (node.attrs.entry) before.set(node.attrs.entry, node);
  });

  /** The text of the `type` field in `node`, or `original` when it reads as it did in `was`. */
  const read = (
    node: ProseMirrorNode,
    was: ProseMirrorNode | undefined,
    type: string,
    original: string,
  ): string => {
    const field = childOf(node, type);
    const loadedField = childOf(was, type);
    if (!field || (loadedField && field.eq(loadedField))) return original;
    const text = textOf(field);
    return loadedField && text === textOf(loadedField) ? original : text;
  };

  const quotesOf = (node: ProseMirrorNode, ...earlier: (SummaryQuote[] | undefined)[]) =>
    keep(
      node.children.flatMap((child) =>
        child.type.name === 'quote' ? (entryOf<SummaryQuote>(child) ?? []) : [],
      ),
      ...earlier,
    );

  const attributeOf = (node: ProseMirrorNode, now?: RespondentAttribute): RespondentAttribute => {
    const entry = entryOf<RespondentAttribute>(node);
    const base = entry ?? NEW_ATTRIBUTE;
    const was = before.get(entry);
    const next = {
      ...base,
      field: read(node, was, 'field', base.field),
      value: read(node, was, 'value', base.value),
    };
    return keep(next, entry, now);
  };

  const respondentOf = (node: ProseMirrorNode, now?: Respondent): Respondent[] => {
    const entry = entryOf<Respondent>(node);
    if (!entry) return [];
    const attributes = node.children
      .filter((child) => child.type.name === 'attribute')
      .map((child, i) => attributeOf(child, now?.attributes[i]));
    const next = {
      ...entry,
      label: read(node, before.get(entry), 'respondentName', entry.label),
      attributes: keep(attributes, entry.attributes, now?.attributes),
    };
    return [keep(next, entry, now)];
  };

  const questionOf = (
    node: ProseMirrorNode,
    now?: ResearchQuestionFinding,
  ): ResearchQuestionFinding[] => {
    const entry = entryOf<ResearchQuestionFinding>(node);
    if (!entry) return [];
    const finding = read(node, before.get(entry), 'finding', entry.finding);
    const next = {
      ...entry,
      finding: finding || entry.finding === finding ? finding : NOT_DISCUSSED,
      quotes: quotesOf(node, entry.quotes, now?.quotes),
    };
    return [keep(next, entry, now)];
  };

  const themeOf = (node: ProseMirrorNode, now?: SummaryTheme): SummaryTheme => {
    const entry = entryOf<SummaryTheme>(node);
    const base = entry ?? NEW_THEME;
    const was = before.get(entry);
    const description = read(node, was, 'themeDescription', base.description);
    const typed = read(node, was, 'themeName', base.name);
    // A theme with a description needs a name: the one it had.
    const name = typed === '' && description !== '' ? base.name : typed;
    const next = {
      ...base,
      name,
      description,
      isNew: name === base.name ? base.isNew : !isKnownTheme(name),
      quotes: quotesOf(node, entry?.quotes, now?.quotes),
    };
    return keep(next, entry, now);
  };

  const original = entryOf<SessionSummary>(loaded);
  const entries = (type: string) => childOf(doc, type)?.children ?? [];
  const list = <T>(next: T[], key: keyof SessionSummary): T[] =>
    keep(next, original?.[key] as T[] | undefined, current[key] as T[]);

  const next: SessionSummary = {
    ...current,
    synopsis: read(doc, loaded, 'synopsis', original?.synopsis ?? ''),
    overview: read(doc, loaded, 'overview', original?.overview ?? ''),
    respondents: list(
      entries('respondents').flatMap((node, i) => respondentOf(node, current.respondents[i])),
      'respondents',
    ),
    researchQuestions: list(
      entries('questions').flatMap((node, i) => questionOf(node, current.researchQuestions[i])),
      'researchQuestions',
    ),
    themes: list(
      entries('themes').map((node, i) => themeOf(node, current.themes[i])),
      'themes',
    ),
  };
  return keep(next, current, original);
}
