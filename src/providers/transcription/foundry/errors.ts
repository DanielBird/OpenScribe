// Why a transcription with MAI-Transcribe failed, as a ProviderError (Phase 42, decision 13): what Microsoft answered,
// and what went wrong while this computer prepared the recording. What Claude in Foundry can meet too is in
// ../../foundry/errors.ts.
import { ProviderError, redactSecret, type ProviderErrorKind } from '../../errors';
import { foundryError, foundryErrorAs, type FoundryFailure } from '../../foundry/errors';
import type { FoundryAudioError, FoundryAudioErrorKind } from './audio';

const MAX_REASON_CHARS = 300;

export const FOUNDRY_SPEECH_MESSAGES = {
  notFound: "Microsoft Foundry couldn't find this resource. Check the endpoint in Settings.",
  couldNotProcess: "Microsoft Foundry couldn't process the recording",
  refusedFile:
    'Microsoft Foundry refused the recording as DeScribe prepared it. Please report this, with the technical details.',
  oggOpus:
    "Microsoft Foundry couldn't transcribe this file in one piece, and DeScribe can't split Ogg Opus. Use an MP3 or M4A.",
  /** The HTML file's, which sends a recording as it is (Phase 44, decisions 2 and 5). */
  wrongFormat:
    "Microsoft Foundry can't take this format here. Convert the file to MP3, or choose ElevenLabs.",
  onePiece:
    "Microsoft Foundry couldn't transcribe this recording in one piece. Try again later, or split it into shorter files.",
  /** The connection ended after the upload: the endpoint is right. */
  noReply: "Microsoft Foundry didn't reply. Check your connection and try again.",
  /** The same, for a recording that went whole, whose length may be why. */
  noReplyToWholeFile:
    "The recording was uploaded, but Microsoft Foundry didn't reply. Check your connection and try again, or split a " +
    'long recording into shorter files.',
  unreadable: "Microsoft Foundry couldn't read this file. Convert it to MP3 and try again.",
  gone: "DeScribe can't find this recording any more. Choose it again on Setup.",
  gaveUp: "Microsoft Foundry couldn't transcribe the recording. Try again later.",
  badOutput: "Microsoft Foundry sent a response that DeScribe couldn't read. Try again.",
  aborted: 'Transcription cancelled.',
} as const;

const dailyLimit = (now: Date) =>
  `This resource has used today's transcription hours. They reset at ${resetTime(now)}.`;

/** The next midnight UTC, on this computer's clock. */
function resetTime(now: Date): string {
  const reset = new Date(now);
  reset.setUTCHours(24, 0, 0, 0);
  return new Intl.DateTimeFormat('en-GB', { timeStyle: 'short' }).format(reset);
}

export const speechAborted = () => new ProviderError('aborted', FOUNDRY_SPEECH_MESSAGES.aborted);

/** A failed transcription request. */
export interface SpeechFailure extends FoundryFailure {
  /**
   * The browser had handed over the whole request. So the resource was reached, since the browser asks it for permission
   * first (CORS), but the last bytes may not have arrived: a small file can wait in the computer's own buffers.
   */
  uploaded: boolean;
}

/**
 * Everything was sent and nothing came back: the connection ended, or a gateway's error had no CORS headers, which looks
 * the same to the page.
 */
const lostAfterUpload = ({ status, uploaded }: SpeechFailure): boolean => status === 0 && uploaded;

/**
 * Whether a 429 is the daily audio limit, which a wait doesn't help. Microsoft documents no body for it, so only its
 * words count: a rate limit taken for it would tell the user to come back tomorrow.
 */
export const isDailyLimit = ({ status, code, message }: FoundryFailure): boolean =>
  status === 429 &&
  /\bdaily\b|\b(?:per|a|each) day\b|\baudio[ -]?hours?\b|\bhours? of audio\b|\baudio (?:limit|quota)\b/i.test(
    `${code ?? ''} ${message ?? ''}`,
  );

/** Worth sending again after a wait (decision 15). No reply at all is 0. */
export const isTemporary = (failure: FoundryFailure): boolean =>
  [0, 408, 429, 500, 502, 503, 504].includes(failure.status) && !isDailyLimit(failure);

/**
 * What a recording that is too long for one request looks like: refused for its length, or, as users report, a timeout
 * or a server error once speakers have to be told apart.
 */
export const maybeTooLong = ({ status, code }: FoundryFailure): boolean =>
  code === 'AudioLengthLimitExceeded' || status === 408 || status >= 500;

/**
 * A failed request in DeScribe's words. `secret` is removed from everything shown. `refused` starts the message for a
 * refused request that had no recording (Verify's), so a 413 or 415 doesn't blame one either.
 */
export function speechError(
  failure: SpeechFailure,
  secret: string,
  now: Date,
  refused?: string,
): ProviderError {
  const as = (kind: ProviderErrorKind, message: string) =>
    foundryErrorAs(kind, message, failure, secret);
  const { status } = failure;
  if (isDailyLimit(failure)) return as('quota', dailyLimit(now));
  const refusedFile = status === 413 || status === 415;
  if (status === 400 || status === 422 || (refusedFile && refused !== undefined)) {
    const start = refused ?? FOUNDRY_SPEECH_MESSAGES.couldNotProcess;
    // The reason is shortened after the key is gone, so half a key can't be left at the cut.
    const reason = failure.message && redactSecret(failure.message, secret);
    const short = reason?.slice(0, MAX_REASON_CHARS).replace(/[.\s]+$/, '');
    return as('validation', short ? `${start}: ${short}.` : `${start}.`);
  }
  if (refusedFile) return as('validation', FOUNDRY_SPEECH_MESSAGES.refusedFile);
  if (lostAfterUpload(failure)) return as('network', FOUNDRY_SPEECH_MESSAGES.noReply);
  return foundryError(failure, { notFound: FOUNDRY_SPEECH_MESSAGES.notFound, secret });
}

/** What a route says about a file that went whole. */
export interface WholeFileWords {
  /** It may be too long or too large for one request, and can't go in parts. */
  onePiece: string;
  /** Microsoft can't read it. Without this, `speechError`'s words. */
  unreadable?: string;
}

/** A failed request with a recording that went as it is, in one piece. */
export function wholeFileError(
  failure: SpeechFailure,
  secret: string,
  now: Date,
  { onePiece, unreadable }: WholeFileWords,
): ProviderError {
  const { status, code } = failure;
  if (unreadable !== undefined && (status === 415 || code === 'InvalidAudioFormat')) {
    return foundryErrorAs('validation', unreadable, failure, secret);
  }
  if (lostAfterUpload(failure)) {
    return foundryErrorAs('network', FOUNDRY_SPEECH_MESSAGES.noReplyToWholeFile, failure, secret);
  }
  const refused = status === 413 || code === 'AudioLengthLimitExceeded';
  if (!refused && !maybeTooLong(failure)) return speechError(failure, secret, now);
  const kind = refused ? 'validation' : 'server';
  return foundryErrorAs(kind, onePiece, failure, secret);
}

/** The shortest part failed as well. `part` says which one, and how long, in Technical details. */
export function gaveUpError(failure: SpeechFailure, part: string, secret: string): ProviderError {
  const message = `${part}${failure.message ? `: ${failure.message}` : ''}`;
  return foundryErrorAs('server', FOUNDRY_SPEECH_MESSAGES.gaveUp, { ...failure, message }, secret);
}

const AUDIO_MESSAGES: Record<FoundryAudioErrorKind, [ProviderErrorKind, string]> = {
  busy: ['unknown', 'DeScribe is still preparing another recording. Try again in a moment.'],
  recording: ['validation', FOUNDRY_SPEECH_MESSAGES.gone],
  unreadable: ['validation', "DeScribe can't read the audio in this file. Try an MP3, M4A or WAV."],
  // The provider uploads such a file as it is, so this is only seen if it doesn't.
  'ogg-opus': ['validation', "DeScribe can't convert Ogg Opus files. Use an MP3 or M4A."],
  disk: [
    'server',
    "This computer doesn't have enough free space to prepare the recording: about 115 MB for each hour of it. Free " +
      'some space and try again.',
  ],
  'out-of-memory': [
    'server',
    'This computer ran out of memory while preparing the recording. Close other apps and try again.',
  ],
  engine: ['server', 'Preparing the recording stopped unexpectedly. Try again.'],
  cancelled: ['aborted', FOUNDRY_SPEECH_MESSAGES.aborted],
};

/** What went wrong on this computer, before or between the uploads. */
export function audioError({ kind, detail }: FoundryAudioError): ProviderError {
  const [errorKind, message] = AUDIO_MESSAGES[kind];
  return new ProviderError(errorKind, message, { detail: `${kind}: ${detail}`.trim() });
}
