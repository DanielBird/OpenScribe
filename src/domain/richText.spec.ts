import { describe, expect, it } from 'vitest';
import {
  continueList,
  finishLines,
  parseInlines,
  parseText,
  tidyLines,
  type Inline,
  type TextBlock,
} from './richText';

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
});

describe('parseInlines', () => {
  const text = (t: string) => ({ kind: 'text', text: t });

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

  it('doesn’t trim, so a space or a new item can be typed', () => {
    expect(tidyLines('  Two\nlines ')).toBe('  Two lines ');
    expect(tidyLines('- a\n- ')).toBe('- a\n- ');
  });

  it.each([
    'We need: - Cost - Time\nand more',
    '1. a: - B - C\n2. d\n\n   e\nf',
    'x\n\n\n- a\n\n- b\n# h\ny',
    '• a • b',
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
    // An item's indentation says what list it is in.
    expect(finishLines('\n   - a ')).toBe('   - a');
  });
});

describe('continueList', () => {
  it('starts the next item at the caret', () => {
    expect(continueList('We need:\n- cost', 15)).toEqual({ text: 'We need:\n- cost\n- ', at: 18 });
    expect(continueList('- cost and time\n- help', 6)).toEqual({
      text: '- cost\n- and time\n- help',
      at: 9,
    });
    expect(continueList('  9. cost', 9)).toEqual({ text: '  9. cost\n  10. ', at: 16 });
  });

  it('is null outside an item, before its text, and in an empty item', () => {
    expect(continueList('We need:\n- cost', 8)).toBeNull();
    expect(continueList('- cost', 0)).toBeNull();
    expect(continueList('- cost\n- ', 9)).toBeNull();
    expect(continueList('No list.', 4)).toBeNull();
  });
});
