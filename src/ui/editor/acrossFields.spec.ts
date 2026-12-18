import { Editor, getSchema, type JSONContent } from '@tiptap/core';
import { UndoRedo } from '@tiptap/extensions';
import { joinBackward, joinForward } from '@tiptap/pm/commands';
import { history, undo } from '@tiptap/pm/history';
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { AllSelection, EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '../../domain/summary';
import { AcrossFields, clearAcrossFields, keepsEntries } from './acrossFields';
import { summaryToDoc } from './summaryDoc';
import { summaryNodes } from './summarySchema';

const schema = getSchema(summaryNodes);

const SUMMARY: SessionSummary = {
  title: 'P07',
  synopsis: 'Synopsis one.\n\nSynopsis two.',
  overview: '## Routine\n\nFirst:\n- by bed\n  - nested\n- in hall\n\nThen **bold** words.',
  respondents: [
    {
      speakerId: 'A',
      label: 'Anna',
      attributes: [
        { field: 'Age', value: '67', turnIds: ['t1'] },
        { field: 'Job', value: '', turnIds: [] },
      ],
    },
    { speakerId: null, label: '', attributes: [] },
  ],
  researchQuestions: [
    {
      question: 'How do people charge?',
      finding: 'At night.\n- slowly\n- indoors',
      turnIds: ['t2'],
      quotes: [
        { turnId: 't2', text: 'by the bed' },
        { turnId: 't3', text: 'every night' },
      ],
    },
    { question: 'Who helps?', finding: '', turnIds: [], quotes: [] },
  ],
  themes: [
    {
      name: 'Charging',
      description: 'Overnight.',
      turnIds: ['t2'],
      isNew: true,
      quotes: [{ turnId: 't2', text: 'by the bed' }],
    },
    { name: 'Cost', description: '', turnIds: [], isNew: false, quotes: [] },
    { name: 'Help', description: '1. Son\n2. Shop', turnIds: [], isNew: false, quotes: [] },
  ],
};

/** The summary's document, with a quote being typed out under the second question. */
function makeContent(): JSONContent {
  const content = summaryToDoc(SUMMARY);
  const questions = content.content?.find(({ type }) => type === 'questions');
  questions?.content?.[1]?.content?.push({
    type: 'quoteDraft',
    content: [{ type: 'text', text: 'my son' }],
  });
  return content;
}

const doc = schema.nodeFromJSON(makeContent());
doc.check();
const base = EditorState.create({ doc, plugins: [history()] });

interface Field {
  name: string;
  /** The first and the last place for a caret. */
  start: number;
  end: number;
}

function fieldsOf(node: ProseMirrorNode): Field[] {
  const fields: Field[] = [];
  node.descendants((child, pos) => {
    if (!child.type.isInGroup('field')) return;
    const carets: number[] = [];
    for (let at = pos + 1; at < pos + child.nodeSize; at++) {
      if (node.resolve(at).parent.inlineContent) carets.push(at);
    }
    fields.push({ name: child.type.name, start: carets[0]!, end: carets.at(-1)! });
  });
  return fields;
}

const fields = fieldsOf(doc);

/** The `nth` field of a kind. */
function field(name: string, nth = 0, of = fields): Field {
  const found = of.filter((f) => f.name === name)[nth];
  if (!found) throw new Error(`No ${name} ${nth}`);
  return found;
}

/** Where `text` starts. */
function at(text: string, node = doc): number {
  let found = -1;
  node.descendants((child, pos) => {
    const i = found < 0 && child.isText ? child.text!.indexOf(text) : -1;
    if (i >= 0) found = pos + i;
  });
  if (found < 0) throw new Error(`No "${text}"`);
  return found;
}

const textBetween = (node: ProseMirrorNode, from = 0, to = node.content.size) =>
  node.textBetween(from, to);

const select = (anchor: number, head: number) =>
  base.apply(base.tr.setSelection(TextSelection.create(doc, anchor, head)));

/** The document after the guard has cleared a selection. */
function cleared(from: number, to: number, keepStart = false): ProseMirrorNode {
  const { tr } = select(from, to);
  expect(clearAcrossFields(tr, keepStart)).toBe(true);
  tr.doc.check();
  return tr.doc;
}

const section = (node: ProseMirrorNode, name: string) =>
  node.children.find((child) => child.type.name === name)!;

function undone(state: EditorState): EditorState {
  let next = state;
  undo(state, (tr) => (next = state.apply(tr)));
  return next;
}

describe('clearAcrossFields', () => {
  // Each end at the start, in the middle and at the end of its field's text, either way round.
  const ends = ({ start, end }: Field) => {
    const middle = TextSelection.near(doc.resolve(Math.floor((start + end) / 2))).from;
    return [...new Set([start, middle, end])];
  };
  const pairs = fields.flatMap((a, i) =>
    fields.slice(i + 1).map((b, j) => ({
      name: `${a.name} ${i} to ${b.name} ${i + 1 + j}`,
      ranges: ends(a).flatMap((from) => ends(b).map((to): [number, number] => [from, to])),
    })),
  );

  it.each(pairs)('clears from $name, and loses nothing else', ({ ranges }) => {
    for (const [from, to] of ranges) {
      for (const [anchor, head] of [
        [from, to],
        [to, from],
      ] as const) {
        for (const typed of ['', 'X']) {
          const where = `${anchor}–${head} "${typed}"`;
          const state = select(anchor, head);
          const { tr } = state;
          expect(clearAcrossFields(tr, typed !== ''), where).toBe(true);
          if (typed) tr.insertText(typed);
          expect(() => tr.doc.check(), where).not.toThrow();
          expect(keepsEntries(doc, tr.doc), where).toBe(true);
          expect(textBetween(tr.doc), where).toBe(
            textBetween(doc, 0, from) + typed + textBetween(doc, to),
          );
          expect(tr.selection.empty && tr.selection.$from.parent.inlineContent, where).toBe(true);
          expect(undone(state.apply(tr)).doc.eq(doc), where).toBe(true);
        }
      }
    }
  });

  it('leaves the caret where the selection started', () => {
    const { tr } = select(at('one.'), at('hall'));
    clearAcrossFields(tr);
    expect(tr.selection.from).toBe(at('one.'));
  });

  it('empties a text that is wholly inside to one paragraph', () => {
    const next = cleared(at('two.'), field('respondentName').start);
    expect(section(next, 'overview').toString()).toBe('overview(paragraph)');
  });

  it.each([
    ['rds.', 'overview(paragraph("rds."))'],
    [
      'bed',
      'overview(bulletList(listItem(paragraph("bed"), bulletList(listItem(paragraph("nested")))), ' +
        'listItem(paragraph("in hall"))), paragraph("Then ", bold("bold"), " words."))',
    ],
    [
      'hall',
      'overview(bulletList(listItem(paragraph("hall"))), paragraph("Then ", bold("bold"), " words."))',
    ],
  ])('keeps what is left from “%s” the kind of block it was', (rest, expected) => {
    expect(section(cleared(at('two.'), at(rest)), 'overview').toString()).toBe(expected);
  });

  it('leaves a field that the selection only reaches the start of as it was', () => {
    const next = cleared(at('two.'), field('overview').start);
    expect(section(next, 'overview').eq(section(doc, 'overview'))).toBe(true);
  });

  it('removes the quotes inside, and no others', () => {
    const next = cleared(at('indoors'), field('finding', 1).start);
    expect(section(next, 'questions').child(0).childCount).toBe(1);
    expect(section(next, 'themes').eq(section(doc, 'themes'))).toBe(true);
  });

  describe('themes and detail rows', () => {
    const names = (node: ProseMirrorNode) =>
      section(node, 'themes').children.map((theme) => theme.child(0).textContent);
    const name = field('themeName');
    const description = field('themeDescription');

    it('removes a theme with its quotes when its name and description are both inside', () => {
      expect(names(cleared(name.start, description.end))).toEqual(['Cost', 'Help']);
      expect(names(cleared(at('my son'), at('Help')))).toEqual(['Help']);
    });

    it('keeps one that is partly inside', () => {
      expect(names(cleared(name.start + 1, description.end))).toEqual(['C', 'Cost', 'Help']);
      expect(names(cleared(name.start, description.end - 1))).toEqual(['', 'Cost', 'Help']);
    });

    it('puts the caret at the end of the field above a removed one', () => {
      const theme = select(name.start, description.end).tr;
      clearAcrossFields(theme);
      expect(theme.selection.from).toBe(field('quoteDraft').end);
      const row = select(field('field').start, field('value').end).tr;
      clearAcrossFields(row);
      expect(row.selection.from).toBe(field('respondentName').end);
    });

    it('keeps the one the selection starts in, emptied, when something takes its place', () => {
      expect(names(cleared(name.start, at('Help') + 1, true))).toEqual(['', 'elp']);
      const row = section(cleared(field('field').start, field('value').end, true), 'respondents');
      expect(row.child(0).toString()).toBe(
        'respondent(respondentName("Anna"), attribute(field, value), attribute(field("Job"), value))',
      );
    });

    it('removes a row, and not the next', () => {
      const next = cleared(field('field').start, field('value').end);
      expect(section(next, 'respondents').child(0).toString()).toBe(
        'respondent(respondentName("Anna"), attribute(field("Job"), value))',
      );
    });
  });

  it('removes a quote being typed out when all of it is inside', () => {
    const { end, start } = field('quoteDraft');
    const question = (node: ProseMirrorNode) => section(node, 'questions').child(1).toString();
    expect(question(cleared(at('indoors'), end))).toBe('question(finding(paragraph))');
    expect(question(cleared(at('indoors'), start + 3))).toBe(
      'question(finding(paragraph), quoteDraft("son"))',
    );
  });

  it('empties everything but the questions and respondents when all is selected', () => {
    const tr = base.tr.setSelection(new AllSelection(doc));
    expect(clearAcrossFields(tr)).toBe(true);
    expect(tr.doc.toString()).toBe(
      'doc(synopsis(paragraph), overview(paragraph), ' +
        'respondents(respondent(respondentName), respondent(respondentName)), ' +
        'questions(question(finding(paragraph)), question(finding(paragraph))), themes)',
    );
    expect(keepsEntries(doc, tr.doc)).toBe(true);
    expect(tr.selection.from).toBe(field('synopsis').start);
  });

  it('does nothing to any other selection', () => {
    let quote = -1;
    doc.descendants((node, pos) => {
      if (quote < 0 && node.type.name === 'quote') quote = pos;
    });
    for (const selection of [
      TextSelection.create(doc, field('overview').start, field('overview').end),
      TextSelection.create(doc, field('value').start),
      NodeSelection.create(doc, quote),
    ]) {
      const tr = base.tr.setSelection(selection);
      expect(clearAcrossFields(tr)).toBe(false);
      expect(tr.docChanged).toBe(false);
    }
  });
});

describe('keepsEntries', () => {
  const withChildren = (name: string, change: (children: ProseMirrorNode[]) => ProseMirrorNode[]) =>
    doc.copy(
      Fragment.from(
        doc.children.map((child) =>
          child.type.name === name ? child.copy(Fragment.from(change([...child.children]))) : child,
        ),
      ),
    );

  it.each(['respondents', 'questions'])('needs the same %s in the same order', (name) => {
    const added = section(doc, name).child(0).type.createAndFill()!;
    expect(
      keepsEntries(
        doc,
        withChildren(name, (all) => all),
      ),
    ).toBe(true);
    expect(
      keepsEntries(
        doc,
        withChildren(name, (all) => all.slice(1)),
      ),
    ).toBe(false);
    expect(
      keepsEntries(
        doc,
        withChildren(name, (all) => all.reverse()),
      ),
    ).toBe(false);
    expect(
      keepsEntries(
        doc,
        withChildren(name, (all) => [...all, all[0]!]),
      ),
    ).toBe(false);
    expect(
      keepsEntries(
        doc,
        withChildren(name, (all) => [...all, added]),
      ),
    ).toBe(false);
  });

  it('doesn’t mind about themes', () => {
    expect(
      keepsEntries(
        doc,
        withChildren('themes', () => []),
      ),
    ).toBe(true);
  });
});

describe('the fields', () => {
  it('are never joined by Backspace at the start of one or Delete at its end', () => {
    for (const { name, start, end } of fields) {
      for (const [command, caret] of [
        [joinBackward, start],
        [joinForward, end],
      ] as const) {
        const state = select(caret, caret);
        let next = state;
        command(state, (tr) => (next = state.apply(tr)));
        expect(keepsEntries(doc, next.doc), name).toBe(true);
        expect(fieldsOf(next.doc).map((f) => f.name)).toEqual(fields.map((f) => f.name));
        expect(textBetween(next.doc)).toBe(textBetween(doc));
      }
    }
  });
});

describe('AcrossFields, in an editor', () => {
  let editor: Editor | undefined;
  afterEach(() => {
    editor?.destroy();
    editor = undefined;
    document.body.replaceChildren();
  });

  /** An editor with “night.…” to “Who helps?”’s draft selected: the first finding's end, its quotes, and “my ”. */
  function open(): { view: EditorView; before: ProseMirrorNode } {
    const element = document.body.appendChild(document.createElement('div'));
    editor = new Editor({
      element,
      extensions: [...summaryNodes, UndoRedo, AcrossFields],
      content: makeContent(),
    });
    const { view } = editor;
    const before = view.state.doc;
    view.dispatch(
      view.state.tr.setSelection(
        TextSelection.create(before, at('night.', before), at('son', before)),
      ),
    );
    return { view, before };
  }

  /** An event with fields that happy-dom's own constructors leave out. */
  function fire(view: EditorView, type: string, props: object = {}): Event {
    const event = new Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries(props)) Object.defineProperty(event, key, { value });
    view.dom.dispatchEvent(event);
    return event;
  }

  const questions = (view: EditorView) => section(view.state.doc, 'questions').toString();
  const left = (typed = '') =>
    `questions(question(finding(paragraph("At ${typed}"))), question(finding(paragraph), quoteDraft("son")))`;

  function expectOneUndo(view: EditorView, before: ProseMirrorNode) {
    expect(editor!.commands.undo()).toBe(true);
    expect(view.state.doc.eq(before)).toBe(true);
  }

  it.each(['Backspace', 'Delete', 'Enter'])('clears on %s, before Tiptap’s own keys', (key) => {
    for (const modifier of ['', 'ctrlKey', 'shiftKey']) {
      const { view, before } = open();
      const event = new KeyboardEvent('keydown', {
        key,
        bubbles: true,
        cancelable: true,
        ...(modifier && { [modifier]: true }),
      });
      view.dom.dispatchEvent(event);
      expect(questions(view)).toBe(left());
      expect(event.defaultPrevented).toBe(true);
      expectOneUndo(view, before);
      editor?.destroy();
    }
  });

  it('types over', () => {
    const { view, before } = open();
    fire(view, 'keypress', { charCode: 'x'.charCodeAt(0) });
    expect(questions(view)).toBe(left('x'));
    expectOneUndo(view, before);
  });

  it('cuts, with the text on the clipboard', () => {
    const { view, before } = open();
    const clipboardData = { clearData: vi.fn(), setData: vi.fn(), getData: () => '' };
    const event = fire(view, 'cut', { clipboardData });
    expect(event.defaultPrevented).toBe(true);
    const data = new Map(clipboardData.setData.mock.calls as [string, string][]);
    expect(data.get('text/plain')).toContain('night.');
    expect(data.get('text/plain')).toContain('my ');
    expect(data.get('text/html')).toContain('slowly');
    expect(questions(view)).toBe(left());
    expectOneUndo(view, before);
  });

  it('pastes over', () => {
    const { view, before } = open();
    view.pasteText('noon');
    expect(questions(view)).toBe(left('noon'));
    expectOneUndo(view, before);
  });

  it('clears when an input method starts, and leaves the rest to ProseMirror', () => {
    const { view, before } = open();
    const event = fire(view, 'compositionstart');
    expect(event.defaultPrevented).toBe(false);
    expect(view.composing).toBe(true);
    expect(questions(view)).toBe(left());
    fire(view, 'compositionend');
    expectOneUndo(view, before);
  });

  it('is undone with what the input method wrote, also when its first field lost nothing', () => {
    const { view, before } = open();
    const end = field('finding', 0, fieldsOf(before)).end;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(before, end, at('son', before))));
    fire(view, 'compositionstart');
    view.dispatch(view.state.tr.insertText('仮名').setMeta('composition', 1));
    expect(questions(view)).toContain('indoors仮名');
    fire(view, 'compositionend');
    expectOneUndo(view, before);
  });

  it.each([
    ['insertText', '🙂', left('🙂')],
    ['insertText', 'a\nb', left('a b')],
    ['deleteContentBackward', null, left()],
  ])('takes over %s (%j) from the browser', (inputType, data, expected) => {
    const { view, before } = open();
    const event = fire(view, 'beforeinput', { inputType, data });
    expect(event.defaultPrevented).toBe(true);
    expect(questions(view)).toBe(expected);
    expectOneUndo(view, before);
  });

  it('doesn’t clear on the browser’s undo, which is the editor’s', () => {
    const { view, before } = open();
    fire(view, 'beforeinput', { inputType: 'historyUndo' });
    expect(view.state.doc.eq(before)).toBe(true);
  });

  it('doesn’t move a selection that is dragged (Task 6)', () => {
    const { view, before } = open();
    const slice = view.state.selection.content();
    const handled = (moved: boolean) =>
      view.someProp('handleDrop', (f) => f(view, new Event('drop') as DragEvent, slice, moved));
    expect(handled(true)).toBe(true);
    expect(handled(false)).toBeFalsy();
    expect(view.state.doc.eq(before)).toBe(true);
  });

  it('does nothing inside one field', () => {
    const { view } = open();
    const from = at('night.', view.state.doc);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, from + 5)));
    const handled = view.someProp('handlePaste', (f) =>
      f(
        view,
        new Event('paste') as ClipboardEvent,
        new Slice(Fragment.from(schema.text('x')), 0, 0),
      ),
    );
    expect(handled).toBeFalsy();
    expect(fire(view, 'beforeinput', { inputType: 'insertText', data: 'x' }).defaultPrevented).toBe(
      false,
    );
  });

  it('refuses to select a field, a question or a theme whole, as Ctrl+click would', () => {
    const { view } = open();
    const { doc } = view.state;
    const kinds: string[] = [];
    doc.descendants((node, pos) => {
      if (node.isText || kinds.includes(node.type.name)) return;
      kinds.push(node.type.name);
      const before = view.state.selection;
      view.dispatch(view.state.tr.setSelection(NodeSelection.create(doc, pos)));
      const selected = view.state.selection !== before;
      expect(selected, node.type.name).toBe(NodeSelection.isSelectable(node));
      view.dispatch(view.state.tr.setSelection(before));
    });
    expect(kinds).toContain('question');
    expect(kinds).toContain('quote');
  });

  it('refuses a change that would lose a question, whatever made it', () => {
    const { view, before } = open();
    view.dispatch(view.state.tr.deleteSelection());
    expect(view.state.doc).toBe(before);
    editor!.commands.deleteSelection();
    expect(view.state.doc).toBe(before);
  });
});
