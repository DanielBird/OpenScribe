import { describe, expect, it } from 'vitest';
import {
  makeDoc,
  makeLargeDoc,
  withEditedTurn,
  withSourceHashes,
  withTranslation,
} from '../testing/transcriptDoc';
import {
  defaultNameOf,
  mergeMatched,
  mergeSameName,
  sharedNames,
  speakerNumber,
  undoMerge,
} from './speakers';
import type { Speaker, TranscriptDoc } from './transcript';

const named = (...labels: string[]): Speaker[] =>
  labels.map((label, i) => ({ id: `speaker_${i}`, label }));

/** Ten turns that go round speakers with these names. */
const docWith = (...labels: string[]): TranscriptDoc => ({
  ...makeLargeDoc(10, labels.length),
  speakers: named(...labels),
});

const merged = (doc: TranscriptDoc, speakerId: string) => {
  const result = mergeSameName(doc, speakerId);
  if (!result) throw new Error('expected a merge');
  return result;
};
const turnSpeakers = (doc: TranscriptDoc) => doc.turns.map((t) => t.speakerId);
const numbers = (doc: TranscriptDoc) => doc.speakers.map(speakerNumber);

describe('sharedNames', () => {
  const ids = (...labels: string[]) => sharedNames(named(...labels)).map((g) => g.map((s) => s.id));

  it('groups the speakers who share a name, in list order', () => {
    expect(ids('Anna', 'Ben', 'Anna', 'Ben', 'Cleo', 'Anna')).toEqual([
      ['speaker_0', 'speaker_2', 'speaker_5'],
      ['speaker_1', 'speaker_3'],
    ]);
    expect(ids('Anna', 'Ben')).toEqual([]);
  });

  it('ignores case and spaces, but not accents', () => {
    expect(ids('Anna  Berg ', 'anna berg')).toHaveLength(1);
    expect(ids('Zoë', 'Zoë')).toHaveLength(1); // the same letter, written two ways
    expect(ids('Zoë', 'Zoe')).toEqual([]);
  });
});

describe('mergeSameName', () => {
  it('gives all the turns to the first with the name, wherever it starts', () => {
    const doc = docWith('Anna', 'Ben', 'anna');
    for (const id of ['speaker_0', 'speaker_2']) {
      const { doc: after } = merged(doc, id);
      expect(after.speakers).toEqual(named('Anna', 'Ben'));
      expect(turnSpeakers(after)).toEqual(
        turnSpeakers(doc).map((s) => (s === 'speaker_2' ? 'speaker_0' : s)),
      );
    }
    expect(doc.speakers).toHaveLength(3);
  });

  it('merges three at once, and only the name asked for', () => {
    const { doc } = merged(docWith('Anna', 'Ben', 'Anna', 'Ben', 'Anna'), 'speaker_4');
    expect(doc.speakers.map((s) => s.label)).toEqual(['Anna', 'Ben', 'Ben']);
  });

  it('gives a new object only to the turns it moves, and leaves texts and English alone', () => {
    const doc = withSourceHashes(withTranslation(makeDoc({ speakers: named('Anna', 'Anna') })));
    const { doc: after } = merged(doc, 'speaker_0');
    after.turns.forEach((turn, i) => {
      const before = doc.turns[i]!;
      if (before.speakerId === 'speaker_0') expect(turn).toBe(before);
      else expect(turn).toEqual({ ...before, speakerId: 'speaker_0' });
    });
    expect(after.translations).toBe(doc.translations);
  });

  it('keeps the number of everyone else, also after a second merge', () => {
    const first = merged(
      docWith('Anna', 'Anna', 'Speaker 3', 'Ben', 'Ben', 'Speaker 6'),
      'speaker_0',
    );
    expect(numbers(first.doc)).toEqual([1, 3, 4, 5, 6]);
    expect(first.doc.speakers[0]).not.toHaveProperty('number');

    const second = merged(first.doc, 'speaker_3');
    expect(numbers(second.doc)).toEqual([1, 3, 4, 6]);
    expect(second.doc.speakers.map(defaultNameOf)).toEqual([
      'Speaker 1',
      'Speaker 3',
      'Speaker 4',
      'Speaker 6',
    ]);
  });

  it('also merges a speaker without turns', () => {
    const doc = { ...docWith('Anna'), speakers: named('Anna', 'Anna') };
    expect(merged(doc, 'speaker_0').doc.speakers).toEqual(named('Anna'));
  });

  it('is null when nobody shares the name, or the speaker is unknown', () => {
    expect(mergeSameName(docWith('Anna', 'Ben'), 'speaker_0')).toBeNull();
    expect(mergeSameName(docWith('Anna', 'Anna'), 'speaker_9')).toBeNull();
  });
});

describe('undoMerge', () => {
  const doc = docWith('Anna', 'Anna', 'Speaker 3');

  it('brings back the speakers and their turns', () => {
    const { doc: after, undo } = merged(doc, 'speaker_0');
    expect(undo.by).toBe('name');
    expect(undoMerge(after, undo)).toEqual(doc);
  });

  it('keeps what has changed since', () => {
    const { doc: after, undo } = merged(doc, 'speaker_0');
    // t2 was moved and then given to Speaker 3; t5 was moved too. t1 was always the first Anna's.
    const given = after.turns.map((t) => (t.id === 't2' ? { ...t, speakerId: 'speaker_2' } : t));
    const changed = withTranslation(
      withEditedTurn(
        {
          ...after,
          turns: given,
          speakers: after.speakers.map((s) => (s.id === 'speaker_2' ? { ...s, label: 'Ben' } : s)),
        },
        't5',
        'Edited.',
      ),
    );
    const back = undoMerge(changed, undo)!;
    expect(back.speakers).toEqual(named('Anna', 'Anna', 'Ben'));
    expect(back.turns.find((t) => t.id === 't1')?.speakerId).toBe('speaker_0');
    expect(back.turns.find((t) => t.id === 't2')?.speakerId).toBe('speaker_2');
    expect(back.turns.find((t) => t.id === 't5')).toMatchObject({
      speakerId: 'speaker_1',
      text: 'Edited.',
    });
    expect(back.translations).toBe(changed.translations);
  });

  it('is null for another transcript, or one without the merge', () => {
    const { doc: after, undo } = merged(doc, 'speaker_0');
    expect(undoMerge({ ...after, id: 'other' }, undo)).toBeNull();
    expect(undoMerge(doc, undo)).toBeNull();
    expect(undoMerge({ ...after, speakers: after.speakers.slice(1) }, undo)).toBeNull();
  });
});

describe('mergeMatched', () => {
  const id = (n: number) => `speaker_${n - 1}`;
  /** Speaker numbers, 1-based: who → the earlier speaker they are. */
  const match = (doc: TranscriptDoc, pairs: Record<number, number>) =>
    mergeMatched(doc, new Map(Object.entries(pairs).map(([who, is]) => [id(Number(who)), id(is)])));
  const matched = (doc: TranscriptDoc, pairs: Record<number, number>) => {
    const result = match(doc, pairs);
    if (!result) throw new Error('expected a merge');
    return result;
  };
  const labels = (doc: TranscriptDoc) => doc.speakers.map((s) => s.label);
  const plain = docWith('Speaker 1', 'Speaker 2', 'Speaker 3', 'Speaker 4', 'Speaker 5');

  it('merges several at once, and the others keep their numbers', () => {
    const { doc, undo } = matched(plain, { 3: 1, 5: 2 });
    expect(undo.by).toBe('match');
    expect(labels(doc)).toEqual(['Speaker 1', 'Speaker 2', 'Speaker 4']);
    expect(numbers(doc)).toEqual([1, 2, 4]);
    expect(turnSpeakers(doc).slice(0, 5)).toEqual([id(1), id(2), id(1), id(4), id(2)]);
    expect(undoMerge(doc, undo)).toEqual(plain);
  });

  it('merges two into one, also where one is matched to the other', () => {
    for (const pairs of [
      { 3: 1, 4: 1 },
      { 3: 1, 4: 3 },
    ]) {
      const { doc, undo } = matched(plain, pairs);
      expect(turnSpeakers(doc).slice(0, 5)).toEqual([id(1), id(2), id(1), id(1), id(5)]);
      expect(undoMerge(doc, undo)).toEqual(plain);
    }
  });

  it('ignores a match with a later speaker, with themselves, and unknown ones', () => {
    const none: Record<number, number>[] = [{ 1: 3 }, { 2: 2 }, { 9: 1 }, { 3: 9 }, {}];
    for (const pairs of none) expect(match(plain, pairs)).toBeNull();
    expect(labels(matched(plain, { 1: 2, 2: 1 }).doc)).toHaveLength(4);
  });

  it('keeps the earlier name, or the first typed one if the earlier was not typed', () => {
    const name = (first: string, second: string, third: string) =>
      labels(matched(docWith(first, second, third), { 2: 1, 3: 1 }).doc);
    expect(name('Anna', 'Speaker 2', 'Speaker 3')).toEqual(['Anna']);
    expect(name('Anna', 'Ben', 'Speaker 3')).toEqual(['Anna']);
    expect(name('Speaker 1', 'Speaker 2', 'Cleo')).toEqual(['Cleo']);
    expect(name('Speaker 1', 'Ben', 'Cleo')).toEqual(['Ben']);
  });

  it('knows a default name by the number, not the place in the list', () => {
    const doc = docWith('Speaker 2', 'Anna');
    doc.speakers[0]!.number = 2;
    expect(doc.speakers.map(speakerNumber)).toEqual([2, 2]);
    expect(labels(matched(doc, { 2: 1 }).doc)).toEqual(['Anna']);
  });

  describe('undone', () => {
    const doc = docWith('Speaker 1', 'Speaker 2', 'Anna', 'Ben');
    const { doc: after, undo } = matched(doc, { 3: 1, 4: 2 });

    it('gives a name that was carried over back to its speaker', () => {
      expect(labels(after)).toEqual(['Anna', 'Ben']);
      expect(undoMerge(after, undo)).toEqual(doc);
    });

    it('keeps a rename, an edited text, and a turn given to somebody else', () => {
      // t3 was Anna's and t4 Ben's: t3 went to Speaker 1, and is given to Speaker 2, who also got turns.
      const changed = withEditedTurn(
        {
          ...after,
          speakers: after.speakers.map((s) => (s.id === id(1) ? { ...s, label: 'Dora' } : s)),
          turns: after.turns.map((t) => (t.id === 't3' ? { ...t, speakerId: id(2) } : t)),
        },
        't4',
        'Edited.',
      );
      const back = undoMerge(changed, undo)!;
      expect(labels(back)).toEqual(['Dora', 'Speaker 2', 'Anna', 'Ben']);
      expect(turnSpeakers(back).slice(0, 4)).toEqual([id(1), id(2), id(2), id(4)]);
      expect(back.turns[3]!.text).toBe('Edited.');
    });

    it('is null when one of those who got turns is gone, or the merge is not in it', () => {
      expect(undoMerge({ ...after, speakers: after.speakers.slice(1) }, undo)).toBeNull();
      expect(undoMerge(doc, undo)).toBeNull();
    });
  });
});
