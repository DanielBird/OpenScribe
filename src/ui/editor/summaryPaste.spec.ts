import { Editor } from '@tiptap/core';
import { UndoRedo } from '@tiptap/extensions';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '../../domain/summary';
import { AcrossFields } from './acrossFields';
import { summaryToDoc } from './summaryDoc';
import { fromOwnCopy, fromWordText, SummaryPaste } from './summaryPaste';
import { summaryNodes } from './summarySchema';

const SUMMARY: SessionSummary = {
  title: 'P07',
  synopsis: 'Synopsis.',
  overview: 'Overview.',
  respondents: [{ speakerId: 'A', label: 'Anna', attributes: [] }],
  researchQuestions: [
    {
      question: 'How do people charge?',
      finding: 'At night.',
      turnIds: [],
      quotes: [{ turnId: 't1', text: 'by the bed' }],
    },
  ],
  themes: [
    {
      name: 'Charging',
      description: '',
      turnIds: ['t1'],
      isNew: false,
      quotes: [{ turnId: 't2', text: 'every night' }],
    },
  ],
};

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.replaceChildren();
});

function open(summary = SUMMARY): Editor {
  editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: [...summaryNodes, UndoRedo, SummaryPaste, AcrossFields],
    content: summaryToDoc(summary),
  });
  return editor;
}

/** Where `text` starts, plus `offset`. */
function at(text: string, offset = 0): number {
  let found = -1;
  editor!.state.doc.descendants((node, pos) => {
    const i = found < 0 && node.isText ? node.text!.indexOf(text) : -1;
    if (i >= 0) found = pos + i + offset;
  });
  if (found < 0) throw new Error(`No "${text}"`);
  return found;
}

function select(from: number, to = from): void {
  const { view } = editor!;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
}

/** The caret in the theme's empty description. */
function inDescription(): void {
  let pos = -1;
  editor!.state.doc.descendants((node, p) => {
    if (node.type.name === 'themeDescription') pos = p + 2;
  });
  select(pos);
}

/** A paste, as the browser sends it. */
function paste(data: Record<string, string>): ClipboardEvent {
  const clipboardData = new DataTransfer();
  for (const [type, value] of Object.entries(data)) clipboardData.setData(type, value);
  const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
  editor!.view.dom.dispatchEvent(event);
  return event;
}

/** A field of a kind, as ProseMirror writes it. */
function field(name: string): string {
  let found = '';
  editor!.state.doc.descendants((node) => {
    if (!found && node.type.name === name) found = node.toString();
  });
  return found;
}

const count = (name: string) => {
  let n = 0;
  editor!.state.doc.descendants((node) => void (n += Number(node.type.name === name)));
  return n;
};

describe('SummaryPaste', () => {
  it('keeps bold, italic, lists and paragraphs from a web page, and drops the rest', () => {
    open();
    inDescription();
    const event = paste({
      'text/html':
        '<h1>Findings</h1><p>Some <b>bold</b>, <em>italic</em> and <a href="https://x.test">a link</a>' +
        '<br>next <u>line</u></p><ul><li>One</li><li><strong>Two</strong></li></ul>' +
        '<table><tr><td>Cell</td></tr></table>',
      'text/plain': 'Findings',
    });
    expect(event.defaultPrevented).toBe(true);
    expect(field('themeDescription')).toBe(
      'themeDescription(paragraph("Findings"), paragraph("Some ", bold("bold"), ", ", italic("italic"), ' +
        '" and a link", hardBreak, "next line"), bulletList(listItem(paragraph("One")), ' +
        'listItem(paragraph(bold("Two")))), paragraph("Cell"))',
    );
  });

  it("reads plain text as the summary's text: a model's list arrives as a list", () => {
    open();
    inDescription();
    paste({ 'text/plain': 'We need: - Cost - Time\n\nThen **more**.' });
    expect(field('themeDescription')).toBe(
      'themeDescription(paragraph("We need:"), bulletList(listItem(paragraph("Cost")), ' +
        'listItem(paragraph("Time"))), paragraph("Then ", bold("more"), "."))',
    );
  });

  it("pastes a numbered list once, as the summary's text", () => {
    open();
    inDescription();
    paste({ 'text/plain': '1. One\n2. Two' });
    expect(field('themeDescription')).toBe(
      'themeDescription(orderedList(listItem(paragraph("One")), listItem(paragraph("Two"))))',
    );
  });

  it("takes Word's lists from its plain text", () => {
    open();
    inDescription();
    paste({
      'text/html':
        '<p class=MsoListParagraphCxSpFirst style="mso-list:l0 level1 lfo1"><b>Cost</b></p>' +
        '<p class=MsoListParagraphCxSpLast style="mso-list:l0 level1 lfo1">Time</p>',
      'text/plain': '·\tCost\r\n·\tTime\r\n',
    });
    expect(field('themeDescription')).toBe(
      'themeDescription(bulletList(listItem(paragraph("Cost")), listItem(paragraph("Time"))))',
    );
    expect(fromWordText('o\tNested\n§\tThird\n1.\tKept')).toBe('- Nested\n- Third\n1.\tKept');
  });

  it('takes everything as one line in a one-line field', () => {
    open();
    select(at('Charging'), at('Charging', 8));
    paste({ 'text/html': '<h2>Cost</h2><p>and <b>time</b></p><ul><li>later</li></ul>' });
    expect(field('themeName')).toBe('themeName("Cost and time later")');
    select(at('Anna', 4));
    paste({ 'text/plain': ' (her\nson)\n' });
    expect(field('respondentName')).toBe('respondentName("Anna(her son)")');
  });

  it('brings text copied from the summary back as text: no quote, theme or question is made', () => {
    open();
    const { view } = editor!;
    // From the overview into the first question's finding, past its heading and wording, and from in the theme.
    select(at('Overview.', 4), at('At night.', 9));
    const across = view.serializeForClipboard(view.state.selection.content());
    inDescription();
    const inTheme = view.serializeForClipboard(
      view.state.doc.slice(at('Charging', 2), at('Charging', 6), true),
    );
    expect(inTheme.dom.innerHTML).toContain('data-pm-slice');

    paste({ 'text/html': across.dom.innerHTML, 'text/plain': across.text });
    expect(field('themeDescription')).toBe(
      'themeDescription(paragraph("view."), paragraph("Anna"), paragraph("At night."))',
    );
    expect(field('themeDescription')).not.toContain('Research questions');
    expect(field('themeDescription')).not.toContain('How do people');

    paste({ 'text/html': inTheme.dom.innerHTML, 'text/plain': inTheme.text });
    expect(field('themeDescription')).toContain('"At night.argi"');
    expect(count('theme')).toBe(1);
    expect(count('question')).toBe(1);
    expect(count('quote')).toBe(2);
  });

  it("leaves out what the summary draws but isn't text, from its own copies only", () => {
    const own =
      '<div data-node="overview" data-pm-slice="2 4 []"><h3 contenteditable="false">Overview</h3>' +
      '<p>view.</p></div><div data-node="question"><p class="question" contenteditable="false">How?</p>' +
      '<p>At night.</p></div>';
    expect(fromOwnCopy(own)).toBe(
      '<div data-node="overview"><p>view.</p></div><div data-node="question"><p>At night.</p></div>',
    );
    const page = '<p contenteditable="false">Kept</p>';
    expect(fromOwnCopy(page)).toBe(page);
  });

  it('copies a quote as its words, and pastes them as text, not a quote', () => {
    open();
    const { view } = editor!;
    select(at('At night.', 3), at('Charging', 0));
    const copied = view.serializeForClipboard(view.state.selection.content());
    expect(copied.dom.querySelector('blockquote')?.textContent).toBe('by the bed');
    expect(copied.text).toContain('by the bed');
    inDescription();
    paste({ 'text/html': copied.dom.innerHTML, 'text/plain': copied.text });
    expect(field('themeDescription')).toBe(
      'themeDescription(paragraph("night."), paragraph("by the bed"))',
    );
    expect(count('quote')).toBe(2);
  });

  it('never runs what pasted HTML has in it', async () => {
    open();
    inDescription();
    const ran: string[] = [];
    Object.assign(window, { ran });
    paste({
      'text/html':
        '<p>Kept</p><img src="x" onerror="window.ran.push(\'img\')">' +
        '<script>window.ran.push("script")</script><p onclick="window.ran.push(\'click\')">Too</p>',
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ran).toEqual([]);
    expect(field('themeDescription')).toBe('themeDescription(paragraph("Kept"), paragraph("Too"))');
    expect(editor!.view.dom.querySelector('img, script, [onclick]')).toBeNull();
  });

  it('pastes nothing over a selected quote', () => {
    open();
    const { view } = editor!;
    const quotePos = view.state.doc.resolve(at('At night.', 9)).after(3);
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, quotePos)));
    const before = view.state.doc;
    paste({ 'text/plain': 'Over it' });
    expect(view.state.doc.eq(before)).toBe(true);
  });

  it('clears a selection across fields first, through the guard', () => {
    open();
    select(at('Synopsis.', 3), at('Overview.', 4));
    paste({ 'text/html': '<p>new <b>text</b></p>' });
    expect(field('synopsis')).toBe('synopsis(paragraph("Synnew ", bold("text")))');
    expect(field('overview')).toBe('overview(paragraph("view."))');
  });
});
