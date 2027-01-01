// Canonical transcript model (ROADMAP.md §6). This is the contract between all phases:
// UI, export and translation consume TranscriptDoc; provider-specific shapes never leave their folder.

export const TRANSCRIPT_SCHEMA_VERSION = 1 as const;

/** `'auto'`, or the language chosen on Setup as `normalizeLanguage()` returns it, e.g. `'de'`. */
export type LanguageHint = string;
export type TranscriptVersion = 'original' | 'en';
/**
 * The language models in the cloud, each used with the user's key. `foundry` is Claude in the user's own Microsoft
 * Foundry resource (DECISIONS.md D66, D70).
 */
export type CloudLlmProviderId = 'claude' | 'gemini' | 'foundry';
/** A cloud model, or Gemma on this computer in the desktop app (DECISIONS.md D63). */
export type LlmProviderId = CloudLlmProviderId | 'local';

/** A provider that needs the user's key and sends text to a company: any but Gemma. */
export function isCloudLlmProvider(p: LlmProviderId): p is CloudLlmProviderId {
  return p !== 'local';
}
/**
 * The transcription engines this build knows: ElevenLabs, the speech models on this computer (D50), or MAI-Transcribe in
 * the user's Microsoft Foundry resource (D66).
 */
export type TranscriptionProviderId = 'elevenlabs' | 'local' | 'foundry';

export interface SourceInfo {
  fileName: string;
  fileSize: number; // bytes
  mimeType: string; // '' if the browser does not know
  lastModified: number; // File.lastModified (ms epoch)
  durationSec: number | null; // probed in the browser; null if unknown
  /**
   * The recordings of a session made from several, in order, two or more. Absent for a single one. `fileName` is then
   * the session's name, and `durationSec` the length of them all (DECISIONS.md D92).
   */
  files?: SourceFile[];
}

/** One recording of a session made from several (DECISIONS.md D92). */
export interface SourceFile {
  fileName: string;
  fileSize: number; // bytes
  mimeType: string; // '' if the browser does not know
  lastModified: number; // File.lastModified (ms epoch)
  /** Where it starts on the transcript's clock, and how much of it it takes, in seconds. */
  start: number;
  durationSec: number;
  providerTranscriptId: string | null;
}

export interface TranscriptionRequestInfo {
  /** A known engine, or any other non-empty string a newer build wrote (DECISIONS.md D52). */
  provider: TranscriptionProviderId | (string & {});
  model: string; // 'scribe_v2', or the speech pack's id for 'local'
  languageHint: LanguageHint;
  numSpeakers: number | null; // null = auto
  zeroRetention: boolean;
  keyterms: string[]; // exactly what was sent
}

export interface TranscriptionResultInfo {
  providerTranscriptId: string | null;
  /** As returned by the provider, e.g. 'deu'. If it returns none: the request's hint, or '' for 'auto'. */
  languageCode: string;
  languageProbability: number | null;
  audioDurationSec: number | null;
}

export interface Speaker {
  id: string; // provider speaker id, e.g. 'speaker_0'
  label: string; // user-editable; default 'Speaker 1', 'Speaker 2', …
  /**
   * 1-based: which speaker this was when the transcript was made. Only there once a merge (DECISIONS.md D72) or deleted
   * turns (D77) have moved them up the list; otherwise it is the position in `speakers`. Read it with `speakerNumber()`.
   */
  number?: number;
}

export interface Word {
  text: string;
  start: number; // seconds
  end: number;
  logprob: number | null; // kept for the future AI audit
}

export interface Turn {
  id: string; // 't1', 't2', … stable within a doc
  speakerId: string;
  start: number; // seconds
  end: number;
  text: string;
  words: Word[];
}

export interface Translation {
  /** A known provider, or any other non-empty string a newer build wrote (DECISIONS.md D63). */
  provider: LlmProviderId | (string & {});
  model: string;
  createdAt: string; // ISO
  texts: Record<string, string>; // turnId → translated text (complete for all turns)
  /**
   * turnId → the hash of the turn's text when it was translated (DECISIONS.md D39). Missing in translations made
   * before D39, or saved by 1.0.0 or 1.1.0, which count as current.
   */
  sourceHashes?: Record<string, string>;
}

export interface TranscriptDoc {
  schemaVersion: typeof TRANSCRIPT_SCHEMA_VERSION;
  id: string; // uuid
  createdAt: string; // ISO
  source: SourceInfo;
  request: TranscriptionRequestInfo;
  /**
   * The glossary's terms when the transcript was made, for translating it, if its engine takes none: they weren't sent, so
   * `request.keyterms` is empty (DECISIONS.md D98). Absent otherwise. Read it with `termsForTranslation()`.
   */
  translationTerms?: string[];
  result: TranscriptionResultInfo;
  speakers: Speaker[]; // in order of first appearance
  turns: Turn[]; // chronological
  translations: { en?: Translation };
}

/** Seconds → `HH:MM:SS`. Floors fractions; negative or non-finite input shows as 00:00:00. */
export function formatTimestamp(sec: number): string {
  const total = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
}

/**
 * ISO date-time → "13 Oct 2026, 14:05" (en-GB, the viewer's time zone unless `timeZone` is given).
 * An invalid date is returned unchanged.
 */
export function formatDateTime(iso: string, opts: { timeZone?: string } = {}): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: opts.timeZone,
  }).format(date);
}

/**
 * A date as ms since the epoch → "13 Oct 2026" (en-GB, the viewer's time zone unless `timeZone` is given).
 * An invalid date gives ''.
 */
export function formatDate(ms: number, opts: { timeZone?: string } = {}): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: opts.timeZone }).format(
    date,
  );
}

/** A date as ms since the epoch → `2026-09-14` (UTC), as text sent to a model shows it. An invalid date gives null. */
export function isoDate(ms: number): string | null {
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/**
 * A language code (ISO 639-1/-2/-3, optionally with a region such as `en-GB`) in one form: ISO 639-1 where the
 * language has one (`deu`, `ger` and `de_AT` are all `de`), otherwise ISO 639-3 (`yue`). `Intl.Locale` does the
 * canonicalising; a code it rejects is returned lower-cased, without its region.
 */
export function normalizeLanguage(code: string): string {
  const tag = code.trim().replace(/_/g, '-');
  try {
    return new Intl.Locale(tag).language;
  } catch {
    return (tag.split('-')[0] ?? tag).toLowerCase();
  }
}

const LANGUAGE_NAMES = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });

/** The language's English name ('German', 'Spanish'), or the code upper-cased if it has none. */
export function languageName(code: string): string {
  let name: string | undefined;
  try {
    name = LANGUAGE_NAMES.of(normalizeLanguage(code));
  } catch {
    name = undefined; // not a language code at all, e.g. ''
  }
  return name ?? code.trim().toUpperCase();
}

/** `languageName()`, or 'Unknown language' for a code that names none (''). For text sent to a model. */
export function languageOrUnknown(code: string): string {
  return languageName(code) || 'Unknown language';
}

const TRANSCRIPTION_PROVIDER_NAMES: Record<TranscriptionProviderId, string> = {
  elevenlabs: 'ElevenLabs',
  local: 'On this computer',
  foundry: 'Microsoft Foundry',
};

/**
 * The speech packs this build knows, by id (src-tauri/speech-pack/pack.json): the models' names as a transcript's
 * details show them (Phase 36). A pack this build doesn't know is shown by its id.
 */
const SPEECH_PACK_NAMES: Readonly<Record<string, string>> = {
  'nvidia-parakeet-nemotron-1': 'NVIDIA Parakeet, Nemotron Diarization',
};

/**
 * The engine that made a transcript, for its details and the export: 'ElevenLabs scribe_v2', 'On this computer
 * (NVIDIA Parakeet, Nemotron Diarization)', 'Microsoft Foundry MAI-Transcribe-2.5'. An engine or pack this build doesn't know is shown as it was saved.
 */
export function transcriptionEngineName(
  request: Pick<TranscriptionRequestInfo, 'provider' | 'model'>,
): string {
  const { provider, model } = request;
  if (provider === 'elevenlabs')
    return `${TRANSCRIPTION_PROVIDER_NAMES.elevenlabs} ${model}`.trim();
  if (provider === 'foundry') return `${TRANSCRIPTION_PROVIDER_NAMES.foundry} ${model}`.trim();
  if (provider === 'local') {
    const name = TRANSCRIPTION_PROVIDER_NAMES.local;
    return model ? `${name} (${SPEECH_PACK_NAMES[model] ?? model})` : name;
  }
  return `${provider} ${model}`.trim();
}

/** Default label for the speaker at `index` (0-based, in order of first appearance). */
export function defaultSpeakerLabel(index: number): string {
  return `Speaker ${index + 1}`;
}

/**
 * A run of whitespace with at least one line break in it (`\s` includes U+2028 and U+2029). It is tried once, not again
 * from each space in it: a transcript from a shared folder can hold any text (security audit SEC-2).
 */
const LINE_BREAK_RUN = /(?<!\s)\s*[\r\n\u2028\u2029]\s*/g;

/** Each run of whitespace that contains a line break becomes one space. Nothing is trimmed. */
export function joinLines(text: string): string {
  return text.replace(LINE_BREAK_RUN, ' ');
}

/**
 * Turn text as it is saved (DECISIONS.md D19): line breaks become single spaces, and leading and
 * trailing whitespace is removed. Other spaces stay as typed.
 */
export function cleanTurnText(text: string): string {
  return joinLines(text).trim();
}
