// Cutting the converted recording into parts (Phase 42, decision 15). Each reply numbers its speakers from scratch, so a
// part after the first starts with audio that is already transcribed, its lead-in: a clip of each speaker who is quiet
// near the cut, then the overlap. stitch.ts recognises the speakers by it. Boundaries are whole samples.
import { FOUNDRY_SPEECH_LIMITS, MAX_PART_BYTES, MIN_AGREEMENT_SEC, PARTS } from './limits';
import type { StitchedWord } from './types';
import { BYTES_PER_SAMPLE, HEADER_BYTES, wavHeader } from './wav';

/** The converted WAV: 16-bit mono samples from `dataStart` on. */
export interface ConvertedAudio {
  bytes: number;
  sampleRate: number;
  dataStart: number;
  /** A range of the file, in any length. */
  read(start: number, length: number): Promise<Blob>;
}

type AudioShape = Omit<ConvertedAudio, 'read'>;

/** A stretch of the recording inside a part, in seconds; silence when `recordingStart` is null. */
export interface Span {
  partStart: number;
  recordingStart: number | null;
  length: number;
}

/** Clips, each with silence after it, then the overlap and the new audio as the last span. */
export interface Part {
  spans: Span[];
  /** Where the new audio starts and ends in the recording. The first part starts at 0. */
  newFrom: number;
  newTo: number;
}

const sampleCount = ({ bytes, dataStart }: AudioShape) =>
  Math.max(0, Math.floor((bytes - dataStart) / BYTES_PER_SAMPLE));

export const durationOf = (audio: AudioShape): number => sampleCount(audio) / audio.sampleRate;

/** The longest a part can be, lead-in included: by MAI's length, or above about 34 kHz by its size. */
const longestPart = ({ sampleRate }: AudioShape): number =>
  Math.min(PARTS.wholeSec, (MAX_PART_BYTES - HEADER_BYTES) / BYTES_PER_SAMPLE / sampleRate);

/** The most new audio a part of this recording gets before anything has failed. */
export function firstNewSec(audio: AudioShape): number {
  const longest = longestPart(audio);
  if (durationOf(audio) <= longest) return longest;
  const clips = FOUNDRY_SPEECH_LIMITS.maxSpeakers * (PARTS.clipSec + PARTS.gapSec);
  // Very high sample rates leave no room for every clip: then half of it is for new audio.
  const room = longest - PARTS.overlapSec;
  return Math.min(PARTS.newSec, Math.max(room - clips, room / 2));
}

/** How many parts the recording from `from` on takes, with at most `maxNewSec` of new audio in each. */
export function partsLeft(audio: AudioShape, from: number, maxNewSec: number): number {
  const { sampleRate } = audio;
  const left = sampleCount(audio) - Math.round(from * sampleRate);
  return Math.max(1, Math.ceil(left / Math.floor(maxNewSec * sampleRate)));
}

/** The whole recording in one piece, also when its length isn't known. */
export const wholePart = (durationSec = Number.POSITIVE_INFINITY): Part => ({
  spans: [{ partStart: 0, recordingStart: 0, length: durationSec }],
  newFrom: 0,
  newTo: durationSec,
});

/** The next part: what is left from `from` on, cut equally. `known` is the transcript so far. */
export function planPart(
  audio: AudioShape,
  from: number,
  maxNewSec: number,
  known: readonly StitchedWord[],
): Part {
  const { sampleRate } = audio;
  const total = sampleCount(audio);
  const start = Math.round(from * sampleRate);
  const end = start + Math.ceil((total - start) / partsLeft(audio, from, maxNewSec));
  if (start === 0) return wholePart(end / sampleRate);

  const overlapStart = Math.max(0, start - PARTS.overlapSec * sampleRate);
  const gap = PARTS.gapSec * sampleRate;
  const spans: Span[] = [];
  let at = 0; // in samples of the part
  const add = (recordingStart: number | null, length: number) => {
    spans.push({
      partStart: at / sampleRate,
      recordingStart: recordingStart === null ? null : recordingStart / sampleRate,
      length: length / sampleRate,
    });
    at += length;
  };

  let room = Math.floor(longestPart(audio) * sampleRate) - (end - overlapStart);
  for (const clip of clipsFor(known, overlapStart / sampleRate)) {
    const clipStart = Math.floor(clip.start * sampleRate);
    const length = Math.min(
      Math.ceil(clip.end * sampleRate) - clipStart,
      PARTS.clipSec * sampleRate,
    );
    if (length + gap > room) break;
    add(clipStart, length);
    add(null, gap);
    room -= length + gap;
  }
  add(overlapStart, end - overlapStart);
  return { spans, newFrom: start / sampleRate, newTo: end / sampleRate };
}

interface Clip {
  start: number;
  end: number;
}

const spoken = (word: Clip) => word.end - word.start;

/** A clip of each speaker who says less than a clip's length from `overlapStart` on, the most talkative first. */
function clipsFor(known: readonly StitchedWord[], overlapStart: number): Clip[] {
  const total = new Map<number, number>();
  const inOverlap = new Map<number, number>();
  const add = (sums: Map<number, number>, word: StitchedWord) =>
    sums.set(word.speaker, (sums.get(word.speaker) ?? 0) + spoken(word));
  // By time: phrases said at once come one after the other in a reply.
  const before = known.filter((word) => word.end <= overlapStart).sort((a, b) => a.start - b.start);
  for (const word of known) {
    add(total, word);
    if (word.end > overlapStart) add(inOverlap, word);
  }
  return [...total]
    .filter(([speaker]) => (inOverlap.get(speaker) ?? 0) < PARTS.clipSec)
    .sort(([, a], [, b]) => b - a)
    .flatMap(([speaker]) => bestClip(before, speaker) ?? []);
}

/**
 * The stretch in which `speaker` says the most. Others talking in it cost double, since MAI has to tell the voices apart.
 * Somebody who is hardly ever alone gets the stretch in which they say the most, whoever else talks. `words` are in order
 * of time.
 */
function bestClip(words: readonly StitchedWord[], speaker: number): Clip | null {
  const own = words.filter((word) => word.speaker === speaker);
  const talked = talkedBy(own);
  const othersTalked = talkedBy(words.filter((word) => word.speaker !== speaker));
  let clear = { clip: null as Clip | null, score: MIN_AGREEMENT_SEC };
  let longest = { clip: null as Clip | null, score: 0 };
  own.forEach(({ end }, last) => {
    for (let first = last; first >= 0 && end - own[first]!.start <= PARTS.clipSec; first--) {
      const clip = { start: own[first]!.start, end };
      const speech = talked(end) - talked(clip.start);
      const score = speech - 2 * (othersTalked(end) - othersTalked(clip.start));
      if (score > clear.score) clear = { clip, score };
      if (speech > longest.score) longest = { clip, score: speech };
    }
  });
  return clear.clip ?? longest.clip;
}

/** For how many seconds somebody in `words` had been talking by a given time. `words` are in order of time. */
function talkedBy(words: readonly Clip[]): (sec: number) => number {
  const stretches: (Clip & { before: number })[] = [];
  for (const { start, end } of words) {
    const last = stretches.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else stretches.push({ start, end, before: last ? last.before + spoken(last) : 0 });
  }
  return (sec) => {
    let [low, high] = [0, stretches.length]; // the first stretch that starts after `sec`
    while (low < high) {
      const mid = (low + high) >> 1;
      if (stretches[mid]!.start <= sec) low = mid + 1;
      else high = mid;
    }
    const stretch = stretches[low - 1];
    return stretch ? stretch.before + Math.min(sec, stretch.end) - stretch.start : 0;
  };
}

/** The part as a WAV file. Reads only what it needs, when it is called: one part at a time is in memory. */
export async function partBlob(audio: ConvertedAudio, part: Part): Promise<Blob> {
  const { sampleRate, dataStart, read } = audio;
  const bytesOf = (sec: number) => Math.round(sec * sampleRate) * BYTES_PER_SAMPLE;
  const pieces: Blob[] = [];
  let dataBytes = 0;
  for (const { recordingStart, length } of part.spans) {
    const bytes = bytesOf(length);
    pieces.push(
      recordingStart === null
        ? new Blob([new Uint8Array(bytes)])
        : await read(dataStart + bytesOf(recordingStart), bytes),
    );
    dataBytes += bytes;
  }
  return new Blob([wavHeader(sampleRate, dataBytes), ...pieces], { type: 'audio/wav' });
}

/** The span a time of the part falls in. The last one also takes what a reply puts just past the end. */
export function spanAt(part: Part, partSec: number): Span | undefined {
  return part.spans.filter((span) => partSec >= span.partStart).at(-1);
}
