import { Editor, getSchema } from '@tiptap/core';
import { UndoRedo } from '@tiptap/extensions';
import { undoDepth } from '@tiptap/pm/history';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary, SummaryQuote } from '../../domain/summary';
import { AcrossFields } from './acrossFields';
import { addQuoteDraft, canAddQuote, QuoteDrafts, type FindQuote } from './quoteDrafts';
import { summaryToDoc } from './summaryDoc';
import { SummaryKeys } from './summaryKeys';
import { summaryNodes } from './summarySchema';

const quote = (text: string): SummaryQuote => ({ turnId: 't1', text });

const SUMMARY: SessionSummary = {
  title: 'P07',
  synopsis: 'Synopsis.',
  overview: 'Overview.',
  respondents: [{ speakerId: 'A', label: 'Anna', attributes: [] }],
  researchQuestions: [
    { question: 'How?', finding: 'At night.', turnIds: [], quotes: [quote('by the bed')] },
    {
      question: 'Who?',
      finding: 'Her son.',
      turnIds: [],
      quotes: [quote('one'), quote('two'), quote('three')],
    },
  ],
  themes: [{ name: 'Charging', description: 'Overnight.', turnIds: [], isNew: false, quotes: [] }],
};

const schema = getSchema(summaryNodes);
const doc = schema.nodeFromJSON(summaryToDoc(SUMMARY));

/** Where `text` starts in `node`, plus `offset`. */
function at(text: string, offset = 0, node = doc): number {
  let found = -1;
  node.descendants((child, pos) => {
    const i = found < 0 && child.isText ? child.text!.indexOf(text) : -1;
    if (i >= 0) found = pos + i + offset;
  });
  if (found < 0) throw new Error(`No "${text}"`);
  return found;
}

const stateAt = (pos: number) =>
  EditorState.create({ doc, selection: TextSelection.create(doc, pos) });

describe('canAddQuote', () => {
  it('is true in a question or theme with fewer than 3 quotes, on one of its quotes too', () => {
    expect(canAddQuote(stateAt(at('At night', 2)))).toBe(true);
    expect(canAddQuote(stateAt(at('Charging', 2)))).toBe(true);
    expect(canAddQuote(stateAt(at('Overnight', 2)))).toBe(true);
    const quotePos = doc.resolve(at('At night.', 9)).after(3);
    const onQuote = EditorState.create({ doc, selection: NodeSelection.create(doc, quotePos) });
    expect(onQuote.selection.$from.parent.type.name).toBe('question');
    expect(canAddQuote(onQuote)).toBe(true);
  });

  it('is false elsewhere, at 3 quotes, and while a line for one is open', () => {
    expect(canAddQuote(stateAt(at('Synopsis', 2)))).toBe(false);
    expect(canAddQuote(stateAt(at('Overview', 2)))).toBe(false);
    expect(canAddQuote(stateAt(at('Anna', 2)))).toBe(false);
    expect(canAddQuote(stateAt(at('Her son', 2)))).toBe(false);
    let state = stateAt(at('At night', 2));
    addQuoteDraft(state, (tr) => (state = state.apply(tr)));
    expect(state.selection.$head.parent.type.name).toBe('quoteDraft');
    expect(canAddQuote(state)).toBe(false);
    expect(addQuoteDraft(state)).toBe(false);
  });
});

describe('QuoteDrafts', () => {
  let editor: Editor | undefined;
  afterEach(() => {
    editor?.destroy();
    editor = undefined;
    document.body.replaceChildren();
  });

  function open(findQuote: FindQuote = () => null, withKeys = false) {
    editor = new Editor({
      element: document.body.appendChild(document.createElement('div')),
      extensions: [
        ...summaryNodes,
        UndoRedo,
        AcrossFields,
        QuoteDrafts.configure({ findQuote }),
        ...(withKeys ? [SummaryKeys] : []),
      ],
      content: summaryToDoc(SUMMARY),
    });
    return editor;
  }

  const caretAt = (text: string, offset = 0) => {
    const { view } = editor!;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(view.state.doc, at(text, offset, view.state.doc)),
      ),
    );
  };

  /** The first question, as ProseMirror writes it. */
  const question = () => editor!.state.doc.child(3).child(0).toString();
  const quotes = () => {
    const found: unknown[] = [];
    editor!.state.doc
      .child(3)
      .child(0)
      .forEach((n) => {
        if (n.type.name === 'quote') found.push(n.attrs.entry);
      });
    return found;
  };

  function addAndType(words: string): void {
    caretAt('At night', 2);
    const { view } = editor!;
    addQuoteDraft(view.state, view.dispatch);
    if (words) view.dispatch(view.state.tr.insertText(words));
  }

  it("makes the line its quote when the caret leaves it, in the transcript's words when found", () => {
    const findQuote = vi.fn<FindQuote>(() => ({ turnId: 't9', text: 'put them by the bed' }));
    open(findQuote);
    addAndType('  put them  BY the bed ');
    expect(question()).toContain('quoteDraft("  put them  BY the bed ")');
    caretAt('Overnight');
    expect(findQuote).toHaveBeenCalledWith('put them  BY the bed');
    expect(question()).not.toContain('quoteDraft');
    expect(quotes()).toEqual([quote('by the bed'), { turnId: 't9', text: 'put them by the bed' }]);
  });

  it("keeps words the transcript doesn't have, with no turn", () => {
    open();
    addAndType('Never said');
    caretAt('Overnight');
    expect(quotes().at(-1)).toEqual({ turnId: '', text: 'Never said' });
  });

  it('takes an empty line away, and neither is a step to undo', () => {
    open();
    const before = undoDepth(editor!.state);
    addAndType('');
    caretAt('Overnight');
    expect(question()).not.toContain('quoteDraft');
    expect(undoDepth(editor!.state)).toBe(before);
    expect(editor!.can().undo()).toBe(false);
  });

  it('gives the line back with its words on one undo, and leaves it there until the focus goes', () => {
    open();
    addAndType('Never said');
    caretAt('Overnight');
    expect(quotes()).toHaveLength(2);
    editor!.commands.undo();
    expect(quotes()).toHaveLength(1);
    expect(question()).toContain('quoteDraft("Never said")');
    // Undo again takes the words away, not the quote back.
    editor!.commands.redo();
    expect(quotes()).toHaveLength(2);
    editor!.commands.undo();
    caretAt('Synopsis');
    expect(question()).toContain('quoteDraft("Never said")');

    // Done, Escape or Tab: the document loses focus, and the line is its quote.
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    editor!.view.dom.dispatchEvent(new FocusEvent('blur'));
    expect(question()).not.toContain('quoteDraft');
    expect(quotes().at(-1)).toEqual({ turnId: '', text: 'Never said' });
  });

  it('keeps the line while the window is away: the words may be being copied', () => {
    open();
    addAndType('Never');
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    editor!.view.dom.dispatchEvent(new FocusEvent('blur'));
    expect(question()).toContain('quoteDraft("Never")');
  });

  it('goes with a selection that covers it and more, as the guard clears it', () => {
    open();
    addAndType('Never');
    const { view } = editor!;
    const { doc: now } = view.state;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(now, at('night', 0, now), at('Never', 5, now)),
      ),
    );
    view.someProp('handleKeyDown', (f) =>
      f(view, new KeyboardEvent('keydown', { key: 'Backspace' })),
    );
    expect(question()).toBe('question(finding(paragraph("At ")))');
  });
  /** The second question's last quote, selected, as the arrow keys leave it. */
  function selectLastQuote(): void {
    const { view } = editor!;
    const { doc: now } = view.state;
    const question = now.child(3).child(1);
    const afterFinding = now.resolve(at('Her son.', 0, now)).after(3);
    const last = afterFinding + question.child(1).nodeSize + question.child(2).nodeSize;
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(now, last)));
    expect((view.state.selection as NodeSelection).node.attrs.entry).toEqual(quote('three'));
  }

  /** A key pressed in the document. */
  function press(key: string, shiftKey = false): void {
    const { view } = editor!;
    view.someProp('handleKeyDown', (f) => f(view, new KeyboardEvent('keydown', { key, shiftKey })));
  }

  const secondQuestion = () => editor!.state.doc.child(3).child(1).toString();
  const THREE_QUOTES = 'question(finding(paragraph("Her son.")), quote, quote, quote)';

  /** Typed text, as ProseMirror puts it in when no key or extension takes it. */
  function type(text: string): void {
    const { view } = editor!;
    const { from, to } = view.state.selection;
    const insert = () => view.state.tr.insertText(text);
    if (!view.someProp('handleTextInput', (f) => f(view, from, to, text, insert))) {
      view.dispatch(insert());
    }
  }

  it('opens no line by itself for text or Return on a selected quote, at 3 quotes or in its place', () => {
    open();
    selectLastQuote();
    press('Enter');
    expect(secondQuestion()).toBe(THREE_QUOTES);
    type('x');
    expect(secondQuestion()).toBe(THREE_QUOTES);
  });

  it('goes on with Return from a selected quote, and types nothing over it', () => {
    open(() => null, true);
    selectLastQuote();
    type('x');
    expect(secondQuestion()).toBe(THREE_QUOTES);
    expect(editor!.state.selection).toBeInstanceOf(NodeSelection);
    for (const shiftKey of [false, true]) {
      selectLastQuote();
      press('Enter', shiftKey);
      expect(secondQuestion()).toBe(THREE_QUOTES);
      expect(editor!.state.selection.$head.parent.textContent).toBe('Charging');
    }
  });
});
