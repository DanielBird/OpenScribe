import { Editor, getSchema } from '@tiptap/core';
import { UndoRedo } from '@tiptap/extensions';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { AllSelection, EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionSummary } from '../../domain/summary';
import { addQuoteDraft, QuoteDrafts, type FindQuote } from './quoteDrafts';
import { caretPlace, SummaryCaret } from './summaryCaret';
import { summaryToDoc } from './summaryDoc';
import { summaryNodes } from './summarySchema';

const SUMMARY: SessionSummary = {
  title: 'P07',
  synopsis: 'Synopsis.',
  overview: 'Overview.',
  respondents: [
    { speakerId: 'A', label: 'Anna', attributes: [{ field: 'Age', value: '67', turnIds: [] }] },
    { speakerId: 'B', label: '', attributes: [{ field: '', value: 'retired', turnIds: [] }] },
  ],
  researchQuestions: [
    {
      question: 'How do people charge their hearing aids at night?',
      finding: 'At night.',
      turnIds: [],
      quotes: [{ turnId: 't1', text: 'by the bed every single night of the week' }],
    },
    { question: 'Who helps?', finding: 'Her son.', turnIds: [], quotes: [] },
  ],
  themes: [
    { name: 'Charging', description: 'Overnight.', turnIds: [], isNew: false, quotes: [] },
    { name: '', description: 'Unnamed.', turnIds: [], isNew: true, quotes: [] },
  ],
};

const schema = getSchema(summaryNodes);
const doc = schema.nodeFromJSON(summaryToDoc(SUMMARY));

/** Where `text` starts in `node`, plus `offset`. */
function at(text: string, offset = 0, node: ProseMirrorNode = doc): number {
  let found = -1;
  node.descendants((child, pos) => {
    const i = found < 0 && child.isText ? child.text!.indexOf(text) : -1;
    if (i >= 0) found = pos + i + offset;
  });
  if (found < 0) throw new Error(`No "${text}"`);
  return found;
}

const nameAt = (text: string) =>
  caretPlace(EditorState.create({ doc, selection: TextSelection.create(doc, at(text, 1)) }))?.name;

describe('caretPlace', () => {
  it('names each kind of field as its block was named', () => {
    expect(nameAt('Synopsis.')).toBe('Synopsis');
    expect(nameAt('Overview.')).toBe('Overview');
    expect(nameAt('Anna')).toBe('Respondent');
    expect(nameAt('Age')).toBe('Detail of Anna');
    expect(nameAt('67')).toBe('Age of Anna');
    expect(nameAt('At night.')).toBe('Finding: How do people charge their hearing…');
    expect(nameAt('Her son.')).toBe('Finding: Who helps?');
    expect(nameAt('Charging')).toBe('Name of theme 1');
    expect(nameAt('Overnight.')).toBe('Description of Charging');
  });

  it('falls back to the place in the list for an emptied name', () => {
    expect(nameAt('retired')).toBe('Detail of respondent 2');
    expect(nameAt('Unnamed.')).toBe('Description of theme 2');
  });

  it('names a selected quote by its first words, and is not a field', () => {
    const pos = doc.resolve(at('At night.', 9)).after(3);
    const state = EditorState.create({ doc, selection: NodeSelection.create(doc, pos) });
    expect(caretPlace(state)).toEqual({
      pos,
      name: 'Quote: by the bed every single night…',
      isField: false,
    });
  });

  it('is the field the head is in for a selection across fields, and nothing for Ctrl+A', () => {
    const across = EditorState.create({
      doc,
      selection: TextSelection.create(doc, at('Synopsis'), at('Overview', 2)),
    });
    expect(caretPlace(across)?.name).toBe('Overview');
    expect(caretPlace(EditorState.create({ doc, selection: new AllSelection(doc) }))).toBeNull();
  });

  it('names the line for a quote', () => {
    const state = EditorState.create({
      doc,
      selection: TextSelection.create(doc, at('At night', 2)),
    });
    let next = state;
    addQuoteDraft(state, (tr) => (next = state.apply(tr)));
    expect(caretPlace(next)?.name).toBe('New quote');
  });
});

describe('SummaryCaret', () => {
  let editor: Editor | null = null;
  let said: string[] = [];

  afterEach(() => {
    editor?.destroy();
    editor = null;
  });

  function make(findQuote: FindQuote = () => null): Editor {
    said = [];
    editor = new Editor({
      element: document.body.appendChild(document.createElement('div')),
      extensions: [
        ...summaryNodes,
        UndoRedo,
        QuoteDrafts.configure({ findQuote }),
        SummaryCaret.configure({ onAnnounce: (text) => said.push(text) }),
      ],
      content: summaryToDoc(SUMMARY),
    });
    return editor;
  }

  const caretAt = (text: string, offset = 1) => {
    const { view } = editor!;
    const { state } = view;
    view.dispatch(
      state.tr.setSelection(TextSelection.create(state.doc, at(text, offset, state.doc))),
    );
  };
  /** Tiptap's own transactions for focus and blur (FocusEvents). */
  const focus = () => editor!.view.dispatch(editor!.state.tr.setMeta('focus', {}));
  const blur = () => editor!.view.dispatch(editor!.state.tr.setMeta('blur', {}));
  /** The nodes marked as having the caret. Without summaryView.ts, each is drawn as its name. */
  const caretFields = () =>
    [...editor!.view.dom.querySelectorAll('.has-caret')].map((el) => el.getAttribute('data-node'));

  it('names the field the caret enters, once, while the document has focus', () => {
    make();
    caretAt('Synopsis');
    expect(said).toEqual([]);
    focus();
    expect(said).toEqual(['Synopsis']);
    caretAt('Synopsis', 4);
    editor!.commands.insertContent('x');
    expect(said).toEqual(['Synopsis']);
    caretAt('Overview');
    caretAt('67');
    expect(said).toEqual(['Synopsis', 'Overview', 'Age of Anna']);
  });

  it("doesn't name the same field again after the focus has been away", () => {
    make();
    caretAt('Charging');
    focus();
    blur();
    focus();
    expect(said).toEqual(['Name of theme 1']);
    blur();
    caretAt('Overnight');
    expect(said).toEqual(['Name of theme 1']);
    focus();
    expect(said).toEqual(['Name of theme 1', 'Description of Charging']);
  });

  it('still knows the field after text is added above it', () => {
    make();
    caretAt('Her son');
    focus();
    caretAt('Synopsis');
    editor!.commands.insertContent('More words. ');
    caretAt('Her son');
    expect(said).toEqual(['Finding: Who helps?', 'Synopsis', 'Finding: Who helps?']);
    said = [];
    editor!.view.dispatch(editor!.state.tr.insertText('Long ', at('More', 0, editor!.state.doc)));
    expect(said).toEqual([]);
  });

  it('says a quote was added as the caret leaves its line, then where the caret went', () => {
    make((words) => (words === 'by the door' ? { turnId: 't2', text: 'By the door' } : null));
    caretAt('Her son');
    focus();
    addQuoteDraft(editor!.state, editor!.view.dispatch);
    editor!.commands.insertContent('by the door');
    caretAt('Overview');
    expect(said).toEqual(['Finding: Who helps?', 'New quote', 'Quote added. Overview']);
    caretAt('Her son');
    addQuoteDraft(editor!.state, editor!.view.dispatch);
    editor!.commands.insertContent('words nobody said');
    caretAt('Overview');
    expect(said.slice(-1)).toEqual(['Quote added. Not found in the transcript. Overview']);
  });

  it('tints the field with the caret, not a selected quote', () => {
    make();
    caretAt('Charging');
    expect(caretFields()).toEqual(['themeName']);
    caretAt('Overview');
    expect(caretFields()).toEqual(['overview']);
    const pos = editor!.state.doc.resolve(at('At night.', 9, editor!.state.doc)).after(3);
    editor!.view.dispatch(
      editor!.state.tr.setSelection(NodeSelection.create(editor!.state.doc, pos)),
    );
    expect(caretFields()).toEqual([]);
  });
});
