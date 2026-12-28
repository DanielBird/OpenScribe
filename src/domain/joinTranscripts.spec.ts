import { describe, expect, it } from 'vitest';
import { buildJoinedTranscriptDoc, type TranscribedFile } from './joinTranscripts';
import { fileIndexAt } from './sessionSource';
import type { NormalizedToken, NormalizedTranscription } from './tokens';
import type { TranscriptDoc, TranscriptionRequestInfo } from './transcript';

const REQUEST: TranscriptionRequestInfo = {
  provider: 'elevenlabs',
  model: 'scribe_v2',
  languageHint: 'auto',
  numSpeakers: null,
  zeroRetention: false,
  keyterms: [],
};

const word = (
  text: string,
  start: number | null,
  end: number | null,
  speakerId: string | null = 'speaker_0',
): NormalizedToken => ({ text, start, end, speakerId, kind: 'word', logprob: null });

/** A file of `length` seconds, as the engine reports it. */
const file = (
  tokens: NormalizedToken[],
  length: number | null,
  result: Partial<NormalizedTranscription> = {},
  probed: number | null = null,
): TranscribedFile => ({
  source: {
    fileName: 'part.mp3',
    fileSize: 100,
    mimeType: 'audio/mpeg',
    lastModified: 1,
    durationSec: probed,
  },
  result: {
    providerTranscriptId: null,
    languageCode: 'deu',
    languageProbability: 0.9,
    audioDurationSec: length,
    tokens,
    ...result,
  },
});

/** Joins the files, and checks what must hold for any joined transcript. */
function join(files: TranscribedFile[], request = REQUEST): TranscriptDoc {
  const doc = buildJoinedTranscriptDoc('Session', files, request, {
    now: () => new Date('2026-12-28T09:00:00.000Z'),
    uuid: () => 'doc-uuid',
  });
  const sources = doc.source.files!;

  expect(sources).toHaveLength(files.length);
  sources.forEach((source, i) => {
    expect(fileIndexAt(sources, source.start)).toBe(i);
    const end = source.start + source.durationSec;
    expect(end).toBe(sources[i + 1]?.start ?? doc.source.durationSec);
  });
  expect(doc.result.audioDurationSec).toBe(doc.source.durationSec);

  let previous = 0;
  for (const turn of doc.turns) {
    const index = fileIndexAt(sources, turn.start);
    const own = sources[index]!;
    expect(turn.speakerId).toMatch(new RegExp(`^f${index + 1}-`));
    expect(turn.start).toBeGreaterThanOrEqual(previous);
    previous = turn.start;
    for (const { start, end } of [turn, ...turn.words]) {
      expect(start).toBeGreaterThanOrEqual(own.start);
      expect(end).toBeGreaterThanOrEqual(start);
      expect(end).toBeLessThanOrEqual(own.start + own.durationSec);
    }
  }
  expect(doc.turns.map((t) => t.id)).toEqual(doc.turns.map((_, i) => `t${i + 1}`));
  expect(new Set(doc.speakers.map((s) => s.id)).size).toBe(doc.speakers.length);
  return doc;
}

const starts = (doc: TranscriptDoc) => doc.source.files!.map((f) => f.start);
const turnsOf = (doc: TranscriptDoc) => doc.turns.map((t) => [t.speakerId, t.start, t.text]);

describe('buildJoinedTranscriptDoc', () => {
  it('records the session and each of its files', () => {
    const first = file([word('A', 0, 1)], 10, { providerTranscriptId: 'one' });
    const second = file([word('B', 0, 1)], 20, { providerTranscriptId: 'two' });
    first.source = { ...first.source, fileName: 'a.mp3', lastModified: 5 };
    second.source = { ...second.source, fileName: 'b.wav', fileSize: 50, mimeType: 'audio/wav' };

    const { turns: _turns, speakers: _speakers, ...rest } = join([first, second]);
    expect(rest).toEqual({
      schemaVersion: 1,
      id: 'doc-uuid',
      createdAt: '2026-12-28T09:00:00.000Z',
      source: {
        fileName: 'Session',
        fileSize: 150,
        mimeType: '',
        lastModified: 5,
        durationSec: 30,
        files: [
          {
            fileName: 'a.mp3',
            fileSize: 100,
            mimeType: 'audio/mpeg',
            lastModified: 5,
            start: 0,
            durationSec: 10,
            providerTranscriptId: 'one',
          },
          {
            fileName: 'b.wav',
            fileSize: 50,
            mimeType: 'audio/wav',
            lastModified: 1,
            start: 10,
            durationSec: 20,
            providerTranscriptId: 'two',
          },
        ],
      },
      request: REQUEST,
      result: {
        providerTranscriptId: null,
        languageCode: 'deu',
        languageProbability: 0.9,
        audioDurationSec: 30,
      },
      translations: {},
    });
  });

  it('runs the clock, the turn ids and the default names on, and keeps the speakers apart', () => {
    const doc = join([
      file([word('A', 1, 2), word('B', 3, 4, 'speaker_1')], 10),
      file([word('C', 1, 2, 'speaker_1')], 10),
      file([word('D', 1, 2)], 10),
    ]);
    expect(turnsOf(doc)).toEqual([
      ['f1-speaker_0', 1, 'A'],
      ['f1-speaker_1', 3, 'B'],
      ['f2-speaker_1', 11, 'C'],
      ['f3-speaker_0', 21, 'D'],
    ]);
    expect(doc.speakers).toEqual([
      { id: 'f1-speaker_0', label: 'Speaker 1' },
      { id: 'f1-speaker_1', label: 'Speaker 2' },
      { id: 'f2-speaker_1', label: 'Speaker 3' },
      { id: 'f3-speaker_0', label: 'Speaker 4' },
    ]);
  });

  it('keeps words without a speaker or a time in their own file', () => {
    const doc = join([
      file([word('A', 1, 2, null)], 10),
      file([word('B', null, null, null), word(' C', 3, 4, null)], 10),
      file([word('D', null, null)], 10),
    ]);
    expect(turnsOf(doc)).toEqual([
      ['f1-speaker_0', 1, 'A'],
      ['f2-speaker_0', 13, 'B C'],
      ['f3-speaker_0', 20, 'D'],
    ]);
  });

  it('moves the words of a turn too, and holds a negative time at the start of its file', () => {
    const doc = join([
      file([word('A', 0, 1)], 10),
      file([word('B', -0.5, -0.2), word(' C', -0.1, 0.4), word(' D', 0.5, 0.9)], 10),
    ]);
    expect(doc.turns[1]).toMatchObject({ start: 10, end: 10.9, text: 'B C D' });
    expect(doc.turns[1]!.words.map((w) => [w.start, w.end])).toEqual([
      [10, 10],
      [10, 10.4],
      [10.5, 10.9],
    ]);
  });

  describe('the length of a file', () => {
    const second = file([word('B', 0, 1)], 5);
    const startAfter = (first: TranscribedFile) => starts(join([first, second]))[1];

    it('is what the engine reports, or else the probe, or else where its words end', () => {
      expect(startAfter(file([word('A', 0, 1)], 10, {}, 12))).toBe(10);
      expect(startAfter(file([word('A', 0, 1)], null, {}, 12))).toBe(12);
      expect(startAfter(file([word('A', 0, 1)], null))).toBe(1);
    });

    it('is never less than its words need', () => {
      expect(startAfter(file([word('A', 0, 11)], 10))).toBe(11);
      // The longest word isn't the last one.
      expect(startAfter(file([word('A', 0, 12), word('B', 9, 10, 'speaker_1')], 10))).toBe(12);
    });

    it('ignores a length that is not one', () => {
      for (const length of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(startAfter(file([], length, {}, 12))).toBe(12);
      }
    });

    it('is slightly more when the last word has no length and ends the file', () => {
      expect(startAfter(file([word('A', 10, 10)], 10))).toBe(10.001);
    });

    it('holds after awkward offsets', () => {
      const files = Array.from({ length: 20 }, (_, i) => {
        const at = 3599.1 + i / 7;
        return file([word('A', 0, 0.1), word('B', at, at, 'speaker_1')], at);
      });
      expect(join(files).turns).toHaveLength(40);
    });
  });

  describe('a file without speech', () => {
    const silent = file([], 60);
    const spoken = file([word('A', 1, 2)], 10);

    it('takes its time, first, in the middle and last', () => {
      expect(turnsOf(join([silent, spoken]))).toEqual([['f2-speaker_0', 61, 'A']]);
      expect(join([silent, spoken]).speakers[0]?.label).toBe('Speaker 1');
      expect(starts(join([spoken, silent, spoken]))).toEqual([0, 10, 70]);
      expect(join([spoken, silent]).source.durationSec).toBe(70);
    });

    it('takes a moment when nothing knows its length', () => {
      expect(starts(join([file([], null), spoken]))).toEqual([0, 0.001]);
    });

    it('can be all there is', () => {
      const doc = join([silent, silent]);
      expect(doc.turns).toEqual([]);
      expect(doc.speakers).toEqual([]);
      expect(doc.result.languageCode).toBe('deu');
    });
  });

  describe('the language', () => {
    const talk = (
      languageCode: string,
      length: number,
      languageProbability: number | null = 0.9,
      tokens = [word('A', 0, 1)],
    ) => file(tokens, length, { languageCode, languageProbability });
    const language = (files: TranscribedFile[], request = REQUEST) => {
      const { languageCode, languageProbability } = join(files, request).result;
      return [languageCode, languageProbability];
    };

    it('is the one they agree on, with the lowest probability', () => {
      expect(language([talk('deu', 10, 0.9), talk('deu', 20, 0.7)])).toEqual(['deu', 0.7]);
      expect(language([talk('deu', 10), talk('de', 20)])).toEqual(['deu', 0.9]);
    });

    it('is the one with the most audio if they differ, the first in a tie', () => {
      const files = [talk('eng', 15), talk('deu', 10), talk('deu', 10)];
      expect(language(files)).toEqual(['deu', null]);
      expect(language([talk('eng', 10), talk('deu', 10)])).toEqual(['eng', null]);
    });

    it('does not come from a silent file, or one that reports none', () => {
      expect(language([talk('eng', 500, 0.1, []), talk('deu', 10)])).toEqual(['deu', 0.9]);
      expect(language([talk('', 500, null), talk('deu', 10)])).toEqual(['deu', null]);
      expect(language([talk('', 5, null), talk('', 10, null)])).toEqual(['', null]);
    });

    it('has no probability if one file reports none', () => {
      expect(language([talk('deu', 10, null), talk('deu', 10)])).toEqual(['deu', null]);
    });

    it('is the one chosen on Setup, if there is one (D68)', () => {
      const request = { ...REQUEST, languageHint: 'fr' };
      expect(language([talk('deu', 10), talk('deu', 10)], request)[0]).toBe('fr');
    });
  });

  it('needs two files', () => {
    for (const files of [[], [file([], 10)]]) {
      expect(() => buildJoinedTranscriptDoc('Session', files, REQUEST)).toThrow();
    }
  });
});
