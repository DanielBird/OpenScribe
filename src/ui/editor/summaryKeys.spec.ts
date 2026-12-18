import { getSchema } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { EditorState, NodeSelection, TextSelection, type Command } from '@tiptap/pm/state';
import { describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '../../domain/summary';
import { fieldAt } from './fields';
import { summaryToDoc } from './summaryDoc';
import { hintAt } from './summaryHints';
import {
  arrowAcross,
  backspaceAtStart,
  enterInLine,
  enterOnQuote,
  removeSelectedQuote,
  tabInList,
  type Direction,
} from './summaryKeys';
import { summaryNodes } from './summarySchema';

const schema = getSchema(summaryNodes);

const SUMMARY: SessionSummary = {
  title: 'P07',
  synopsis: 'Synopsis.',
  overview: '## Routine\n\nFirst:\n- by bed\n  - nested\n- in hall',
  respondents: [
    { speakerId: 'A', label: 'Anna', attributes: [{ field: 'Age', value: '67', turnIds: [] }] },
    { speakerId: 'B', label: 'Ben', attributes: [] },
  ],
  researchQuestions: [
    {
      question: 'How?',
      finding: 'At night.',
      turnIds: [],
      quotes: [{ turnId: 't1', text: 'by the bed' }],
    },
    { question: 'Who?', finding: 'Her son.', turnIds: [], quotes: [] },
  ],
  themes: [
    { name: 'Charging', description: 'Overnight.', turnIds: [], isNew: false, quotes: [] },
    { name: '', description: '', turnIds: [], isNew: true, quotes: [] },
  ],
};

const doc = schema.nodeFromJSON(summaryToDoc(SUMMARY));

/** Where `text` starts, plus `offset`. */
function at(text: string, offset = 0, node = doc): number {
  let found = -1;
  node.descendants((child, pos) => {
    const i = found < 0 && child.isText ? child.text!.indexOf(text) : -1;
    if (i >= 0) found = pos + i + offset;
  });
  if (found < 0) throw new Error(`No "${text}"`);
  return found;
}

/** The first place for a caret in the `nth` field of a kind. */
function fieldStart(name: string, nth = 0, node = doc): number {
  const starts: number[] = [];
  node.descendants((child, pos) => {
    if (child.type.name !== name) return;
    let start = pos + 1;
    for (let n = child; !n.inlineContent; n = n.firstChild!) start++;
    starts.push(start);
  });
  return starts[nth]!;
}

const stateAt = (pos: number, node = doc) =>
  EditorState.create({ doc: node, selection: TextSelection.create(node, pos) });

function run(command: Command, state: EditorState): EditorState | null {
  let next: EditorState | null = null;
  const handled = command(state, (tr) => (next = state.apply(tr)));
  return handled ? (next ?? state) : null;
}

/** Where the caret is: its field and the text before it there, or the node selected. */
function where(state: EditorState): string {
  const { selection } = state;
  if (selection instanceof NodeSelection) return `[${selection.node.type.name}]`;
  const field = fieldAt(selection.$head)!;
  const before = state.doc.textBetween(field.pos + 1, selection.head, '|');
  return `${field.node.type.name}: ${before}`;
}

describe('enterInLine', () => {
  it('goes on to the next field from a one-line one', () => {
    expect(where(run(enterInLine, stateAt(at('Anna', 2)))!)).toBe('field: ');
    expect(where(run(enterInLine, stateAt(at('Charging', 3)))!)).toBe('themeDescription: ');
    expect(where(run(enterInLine, stateAt(at('Age', 3)))!)).toBe('value: ');
  });

  it('adds a row at the end of a detail, and a first one at the end of a name without any', () => {
    const row = run(enterInLine, stateAt(at('67', 2)))!;
    expect(row.doc.nodeAt(fieldStart('respondentName') - 1)!.textContent).toBe('Anna');
    expect(row.doc.child(2).child(0).toString()).toBe(
      'respondent(respondentName("Anna"), attribute(field("Age"), value("67")), attribute(field, value))',
    );
    expect(where(row)).toBe('field: ');
    const first = run(enterInLine, stateAt(at('Ben', 3)))!;
    expect(first.doc.child(2).child(1).toString()).toBe(
      'respondent(respondentName("Ben"), attribute(field, value))',
    );
    expect(where(first)).toBe('field: ');
    // Not from the middle of a value, or from a name that has details.
    expect(
      run(enterInLine, stateAt(at('67', 1)))!
        .doc.child(2)
        .eq(doc.child(2)),
    ).toBe(true);
    expect(run(enterInLine, stateAt(at('Anna', 4)))!.doc.eq(doc)).toBe(true);
  });

  it('goes from a theme’s name to its description, and leaves texts with paragraphs to Tiptap', () => {
    const last = run(enterInLine, stateAt(fieldStart('themeName', 1)))!;
    expect(where(last)).toBe('themeDescription: ');
    expect(run(enterInLine, stateAt(at('Synopsis', 3)))).toBeNull();
  });
});

describe('enterOnQuote', () => {
  it('goes on from a selected quote to the next text, and changes nothing', () => {
    const selection = NodeSelection.create(doc, doc.resolve(at('At night.')).after(3));
    const next = run(enterOnQuote, EditorState.create({ doc, selection }))!;
    expect(next.doc.eq(doc)).toBe(true);
    expect(where(next)).toBe('finding: ');
    expect(run(enterOnQuote, stateAt(at('At night.', 3)))).toBeNull();
  });
});

describe('backspaceAtStart', () => {
  it('goes to the end of the field above, and joins nothing', () => {
    const next = run(backspaceAtStart, stateAt(fieldStart('themeDescription')))!;
    expect(next.doc.eq(doc)).toBe(true);
    expect(where(next)).toBe('themeName: Charging');
    expect(where(run(backspaceAtStart, stateAt(fieldStart('field')))!)).toBe(
      'respondentName: Anna',
    );
  });

  it('selects a quote just above, then removes it', () => {
    const selected = run(backspaceAtStart, stateAt(fieldStart('finding', 1)))!;
    expect(where(selected)).toBe('[quote]');
    const removed = run(removeSelectedQuote, selected)!;
    expect(removed.doc.child(3).child(0).childCount).toBe(1);
    expect(where(removed)).toBe('finding: At night.');
  });

  it('removes an empty theme or detail row', () => {
    const theme = run(backspaceAtStart, stateAt(fieldStart('themeName', 1)))!;
    expect(theme.doc.child(4).childCount).toBe(1);
    expect(where(theme)).toBe('themeDescription: Overnight.');
    const added = run(enterInLine, stateAt(at('Ben', 3)))!;
    const row = run(backspaceAtStart, stateAt(added.selection.head, added.doc))!;
    expect(row.doc.eq(doc)).toBe(true);
    expect(where(row)).toBe('respondentName: Ben');
  });

  it('makes a heading or list item at a field’s start a paragraph first', () => {
    const heading = run(backspaceAtStart, stateAt(fieldStart('overview')))!;
    expect(heading.doc.child(1).child(0).type.name).toBe('paragraph');
    expect(where(heading)).toBe('overview: ');
    expect(where(run(backspaceAtStart, heading)!)).toBe('synopsis: Synopsis.');
    const list = schema.nodeFromJSON(summaryToDoc({ ...SUMMARY, synopsis: '- one\n- two' }));
    const lifted = run(backspaceAtStart, stateAt(at('one', 0, list), list))!;
    expect(lifted.doc.child(0).toString()).toBe(
      'synopsis(paragraph("one"), bulletList(listItem(paragraph("two"))))',
    );
  });

  it('does nothing at the very start, and leaves the middle of a field alone', () => {
    const start = stateAt(fieldStart('synopsis'));
    expect(run(backspaceAtStart, start)!.doc.eq(doc)).toBe(true);
    expect(run(backspaceAtStart, stateAt(at('Synopsis', 1)))).toBeNull();
  });
});

describe('arrowAcross', () => {
  const arrow = (dir: Direction, edge = true, leave = vi.fn()) =>
    arrowAcross(dir, () => edge, leave);

  it('crosses to the end of the field above or the start of the one below, on its first or last line', () => {
    expect(where(run(arrow('up'), stateAt(at('Charging', 3)))!)).toBe('finding: Her son.');
    expect(where(run(arrow('down'), stateAt(at('Synopsis', 3)))!)).toBe('overview: ');
    expect(where(run(arrow('down'), stateAt(at('67', 1)))!)).toBe('respondentName: ');
    // Not from a line inside the field, or away from the line's edge.
    expect(run(arrow('up'), stateAt(at('in hall')))).toBeNull();
    expect(run(arrow('up', false), stateAt(at('Charging')))).toBeNull();
  });

  it('stops on a quote, and goes on from it', () => {
    const quote = run(arrow('down'), stateAt(at('At night.', 3)))!;
    expect(where(quote)).toBe('[quote]');
    expect(where(run(arrow('down'), quote)!)).toBe('finding: ');
    expect(where(run(arrow('up'), quote)!)).toBe('finding: At night.');
    expect(where(run(arrow('right'), stateAt(at('At night.', 9)))!)).toBe('[quote]');
  });

  it('crosses with Left and Right only at the very start or end', () => {
    expect(where(run(arrow('left'), stateAt(fieldStart('overview')))!)).toBe('synopsis: Synopsis.');
    expect(run(arrow('left'), stateAt(at('Synopsis', 1)))).toBeNull();
    expect(where(run(arrow('right'), stateAt(at('Synopsis.', 9)))!)).toBe('overview: ');
  });

  it('leaves the document at its start, for the title', () => {
    const leave = vi.fn();
    expect(run(arrow('up', true, leave), stateAt(fieldStart('synopsis')))).not.toBeNull();
    expect(leave).toHaveBeenCalledOnce();
    expect(run(arrow('down'), stateAt(fieldStart('themeDescription', 1)))).toBeNull();
  });
});

describe('tabInList', () => {
  it('moves an item in and out, and keeps Tab in a list even when it can’t', () => {
    const moved = run(tabInList(false), stateAt(at('in hall')))!;
    expect(moved.doc.child(1).toString()).toContain(
      'listItem(paragraph("by bed"), bulletList(listItem(paragraph("nested")), listItem(paragraph("in hall"))))',
    );
    expect(run(tabInList(false), stateAt(at('by bed')))!.doc.eq(doc)).toBe(true);
    expect(
      run(tabInList(true), stateAt(at('nested')))!
        .doc.child(1)
        .toString(),
    ).toContain('listItem(paragraph("nested"))');
    expect(run(tabInList(false), stateAt(at('Synopsis')))).toBeNull();
  });
});

describe('hintAt', () => {
  const hints = (node: ProseMirrorNode) => {
    const found: string[] = [];
    node.descendants((child, pos) => {
      if (child.isTextblock && child.content.size === 0) {
        found.push(`${child.type.name}:${hintAt(child, node.resolve(pos))}`);
      }
    });
    return found;
  };

  it('names an empty field, and not each empty line of a text', () => {
    const empty = schema.nodeFromJSON(
      summaryToDoc({
        ...SUMMARY,
        synopsis: '',
        overview: '',
        researchQuestions: [{ ...SUMMARY.researchQuestions[0]!, finding: '', quotes: [] }],
      }),
    );
    expect(hints(empty)).toContain('paragraph:Synopsis');
    expect(hints(empty)).toContain('paragraph:Not discussed in this session.');
    expect(hints(empty)).toContain('themeName:Theme');
    expect(hints(empty)).toContain('paragraph:Description');
    // The overview's heading says it already.
    expect(hints(empty).filter((h) => h === 'paragraph:')).toHaveLength(1);
  });
});
