// What MAI-Transcribe-2.5 takes, and how DeScribe cuts a long recording for it (docs/reference/foundry.md, "Limits").

/** Chosen by name, not deployed. Microsoft retires old versions on a schedule, so only this line names it. */
export const FOUNDRY_SPEECH_MODEL = 'MAI-Transcribe-2.5';

/** The same however the recording gets there. */
export const FOUNDRY_SPEECH_LIMITS = {
  minDurationSec: 0.1,
  /** Fast transcription's. Nothing is published for MAI, so this only sizes the room for clips in a part. */
  maxSpeakers: 35,
  // Only a total is published: "up to 10,000 words". A term has at least one word.
  keyterms: {
    maxTerms: 10_000,
    maxChars: Number.POSITIVE_INFINITY,
    maxWords: Number.POSITIVE_INFINITY,
    forbiddenChars: '',
    maxTotalWords: 10_000,
  },
} as const;

/** One request's file must be under 250 MB. */
export const MAX_PART_BYTES = 249_000_000;

/** The desktop app's: the recording is converted and cut into parts, so its own size doesn't matter. */
export const CONVERTED_LIMITS = {
  maxFileBytes: Number.POSITIVE_INFINITY,
  maxDurationSec: 10 * 3600,
} as const;

/** The HTML file's, for a recording in one request: the strictest limits Microsoft publishes. Live check FH3 may lower them. */
export const WHOLE_FILE_LIMITS = {
  maxFileBytes: MAX_PART_BYTES,
  maxDurationSec: 2 * 3600,
} as const;

/** Less agreement than this between two transcripts of the same audio is chance: a word or two given to the wrong speaker. */
export const MIN_AGREEMENT_SEC = 1;

/**
 * How a long recording is cut (Phase 42, decision 15), in seconds. The planner's estimates: live check FY3 sets them.
 * With every speaker's clip, the longest part is exactly `wholeSec`.
 */
export const PARTS = {
  /** A recording up to this length goes whole. No part is longer. */
  wholeSec: 3600,
  /** The most new audio in a part, and the least it is halved to. */
  newSec: 3000,
  minNewSec: 600,
  /** What a part repeats from before its new audio. */
  overlapSec: 180,
  /** A clip of a speaker who says less than this in the overlap, and the silence after it. */
  clipSec: 11,
  gapSec: 1,
} as const;
