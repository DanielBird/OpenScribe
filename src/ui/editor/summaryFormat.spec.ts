import { Editor } from '@tiptap/core';
import { UndoRedo } from '@tiptap/extensions';
import { AllSelection, TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '../../domain/summary';
import { AcrossFields } from './acrossFields';
import { summaryToDoc } from './summaryDoc';
import {
  canFormat,
  inOneText,
  isFormatted,
  SummaryFormat,
  toggleFormat,
  type Format,
} from './summaryFormat';
import { summaryNodes } from './summarySchema';

const SUMMARY: SessionSummary = {
  title: 'P07',
  synopsis: 'She charges her aids.',
  overview: 'First:\n- by bed\n- in hall',
  respondents: [
    { speakerId: 'A', label: 'Anna', attributes: [{ field: 'Age', value: '67', turnIds: [] }] },
  ],
  researchQuestions: [
    { question: 'How?', finding: 'At night.', turnIds: [], quotes: [] },
    { question: 'Who?', finding: 'Her son.', turnIds: [], quotes: [] },
  ],
  themes: [{ name: 'Charging', description: 'Overnight.', turnIds: [], isNew: false, quotes: [] }],
};

const FORMATS: readonly Format[] = ['bold', 'italic', 'bulletList', 'orderedList'];

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  document.body.replaceChildren();
});

function open(): Editor {
  const element = document.body.appendChild(document.createElement('div'));
  editor = new Editor({
    element,
    extensions: [...summaryNodes, UndoRedo, AcrossFields, SummaryFormat],
    content: summaryToDoc(SUMMARY),
  });
  return editor;
}

/** Where `text` starts in the document, plus `offset`. */
function at(text: string, offset = 0): number {
  let found = -1;
  editor!.state.doc.descendants((node, pos) => {
    const i = found < 0 && node.isText ? node.text!.indexOf(text) : -1;
    if (i >= 0) found = pos + i + offset;
  });
  if (found < 0) throw new Error(`No "${text}"`);
  return found;
}

/** Selects `text`, or from the start of `text` to the end of `to`. */
function select(text: string, to = text): void {
  const { view } = editor!;
  view.dispatch(
    view.state.tr.setSelection(TextSelection.create(view.state.doc, at(text), at(to, to.length))),
  );
}

/** The document's text field or section of a kind, as ProseMirror writes it. */
function node(name: string, nth = 0): string {
  const found: string[] = [];
  editor!.state.doc.descendants((child) => {
    if (child.type.name === name) found.push(child.toString());
  });
  return found[nth]!;
}

function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  editor!.view.dom.dispatchEvent(event);
  return event;
}

describe('toggleFormat', () => {
  it('makes and unmakes bold and italic in a text', () => {
    open();
    select('charges');
    expect(toggleFormat(editor!, 'bold')).toBe(true);
    expect(toggleFormat(editor!, 'italic')).toBe(true);
    expect(isFormatted(editor!.state, 'bold')).toBe(true);
    expect(node('synopsis')).toBe(
      'synopsis(paragraph("She ", bold(italic("charges")), " her aids."))',
    );
    expect(toggleFormat(editor!, 'bold')).toBe(true);
    expect(isFormatted(editor!.state, 'bold')).toBe(false);
    expect(isFormatted(editor!.state, 'italic')).toBe(true);
  });

  it('makes a paragraph a list, changes its kind, and makes it a paragraph again', () => {
    open();
    select('At night.');
    expect(toggleFormat(editor!, 'bulletList')).toBe(true);
    expect(node('finding')).toBe('finding(bulletList(listItem(paragraph("At night."))))');
    expect(isFormatted(editor!.state, 'bulletList')).toBe(true);
    expect(isFormatted(editor!.state, 'orderedList')).toBe(false);
    expect(toggleFormat(editor!, 'orderedList')).toBe(true);
    expect(node('finding')).toBe('finding(orderedList(listItem(paragraph("At night."))))');
    expect(toggleFormat(editor!, 'orderedList')).toBe(true);
    expect(node('finding')).toBe('finding(paragraph("At night."))');
  });

  it('shows the list nearest the caret', () => {
    open();
    select('in hall');
    expect(isFormatted(editor!.state, 'bulletList')).toBe(true);
    toggleFormat(editor!, 'orderedList');
    expect(node('overview')).toBe(
      'overview(paragraph("First:"), orderedList(listItem(paragraph("by bed")), listItem(paragraph("in hall"))))',
    );
  });

  it.each(['Anna', 'Age', '67', 'Charging'])('formats nothing in a one-line field (%s)', (text) => {
    open();
    const before = editor!.state.doc;
    select(text);
    for (const format of FORMATS) {
      expect(canFormat(editor!, format)).toBe(false);
      expect(toggleFormat(editor!, format)).toBe(false);
    }
    expect(editor!.state.doc.eq(before)).toBe(true);
  });

  it('makes no list from a selection across fields, but bolds the texts in it', () => {
    open();
    select('night.', 'Her son.');
    expect(inOneText(editor!.state)).toBe(false);
    expect(canFormat(editor!, 'bulletList')).toBe(false);
    expect(toggleFormat(editor!, 'orderedList')).toBe(false);
    expect(toggleFormat(editor!, 'bold')).toBe(true);
    expect(node('questions')).toBe(
      'questions(question(finding(paragraph("At ", bold("night.")))), question(finding(paragraph(bold("Her son.")))))',
    );

    const { view } = editor!;
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)));
    expect(canFormat(editor!, 'bulletList')).toBe(false);
  });

  it('is one undo', () => {
    open();
    const before = editor!.state.doc;
    select('Overnight.');
    toggleFormat(editor!, 'bulletList');
    expect(editor!.commands.undo()).toBe(true);
    expect(editor!.state.doc.eq(before)).toBe(true);
  });
});

describe('SummaryFormat, the keys', () => {
  it('bolds, italicises and makes lists with the keys', () => {
    open();
    select('charges');
    expect(press('b', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press('i', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(node('synopsis')).toBe(
      'synopsis(paragraph("She ", bold(italic("charges")), " her aids."))',
    );
    select('Overnight.');
    press('*', { ctrlKey: true, shiftKey: true, keyCode: 56 } as KeyboardEventInit);
    expect(node('themeDescription')).toBe(
      'themeDescription(bulletList(listItem(paragraph("Overnight."))))',
    );
    press('&', { ctrlKey: true, shiftKey: true, keyCode: 55 } as KeyboardEventInit);
    expect(node('themeDescription')).toBe(
      'themeDescription(orderedList(listItem(paragraph("Overnight."))))',
    );
  });

  it('takes the keys where they can do nothing, and Ctrl+U everywhere', () => {
    open();
    const before = editor!.state.doc;
    select('Charging');
    expect(press('b', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press('i', { ctrlKey: true }).defaultPrevented).toBe(true);
    select('night.', 'Her son.');
    press('*', { ctrlKey: true, shiftKey: true, keyCode: 56 } as KeyboardEventInit);
    expect(editor!.state.doc.eq(before)).toBe(true);
    select('charges');
    expect(press('u', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(editor!.state.doc.eq(before)).toBe(true);
  });

  it('starts a list from “- ” or “1. ” at a line’s start in a text, and not in a one-line field', () => {
    open();
    const { view } = editor!;
    const type = (text: string) => {
      for (const char of text) {
        const { from, to } = view.state.selection;
        const insert = () => view.state.tr.insertText(char, from, to);
        const handled = view.someProp('handleTextInput', (f) => f(view, from, to, char, insert));
        if (!handled) view.dispatch(insert());
      }
    };
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at('Her son.'))));
    type('- ');
    expect(node('finding', 1)).toBe('finding(bulletList(listItem(paragraph("Her son."))))');
    view.dispatch(
      view.state.tr.setSelection(TextSelection.create(view.state.doc, at('At night.'))),
    );
    type('1. ');
    expect(node('finding')).toBe('finding(orderedList(listItem(paragraph("At night."))))');
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at('Charging'))));
    type('- ');
    expect(node('themeName')).toBe('themeName("- Charging")');
  });
});
