import { describe, expect, it } from 'vitest';
import {
  makeDoc,
  makeLargeDoc,
  withFutureFields,
  withSourceHashes,
  withTranslation,
} from '../testing/transcriptDoc';
import { deleteTurns } from './deleteTurns';
import { defaultNameOf, speakerNumber } from './speakers';
import { staleTurnIds } from './translation';
import type { TranscriptDoc } from './transcript';

const without = (doc: TranscriptDoc, ...ids: string[]): TranscriptDoc => {
  const after = deleteTurns(doc, new Set(ids));
  if (!after) throw new Error('expected turns to be deleted');
  return after;
};
const ids = (doc: TranscriptDoc) => doc.turns.map((t) => t.id);

describe('deleteTurns', () => {
  it('removes the turns, and keeps the others as they are, with their ids', () => {
    const doc = makeDoc();
    const after = without(doc, 't2', 't3');
    expect(ids(after)).toEqual(['t1', 't4', 't5']);
    expect(after.turns[1]).toBe(doc.turns[3]);
    expect(after.speakers).toBe(doc.speakers);
    expect(doc.turns).toHaveLength(5);
  });

  it('leaves nothing of what was said: text, words, English or its hashes', () => {
    const doc = withSourceHashes(withTranslation(makeDoc()));
    const after = without(doc, 't2');
    const saved = JSON.stringify(after);
    expect(saved).not.toContain(doc.turns[1]!.text);
    expect(saved).not.toContain(JSON.stringify(doc.turns[1]!.words[0]));
    expect(saved).not.toContain("I'm very pleased to be here");
    const en = after.translations.en!;
    expect(Object.keys(en.texts)).toEqual(['t1', 't3', 't4', 't5']);
    expect(Object.keys(en.sourceHashes!)).toEqual(['t1', 't3', 't4', 't5']);
    expect(staleTurnIds(after)).toEqual([]);
  });

  it('gives a translation without hashes none (D39)', () => {
    const after = without(withTranslation(makeDoc()), 't1');
    expect(after.translations.en).not.toHaveProperty('sourceHashes');
    expect(staleTurnIds(after)).toEqual([]);
  });

  it('removes a speaker whose last turn goes; the others keep their number and default name', () => {
    const after = without(makeLargeDoc(6, 3), 't2', 't5');
    expect(after.speakers).toEqual([
      { id: 'speaker_0', label: 'Speaker 1' },
      { id: 'speaker_2', label: 'Speaker 3', number: 3 },
    ]);
    expect(after.speakers.map(speakerNumber)).toEqual([1, 3]);
    expect(after.speakers.map(defaultNameOf)).toEqual(['Speaker 1', 'Speaker 3']);
  });

  it('keeps a speaker who still has a turn, and one who already had none (D69)', () => {
    const doc = makeLargeDoc(6, 2);
    const speakers = [...doc.speakers, { id: 'speaker_2', label: 'Anna' }];
    expect(without({ ...doc, speakers }, 't2').speakers).toBe(speakers);
    expect(without({ ...doc, speakers }, 't2', 't4', 't6').speakers.map((s) => s.label)).toEqual([
      'Speaker 1',
      'Anna',
    ]);
  });

  it('ignores ids it does not know, and is null when no turn goes or none would be left', () => {
    const doc = makeDoc();
    expect(ids(without(doc, 't1', 't99'))).toEqual(['t2', 't3', 't4', 't5']);
    expect(deleteTurns(doc, new Set(['t99']))).toBeNull();
    expect(deleteTurns(doc, new Set())).toBeNull();
    expect(deleteTurns(doc, new Set(ids(doc)))).toBeNull();
  });

  it('keeps fields a newer build added (D38)', () => {
    const doc = withFutureFields(withTranslation(makeDoc()));
    const after = without(doc, 't1');
    expect(after).toEqual({
      ...doc,
      turns: doc.turns.slice(1),
      translations: {
        ...doc.translations,
        en: { ...doc.translations.en, texts: after.translations.en!.texts },
      },
    });
  });
});
