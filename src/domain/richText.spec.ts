import { describe, expect, it } from 'vitest';
import { prng } from '../testing/corpus';
import {
  finishLines,
  formatText,
  parseInlines,
  parseText,
  tidyLines,
  type Inline,
  type ListBlock,
  type TextBlock,
} from './richText';

const text = (t: string): Inline => ({ kind: 'text', text: t });
const bold = (t: string): Inline => ({ kind: 'bold', text: t });
const italic = (t: string): Inline => ({ kind: 'italic', text: t });
const boldItalic = (t: string): Inline => ({ kind: 'boldItalic', text: t });
const paragraph = (...inlines: Inline[]): TextBlock => ({ kind: 'paragraph', inlines });
const item = (inlines: Inline[], ...lists: ListBlock[]) => ({ inlines, lists });
const bullets = (...items: ListBlock['items']): ListBlock => ({
  kind: 'list',
  ordered: false,
  start: 1,
  items,
});
const numbers = (start: number, ...items: ListBlock['items']): ListBlock => ({
  kind: 'list',
  ordered: true,
  start,
  items,
});

const plain = (inlines: Inline[]) => inlines.map((i) => i.text).join('');

/** Blocks as short lines: `p:`, `h:`, and a list's items with their marker, indented by depth. */
function outline(blocks: readonly TextBlock[], depth = 0): string[] {
  return blocks.flatMap((b) => {
    if (b.kind === 'paragraph') return [`p: ${plain(b.inlines)}`];
    if (b.kind === 'heading') return [`h: ${plain(b.inlines)}`];
    return b.items.flatMap((item, i) => [
      `${'  '.repeat(depth)}${b.ordered ? `${b.start + i}.` : '-'} ${plain(item.inlines)}`,
      ...outline(item.lists, depth + 1),
    ]);
  });
}
const parse = (...lines: string[]) => outline(parseText(lines.join('\n')));

const IMPROVE = [
  'p: We need to improve:',
  '- How we talk to customers',
  '- Our landing page',
  '- Our portfolio planning process',
];

describe('parseText', () => {
  it('makes a list of the lines that start with a bullet, right after a sentence', () => {
    expect(
      parse(
        'We need to improve:',
        '- How we talk to customers',
        '- Our landing page',
        '- Our portfolio planning process',
      ),
    ).toEqual(IMPROVE);
  });

  it.each(['-', '*', '•', '–'])('breaks out a list written on one line with %s', (m) => {
    expect(
      parse(
        `We need to improve: ${m} How we talk to customers ${m} Our landing page ${m} Our portfolio planning process`,
      ),
    ).toEqual(IMPROVE);
  });

  it('breaks out a numbered list written on one line', () => {
    expect(parse('Three things matter: 1. Cost, about 2.5 a day 2. Time 3) Help')).toEqual([
      'p: Three things matter:',
      '1. Cost, about 2.5 a day',
      '2. Time',
      '3. Help',
    ]);
  });

  it('breaks out a list after a bold introduction, with bold items', () => {
    expect(parse('**Next steps:** - **Cost** - too high - **Time** - too long')).toEqual([
      'p: Next steps:',
      '- Cost - too high',
      '- Time - too long',
    ]);
  });

  it('puts a list written on one line inside its item', () => {
    expect(parse('1. Cost: - Batteries - Repairs', '2. Time')).toEqual([
      '1. Cost:',
      '  - Batteries',
      '  - Repairs',
      '2. Time',
    ]);
  });

  it.each([
    'P07 - home visit - Hamburg',
    'She charges at night - every night - by the bed.',
    'Two things: cost - the main one - and time.',
    'It was cold: - 5 degrees.',
    'One section: 1. Cost, and nothing else.',
    '- Cost - the main one',
    'They met at 10:30 - 11:00 - and again later.',
    'A well-known, hard-of-hearing person.',
  ])('leaves the dashes and numbers of a sentence alone: %s', (text) => {
    expect(parse(text)).toHaveLength(1);
  });

  it('keeps a numbered list together across blank lines, bullets and paragraphs', () => {
    expect(parse('1. Cost', '', '2. Time', '   - Waiting', '   - Travel', '', '3. Help')).toEqual([
      '1. Cost',
      '2. Time',
      '  - Waiting',
      '  - Travel',
      '3. Help',
    ]);
    // Bullets that aren't indented end the list: the next one goes on from its own number.
    expect(parse('1. Cost', '- Batteries', '2. Time', 'More.', '3. Help')).toEqual([
      '1. Cost',
      '- Batteries',
      '2. Time',
      'p: More.',
      '3. Help',
    ]);
  });

  it('nests by indentation, spaces or tabs, and comes back out', () => {
    expect(parse('- a', '  - b', '      - c', '  - d', '- e')).toEqual([
      '- a',
      '  - b',
      '    - c',
      '  - d',
      '- e',
    ]);
    expect(parse('- a', '\t1. b', '\t2. c', '- d')).toEqual(['- a', '  1. b', '  2. c', '- d']);
  });

  it('leaves out an item with nothing in it, as while an answer streams', () => {
    expect(parse('- a', '-')).toEqual(['- a']);
    expect(parse('-')).toEqual([]);
    expect(parse('aged', '71.')).toEqual(['p: aged 71.']);
  });

  it('joins a paragraph’s wrapped lines, and splits at a blank line', () => {
    expect(parse('Most people charge', 'by the bed.', '', 'Some do not.')).toEqual([
      'p: Most people charge by the bed.',
      'p: Some do not.',
    ]);
    expect(parseText(' \n ')).toEqual([]);
  });

  it('breaks a line after two spaces, in a paragraph and in an item', () => {
    expect(parseText('By the bed,  \nevery night. \nSometimes.   \r\nNot always.')).toEqual([
      paragraph(text('By the bed,\nevery night. Sometimes.\nNot always.')),
    ]);
    expect(parseText('- **Cost**  \n  too high\n  for most\n- Time')).toEqual([
      bullets(item([bold('Cost'), text('\ntoo high for most')]), item([text('Time')])),
    ]);
    expect(parseText('**by the  \nbed**')).toEqual([paragraph(bold('by the\nbed'))]);
  });

  it('keeps the break after a list that was written on one line', () => {
    expect(parseText('1. We need: - Cost - Time  \n  and help')).toEqual([
      numbers(
        1,
        item([text('We need:')], bullets(item([text('Cost')]), item([text('Time\nand help')]))),
      ),
    ]);
  });

  it('has no break where a block ends anyway', () => {
    expect(parse('One  ', '', 'Two  ', '- a  ', '- b  ', '## c  ', 'd  ')).toEqual([
      'p: One',
      'p: Two',
      '- a',
      '- b',
      'h: c',
      'p: d',
    ]);
    expect(parse('- a  ', '', '  b')).toEqual(['- a b']);
    expect(parse('- a  ', 'b')).toEqual(['- a', 'p: b']);
  });

  it('has a heading’s level', () => {
    expect(parseText('# One\n### Three')).toEqual([
      { kind: 'heading', level: 1, inlines: [text('One')] },
      { kind: 'heading', level: 3, inlines: [text('Three')] },
    ]);
  });

  it.each([
    ['# a ##', 'h: a'],
    ['# a #  ', 'h: a'],
    ['# a#', 'h: a'],
    ['# a # b', 'h: a # b'],
    ['# a ## #', 'h: a ##'],
    ['#a', 'p: #a'],
    ['####### a', 'p: ####### a'],
  ])('takes the closing marks off a heading: %j', (line, expected) => {
    expect(parse(line)).toEqual([expected]);
  });

  it('leaves out a heading with no words', () => {
    expect(parse('# ##', 'a')).toEqual(['p: a']);
  });

  it('reads a line with a Unicode line separator in it as the heading or item it is', () => {
    expect(parse('# a\u2028b', '- c\u2028d', '1. e\u2029f')).toEqual([
      'h: a\u2028b',
      '- c\u2028d',
      '1. e\u2029f',
    ]);
  });
});

describe('parseInlines', () => {
  it('parses bold and italic, and leaves unmatched markers as text', () => {
    expect(
      parseInlines('A **routine**, *mostly* at _night_; 2 * 3 and snake_case_name **open'),
    ).toEqual([
      text('A '),
      { kind: 'bold', text: 'routine' },
      text(', '),
      { kind: 'italic', text: 'mostly' },
      text(' at '),
      { kind: 'italic', text: 'night' },
      text('; 2 * 3 and snake_case_name **open'),
    ]);
  });

  it('parses bold italic, beside bold and italic too', () => {
    expect(parseInlines('a ***b c*** d')).toEqual([text('a '), boldItalic('b c'), text(' d')]);
    expect(parseInlines('**a*****b****c***d**')).toEqual([
      bold('a'),
      boldItalic('b'),
      italic('c'),
      bold('d'),
    ]);
    // Three markers that don't close are read as they were before.
    expect(parseInlines('***a** b* and ***c***')).toEqual([
      bold('*a'),
      text(' b* and '),
      boldItalic('c'),
    ]);
  });

  it('leaves a marker that never closes as text, beside one that does', () => {
    expect(parseInlines('_a **b** *c')).toEqual([text('_a '), bold('b'), text(' *c')]);
    expect(parseInlines('***a _b_ **c')).toEqual([text('***a '), italic('b'), text(' **c')]);
  });
});

describe('tidyLines', () => {
  it('keeps the line breaks that mean something, and makes the others spaces', () => {
    expect(tidyLines('We need:\r\n- cost\r\n- time,\r\n  and help\r\nThat is all\r\nof it.')).toBe(
      'We need:\n- cost\n- time, and help\nThat is all of it.',
    );
    expect(tidyLines('One.\n\n\nTwo\nlines.')).toBe('One.\n\nTwo lines.');
    expect(tidyLines('## Cost\nToo high.')).toBe('## Cost\nToo high.');
  });

  it('breaks out a list written on one line', () => {
    expect(tidyLines('We need: - Cost - Time')).toBe('We need:\n- Cost\n- Time');
    expect(tidyLines('- We need: 1. Cost 2. Time')).toBe('- We need:\n  1. Cost\n  2. Time');
  });

  it('keeps a line break, as two spaces and a newline', () => {
    expect(tidyLines('One    \r\n  two\nthree.')).toBe('One  \ntwo three.');
    expect(tidyLines('- a  \n  b\n  c\n- d')).toBe('- a  \n  b c\n- d');
    // After an empty item's marker there is no line to break.
    expect(tidyLines('-  \n  a')).toBe('- a');
  });

  it('doesn’t trim, so a space or a new item can be typed', () => {
    expect(tidyLines('  Two\nlines ')).toBe('  Two lines ');
    expect(tidyLines('- a\n- ')).toBe('- a\n- ');
  });

  it.each([
    'We need: - Cost - Time\nand more',
    '1. a: - B - C\n2. d\n\n   e\nf',
    'x\n\n\n- a\n\n- b\n# h\ny',
    '• a • b',
    'One   \ntwo  \n\nthree  \n- a  \n  b  \nc',
    '- We need: 1. Cost 2. Time  \n  and help',
    '- a\n-  \n  b',
  ])('gives the same text again: %j', (text) => {
    const once = tidyLines(text);
    expect(tidyLines(once)).toBe(once);
    expect(parseText(once)).toEqual(parseText(text));
  });
});

describe('a very deep indentation', () => {
  const deep = (n: number, rest: string) => ' '.repeat(n) + rest;

  it('is cut to 100 spaces, and the lists stay as they were', () => {
    expect(tidyLines(deep(500, 'We need: - Cost - Time'))).toBe(
      [deep(100, 'We need:'), deep(100, '- Cost'), deep(100, '- Time')].join('\n'),
    );
    expect(parse(deep(500, 'We need: - Cost - Time'))).toEqual(['p: We need:', '- Cost', '- Time']);
    expect(tidyLines(deep(100, '- a'))).toBe(deep(100, '- a'));
    // Only spaces: kept, as they are while the text is typed.
    expect(tidyLines(deep(500, ''))).toBe(deep(500, ''));
  });

  it.each([
    deep(98, '- We need: - Cost - Time'),
    deep(99, '- We need: - Cost - Time'),
    deep(100, '- We need: - Cost - Time'),
    `${deep(98, '- a')}\n${deep(300, '- b: 1. C 2. D')}\n${deep(200, 'e')}`,
  ])('gives the same text again: %j', (text) => {
    const once = tidyLines(text);
    expect(tidyLines(once)).toBe(once);
    expect(parseText(once)).toEqual(parseText(text));
  });
});

describe('finishLines', () => {
  it('trims, and drops the items with nothing in them', () => {
    expect(finishLines(' We need:\n- a\n- \n- b\n-  ')).toBe('We need:\n- a\n- b');
    expect(finishLines('1. a\n2. ')).toBe('1. a');
    expect(finishLines('  ')).toBe('');
    expect(finishLines('- a  \n  b\n- \n- c  \n  d\n- ')).toBe('- a  \n  b\n- c  \n  d');
    expect(finishLines('One  \ntwo  \n')).toBe('One  \ntwo');
    // An item's indentation says what list it is in.
    expect(finishLines('\n   - a ')).toBe('   - a');
  });
});

// A summary's file in a shared folder can hold any text, of any length (security audit SEC-2).
describe('a hostile text', () => {
  // Long enough that a pattern whose time grows with the square of the length takes several seconds.
  const LENGTH = 120_000;
  const filled = (before: string, fill: string, after: string) =>
    before + fill.repeat(Math.ceil(LENGTH / fill.length)) + after;
  const numbered = (count: number) =>
    Array.from({ length: count }, (_, i) => `${i + 1}. b`).join(' ');

  it.each([
    ['spaces in a heading', filled('# a', ' ', 'x')],
    ['marks in a heading', filled('# a', '#', 'x')],
    ['spaces and marks in a heading', filled('# a', ' #', 'x')],
    ['spaces in a paragraph', filled('a', ' ', 'x')],
    ['spaces before an item with a line separator', filled('-', ' ', 'a\u2028x')],
    ['spaces before a numbered item with a line separator', filled('1.', ' ', 'a\u2028x')],
    ['spaces in a list on one line', filled('a: - B', ' ', 'x')],
    ['spaces in a numbered list on one line', filled('a: 1. B', ' ', 'x')],
    ['three asterisks, again and again', filled('', '***a ', '')],
    ['bold that never closes', filled('', '**a ', '')],
    ['italic that never closes', filled('', '*a ', '')],
    ['italic with _ that never closes', filled('', '_a ', '')],
    ['bold and italic that never close', filled('', '**a *b _c ', '')],
    ['only asterisks', filled('', '*', '')],
    ['an indented list on one line', `${filled('', ' ', 'a: ')}${filled('', '- B ', '')}`],
    ['an indented numbered list on one line', `${filled('', ' ', 'a: ')}${numbered(4_000)}`],
    ['an indented list on one line with •', `${filled('', ' ', '')}${filled('', '• b ', '')}`],
    ['many short lines', 'a\n'.repeat(200_000)],
    ['many short lines in an item', `- a\n${'  b\n'.repeat(200_000)}`],
  ])('is read and tidied quickly: %s', (_, hostile) => {
    const start = performance.now();
    parseText(hostile);
    finishLines(hostile);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it.each([
    ['spaces', filled('a', ' ', 'x')],
    ['spaces around a line break', filled('a', ' ', `\n${filled('', ' ', 'x')}`)],
    ['line breaks', filled('a', '\n', 'x')],
  ])('is written quickly: %s', (_, hostile) => {
    const start = performance.now();
    formatText([paragraph(bold(hostile)), bullets(item([text(hostile)]))]);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('formatText', () => {
  it('writes paragraphs, headings, lists and line breaks', () => {
    const blocks = [
      { kind: 'heading' as const, level: 2, inlines: [text('Cost')] },
      paragraph(text('It is '), bold('high'), text(',\nand '), italic('rising'), text(':')),
      bullets(
        item([text('Batteries\nand '), boldItalic('repairs')], numbers(3, item([text('a\nb')]))),
        item([text('Time')]),
      ),
      numbers(9, item([text('Nine')]), item([text('Ten')])),
      paragraph(text('That is all.')),
    ];
    const written = [
      '## Cost',
      '',
      'It is **high**,  ',
      'and *rising*:',
      '- Batteries  ',
      '  and ***repairs***',
      '  3. a  ',
      '    b',
      '- Time',
      '',
      '9. Nine',
      '10. Ten',
      '',
      'That is all.',
    ].join('\n');
    expect(formatText(blocks)).toBe(written);
    expect(parseText(written)).toEqual(blocks);
  });

  it('leaves out what has no text', () => {
    expect(formatText([])).toBe('');
    expect(
      formatText([
        paragraph(),
        paragraph(text(' \n '), bold(' ')),
        { kind: 'heading', level: 1, inlines: [] },
        bullets(item([])),
        numbers(1, item([text('a')]), item([text(' ')]), item([text('b')])),
        paragraph(text('c')),
      ]),
    ).toBe('1. a\n2. b\n\nc');
    // The list in an item with no text takes its place.
    const nested = [bullets(item([], bullets(item([text('a')]))))];
    expect(formatText(nested)).toBe('- a');
  });

  it('puts the spaces at the edges of bold and italic outside the markers', () => {
    expect(
      formatText([paragraph(text('a'), bold(' b '), italic('c '), boldItalic(' '), text('d'))]),
    ).toBe('a **b** *c*  d');
    expect(formatText([paragraph(bold(' a\n'), text('b '))])).toBe('**a**  \nb');
    expect(formatText([paragraph(bold('a'), text(''), bold('b'))])).toBe('**ab**');
  });

  it('makes an empty line a new paragraph, or one line break in an item, and keeps a heading on one line', () => {
    const inlines = [bold('a\n \nb'), text('\n\nc')];
    expect(formatText([paragraph(...inlines)])).toBe('**a**\n\n**b**\n\nc');
    expect(formatText([bullets(item(inlines))])).toBe('- **a**  \n  **b**  \n  c');
    expect(formatText([{ kind: 'heading', level: 3, inlines }])).toBe('### **a** **b** c');
  });

  it('writes text that looks like a list or formatting as it is, so it becomes that', () => {
    expect(formatText([paragraph(text('We need: - Cost - Time'))])).toBe('We need: - Cost - Time');
  });

  describe('then parseText', () => {
    const WORDS = [
      'charger',
      'the',
      'bed',
      'P07',
      '2.5',
      'well-known',
      '–',
      'a_b',
      '<b>',
      '71.',
      'x:y',
      'é',
    ];
    const KINDS = ['text', 'bold', 'italic', 'boldItalic'] as const;

    /** Blocks as parseText gives them: no spaces at an edge, and no two inlines of a kind in a row. */
    function generate(seed: number): TextBlock[] {
      const random = prng(seed);
      const upTo = (max: number) => 1 + Math.floor(random() * max);
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
      // A word that can't be taken for a marker comes first on each line.
      const words = (space: string) =>
        Array.from({ length: upTo(4) }, (_, i) => (i === 0 ? 'So' : pick(WORDS))).join(space);
      const inlines = (breaks: boolean): Inline[] => {
        const out: Inline[] = [];
        for (let n = upTo(5); n > 0; n--) {
          const last = out.at(-1);
          const kind = pick(KINDS.filter((k) => k !== last?.kind));
          const line = words(' ') + (breaks && random() < 0.3 ? `\n${words(' ')}` : '');
          // Between two inlines: nothing, a space or a line break, which belongs to the plain one.
          const gap = last ? pick(breaks ? ['', ' ', '\n'] : ['', ' ']) : '';
          if (kind === 'text') out.push(text(gap + line));
          else if (last?.kind === 'text') {
            last.text += gap;
            out.push({ kind, text: line });
          } else if (gap) out.push(text(gap), { kind, text: line });
          else out.push({ kind, text: line });
        }
        return out;
      };
      const list = (depth: number, ordered: boolean): ListBlock => ({
        kind: 'list',
        ordered,
        start: ordered ? upTo(120) : 1,
        items: Array.from({ length: upTo(3) }, () => {
          const first = random() < 0.5;
          const lists = depth < 3 && random() < 0.4 ? [first, !first].slice(0, upTo(2)) : [];
          return item(inlines(true), ...lists.map((o) => list(depth + 1, o)));
        }),
      });
      const blocks: TextBlock[] = [];
      for (let n = upTo(6); n > 0; n--) {
        const last = blocks.at(-1);
        const kind = random();
        if (kind < 0.4) blocks.push(paragraph(...inlines(true)));
        else if (kind < 0.6)
          blocks.push({ kind: 'heading', level: upTo(6), inlines: inlines(false) });
        else blocks.push(list(0, last?.kind === 'list' ? !last.ordered : random() < 0.5));
      }
      return blocks;
    }

    it('gives the same blocks, and text that tidying doesn’t change', () => {
      for (let seed = 1; seed <= 500; seed++) {
        const blocks = generate(seed);
        const written = formatText(blocks);
        expect(parseText(written), `seed ${seed}:\n${written}`).toEqual(blocks);
        expect(tidyLines(written), `seed ${seed}`).toBe(written);
      }
    });
  });
});
