// The transcription request (Phase 42, decision 5; docs/reference/foundry.md, "Request"). The key isn't part of it: it
// goes in a header.
import type { TranscriptionInput } from '../types';
import { toFoundryLanguage } from './languages';
import { FOUNDRY_SPEECH_MODEL, MIN_DIARIZED_SPEAKERS } from './limits';

export type RequestOptions = Pick<TranscriptionInput, 'languageHint' | 'numSpeakers' | 'keyterms'>;

/** What is optional is left out when unset: the language for Auto-detect, the speakers for Auto, an empty glossary. */
export function buildDefinition({ languageHint, numSpeakers, keyterms }: RequestOptions) {
  return {
    ...(languageHint === 'auto' ? {} : { locales: [toFoundryLanguage(languageHint)] }),
    diarization: diarization(numSpeakers),
    ...(keyterms.length === 0 ? {} : { phraseList: { phrases: keyterms } }),
    // The default masks swear words; a transcript for research keeps every word.
    profanityFilterMode: 'None',
    enhancedMode: {
      enabled: true,
      model: FOUNDRY_SPEECH_MODEL,
      modelOptions: { timestamps: 'word', transcribeStyle: 'verbatim' },
    },
  };
}

/** With one speaker there is nobody to tell apart, and `maxSpeakers` doesn't take 1. */
function diarization(numSpeakers: number | null) {
  if (numSpeakers === null) return { enabled: true };
  if (numSpeakers < MIN_DIARIZED_SPEAKERS) return { enabled: false };
  return { enabled: true, maxSpeakers: numSpeakers };
}

/** `fileName` is a fixed name, never the recording's own, which can contain a participant's. */
export function buildFormData(
  audio: Blob,
  fileName: 'audio.wav' | 'audio.ogg',
  options: RequestOptions,
): FormData {
  const form = new FormData();
  form.append('audio', new File([audio], fileName, { type: audio.type }));
  form.append('definition', JSON.stringify(buildDefinition(options)));
  return form;
}
