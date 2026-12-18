// What a summary is made of while it is edited (Phase 46, DECISIONS.md D76): one document with the summary's own shape,
// so a section, a research question or a quote can't end up where the file has no place for it.
import { Node, type Extensions } from '@tiptap/core';
import { Bold } from '@tiptap/extension-bold';
import { HardBreak } from '@tiptap/extension-hard-break';
import { Heading } from '@tiptap/extension-heading';
import { Italic } from '@tiptap/extension-italic';
import { BulletList, ListItem, OrderedList } from '@tiptap/extension-list';
import { Paragraph } from '@tiptap/extension-paragraph';
import { Text } from '@tiptap/extension-text';
import type { DOMOutputSpec, Node as ProseMirrorNode } from '@tiptap/pm/model';

/** A quote's words, from its entry. */
const quoteWords = (node: ProseMirrorNode) =>
  (node.attrs.entry as { text?: string } | null)?.text ?? '';

/**
 * What every node of our own has. It can't be selected whole: Ctrl+click would climb from a paragraph to all the
 * questions. Its HTML is what is copied, and there is no way back from it: pasted HTML never makes one of these.
 */
const own = (name: string) => ({
  name,
  isolating: true,
  selectable: false,
  renderHTML: (): DOMOutputSpec => ['div', { 'data-node': name }, 0],
});

/** A node that holds only other nodes. */
const group = (name: string, content: string) => Node.create({ ...own(name), content });

/**
 * A node made from an object of the summary, its `entry`: what isn't text (turn ids, speaker ids, fields this build
 * doesn't know) comes back from it. `null` for one the user added. Never in the page's HTML.
 */
const withEntry = (node: Node) =>
  node.extend({
    addAttributes: () => ({ entry: { default: null, rendered: false } }),
  });

/** A text with paragraphs, headings and lists (D75). The guard finds the fields by their group (acrossFields.ts). */
const textField = (name: string) =>
  Node.create({ ...own(name), group: 'field', content: 'block+', defining: true });

/** A text of one line, with no formatting. */
const lineField = (name: string) =>
  Node.create({ ...own(name), group: 'field', content: 'text*', marks: '', defining: true });

/** The summary's nodes and marks. `getSchema` makes the schema of them, as the editor does. */
export const summaryNodes: Extensions = [
  withEntry(
    Node.create({
      name: 'doc',
      topNode: true,
      content: 'synopsis overview respondents questions themes',
    }),
  ),
  textField('synopsis'),
  textField('overview'),

  group('respondents', 'respondent*'),
  withEntry(group('respondent', 'respondentName attribute*')),
  lineField('respondentName'),
  withEntry(group('attribute', 'field value')),
  lineField('field'),
  lineField('value'),

  group('questions', 'question*'),
  withEntry(group('question', 'finding quote* quoteDraft?')),
  textField('finding'),

  group('themes', 'theme*'),
  withEntry(group('theme', 'themeName themeDescription quote* quoteDraft?')),
  lineField('themeName'),
  textField('themeDescription'),

  /**
   * Words of the transcript (T13): moved over and removed whole, never typed in. Copied, they are its words, which
   * come back as text (summaryPaste.ts).
   */
  withEntry(
    Node.create({
      ...own('quote'),
      atom: true,
      selectable: true,
      renderHTML: ({ node }): DOMOutputSpec => [
        'blockquote',
        { 'data-node': 'quote' },
        quoteWords(node),
      ],
      renderText: ({ node }) => quoteWords(node),
    }),
  ),
  /** The line a quote's words are typed or pasted in, until they are found. It isn't saved. */
  lineField('quoteDraft'),

  Paragraph,
  // A heading the model wrote is kept and can be edited, but none is made here: no `# `, no Ctrl+Alt+1 (decision 12).
  Heading.extend({ addInputRules: () => [], addKeyboardShortcuts: () => ({}) }),
  BulletList,
  OrderedList,
  // As the file has it: an item's text, then the lists inside it.
  ListItem.extend({ content: 'paragraph list*' }),
  Text,
  HardBreak,
  Bold,
  Italic,
];
