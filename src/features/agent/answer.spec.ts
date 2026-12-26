import { describe, expect, it } from 'vitest';
import { makeAgentCorpus } from '../../testing/agentCorpus';
import { parseAnswer, type AnswerBlock } from './answer';

const corpus = makeAgentCorpus();
const parse = (text: string, unfinished = false) => parseAnswer(text, corpus, { unfinished });
const text = (t: string) => ({ kind: 'text', text: t });
const paragraph = (t: string) => ({ kind: 'paragraph', inlines: [text(t)] });
/** A quote block with these words, verified or not. */
const quoted = (modelText: string, status = 'verified') =>
  expect.objectContaining({ kind: 'quote', modelText, check: expect.objectContaining({ status }) });
const item = (t: string) => ({ inlines: [text(t)], lists: [] });

describe('parseAnswer', () => {
  it('parses paragraphs, headings and lists', () => {
    const blocks = parse(
      [
        '# Charging at night',
        'Most people charge',
        'by the bed.',
        '',
        '## Who helps',
        '- Partners remind them',
        '* Some use an alarm',
        '  every evening',
        '1. First',
        '2) Second',
        '### Gaps',
        'Not read: P03.',
      ].join('\n'),
    );
    expect(blocks).toEqual([
      { kind: 'heading', level: 1, inlines: [text('Charging at night')] },
      { kind: 'paragraph', inlines: [text('Most people charge by the bed.')] },
      { kind: 'heading', level: 2, inlines: [text('Who helps')] },
      {
        kind: 'list',
        ordered: false,
        start: 1,
        items: [item('Partners remind them'), item('Some use an alarm every evening')],
      },
      { kind: 'list', ordered: true, start: 1, items: [item('First'), item('Second')] },
      { kind: 'heading', level: 3, inlines: [text('Gaps')] },
      { kind: 'paragraph', inlines: [text('Not read: P03.')] },
    ]);
  });

  it.each([
    ['a heading', `# a${' '.repeat(40_000)}x`],
    ['a list on one line', `a: 1. B${' '.repeat(40_000)}x`],
    ['bold that never closes', '**a '.repeat(30_000)],
    ['an indented list on one line', `${' '.repeat(120_000)}a: ${'- B '.repeat(30_000)}`],
  ])('is quick on a hostile text: %s (security audit SEC-2)', (_, hostile) => {
    const start = performance.now();
    parse(`${hostile}\n<quote ref="s1/t4">Every night.</quote>\n${hostile}`);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it('goes on with a numbered list after a quote between its items', () => {
    const blocks = parse('1. Mary\n<quote ref="s1/t4">Every night.</quote>\n2. Anna');
    expect(blocks).toMatchObject([
      { kind: 'list', ordered: true, start: 1, items: [item('Mary')] },
      { kind: 'quote' },
      { kind: 'list', ordered: true, start: 2, items: [item('Anna')] },
    ]);
  });

  it('keeps HTML-like text as text', () => {
    const blocks = parse(
      '<script>alert(1)</script> <b>bold</b> <img src=x onerror=alert(1)>\n<quoted>a</quoted> <blockquote>b</blockquote>',
    );
    expect(blocks).toEqual([
      {
        kind: 'paragraph',
        inlines: [
          text(
            '<script>alert(1)</script> <b>bold</b> <img src=x onerror=alert(1)> <quoted>a</quoted> <blockquote>b</blockquote>',
          ),
        ],
      },
    ]);
  });

  it('verifies a quote against the English text and gives its citation', () => {
    const [quote] = parse('<quote ref="s1/t2">i put them on the CHARGER by the bed</quote>');
    expect(quote).toEqual({
      kind: 'quote',
      ref: 's1/t2',
      sessionId: 'session-1',
      turnId: 't2',
      modelText: 'i put them on the CHARGER by the bed',
      check: { status: 'verified', sourceText: 'I put them on the charger by the bed' },
      citation: {
        text: 'I put them on the charger by the bed',
        speakerLabel: 'Mary',
        start: 61,
        sessionTitle: 'P01 – kitchen interview, Leeds',
        translatedFrom: null,
      },
    });
  });

  it('knows the quoted turn only when the ref names one that exists', () => {
    const [wrongTurn, wrongSession] = parse(
      ['<quote ref="s1/t99">Anything</quote>', '<quote ref="s9/t1">Invented</quote>'].join('\n'),
    );
    expect(wrongTurn).toMatchObject({ sessionId: 'session-1', turnId: null });
    expect(wrongSession).toMatchObject({ sessionId: null, turnId: null });
  });

  it('checks a quote from a translated session against its translation, with omissions', () => {
    const [quote] = parse('<quote ref="s2/t2">In the evening … on the charger.</quote>');
    expect(quote).toMatchObject({
      check: { status: 'verified', sourceText: 'In the evening … on the charger.' },
      citation: {
        speakerLabel: 'Anna',
        translatedFrom: 'deu',
        sessionTitle: 'P02 – home visit, Hamburg',
      },
    });
  });

  it.each([
    [
      'changed words',
      '<quote ref="s1/t2">I put them on the charger next to the bed</quote>',
      'session-1',
    ],
    ['an unknown session', '<quote ref="s9/t2">by the bed</quote>', null],
    ['an unknown turn', '<quote ref="s1/t99">by the bed</quote>', 'session-1'],
    ['a malformed ref', '<quote ref="P01 t2">by the bed</quote>', null],
    ['an untranslated session', '<quote ref="s3/t2">La nuit</quote>', 'session-3'],
  ])('marks a quote with %s as not found, without a citation', (_, input, sessionId) => {
    expect(parse(input)).toEqual([
      expect.objectContaining({
        kind: 'quote',
        sessionId,
        check: { status: 'not_found' },
        citation: null,
      }),
    ]);
  });

  it('splits a paragraph around a quote tag', () => {
    const blocks = parse(
      'Mary says <quote ref="s1/t4">Every night.</quote> and her husband helps.',
    );
    expect(blocks.map((b) => b.kind)).toEqual(['paragraph', 'quote', 'paragraph']);
    expect(blocks[0]).toEqual({ kind: 'paragraph', inlines: [text('Mary says')] });
    expect(blocks[2]).toEqual({ kind: 'paragraph', inlines: [text('and her husband helps.')] });
  });

  it('holds back an unfinished quote tag while streaming', () => {
    const kinds = (blocks: AnswerBlock[]) => blocks.map((b) => b.kind);
    expect(parse('People charge at night.\n<quote ref="s1/t4">Every', true)).toEqual([
      { kind: 'paragraph', inlines: [text('People charge at night.')] },
    ]);
    expect(parse('People charge at night.\n<quo', true)).toHaveLength(1);
    expect(kinds(parse('A.\n<quote ref="s1/t4">Every night.</quote>\nB <', true))).toEqual([
      'paragraph',
      'quote',
      'paragraph',
    ]);
  });

  // Audit of 21 December 2026, BUG-5: words in a quote tag are checked, or held back, but never plain text.
  describe('unusual quote tags', () => {
    it.each([
      ['another attribute', '<quote ref="s1/t4" speaker="Mary">Every night.</quote>'],
      ['another attribute first', '<quote speaker="Mary" ref="s1/t4">Every night.</quote>'],
      ['no quotation marks', '<quote ref=s1/t4>Every night.</quote>'],
      ['curly quotation marks', '<quote ref=“s1/t4”>Every night.</quote>'],
      ['single quotation marks', "<QUOTE\nref = 's1/t4' >Every night.</QUOTE >"],
    ])('checks a quote whose tag has %s', (_, tag) => {
      const expected = [paragraph('A.'), quoted('Every night.'), paragraph('B.')];
      expect(parse(`A.\n${tag}\nB.`)).toEqual(expected);
      expect(parse(`A.\n${tag}\nB.`, true)).toEqual(expected);
      expect(parse(tag.replace('Every night.', 'Never at all.'))).toEqual([
        quoted('Never at all.', 'not_found'),
      ]);
    });

    it.each(['<quote>Every night.</quote>', '<quote data-ref="s1/t4">Every night.</quote>'])(
      'marks a quote without a ref: %s',
      (tag) => {
        expect(parse(tag)).toEqual([quoted('Every night.', 'not_found')]);
      },
    );

    it('ends a quote that is never closed at the end of its line', () => {
      const answer = 'A.\n<quote ref="s1/t4">Every night.\nB.\n\nC.';
      const expected = [paragraph('A.'), quoted('Every night.'), paragraph('B.'), paragraph('C.')];
      expect(parse(answer)).toEqual(expected);
      // The blank line says that it isn't still being written.
      expect(parse(answer, true)).toEqual(expected);
      expect(parse('<quote ref="s1/t4">\nEvery night.\nB.')).toEqual([
        quoted('Every night.'),
        paragraph('B.'),
      ]);
    });

    it('ends a quote that is never closed at the next quote', () => {
      const answer = '<quote ref="s1/t4">Every night.\n<quote ref="s1/t3">Every night?</quote>\nB.';
      const expected = [quoted('Every night.'), quoted('Every night?'), paragraph('B.')];
      expect(parse(answer)).toEqual(expected);
      expect(parse(answer, true)).toEqual(expected);
    });

    it('marks the rest of the line when the opening tag has no end', () => {
      expect(parse('A.\n<quote ref="s1/t4" Every night.\n\nB.')).toEqual([
        paragraph('A.'),
        quoted('ref="s1/t4" Every night.', 'not_found'),
        paragraph('B.'),
      ]);
    });

    it('checks a quote that a finished answer ends in', () => {
      expect(parse('A.\n<quote ref="s1/t4">Every night')).toEqual([
        paragraph('A.'),
        quoted('Every night'),
      ]);
    });

    it('shows no card for a tag without words', () => {
      expect(parse('A.\n<quote ref="s1/t4"></quote>\nB.\n<quote')).toEqual([
        paragraph('A.'),
        paragraph('B.'),
      ]);
    });

    it('never shows a tag as text, wherever the answer is cut off', () => {
      const answer = [
        'A.',
        '<quote ref="s1/t4" speaker="Mary">Every night.</quote>',
        'B <quote>no ref</quote> C.',
        '<quote ref="s1/t4">Never closed.',
        '',
        'D.',
        '<quote ref="s1/t4">Nor this.',
        '<quote ref="s1/t3">Every night?</quote>',
        'E.',
      ].join('\n');
      for (let length = 0; length <= answer.length; length++) {
        const shown = parse(answer.slice(0, length), true).filter((b) => b.kind !== 'quote');
        expect(JSON.stringify(shown)).not.toMatch(/<|>|ref=|Never closed|Nor this/);
      }
      expect(parse(answer).filter((b) => b.kind === 'quote')).toHaveLength(5);
    });
  });
});
