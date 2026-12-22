import { describe, expect, it } from 'vitest';
import { checkQuote, findQuoteTurn, quoteInTurn } from './quoteCheck';
import type { SessionText } from './sessionText';

const TURN =
  'I just put them on the charger by the bed, like my phone. Do you charge them at night? Yes, every night.';
const GERMAN = 'Ich lege das Hörgerät nachts auf das Ladegerät, neben dem Bett.';

const verified = (sourceText: string) => ({ status: 'verified', sourceText });
const NOT_FOUND = { status: 'not_found' };
const UNSAFE = { status: 'unsafe_omission' };

describe('checkQuote', () => {
  it('verifies an exact quote and returns the turn’s own text', () => {
    expect(checkQuote(TURN, 'I just put them on the charger by the bed')).toEqual(
      verified('I just put them on the charger by the bed'),
    );
  });

  it('verifies a quote with changed case and punctuation', () => {
    expect(checkQuote(TURN, '“i just put them on the charger, by the bed!”')).toEqual(
      verified('I just put them on the charger by the bed'),
    );
  });

  it('verifies a quote with changed accents and shows the accents of the turn', () => {
    expect(checkQuote(GERMAN, 'das Horgerat nachts')).toEqual(verified('das Hörgerät nachts'));
    expect(checkQuote(GERMAN, 'LADEGERÄT NEBEN DEM BETT')).toEqual(
      verified('Ladegerät, neben dem Bett.'),
    );
  });

  it('rejects a quote with one changed word', () => {
    expect(checkQuote(TURN, 'I just put them on the charger by my bed')).toEqual(NOT_FOUND);
  });

  it('rejects a quote with one added word', () => {
    expect(checkQuote(TURN, 'I just put them on the new charger by the bed')).toEqual(NOT_FOUND);
  });

  it('rejects a quote with an omission that isn’t marked', () => {
    expect(checkQuote(TURN, 'I put them on the charger')).toEqual(NOT_FOUND);
  });

  it.each(['…', '...', '[…]', '[...]', '(…)', ' … '])(
    'verifies an omission marked %j and shows it in sourceText',
    (mark) => {
      expect(checkQuote(TURN, `I just put them${mark}like my phone`)).toEqual(
        verified('I just put them … like my phone.'),
      );
    },
  );

  it('verifies several omissions, in order', () => {
    expect(checkQuote(TURN, 'I just put … by the bed … yes every night')).toEqual(
      verified('I just put … by the bed … Yes, every night.'),
    );
  });

  it('rejects parts that are out of order', () => {
    expect(checkQuote(TURN, 'like my phone … I just put them')).toEqual(NOT_FOUND);
  });

  it('matches repeated words in order', () => {
    const quote = 'night after night … night after night';
    expect(checkQuote('Night after night, and night after night again.', quote)).toEqual(
      verified('Night after night … night after night'),
    );
    expect(checkQuote('Night after night again.', quote)).toEqual(NOT_FOUND);
  });

  it('verifies a quote across a sentence boundary', () => {
    expect(checkQuote(TURN, 'like my phone do you charge them')).toEqual(
      verified('like my phone. Do you charge them'),
    );
  });

  it('keeps the punctuation that ends the quoted sentence', () => {
    expect(checkQuote(TURN, 'Do you charge them at night')).toEqual(
      verified('Do you charge them at night?'),
    );
  });

  it('ignores an ellipsis at the start or end of the quote', () => {
    expect(checkQuote(TURN, '“…on the charger by the bed…”')).toEqual(
      verified('on the charger by the bed'),
    );
    expect(checkQuote(TURN, '[...] on the charger ...')).toEqual(verified('on the charger'));
  });

  it('rejects an empty part between two omission marks', () => {
    expect(checkQuote(TURN, 'I just … … like my phone')).toEqual(NOT_FOUND);
    expect(checkQuote(TURN, 'I just … ! … like my phone')).toEqual(NOT_FOUND);
  });

  it('rejects a quote longer than the turn', () => {
    expect(checkQuote(TURN, `${TURN} And the charger.`)).toEqual(NOT_FOUND);
  });

  it.each(['', '   ', '""', '“ ”', '…', '[…]', '!?'])('rejects an empty quote: %j', (quote) => {
    expect(checkQuote(TURN, quote)).toEqual(NOT_FOUND);
  });

  it('rejects any quote against an empty turn', () => {
    expect(checkQuote('', 'charger')).toEqual(NOT_FOUND);
  });

  it('splits words at apostrophes, like search', () => {
    expect(checkQuote("The doctor's advice.", 'the doctor’s advice')).toEqual(
      verified("The doctor's advice."),
    );
    expect(checkQuote("The doctor's advice.", 'the doctors advice')).toEqual(NOT_FOUND);
  });
});

describe('checkQuote: omissions that could change what was said (D44)', () => {
  it('rejects a part shorter than three words', () => {
    expect(checkQuote(TURN, 'I just … like my phone')).toEqual(UNSAFE);
    expect(checkQuote(TURN, 'I just put them … phone')).toEqual(UNSAFE);
    expect(
      checkQuote("I don't love the way the charger makes them hot.", 'I … love … them'),
    ).toEqual(UNSAFE);
  });

  it.each([
    [
      'Honestly I would not recommend them to anyone.',
      'Honestly I would … recommend them to anyone',
    ],
    ['To be honest I never charge them at night.', 'To be honest … charge them at night'],
    ["To be fair I don't like them at all.", 'To be fair … like them at all'],
    ['To be fair I don’t like them at all.', 'To be fair … like them at all'],
    ['To be fair I cannot see them at all.', 'To be fair … see them at all'],
  ])('rejects an omission that leaves out a negation: %j', (turn, quote) => {
    expect(checkQuote(turn, quote)).toEqual(UNSAFE);
  });

  it('allows a negation outside the words left out', () => {
    const turn = "I don't know, I put them on the charger by the bed every night.";
    expect(checkQuote(turn, 'I put them on … by the bed every night')).toEqual(
      verified('I put them on … by the bed every night.'),
    );
  });

  it('takes a "t" as a negation only after "n" and an apostrophe', () => {
    expect(
      checkQuote(
        'I wear a T-shirt and charge them at night.',
        'I wear a … and charge them at night',
      ),
    ).toEqual(verified('I wear a … and charge them at night.'));
  });

  it('applies the rules only to a quote with an omission', () => {
    expect(checkQuote(TURN, 'the bed')).toEqual(verified('the bed'));
    expect(checkQuote(TURN, '… the bed …')).toEqual(verified('the bed'));
  });

  it('takes an omission mark that leaves nothing out as no omission', () => {
    expect(checkQuote(TURN, 'I just put … them on the charger')).toEqual(
      verified('I just put them on the charger'),
    );
    expect(checkQuote(TURN, 'I … just put them … by the bed, like my phone')).toEqual(
      verified('I just put them … by the bed, like my phone.'),
    );
  });

  it('says a quote is not found before it says an omission is unsafe', () => {
    expect(checkQuote(TURN, 'I … charger by my bed')).toEqual(NOT_FOUND);
  });
});

describe('checkQuote: an ellipsis in the transcript (audit BUG-2 of 21 December 2026)', () => {
  it.each([
    "Well... I don't use them at night.",
    'I... I think they are fine.',
    'No… never at night, honestly.',
    'I thought about it... I really did.',
    'Yes … … I suppose so.',
    'I [...] forgot them.',
  ])('verifies the turn quoted word for word: %j', (turn) => {
    expect(checkQuote(turn, turn)).toEqual(verified(turn));
  });

  it('verifies it without the ellipsis too, and shows the turn’s', () => {
    expect(checkQuote("Well... I don't use them.", "well, I don't use them")).toEqual(
      verified("Well... I don't use them."),
    );
  });

  it('finds the whole quote where its first word was also said earlier', () => {
    expect(checkQuote('I never knew. I... I think they are fine.', 'I... I think they')).toEqual(
      verified('I... I think they'),
    );
  });

  it('still applies the rules where words are left out', () => {
    const turn = "Well... I don't use them at night, but I never forget them in the day.";
    expect(checkQuote(turn, "Well... I don't use them … them in the day")).toEqual(UNSAFE);
    expect(checkQuote(turn, 'Well... use them at night')).toEqual(UNSAFE);
    expect(checkQuote('Well... I like them a lot at night.', 'Well... I like … at night')).toEqual(
      UNSAFE,
    );
    expect(
      checkQuote('Well... I like them a lot late at night.', 'Well... I like … late at night'),
    ).toEqual(verified('Well... I like … late at night.'));
  });
});

/** A session of Anna's turns, 10 seconds apart: id, text and English. */
const session = (languageCode: string, turns: [string, string, string | null][]): SessionText => ({
  sessionId: 's',
  recordingName: 'r.mp3',
  recordedAt: 0,
  durationSec: null,
  languageCode,
  speakers: [{ id: 'A', label: 'Anna' }],
  turns: turns.map(([id, text, en], i) => ({ id, speakerId: 'A', start: i * 10, text, en })),
  transcriptHash: 'h',
});

describe('quoteInTurn', () => {
  const english = session('en', [
    ['t1', 'Hello there.', null],
    ['t2', TURN, null],
  ]);
  const translated = session('de', [
    ['t1', GERMAN, null],
    ['t2', 'Ja, jede Nacht.', 'Yes, every night.'],
  ]);

  it('verifies a quote in its turn, and gives the source for its citation', () => {
    expect(quoteInTurn(english, 't2', 'on the CHARGER')).toEqual({
      turn: english.turns[1],
      source: { speakerLabel: 'Anna', start: 10, translatedFrom: null },
      check: verified('on the charger'),
    });
  });

  it('looks only in the turn it is given', () => {
    expect(quoteInTurn(english, 't1', 'on the charger').check).toEqual(NOT_FOUND);
  });

  it('checks a translated session against its English', () => {
    expect(quoteInTurn(translated, 't2', 'every night')).toEqual({
      turn: translated.turns[1],
      source: { speakerLabel: 'Anna', start: 10, translatedFrom: 'de' },
      check: verified('every night.'),
    });
    expect(quoteInTurn(translated, 't2', 'jede Nacht').check).toEqual(NOT_FOUND);
  });

  it('finds nothing in a turn without English, but still names the turn', () => {
    expect(quoteInTurn(translated, 't1', 'das Hörgerät nachts')).toEqual({
      turn: translated.turns[0],
      source: { speakerLabel: 'Anna', start: 0, translatedFrom: null },
      check: NOT_FOUND,
    });
  });

  it('keeps the turn of a quote whose left-out words could change it (D44)', () => {
    expect(quoteInTurn(english, 't2', 'I just … like my phone')).toEqual({
      turn: english.turns[1],
      source: { speakerLabel: 'Anna', start: 10, translatedFrom: null },
      check: UNSAFE,
    });
  });

  it('has no turn or source when the session has no such turn', () => {
    expect(quoteInTurn(english, 't9', 'on the charger')).toEqual({
      turn: null,
      source: null,
      check: NOT_FOUND,
    });
  });
});

describe('findQuoteTurn', () => {
  it('finds the first turn that verifies the words, with the transcript’s own words', () => {
    const s = session('en', [
      ['t1', 'Hello there.', null],
      ['t2', TURN, null],
      ['t3', TURN, null],
    ]);
    expect(findQuoteTurn(s, 'i just put them ON the charger')).toEqual({
      turnId: 't2',
      text: 'I just put them on the charger',
    });
  });

  it('handles omissions as checkQuote does', () => {
    const s = session('en', [['t1', TURN, null]]);
    expect(findQuoteTurn(s, 'I just put them … by the bed, like my phone')).toEqual({
      turnId: 't1',
      text: 'I just put them … by the bed, like my phone.',
    });
    expect(findQuoteTurn(s, 'Do … every night')).toBeNull();
  });

  it('reads the English of a translated session, and skips turns without English', () => {
    const s = session('de', [
      ['t1', GERMAN, null],
      ['t2', 'Ja, jede Nacht.', 'Yes, every night.'],
    ]);
    expect(findQuoteTurn(s, 'every night')).toEqual({ turnId: 't2', text: 'every night.' });
    expect(findQuoteTurn(s, 'das Hörgerät nachts')).toBeNull();
  });

  it('returns null when no turn has the words', () => {
    expect(findQuoteTurn(session('en', [['t1', TURN, null]]), 'charging in the car')).toBeNull();
  });
});
