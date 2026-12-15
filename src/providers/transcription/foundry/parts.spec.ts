import { describe, expect, it } from 'vitest';
import { said, talk } from '../../../testing/foundrySpeech';
import { MAX_PART_BYTES } from './limits';
import {
  durationOf,
  firstNewSec,
  partBlob,
  partsLeft,
  planPart,
  spanAt,
  wholePart,
  type ConvertedAudio,
  type Part,
} from './parts';
import type { StitchedWord } from './types';

const HOUR = 3600;

/** The shape of a recording `sec` long. */
const recording = (sec: number, sampleRate = 16_000) => ({
  bytes: 44 + Math.round(sec * sampleRate) * 2,
  sampleRate,
  dataStart: 44,
});

/** Every part of a recording in which everybody in `known` has already spoken. */
function allParts(audio: ReturnType<typeof recording>, known: readonly StitchedWord[] = []) {
  const maxNewSec = firstNewSec(audio);
  const parts: Part[] = [];
  for (let from = 0; from < durationOf(audio); from = parts.at(-1)!.newTo) {
    parts.push(planPart(audio, from, maxNewSec, known));
  }
  return parts;
}
const lengthOf = (part: Part) => part.spans.reduce((sum, span) => sum + span.length, 0);

describe('cutting a recording into parts', () => {
  it('keeps an hour whole and cuts a second more in two', () => {
    expect(allParts(recording(HOUR))).toEqual([wholePart(HOUR)]);
    const two = allParts(recording(HOUR + 1));
    expect(two.map((p) => [p.newFrom, p.newTo])).toEqual([
      [0, 1800.5],
      [1800.5, 3601],
    ]);
  });

  it('makes equal parts that cover the recording', () => {
    const parts = allParts(recording(3 * HOUR));
    expect(parts.map((p) => p.newTo)).toEqual([2700, 5400, 8100, 10_800]);
  });

  it.each([7200.1234, 12_345.6789, 10 * HOUR])('ends at the end: %s s', (sec) => {
    const audio = recording(sec, 44_100);
    const parts = allParts(audio);
    expect(parts).toHaveLength(partsLeft(audio, 0, firstNewSec(audio)));
    expect(parts.at(-1)!.newTo).toBe(durationOf(audio));
    parts.slice(1).forEach((part, i) => expect(part.newFrom).toBe(parts[i]!.newTo));
  });

  it('cuts what is left again when parts get shorter', () => {
    const audio = recording(3 * HOUR);
    expect(partsLeft(audio, 2700, 1350)).toBe(6);
    const part = planPart(audio, 2700, 1350, []);
    expect([part.newFrom, part.newTo]).toEqual([2700, 4050]);
  });
});

describe('a part’s lead-in', () => {
  const audio = recording(2 * HOUR);
  const second = (known: readonly StitchedWord[]) => planPart(audio, HOUR, HOUR, known);

  it('is the overlap when everybody talks in it', () => {
    const known = [...talk(0, 3000, 3500), ...talk(1, 3500, 3600)];
    expect(second(known).spans).toEqual([{ partStart: 0, recordingStart: 3420, length: 3780 }]);
  });

  it('starts with a clip of a speaker who is quiet in the overlap, then silence', () => {
    const known = [...talk(1, 100, 106), ...talk(0, 106, 3600)];
    const [clip, gap, main, ...rest] = planPart(audio, HOUR, 3000, known).spans;
    expect(clip).toMatchObject({ partStart: 0, recordingStart: 100 });
    expect(clip!.length).toBeCloseTo(5.9, 3);
    expect(gap).toMatchObject({ recordingStart: null, length: 1 });
    expect(main!.recordingStart).toBe(3420);
    expect(main!.partStart).toBeCloseTo(clip!.length + 1, 9);
    expect(rest).toEqual([]);
  });

  it('takes the 11 s in which the speaker says most, with nobody in between', () => {
    const known = [
      ...talk(1, 100, 104),
      said('no', 104, 0),
      ...talk(1, 105, 109), // with the first stretch more than any other, but interrupted
      ...talk(0, 110, 900),
      ...[900, 905, 910].map((t) => said('slow', t, 1)),
      ...talk(0, 920, 1000),
      ...talk(1, 1000, 1030),
      ...talk(0, 1030, 3600),
    ];
    const [clip] = planPart(audio, HOUR, 3000, known).spans;
    expect(clip!.recordingStart).toBeGreaterThanOrEqual(1000);
    expect(clip!.length).toBeLessThanOrEqual(11);
    expect(clip!.length).toBeGreaterThan(10);
  });

  it('takes a stretch in which nobody talks at the same time over a longer one', () => {
    const known = [
      ...talk(1, 100, 109),
      ...talk(0, 110, 400),
      // Two phrases at once come one after the other in a reply.
      ...talk(1, 400, 411),
      ...talk(0, 403, 410),
      ...talk(0, 411, 3600),
    ];
    const [clip] = planPart(audio, HOUR, 3000, known).spans;
    expect(clip!.recordingStart).toBe(100);
  });

  it('puts up with a short interruption for a much longer clip', () => {
    const known = [
      ...talk(1, 100, 102),
      ...talk(0, 103, 400),
      ...talk(1, 400, 411),
      said('Mhm', 405, 0, 0.3),
      ...talk(0, 412, 3600),
    ];
    const [clip] = planPart(audio, HOUR, 3000, known).spans;
    expect(clip!.recordingStart).toBe(400);
  });

  it('has a clip of somebody who is always talked over', () => {
    const known = [...talk(0, 0, 3600), ...talk(1, 500, 505)];
    const [clip] = planPart(audio, HOUR, 3000, known).spans;
    expect(clip!.recordingStart).toBe(500);
    expect(clip!.length).toBeGreaterThan(4);
  });

  it('has no clip of somebody heard only in the overlap', () => {
    const known = [...talk(0, 0, 3500), said('Hello', 3500, 1), ...talk(0, 3501, 3600)];
    expect(planPart(audio, HOUR, 3000, known).spans).toHaveLength(1);
  });

  it.each([
    [16_000, 35],
    [48_000, 35],
    [192_000, 35],
    [16_000, 80], // more than MAI tells apart, after some were taken for new ones
  ])('never makes a part over an hour or 250 MB: %s Hz, %s speakers', (sampleRate, people) => {
    const known = Array.from({ length: people }, (_, i) => talk(i, i * 12, i * 12 + 11.2)).flat();
    const long = recording(10 * HOUR, sampleRate);
    const parts = allParts(long, known).slice(1);
    for (const part of parts) {
      expect(lengthOf(part)).toBeLessThanOrEqual(HOUR + 1e-6);
      expect(44 + lengthOf(part) * sampleRate * 2).toBeLessThanOrEqual(MAX_PART_BYTES + 1);
      // Every span is whole samples.
      for (const { length } of part.spans) {
        expect(Math.abs(length * sampleRate - Math.round(length * sampleRate))).toBeLessThan(1e-3);
      }
    }
    const clips = parts[0]!.spans.filter((s) => s.recordingStart === null).length;
    expect(clips).toBeGreaterThan(0);
    if (people === 35 && sampleRate <= 48_000) expect(clips).toBe(35);
  });
});

describe('a time of the part', () => {
  const part: Part = {
    spans: [
      { partStart: 0, recordingStart: 100, length: 5 },
      { partStart: 5, recordingStart: null, length: 1 },
      { partStart: 6, recordingStart: 3420, length: 3000 },
    ],
    newFrom: 3600,
    newTo: 6420,
  };
  it.each([
    [0, 100],
    [4.9, 100],
    [5.5, null],
    [6, 3420],
    [3010, 3420], // just past the end
  ])('%s s falls in the span from %s s', (sec, recordingStart) => {
    expect(spanAt(part, sec)?.recordingStart).toBe(recordingStart);
  });
});

describe('a part as a file', () => {
  it('is a WAV with the right samples', async () => {
    const sampleRate = 10; // 4 s of samples that are their own number
    const samples = Int16Array.from({ length: 40 }, (_, i) => i);
    const file = new Blob([new Uint8Array(50), samples]);
    const ranges: [number, number][] = [];
    const audio: ConvertedAudio = {
      bytes: file.size,
      sampleRate,
      dataStart: 50,
      read: async (start, length) => {
        ranges.push([start, length]);
        return file.slice(start, start + length);
      },
    };
    const part: Part = {
      spans: [
        { partStart: 0, recordingStart: 0.5, length: 0.3 },
        { partStart: 0.3, recordingStart: null, length: 0.2 },
        { partStart: 0.5, recordingStart: 3, length: 1 },
      ],
      newFrom: 3.5,
      newTo: 4,
    };
    const blob = await partBlob(audio, part);
    expect(blob.type).toBe('audio/wav');
    const bytes = await blob.arrayBuffer();
    expect(bytes.byteLength).toBe(44 + 30);

    const view = new DataView(bytes);
    const text = (at: number) => String.fromCharCode(...new Uint8Array(bytes, at, 4));
    expect([text(0), text(8), text(12), text(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data']);
    expect([view.getUint32(4, true), view.getUint32(40, true)]).toEqual([66, 30]);
    expect([20, 22, 32, 34].map((at) => view.getUint16(at, true))).toEqual([1, 1, 2, 16]);
    expect([24, 28].map((at) => view.getUint32(at, true))).toEqual([10, 20]);
    const data = [...new Int16Array(bytes.slice(44))];
    expect(data).toEqual([5, 6, 7, 0, 0, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39]);
    expect(ranges).toEqual([
      [60, 6],
      [110, 20],
    ]);
  });
});
