import { getSchema } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Transform } from '@tiptap/pm/transform';
import { describe, expect, it } from 'vitest';
import { toSessionText } from '../../domain/corpus/sessionText';
import { NOT_DISCUSSED, type SessionSummary } from '../../domain/summary';
import { makeSummaryReply } from '../../testing/summary';
import { makeLargeDoc } from '../../testing/transcriptDoc';
import { docToSummary, summaryToDoc } from './summaryDoc';
import { summaryNodes } from './summarySchema';

const schema = getSchema(summaryNodes);
const known = (name: string) => ['cost', 'charging'].includes(name.toLowerCase());

/** The document as the editor loads it, checked against the schema. */
function load(summary: SessionSummary): ProseMirrorNode {
  const doc = schema.nodeFromJSON(summaryToDoc(summary));
  doc.check();
  return doc;
}

/** The `nth` node of a type, and where its content starts. */
function find(doc: ProseMirrorNode, type: string, nth = 0): { node: ProseMirrorNode; at: number } {
  const found: { node: ProseMirrorNode; at: number }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === type) found.push({ node, at: pos + 1 });
  });
  const hit = found[nth];
  if (!hit) throw new Error(`No ${type} ${nth}`);
  return hit;
}

/** The document with a field's first line replaced (`''` empties it). */
function retype(doc: ProseMirrorNode, field: string, nth: number, text: string): ProseMirrorNode {
  const { node, at } = find(doc, field, nth);
  const start = node.inlineContent ? at : at + 1;
  const line = node.inlineContent ? node : node.child(0);
  const tr = new Transform(doc);
  if (text) tr.replaceWith(start, start + line.content.size, schema.text(text));
  else tr.delete(start, start + line.content.size);
  tr.doc.check();
  return tr.doc;
}

/** The document without its `nth` node of a type. */
function without(doc: ProseMirrorNode, type: string, nth: number): ProseMirrorNode {
  const { node, at } = find(doc, type, nth);
  return new Transform(doc).delete(at - 1, at - 1 + node.nodeSize).doc;
}

/** A summary with every kind of text, and fields this build doesn't know (D38). */
function makeSummary(): SessionSummary {
  const summary = {
    title: 'P07 – home visit',
    synopsis: ' Anna charges at night. ',
    overview:
      '## Routine\n\nFirst: - by the *bed* - in the _hall_\n\n\nThen **bold  \nand** ***both***\nwrapped.\n3) One\n   * nested\n4) Two',
    futureTop: { kept: true },
    respondents: [
      {
        speakerId: 'A',
        label: 'Anna\nB.',
        futureRespondent: 1,
        attributes: [
          { field: 'Age', value: ' 67', turnIds: ['t1'], futureAttribute: 2 },
          { field: '', value: '', turnIds: [] },
        ],
      },
      { speakerId: null, label: '', attributes: [] },
    ],
    researchQuestions: [
      {
        question: 'How do people charge?',
        finding: 'By the bed.',
        turnIds: ['t2'],
        futureQuestion: 3,
        quotes: [
          { turnId: 't2', text: 'by the bed', futureQuote: 4 },
          { turnId: 't3', text: 'every night' },
        ],
      },
      { question: 'Who helps?', finding: NOT_DISCUSSED, turnIds: [], quotes: [] },
      { question: 'What does it cost?', finding: '', turnIds: [], quotes: [] },
    ],
    themes: [
      {
        name: 'Charging',
        description: 'At night.\n- a\n-\n  - b',
        turnIds: ['t2'],
        isNew: true,
        futureTheme: 5,
        quotes: [{ turnId: 't2', text: 'by the bed' }],
      },
      { name: 'Cost', description: '', turnIds: ['t3'], isNew: false, quotes: [] },
    ],
  };
  return summary;
}

const EMPTY: SessionSummary = {
  title: '',
  synopsis: '',
  overview: '',
  respondents: [],
  researchQuestions: [],
  themes: [],
};

describe('summaryToDoc, then docToSummary', () => {
  it.each([
    ['every kind of text', makeSummary()],
    ['nothing', EMPTY],
    ['a model’s reply', makeSummaryReply(toSessionText(makeLargeDoc(8)))],
  ])('gives the same object for %s', (_, summary) => {
    const before = structuredClone(summary);
    const doc = load(summary);
    expect(docToSummary(doc, doc, summary, known)).toBe(summary);
    expect(summary).toEqual(before);
  });

  it('shows paragraphs, headings, lists, marks and line breaks', () => {
    const { node } = find(load(makeSummary()), 'overview');
    expect(node.toString()).toBe(
      'overview(heading("Routine"), paragraph("First:"), ' +
        'bulletList(listItem(paragraph("by the ", italic("bed"))), listItem(paragraph("in the ", italic("hall")))), ' +
        'paragraph("Then ", bold("bold"), bold(hardBreak), bold("and"), " ", bold(italic("both")), " wrapped."), ' +
        'orderedList(listItem(paragraph("One"), bulletList(listItem(paragraph("nested")))), listItem(paragraph("Two"))))',
    );
    expect(node.child(0).attrs.level).toBe(2);
  });

  it('shows a finding that says nothing as empty, and a one-line text on one line', () => {
    const doc = load(makeSummary());
    expect(find(doc, 'finding', 1).node.textContent).toBe('');
    expect(find(doc, 'respondentName').node.textContent).toBe('Anna B.');
  });
});

describe('docToSummary', () => {
  const loaded = load(makeSummary());
  const original = loaded.attrs.entry as SessionSummary;
  const save = (doc: ProseMirrorNode, current = original) =>
    docToSummary(doc, loaded, current, known);

  it.each([
    ['synopsis', 0, (s: SessionSummary) => ({ ...s, synopsis: 'New' })],
    [
      'respondentName',
      1,
      (s: SessionSummary) => ({
        ...s,
        respondents: [s.respondents[0], { ...s.respondents[1], label: 'New' }],
      }),
    ],
    [
      'finding',
      0,
      (s: SessionSummary) => ({
        ...s,
        researchQuestions: [
          { ...s.researchQuestions[0], finding: 'New' },
          ...s.researchQuestions.slice(1),
        ],
      }),
    ],
    [
      'themeDescription',
      1,
      (s: SessionSummary) => ({
        ...s,
        themes: [s.themes[0], { ...s.themes[1], description: 'New' }],
      }),
    ],
  ])('changes only the %s that was typed in, and keeps unknown fields', (field, nth, change) => {
    const next = save(retype(loaded, field, nth, 'New'));
    expect(next).toEqual(change(makeSummary()));
    // What wasn't typed in is the same object, so nothing else is shown or saved anew.
    const kept = [...original.respondents, ...original.researchQuestions, ...original.themes];
    const now = [...next.respondents, ...next.researchQuestions, ...next.themes];
    expect(now.filter((entry) => !(kept as unknown[]).includes(entry))).toHaveLength(
      field === 'synopsis' ? 0 : 1,
    );
  });

  it('changes a detail’s field and value', () => {
    const next = save(retype(retype(loaded, 'field', 0, 'Years'), 'value', 0, '68'));
    expect(next.respondents[0]).toEqual({
      ...original.respondents[0],
      attributes: [
        { field: 'Years', value: '68', turnIds: ['t1'], futureAttribute: 2 },
        original.respondents[0]!.attributes[1],
      ],
    });
    expect(next.respondents[0]!.attributes[1]).toBe(original.respondents[0]!.attributes[1]);
  });

  it('writes a changed text in the format richText reads', () => {
    const next = save(retype(loaded, 'overview', 0, 'Habits'));
    expect(next.overview).toBe(
      [
        '## Habits',
        '',
        'First:',
        '- by the *bed*',
        '- in the *hall*',
        '',
        'Then **bold  ',
        'and** ***both*** wrapped.',
        '3. One',
        '  - nested',
        '4. Two',
      ].join('\n'),
    );
  });

  it('is the same object again after a change is undone, or when only an empty paragraph was added', () => {
    const changed = retype(loaded, 'finding', 0, 'New');
    const next = save(changed);
    expect(save(retype(changed, 'finding', 0, 'By the bed.'), next)).toBe(original);
    // A change that is already in the summary.
    expect(save(retype(loaded, 'finding', 0, 'New'), next)).toBe(next);
    const { node, at } = find(loaded, 'overview');
    const added = new Transform(loaded).insert(
      at + node.content.size,
      schema.nodes.paragraph!.create(),
    ).doc;
    expect(save(added)).toBe(original);
  });

  it('takes the title, and fields it doesn’t show, from the summary as it is now', () => {
    const current = { ...original, title: 'Renamed' };
    expect(save(loaded, current)).toBe(current);
    expect(save(retype(loaded, 'synopsis', 0, 'New'), current)).toEqual({
      ...makeSummary(),
      title: 'Renamed',
      synopsis: 'New',
    });
  });

  it('saves an emptied finding as not discussed, and keeps one that was empty', () => {
    const next = save(retype(loaded, 'finding', 0, ''));
    expect(next.researchQuestions.map((q) => q.finding)).toEqual([
      NOT_DISCUSSED,
      NOT_DISCUSSED,
      '',
    ]);
    const answered = save(retype(loaded, 'finding', 1, 'Her son.'));
    expect(answered.researchQuestions[1]!.finding).toBe('Her son.');
  });

  it('trims a one-line text that was changed', () => {
    expect(save(retype(loaded, 'value', 0, ' 68 ')).respondents[0]!.attributes[0]!.value).toBe(
      '68',
    );
  });

  describe('themes', () => {
    it('marks a renamed theme new unless another session uses the name, and not after renaming it back', () => {
      const renamed = retype(loaded, 'themeName', 1, 'Price');
      expect(save(renamed).themes[1]).toEqual({
        ...original.themes[1],
        name: 'Price',
        isNew: true,
      });
      expect(save(retype(loaded, 'themeName', 0, 'cost')).themes[0]!.isNew).toBe(false);
      // It was marked new although the name is known now: that isn't changed by typing the same name.
      expect(save(retype(retype(loaded, 'themeName', 0, 'x'), 'themeName', 0, 'Charging'))).toBe(
        original,
      );
    });

    it('gives a theme with a description and no name the name it had', () => {
      expect(save(retype(loaded, 'themeName', 0, ''))).toBe(original);
      // With no description either, it is left for Done to remove.
      expect(save(retype(loaded, 'themeName', 1, '')).themes[1]!.name).toBe('');
    });

    it('removes a theme, and brings it back whole', () => {
      const next = save(without(loaded, 'theme', 0));
      expect(next.themes).toEqual([original.themes[1]]);
      expect(next.themes[0]).toBe(original.themes[1]);
      expect(next.researchQuestions).toBe(original.researchQuestions);
      expect(save(loaded, next)).toBe(original);
    });

    it('adds a theme and a detail with no entry yet', () => {
      const { node, at } = find(loaded, 'themes');
      const theme = schema.nodes.theme!.createAndFill()!;
      const added = new Transform(loaded).insert(at + node.content.size, theme).doc;
      expect(save(added).themes[2]).toEqual({
        name: '',
        description: '',
        turnIds: [],
        isNew: true,
        quotes: [],
      });
      expect(save(retype(added, 'themeName', 2, 'Cost')).themes[2]).toMatchObject({
        name: 'Cost',
        isNew: false,
      });
      const person = find(loaded, 'respondent', 1);
      const row = new Transform(loaded).insert(
        person.at + person.node.content.size,
        schema.nodes.attribute!.createAndFill()!,
      ).doc;
      expect(save(row).respondents[1]!.attributes).toEqual([{ field: '', value: '', turnIds: [] }]);
    });
  });

  it('removes and adds quotes, and leaves one that is being typed out', () => {
    const next = save(without(loaded, 'quote', 0));
    expect(next.researchQuestions[0]!.quotes).toEqual([{ turnId: 't3', text: 'every night' }]);
    expect(next.themes).toBe(original.themes);

    const question = find(loaded, 'question', 1);
    const end = question.at + question.node.content.size;
    const quote = { turnId: 't9', text: 'my son does it' };
    const added = new Transform(loaded).insert(
      end,
      schema.nodes.quote!.create({ entry: quote }),
    ).doc;
    expect(save(added).researchQuestions[1]!.quotes[0]).toBe(quote);
    const draft = schema.nodes.quoteDraft!.create(null, schema.text('my son'));
    expect(save(new Transform(loaded).insert(end, draft).doc)).toBe(original);
  });
});

describe('the schema', () => {
  it('takes no formatting or line break in a one-line text', () => {
    for (const name of ['respondentName', 'field', 'value', 'themeName', 'quoteDraft']) {
      const type = schema.nodes[name]!;
      expect(type.contentMatch.matchType(schema.nodes.hardBreak!), name).toBeNull();
      expect(type.allowsMarkType(schema.marks.bold!), name).toBe(false);
    }
  });

  it('lets only a quote, and what is inside a text, be selected whole', () => {
    const selectable = Object.values(schema.nodes)
      .filter((type) => !type.isText && type.spec.selectable !== false)
      .map((type) => type.name);
    expect(selectable.sort()).toEqual([
      'bulletList',
      'doc',
      'heading',
      'listItem',
      'orderedList',
      'paragraph',
      'quote',
    ]);
  });

  it('keeps the sections, and has only the formatting a summary uses', () => {
    expect(() => schema.node('doc').check()).toThrow();
    expect(Object.keys(schema.marks)).toEqual(['bold', 'italic']);
    // A section can't be put in a text, and a text is never without a line.
    expect(() => schema.node('overview').check()).toThrow();
    expect(() => schema.node('overview', null, [schema.node('themes')]).check()).toThrow();
  });
});
