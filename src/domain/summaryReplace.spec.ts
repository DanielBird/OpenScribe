import { describe, expect, it } from 'vitest';
import { findMatches } from './replace';
import { NOT_DISCUSSED, type SessionSummary } from './summary';
import { replaceInSummary, summaryTexts } from './summaryReplace';

const known = (name: string) => name.toLowerCase() === 'p1 and charging';

/** Anna in every piece of text that can be edited, and in the question and the quotes, which can't. */
function makeSummary(): SessionSummary {
  const quotes = [{ turnId: 't2', text: 'Anna said so' }];
  return {
    title: 'Anna, Hamburg',
    synopsis: 'ANNA met anna. Not Annabel.',
    overview: 'About Anna.\n\nNothing here.\n\nAnna\nand Anna.',
    respondents: [
      {
        speakerId: 'speaker_1',
        label: 'Anna',
        attributes: [{ field: "Anna's age", value: '71, says Anna', turnIds: ['t2'] }],
      },
    ],
    researchQuestions: [
      { question: 'What does Anna do?', finding: 'Anna charges.', turnIds: ['t2'], quotes },
      { question: 'Who helps?', finding: NOT_DISCUSSED, turnIds: [], quotes: [] },
    ],
    themes: [
      { name: 'Anna and charging', description: 'Anna.', turnIds: ['t2'], isNew: true, quotes },
    ],
  };
}

const matchesIn = (s: SessionSummary, find: string) =>
  findMatches(
    summaryTexts(s).map((t) => ({ textId: t.id, text: t.text })),
    find,
  );

describe('summaryTexts', () => {
  it('lists the text Edit can change, in order, with a place that names nobody', () => {
    const texts = summaryTexts(makeSummary());
    expect(texts.map((t) => [t.label, t.detail, t.text])).toEqual([
      ['Title', '', 'Anna, Hamburg'],
      ['Synopsis', '', 'ANNA met anna. Not Annabel.'],
      ['Overview', 'Paragraph 1', 'About Anna.'],
      ['Overview', 'Paragraph 2', 'Nothing here.'],
      ['Overview', 'Paragraph 3', 'Anna and Anna.'],
      ['Respondent 1', '', 'Anna'],
      ['Respondent 1', '', "Anna's age"],
      ['Respondent 1', '', '71, says Anna'],
      ['Research question 1', '', 'Anna charges.'],
      ['Theme 1', '', 'Anna and charging'],
      ['Theme 1', '', 'Anna.'],
    ]);
    expect(new Set(texts.map((t) => t.id)).size).toBe(texts.length);
  });
});

describe('replaceInSummary', () => {
  it('replaces every match, and leaves the questions, the quotes and the turn ids', () => {
    const before = makeSummary();
    const matches = matchesIn(before, 'Anna');
    const { summary, replaced } = replaceInSummary(before, matches, 'P1', 'Anna', known);
    expect(replaced).toBe(matches.length);
    expect(summary).toEqual({
      ...before,
      title: 'P1, Hamburg',
      synopsis: 'P1 met P1. Not Annabel.',
      overview: 'About P1.\n\nNothing here.\n\nP1 and P1.',
      respondents: [
        {
          speakerId: 'speaker_1',
          label: 'P1',
          attributes: [{ field: "P1's age", value: '71, says P1', turnIds: ['t2'] }],
        },
      ],
      researchQuestions: [
        { ...before.researchQuestions[0]!, finding: 'P1 charges.' },
        before.researchQuestions[1]!,
      ],
      // Another session has a theme of this name.
      themes: [{ ...before.themes[0]!, name: 'P1 and charging', description: 'P1.', isNew: false }],
    });
    expect(before).toEqual(makeSummary());
    expect(summary.researchQuestions[1]).toBe(before.researchQuestions[1]);
  });

  it('replaces one match, in a paragraph that had a line break too', () => {
    const before = makeSummary();
    const last = matchesIn(before, 'Anna').filter((m) => m.textId === 'overview-2')[1]!;
    const { summary, replaced } = replaceInSummary(before, [last], 'P1', 'Anna', known);
    expect(replaced).toBe(1);
    expect(summary).toEqual({
      ...before,
      overview: 'About Anna.\n\nNothing here.\n\nAnna and P1.',
    });
  });

  it('keeps the lines of a list (D75)', () => {
    const base = makeSummary();
    const before = {
      ...base,
      overview: 'Who helps:\n- Anna\n- Ben\n\nBye, Anna.',
      themes: [{ ...base.themes[0]!, description: 'Helpers: - Anna - Ben' }],
    };
    const { summary } = replaceInSummary(before, matchesIn(before, 'Anna'), 'P1', 'Anna', known);
    expect(summary.overview).toBe('Who helps:\n- P1\n- Ben\n\nBye, P1.');
    expect(summary.themes[0]?.description).toBe('Helpers:\n- P1\n- Ben');
  });

  it('keeps line breaks (Phase 46)', () => {
    const base = makeSummary();
    const before = {
      ...base,
      overview: 'Anna,  \nthen Ben.\n\n- Anna  \n  and Ben',
      synopsis: 'Ben  \nand Anna.',
    };
    const { summary } = replaceInSummary(before, matchesIn(before, 'Anna'), 'P1', 'Anna', known);
    expect(summary.overview).toBe('P1,  \nthen Ben.\n\n- P1  \n  and Ben');
    expect(summary.synopsis).toBe('Ben  \nand P1.');
  });

  it('skips a match that no longer points at Find, and an unknown text', () => {
    const before = makeSummary();
    const stale = [
      { textId: 'title', start: 1, end: 5 },
      { textId: 'overview-9', start: 0, end: 4 },
    ];
    expect(replaceInSummary(before, stale, 'P1', 'Anna', known)).toEqual({
      summary: before,
      replaced: 0,
    });
  });

  it('counts a match that already reads as the replacement, and returns the same summary', () => {
    const before = makeSummary();
    const title = [{ textId: 'title', start: 0, end: 4 }];
    const { summary, replaced } = replaceInSummary(before, title, 'Anna', 'Anna', known);
    expect(replaced).toBe(1);
    expect(summary).toBe(before);
  });
});
