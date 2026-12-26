import { describe, expect, it } from 'vitest';
import {
  makeDoc,
  TEST_TRANSLATION_TEXTS,
  withSourceHashes,
  withTranslation,
} from '../testing/transcriptDoc';
import { findMatches } from './replace';
import type { TranscriptDoc, Word } from './transcript';
import { replaceInTranscript } from './transcriptReplace';
import { staleTurnIds, turnSourceHashes } from './translation';

const words = (...texts: string[]): Word[] =>
  texts.map((text, i) => ({ text, start: i, end: i + 0.5, logprob: null }));

/** Anna twice in t1, and in t3's words only (as after Edit text). */
function named(): TranscriptDoc {
  const doc = makeDoc();
  return {
    ...doc,
    turns: doc.turns.map((t) => {
      if (t.id === 't1') {
        return { ...t, text: 'Anna fragte Anna.', words: words('Anna', 'fragte', 'Anna.') };
      }
      return t.id === 't3' ? { ...t, text: 'Und dann?', words: words('Und', 'Anna?') } : t;
    }),
  };
}

const inOriginal = (doc: TranscriptDoc, find = 'Anna') =>
  findMatches(
    doc.turns.map((t) => ({ textId: t.id, text: t.text })),
    find,
  );
const wordsOf = (doc: TranscriptDoc, index: number) => doc.turns[index]!.words.map((w) => w.text);

describe('replaceInTranscript, in the Original', () => {
  it('replaces one match, in the text and at its place in the words', () => {
    const before = named();
    const second = inOriginal(before)[1]!;
    const { doc, replaced } = replaceInTranscript(
      before,
      'original',
      [second],
      'P1',
      'Anna',
      'one',
    );
    expect(replaced).toBe(1);
    expect(doc.turns[0]!.text).toBe('Anna fragte P1.');
    expect(wordsOf(doc, 0)).toEqual(['Anna', 'fragte', 'P1.']);
    for (const i of [1, 2, 3, 4]) expect(doc.turns[i]).toBe(before.turns[i]);
  });

  it('replaces all, also a name only the words have', () => {
    const before = named();
    const { doc, replaced } = replaceInTranscript(
      before,
      'original',
      inOriginal(before),
      'P1',
      'Anna',
      'all',
    );
    expect(replaced).toBe(2);
    expect(doc.turns[0]!.text).toBe('P1 fragte P1.');
    expect(doc.turns[2]!.text).toBe('Und dann?');
    expect(wordsOf(doc, 2)).toEqual(['Und', 'P1?']);
    for (const i of [1, 3, 4]) expect(doc.turns[i]).toBe(before.turns[i]);
  });

  it('records what a translation from before D39 was made from, also when only words change', () => {
    const before = withTranslation(named());
    const one = replaceInTranscript(before, 'original', inOriginal(before), 'P1', 'Anna', 'one');
    expect(staleTurnIds(one.doc)).toEqual(['t1']);

    const wordsOnly = replaceInTranscript(before, 'original', [], 'P1', 'Anna', 'all');
    expect(wordsOnly.replaced).toBe(0);
    expect(wordsOf(wordsOnly.doc, 2)).toEqual(['Und', 'P1?']);
    expect(wordsOnly.doc.translations.en?.sourceHashes).toEqual(turnSourceHashes(before.turns));
    expect(staleTurnIds(wordsOnly.doc)).toEqual([]);
  });

  it('returns the same transcript when nothing changes', () => {
    const doc = withTranslation(named());
    const run = (matches: ReturnType<typeof inOriginal>, replacement = 'P1') =>
      replaceInTranscript(doc, 'original', matches, replacement, 'Anna', 'one');
    for (const { doc: same, replaced } of [
      run([]),
      run([{ textId: 't99', start: 0, end: 4 }]),
      run([{ textId: 't1', start: 1, end: 5 }]), // no longer points at Anna
    ]) {
      expect(same).toBe(doc);
      expect(replaced).toBe(0);
    }
    // Already the replacement: counted, and nothing changes.
    const already = run(inOriginal(doc), 'Anna');
    expect(already.doc).toBe(doc);
    expect(already.replaced).toBe(2);
  });
});

describe('replaceInTranscript, in the English', () => {
  const english = withSourceHashes(
    withTranslation(makeDoc(), { t1: 'Good afternoon, Anna.', t2: TEST_TRANSLATION_TEXTS.t2! }),
  );
  const match = { textId: 't1', start: 16, end: 20 };

  it('changes only the texts, keeping what they were made from', () => {
    const { doc, replaced } = replaceInTranscript(english, 'en', [match], 'P1', 'Anna', 'all');
    expect(replaced).toBe(1);
    expect(doc.translations.en?.texts).toEqual({
      t1: 'Good afternoon, P1.',
      t2: TEST_TRANSLATION_TEXTS.t2,
    });
    expect(doc.translations.en?.sourceHashes).toBe(english.translations.en?.sourceHashes);
    expect(doc.turns).toBe(english.turns);
  });

  it('returns the same transcript for a turn without English, no matches, or no translation', () => {
    const untranslated = makeDoc();
    for (const [doc, matches] of [
      [english, [{ ...match, textId: 't3' }]],
      [english, []],
      [untranslated, [match]],
    ] as const) {
      const result = replaceInTranscript(doc, 'en', matches, 'P1', 'Anna', 'all');
      expect(result).toEqual({ doc, replaced: 0 });
      expect(result.doc).toBe(doc);
    }
  });
});
