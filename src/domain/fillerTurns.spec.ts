import { describe, expect, it } from 'vitest';
import { makeLargeDoc } from '../testing/transcriptDoc';
import { fillerTurnIds, isFiller } from './fillerTurns';

describe('isFiller', () => {
  it.each([
    ...['Yes.', 'Yeah.', 'Okay.', 'Mm-hmm.', 'yes', 'OK', 'Yep!', 'Right.', 'All right.', 'I see.'],
    ...[
      'Mhm.',
      'Mm.',
      'Hmm…',
      'M-hm.',
      'Mm\u2011hmm.',
      'Mm hmm.',
      'Uh-huh.',
      'Uh huh',
      'Aha.',
      'Um…',
    ],
    ...[
      'Yeah, yeah, yeah.',
      'Okay. Yeah.',
      'Oh, okay, I see.',
      '“Yes.”',
      'Yeah -',
      '- Yeah\u2014',
      ' Yes.\n',
    ],
    ...['Ja.', 'Jaja.', 'Ja, genau.', 'Ach so.', 'Ähm, ja.', 'A\u0308hm.'],
  ])('is true for %j', (text) => {
    expect(isFiller(text)).toBe(true);
  });

  it.each([
    ...[
      'Yes, I agree.',
      'Okay, next question.',
      'Yeah, 2019.',
      'Right now.',
      'I see him.',
      'Sure thing',
    ],
    ...[
      'No.',
      'Nein.',
      'Uh-uh.',
      'Mm-mm.',
      'Thank you.',
      'Exactly.',
      'Yesterday.',
      'Jade.',
      'Er.',
      'M.',
    ],
    ...['Okay?', 'Yeah? Okay.', '', ' ', '…', '-', 'はい。'],
  ])('is false for %j', (text) => {
    expect(isFiller(text)).toBe(false);
  });

  it('is quick on a long text of fillers that ends in something else', () => {
    const start = performance.now();
    for (const word of ['yeah ', 'uh huh ', 'm', 'h', 'ja', 'mhm']) {
      expect(isFiller(`${word.repeat(5000)} but`)).toBe(false);
    }
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('fillerTurnIds', () => {
  const { turns } = makeLargeDoc(4);
  const said = ['Yes.', 'And then we moved.', 'Mm-hmm.', 'Stimmt.'];
  const doc = turns.map((turn, i) => ({ ...turn, text: said[i]! }));

  it('finds them in the original', () => {
    expect(fillerTurnIds(doc)).toEqual(['t1', 't3']);
  });

  it('finds them in the translation, and in the original of a turn without one', () => {
    expect(fillerTurnIds(doc, { t1: 'Yes, I do.', t2: 'We moved.', t4: 'Right.' })).toEqual([
      't3',
      't4',
    ]);
  });
});
