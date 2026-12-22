// A failed download or removal of a model pack (the speech models, or Gemma's file) as a ProviderError, so Settings
// shows its message with Technical details (DECISIONS.md D41) as every other failure does. Both packs share Rust's
// download (D54), so only the pack's own words differ. Drafts (D13): Phase 36 may trim them.
import { ProviderError, type ProviderErrorKind } from '../../errors';
import type { DownloadErrorKind, SpeechPackError } from './bridge';

const HOST = 'huggingface.co';

/** What a pack's failures call it. */
export interface PackWording {
  /** "the speech models need 0.8 GB": the subject of `disk`. */
  need: (size: string) => string;
  /** "DeScribe couldn't save the speech models." */
  save: string;
  /** "This version of DeScribe can't download its speech models any more." */
  gone: string;
  /** What a removal or a download waits for (`in-use`). */
  inUse: string;
  /** Another open copy of DeScribe has the pack (`other-window`). */
  otherWindow: string;
  /** "DeScribe couldn't remove the speech models." */
  remove: string;
}

export const SPEECH_WORDING: PackWording = {
  need: (size) => `the speech models need ${size}`,
  save: "DeScribe couldn't save the speech models.",
  gone: "This version of DeScribe can't download its speech models any more.",
  inUse: 'Wait for the transcription to finish, then try again.',
  otherWindow: 'Another DeScribe window is using the speech models. Close it, then try again.',
  remove: "DeScribe couldn't remove the speech models.",
};

function message(
  kind: DownloadErrorKind,
  size: string,
  words: PackWording,
): { kind: ProviderErrorKind; text: string } {
  switch (kind) {
    case 'blocked':
      return {
        kind: 'refused',
        text: `Your network didn't allow the download from ${HOST}. Try another network, or ask IT to allow it.`,
      };
    case 'offline':
      return {
        kind: 'network',
        text: `Couldn't reach ${HOST}. Check your connection and try again.`,
      };
    case 'busy':
      return { kind: 'rate_limit', text: 'Hugging Face is busy. Try again in a few minutes.' };
    case 'disk':
      return { kind: 'validation', text: `Not enough disk space: ${words.need(size)}.` };
    case 'write':
      return {
        kind: 'unknown',
        text: `${words.save} Close other apps that might use them, and try again.`,
      };
    case 'mismatch':
      return { kind: 'bad_output', text: "The download didn't arrive intact. Try again." };
    case 'gone':
      return { kind: 'validation', text: `${words.gone} Update DeScribe.` };
    case 'in-use':
      return { kind: 'unknown', text: words.inUse };
    case 'other-window':
      return { kind: 'unknown', text: words.otherWindow };
    case 'cancelled':
      return { kind: 'aborted', text: 'Download cancelled.' };
  }
}

/** `error` as the ProviderError Settings shows. `size` is the download's size as shown beside its button. */
export function toDownloadProviderError(
  error: SpeechPackError,
  size: string,
  words: PackWording = SPEECH_WORDING,
): ProviderError {
  const { kind, text } = message(error.kind, size, words);
  return new ProviderError(kind, text, { detail: `${error.kind}: ${error.detail}`.trim() });
}

/** A failed removal: a write that failed, or something still running. */
export function toRemoveProviderError(
  error: SpeechPackError,
  words: PackWording = SPEECH_WORDING,
): ProviderError {
  if (error.kind === 'in-use' || error.kind === 'other-window') {
    return toDownloadProviderError(error, '', words);
  }
  return new ProviderError(
    'unknown',
    `${words.remove} Close other apps that might use them, and try again.`,
    { detail: `${error.kind}: ${error.detail}`.trim() },
  );
}
