import { describe, expect, it } from 'vitest';
import { makeDoc, makeJoinedDoc } from '../testing/transcriptDoc';
import { deleteTurns } from './deleteTurns';
import {
  answersFrom,
  canMatchSpeakers,
  distinctNames,
  matchQuestions,
  speakersByFile,
} from './speakerMatching';
import { mergeMatched, undoMerge } from './speakers';
import type { TranscriptDoc } from './transcript';

/**
 * A session of `files` recordings of 10 s, with a turn for each of `speech`: the file it is in and the speaker's number. As
 * after a run, unless `speech` gives somebody a turn elsewhere. `count` speakers in all.
 */
function session(files: number, count: number, speech: readonly [file: number, who: number][]) {
  const doc = makeJoinedDoc();
  const file = doc.source.files![0]!;
  return {
    ...doc,
    source: {
      ...doc.source,
      files: Array.from({ length: files }, (_, i) => ({
        ...file,
        fileName: `part${i + 1}`,
        start: i * 10,
        durationSec: 10,
      })),
    },
    speakers: Array.from({ length: count }, (_, i) => ({
      id: `s${i + 1}`,
      label: `Speaker ${i + 1}`,
    })),
    turns: speech.map(([at, who], i) => ({
      ...doc.turns[0]!,
      id: `t${i + 1}`,
      speakerId: `s${who}`,
      start: (at - 1) * 10 + i / 10,
      end: (at - 1) * 10 + i / 10 + 0.1,
    })),
  } satisfies TranscriptDoc;
}

const listed = (doc: TranscriptDoc) =>
  speakersByFile(doc).map(({ file, speakers }) => [
    file.fileName,
    ...speakers.map(({ speaker }) => speaker.id),
  ]);
const questionsOf = (doc: TranscriptDoc) => matchQuestions(speakersByFile(doc));
const ids = (map: ReadonlyMap<string, readonly { speaker: { id: string } }[]>) =>
  Object.fromEntries([...map].map(([id, all]) => [id, all.map(({ speaker }) => speaker.id)]));
const picks = (pairs: Record<string, string>) => new Map(Object.entries(pairs));

/** Three files with two speakers each. */
const SIX = session(3, 6, [
  [1, 1],
  [1, 2],
  [2, 3],
  [2, 4],
  [3, 5],
  [3, 6],
]);

describe('speakersByFile', () => {
  it('lists each speaker under the file of their first turn', () => {
    expect(listed(makeJoinedDoc())).toEqual([
      ['part1.mp3', 'f1-speaker_0', 'f1-speaker_1'],
      ['part2.mp3', 'f2-speaker_0', 'f2-speaker_1'],
    ]);
    // Speaker 1 is in both, as after a matching.
    const both = session(2, 2, [
      [1, 1],
      [2, 1],
      [2, 2],
    ]);
    expect(listed(both)).toEqual([
      ['part1', 's1'],
      ['part2', 's2'],
    ]);
  });

  it('leaves out files without speakers, and speakers without turns', () => {
    const doc = session(3, 3, [
      [2, 1],
      [3, 2],
    ]);
    expect(listed(doc)).toEqual([
      ['part2', 's1'],
      ['part3', 's2'],
    ]);
  });

  it('goes by the turns after some were deleted or given to others', () => {
    const deleted = deleteTurns(SIX, new Set(['t1', 't2']))!;
    expect(listed(deleted)[0]).toEqual(['part2', 's3', 's4']);
    const given = {
      ...SIX,
      turns: SIX.turns.map((t) => (t.id === 't1' ? { ...t, speakerId: 's5' } : t)),
    };
    expect(listed(given)).toEqual([
      ['part1', 's2', 's5'],
      ['part2', 's3', 's4'],
      ['part3', 's6'],
    ]);
  });

  it('is empty for one recording', () => {
    expect(speakersByFile(makeDoc())).toEqual([]);
    expect(canMatchSpeakers(makeDoc())).toBe(false);
  });
});

describe('matchQuestions', () => {
  it('asks about everyone after the first file with speech, with those listed before them', () => {
    expect(ids(questionsOf(SIX))).toEqual({
      s3: ['s1', 's2'],
      s4: ['s1', 's2', 's3'],
      s5: ['s1', 's2', 's3', 's4'],
      s6: ['s1', 's2', 's3', 's4', 's5'],
    });
  });

  it('has none when everyone is in one file', () => {
    expect(canMatchSpeakers(SIX)).toBe(true);
    const oneFile = session(3, 2, [
      [2, 1],
      [2, 2],
      [3, 1],
    ]);
    expect(canMatchSpeakers(oneFile)).toBe(false);
  });
});

describe('answersFrom', () => {
  const questions = questionsOf(SIX);

  it('takes whoever is matched out of the later menus', () => {
    const { matches, options } = answersFrom(questions, picks({ s3: 's1', s4: 's1' }));
    expect(Object.fromEntries(matches)).toEqual({ s3: 's1', s4: 's1' });
    expect(ids(options)).toEqual({
      s3: ['s1', 's2'],
      s4: ['s1', 's2'],
      s5: ['s1', 's2'],
      s6: ['s1', 's2', 's5'],
    });
  });

  it('follows a choice that is somebody else, for as long as they are', () => {
    const matchesOf = (pairs: Record<string, string>) =>
      Object.fromEntries(answersFrom(questions, picks(pairs)).matches);
    expect(matchesOf({ s5: 's3' })).toEqual({ s5: 's3' });
    expect(matchesOf({ s5: 's3', s3: 's1' })).toEqual({ s3: 's1', s5: 's1' });
    expect(matchesOf({ s6: 's5', s5: 's3', s3: 's2' })).toEqual({ s3: 's2', s5: 's2', s6: 's2' });
  });

  it('ignores a choice that was not offered', () => {
    expect(
      answersFrom(questions, picks({ s3: 's5', s4: 's4', s1: 's2', s9: 's1' })).matches.size,
    ).toBe(0);
  });
});

describe('with mergeMatched', () => {
  /** Every way to give the turns of six speakers' first three files' turns to others, one or two at a time. */
  function reassigned(): TranscriptDoc[] {
    const give = (doc: TranscriptDoc, turnId: string, speakerId: string): TranscriptDoc => ({
      ...doc,
      turns: doc.turns.map((t) => (t.id === turnId ? { ...t, speakerId } : t)),
    });
    const once = SIX.turns.flatMap((turn) =>
      SIX.speakers.map((speaker) => give(SIX, turn.id, speaker.id)),
    );
    return [SIX, ...once, ...once.flatMap((doc) => [give(doc, 't1', 's6'), give(doc, 't6', 's1')])];
  }

  it('merges every option that is offered, and undoes it exactly', () => {
    let tried = 0;
    for (const doc of reassigned()) {
      const questions = questionsOf(doc);
      for (const [id, candidates] of questions) {
        for (const { speaker } of candidates) {
          const { matches } = answersFrom(questions, picks({ [id]: speaker.id }));
          const { doc: after, undo } = mergeMatched(doc, matches)!;
          expect(after.speakers.some((s) => s.id === id)).toBe(false);
          expect(after.turns.map((t) => t.speakerId)).toEqual(
            doc.turns.map((t) => (t.speakerId === id ? speaker.id : t.speakerId)),
          );
          expect(undoMerge(after, undo)).toEqual(doc);
          tried++;
        }
      }
    }
    expect(tried).toBeGreaterThan(500);
  });

  it('merges all the answers at once as they were shown', () => {
    for (const doc of reassigned()) {
      const questions = questionsOf(doc);
      // Everyone is the last one they can be: the longest chains.
      const last = [...questions].map(([id, all]) => [id, all.at(-1)!.speaker.id] as const);
      const { matches, options } = answersFrom(questions, new Map(last));
      if (matches.size === 0) continue;
      for (const [id, match] of matches) {
        expect(options.get(id)!.map(({ speaker }) => speaker.id)).toContain(match);
      }
      const after = mergeMatched(doc, matches)!.doc;
      expect(after.turns.map((t) => t.speakerId)).toEqual(
        doc.turns.map((t) => matches.get(t.speakerId) ?? t.speakerId),
      );
    }
  });
});

describe('distinctNames', () => {
  it('adds the default name to a name that several have', () => {
    const labels = ['Anna', 'Ben', 'anna ', 'Speaker 4'];
    const speakers = labels.map((label, i) => ({ id: `s${i + 1}`, label }));
    expect([...distinctNames(speakers).values()]).toEqual([
      'Anna (Speaker 1)',
      'Ben',
      'anna  (Speaker 3)',
      'Speaker 4',
    ]);
  });
});
