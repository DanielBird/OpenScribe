// Test only: made-up conversations, and what MAI-Transcribe would answer to a part of one (Phase 42, decision 15).
import type { Part } from '../providers/transcription/foundry/parts';
import type { ReplyWord, StitchedWord } from '../providers/transcription/foundry/types';

/** Numbers between 0 and 1, the same for the same seed (mulberry32). */
export function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A word that starts at `start`, half a second long unless said otherwise. */
export const said = (text: string, start: number, speaker: number, sec = 0.5): StitchedWord => ({
  text,
  start,
  end: start + sec,
  speaker,
  locale: 'en',
  space: ' ',
});

/** `speaker` talking from `from` to `to`, a word every 0.6 s, each with its own text. */
export function talk(speaker: number, from: number, to: number): StitchedWord[] {
  const words: StitchedWord[] = [];
  for (let t = from; t + 0.5 <= to; t += 0.6) words.push(said(`w${t.toFixed(1)}`, t, speaker));
  return words;
}

/**
 * The reply to `part` of a recording in which `truth` is said: the words that are whole in it, at the part's times,
 * with the part's own label for each speaker and times that differ by up to `jitterSec`.
 */
export function replyTo(
  part: Part,
  truth: readonly StitchedWord[],
  {
    label = (speaker) => speaker,
    jitterSec = 0,
    random = () => 0.5,
  }: {
    label?: (speaker: number) => number | null;
    jitterSec?: number;
    random?: () => number;
  } = {},
): ReplyWord[] {
  return part.spans.flatMap(({ recordingStart, partStart, length }) => {
    if (recordingStart === null) return [];
    const shift = partStart - recordingStart;
    return truth
      .filter((w) => w.start >= recordingStart - 1e-6 && w.end <= recordingStart + length + 1e-6)
      .map((w) => {
        const by = shift + (random() * 2 - 1) * jitterSec;
        return {
          ...w,
          start: Math.max(0, w.start + by),
          end: w.end + by,
          speaker: label(w.speaker),
        };
      });
  });
}
