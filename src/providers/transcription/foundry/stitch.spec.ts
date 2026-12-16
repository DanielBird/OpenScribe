import { describe, expect, it } from 'vitest';
import { randomFrom, replyTo, said, talk } from '../../../testing/foundrySpeech';
import { durationOf, firstNewSec, planPart, wholePart, type Part } from './parts';
import { stitch } from './stitch';
import type { ReplyWord, StitchedWord } from './types';

const RATE = 16_000;
const recording = (sec: number) => ({
  bytes: 44 + sec * RATE * 2,
  sampleRate: RATE,
  dataStart: 44,
});

/** The second of two 1000 s parts, whose overlap is 820–1000 s, so the cut is between 850 and 970 s. */
const second = (known: readonly StitchedWord[]) => planPart(recording(2000), 1000, 1000, known);
const until = (words: readonly StitchedWord[], sec: number) => words.filter((w) => w.end <= sec);
const texts = (words: readonly ReplyWord[]) => words.map((w) => w.text);
/** Who says the words from `from` on. */
const speakersFrom = (words: readonly StitchedWord[], from: number) => [
  ...new Set(words.filter((w) => w.start >= from).map((w) => w.speaker)),
];

describe('the first part', () => {
  it('numbers the speakers as they appear', () => {
    const words = [said('a', 0, 7), said('b', 1, 3), said('c', 2, 7)];
    expect(stitch([], wholePart(10), words).map((w) => w.speaker)).toEqual([0, 1, 0]);
  });

  it('is one speaker when the reply names none', () => {
    const words: ReplyWord[] = [said('a', 0, 0), said('b', 1, 0)].map((w) => ({
      ...w,
      speaker: null,
    }));
    expect(stitch([], wholePart(), words).map((w) => w.speaker)).toEqual([0, 0]);
  });
});

describe('the speakers of a later part', () => {
  it('are recognised when the labels are swapped', () => {
    const truth = [...talk(0, 0, 900), ...talk(1, 901, 1500), ...talk(0, 1501, 2000)];
    const soFar = until(truth, 1000);
    const part = second(soFar);
    const joined = stitch(soFar, part, replyTo(part, truth, { label: (s) => 1 - s }));
    expect(joined).toEqual(truth);
  });

  it('are recognised from a clip alone', () => {
    const truth = [...talk(1, 0, 10), ...talk(0, 11, 1500), ...talk(1, 1501, 2000)];
    const soFar = until(truth, 1000);
    const part = second(soFar);
    expect(part.spans).toHaveLength(3);
    const joined = stitch(soFar, part, replyTo(part, truth, { label: (s) => s + 5 }));
    expect(joined).toEqual(truth);
  });

  it('are new when nobody in the lead-in is like them', () => {
    const truth = [...talk(0, 0, 1500), ...talk(1, 1501, 2000)];
    const soFar = until(truth, 1000);
    const part = second(soFar);
    expect(stitch(soFar, part, replyTo(part, truth))).toEqual(truth);
  });

  it('aren’t joined when two labels claim one speaker: the second is new', () => {
    const truth = [...talk(0, 0, 2000)];
    const soFar = until(truth, 1000);
    const part = second(soFar);
    // MAI hears one person as two, changing at 950 s.
    const words = replyTo(part, truth).map((w) => ({
      ...w,
      speaker: w.start + 820 < 950 ? 0 : 1,
    }));
    const joined = stitch(soFar, part, words);
    expect(speakersFrom(joined, 1000)).toEqual([1]);
    expect(texts(joined)).toEqual(texts(truth));
  });

  it('don’t take a name over by a few words given to the wrong speaker', () => {
    // Speaker 1 says little in the overlap, and MAI gives that to a second label of speaker 0.
    const truth = [
      ...talk(0, 0, 500),
      ...talk(1, 500, 560),
      ...talk(0, 560, 900),
      ...talk(1, 900, 903),
      ...talk(0, 903, 2000),
    ];
    const soFar = until(truth, 1000);
    const part = { ...second(soFar) };
    part.spans = [{ partStart: 0, recordingStart: 820, length: 1180 }]; // without speaker 1's clip
    const secondLabel = (sec: number) => (sec >= 900 && sec < 920) || sec >= 1000;
    const words = replyTo(part, truth).map((w) => ({
      ...w,
      speaker: secondLabel(w.start + 820) ? 1 : 0,
    }));
    expect(speakersFrom(stitch(soFar, part, words), 1000)).toEqual([2]);
  });

  it('aren’t taken for somebody they only met: most of what they say has to agree', () => {
    // The first reply missed a newcomer, who says a minute in the overlap, over two words of speaker 1.
    const soFar = [...talk(1, 0, 60), ...talk(0, 60, 900), ...talk(1, 900, 903)];
    const part: Part = {
      spans: [{ partStart: 0, recordingStart: 820, length: 1180 }],
      newFrom: 1000,
      newTo: 2000,
    };
    const words = [
      ...talk(0, 0, 80),
      ...talk(7, 80, 83),
      ...talk(7, 100, 160),
      ...talk(7, 180, 1100),
    ];
    expect(speakersFrom(stitch(soFar, part, words), 1001)).toEqual([2]);
  });

  it('match without any speaker in the replies', () => {
    const truth = talk(0, 0, 2000);
    const soFar = until(truth, 1000);
    const part = second(soFar);
    expect(stitch(soFar, part, replyTo(part, truth, { label: () => null }))).toEqual(truth);
  });
});

describe('the cut', () => {
  it('falls in the longest pause, where each side keeps its own words', () => {
    const before = [...talk(0, 0, 880), ...talk(0, 881, 930), ...talk(0, 935, 1000)];
    const part = second(before);
    const after = replyTo(part, [...before, ...talk(0, 1000, 2000)]);
    const joined = stitch(
      before.map((w) => ({ ...w, text: 'before' })),
      part,
      after.map((w) => ({ ...w, text: 'after' })),
    );
    const cut = joined.findIndex((w) => w.text === 'after');
    expect(joined[cut - 1]!.end).toBeLessThanOrEqual(930);
    expect(joined[cut]!.start).toBeGreaterThanOrEqual(935);
    expect(joined.slice(cut).every((w) => w.text === 'after')).toBe(true);
  });

  it('ignores pauses near the ends of the overlap', () => {
    const before = [...talk(0, 0, 825), ...talk(0, 845, 900), ...talk(0, 902, 975)];
    const part = second(before);
    const joined = stitch(
      before.map((w) => ({ ...w, text: 'before' })),
      part,
      replyTo(part, [...before, ...talk(0, 995, 2000)]),
    );
    expect(joined.filter((w) => w.text === 'before').at(-1)!.end).toBeGreaterThan(890);
  });

  it('keeps every word once when the two replies’ times differ and nobody pauses', () => {
    const truth: StitchedWord[] = Array.from({ length: 4000 }, (_, i) => said(`w${i}`, i / 2, 0));
    const soFar = until(truth, 1000);
    for (let seed = 1; seed <= 20; seed++) {
      const random = randomFrom(seed);
      const part = second(soFar);
      const joined = stitch(soFar, part, replyTo(part, truth, { jitterSec: 0.15, random }));
      expect(texts(joined)).toEqual(texts(truth));
    }
  });

  describe('when one reply missed some of the overlap', () => {
    const truth = talk(0, 0, 2000);
    const soFar = until(truth, 1000);
    const part = second(soFar);
    const without = (words: readonly ReplyWord[], from: number, to: number) =>
      words.filter((w) => w.end <= from || w.start >= to);

    it.each([
      ['all of it', 820, 999], // the next word runs past the end of the part before
      ['its end', 900, 999],
      ['its middle', 880, 940],
    ])('keeps the words of the part before: %s', (_name, from, to) => {
      const heard = without(replyTo(part, truth), from - 820, to - 820);
      expect(texts(stitch(soFar, part, heard))).toEqual(texts(truth));
    });

    it('keeps what was said before a part that came back empty', () => {
      expect(stitch(soFar, part, [])).toEqual(soFar);
    });

    it.each([
      ['its end', 900, 1000],
      ['its middle', 880, 940],
    ])('takes the words of the new part: %s', (_name, from, to) => {
      const before = without(soFar, from, to) as StitchedWord[];
      expect(texts(stitch(before, part, replyTo(part, truth)))).toEqual(texts(truth));
    });

    it('takes the words of the new part also from before the cut', () => {
      const paused = [...talk(0, 0, 950), ...talk(0, 955, 2000)]; // so the cut is at 952 s
      const before = without(until(paused, 1000), 870, 920) as StitchedWord[];
      expect(texts(stitch(before, part, replyTo(part, paused)))).toEqual(texts(paused));
    });

    it('doubles no word at a pause because the times differ', () => {
      // Short words around long pauses: a copy can lie wholly in the other reply's pause.
      const words = Array.from({ length: 400 }, (_, i) => said(`w${i}`, i * 4, 0, 0.1));
      const before = until(words, 1000);
      for (let seed = 1; seed <= 20; seed++) {
        const heard = replyTo(part, words, { jitterSec: 0.3, random: randomFrom(seed) });
        expect(texts(stitch(before, part, heard))).toEqual(texts(words));
      }
    });
  });

  it('works when the overlap is silent', () => {
    const truth = [...talk(0, 0, 800), ...talk(0, 1010, 2000)];
    const soFar = until(truth, 1000);
    const part = second(soFar);
    expect(stitch(soFar, part, replyTo(part, truth)).map((w) => w.text)).toEqual(texts(truth));
  });

  it('works when nothing was said before it', () => {
    const truth = talk(0, 1010, 2000);
    const part = second([]);
    expect(stitch([], part, replyTo(part, truth))).toEqual(truth);
  });
});

it('never keeps a word of a clip', () => {
  const truth = [...talk(1, 0, 10), ...talk(0, 11, 2000)];
  const soFar = until(truth, 1000);
  const part = second(soFar);
  const heard = replyTo(part, truth);
  const clipWords = heard.filter((w) => w.start < part.spans[0]!.length);
  expect(clipWords.length).toBeGreaterThan(5);
  const joined = stitch(soFar, part, heard);
  expect(texts(joined)).toEqual(texts(truth));
  // Words a reply invents in the silence between the clips go too.
  const invented = { ...said('Hm', part.spans[1]!.partStart + 0.2, 9), speaker: 9 };
  expect(stitch(soFar, part, [invented, ...heard])).toEqual(joined);
});

describe('a 3-hour conversation, cut, relabelled and joined again', () => {
  /** Six people, one of whom says something only every twenty minutes or so. */
  function conversation(random: () => number): StitchedWord[] {
    const words: StitchedWord[] = [];
    let t = 1;
    let nextQuiet = 300;
    while (t < 3 * 3600 - 60) {
      const quiet = t > nextQuiet;
      const speaker = quiet ? 5 : Math.floor(random() * 5);
      if (quiet) nextQuiet = t + 1200;
      const end = t + (quiet ? 12 : 3 + random() * 40);
      while (t < end) {
        const sec = 0.15 + random() * 0.4;
        words.push(said(`w${words.length}`, t, speaker, sec));
        t += sec + random() * 0.15;
      }
      t += 0.3 + random() * 1.5;
    }
    return words;
  }

  it.each([1, 2, 3, 4, 5])('is the original again (seed %s)', (seed) => {
    const random = randomFrom(seed);
    const truth = conversation(random);
    const audio = recording(3 * 3600);
    let joined: StitchedWord[] = [];
    let part: Part;
    let parts = 0;
    for (let from = 0; from < durationOf(audio); from = part.newTo) {
      part = planPart(audio, from, firstNewSec(audio), joined);
      const labels = [0, 1, 2, 3, 4, 5].sort(() => random() - 0.5);
      const label = (speaker: number) => labels[speaker]!;
      joined = stitch(joined, part, replyTo(part, truth, { label, jitterSec: 0.04, random }));
      parts++;
    }
    expect(parts).toBe(4);
    expect(texts(joined)).toEqual(texts(truth));
    // One number per person, and one person per number.
    const pairs = new Set(joined.map((w, i) => `${truth[i]!.speaker}→${w.speaker}`));
    expect(pairs.size).toBe(6);
    const off = joined.map((w, i) => Math.abs(w.start - truth[i]!.start));
    expect(Math.max(...off)).toBeLessThan(0.05);
  });
});
