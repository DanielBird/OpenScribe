// How the summary's document is drawn while it is edited (Phase 46): with the reading view's elements and classes, so
// nothing moves when **Edit** is pressed (decision 1). A section's heading and a question's wording are drawn by their
// node and can't be edited. A quote is its card, and a theme has **Remove theme**: those two are Vue components.
import type { AnyExtension, Extensions } from '@tiptap/core';
import { UndoRedo } from '@tiptap/extensions';
import type { DOMOutputSpec, Node as ProseMirrorNode } from '@tiptap/pm/model';
import { VueNodeViewRenderer } from '@tiptap/vue-3';
import type { ResearchQuestionFinding } from '../../domain/summary';
import { AcrossFields } from './acrossFields';
import QuoteNode from './QuoteNode.vue';
import { QuoteDrafts, type FindQuote } from './quoteDrafts';
import { SummaryCaret } from './summaryCaret';
import { SummaryFormat } from './summaryFormat';
import { SummaryHints } from './summaryHints';
import { SummaryKeys, type SummaryKeysOptions } from './summaryKeys';
import { summaryNodes } from './summarySchema';
import { SummaryPaste } from './summaryPaste';
import ThemeNode from './ThemeNode.vue';

/** A section of the summary: its heading, then `body`, which holds the content. Hidden while it has none, if `hideEmpty`. */
const section = (
  node: ProseMirrorNode,
  heading: string,
  body: DOMOutputSpec,
  hideEmpty = false,
): DOMOutputSpec => [
  'section',
  { class: hideEmpty && node.childCount === 0 ? 'section is-hidden' : 'section' },
  ['h3', { contenteditable: 'false' }, heading],
  body,
];

const wording = (node: ProseMirrorNode) =>
  (node.attrs.entry as ResearchQuestionFinding | null)?.question ?? '';

/**
 * Each node's elements. `contents` boxes don't count in the layout, so the reading view's grid applies. A field's text is
 * in a `field` element, which is tinted while pointed at or with the caret (SummaryEditor.vue).
 */
const VIEWS: Readonly<Record<string, (node: ProseMirrorNode) => DOMOutputSpec>> = {
  synopsis: () => ['div', { class: 'synopsis formatted-text field' }, 0],
  overview: (node) => section(node, 'Overview', ['div', { class: 'formatted-text field' }, 0]),
  respondents: (node) => section(node, 'Respondents', ['div', { class: 'contents' }, 0], true),
  respondent: () => ['div', { class: 'respondent' }, 0],
  respondentName: () => ['h4', { class: 'respondent-name field' }, 0],
  attribute: () => ['div', { class: 'attribute' }, 0],
  field: () => ['span', { class: 'attribute-field field' }, 0],
  value: () => ['span', { class: 'attribute-value field' }, 0],
  questions: (node) => section(node, 'Research questions', ['ol', { class: 'questions' }, 0], true),
  question: (node) => [
    'li',
    ['p', { class: 'question', contenteditable: 'false' }, wording(node)],
    ['div', { class: 'contents' }, 0],
  ],
  finding: () => ['div', { class: 'formatted-text field' }, 0],
  themes: (node) => section(node, 'Themes', ['div', { class: 'themes' }, 0]),
  themeName: () => ['div', { class: 'theme-name field' }, 0],
  themeDescription: () => ['div', { class: 'formatted-text field' }, 0],
  quoteDraft: () => ['blockquote', { class: 'quote-draft field' }, 0],
  // Below the section's own heading, as FormattedText has it.
  heading: () => ['h4', { class: 'heading' }, 0],
  bulletList: () => ['ul', { class: 'list' }, 0],
  orderedList: (node) => [
    'ol',
    { class: 'list', start: node.attrs.start === 1 ? null : (node.attrs.start as number) },
    0,
  ],
};

const NODE_VIEWS: Readonly<Record<string, typeof QuoteNode>> = {
  quote: QuoteNode,
  theme: ThemeNode,
};

function withView(extension: AnyExtension): AnyExtension {
  const view = VIEWS[extension.name];
  const component = NODE_VIEWS[extension.name];
  if (component) return extension.extend({ addNodeView: () => VueNodeViewRenderer(component) });
  if (view) {
    return extension.extend({ renderHTML: ({ node }: { node: ProseMirrorNode }) => view(node) });
  }
  return extension;
}

export interface SummaryViewOptions extends SummaryKeysOptions {
  /** Where the words typed for a quote are in the transcript (quoteDrafts.ts). */
  findQuote: FindQuote;
  /** Says the name of the field the caret enters (summaryCaret.ts). */
  onAnnounce: (text: string) => void;
}

/**
 * The editor's extensions: the summary's nodes drawn as above, undo, hints, the guard, paste and drop, the keys, the
 * formatting, **Add quote**, and the field with the caret tinted and named.
 */
export function summaryExtensions({
  findQuote,
  onAnnounce,
  ...keys
}: SummaryViewOptions): Extensions {
  return [
    ...summaryNodes.map(withView),
    UndoRedo,
    SummaryHints,
    SummaryPaste,
    AcrossFields,
    SummaryKeys.configure(keys),
    SummaryFormat,
    QuoteDrafts.configure({ findQuote }),
    SummaryCaret.configure({ onAnnounce }),
  ];
}
