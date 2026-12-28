// The transcription request (Phase 42, decision 5; docs/reference/foundry.md, "Request"). The key isn't part of it: it
// goes in a header.
import type { TranscriptionInput } from '../types';
import type { SpeechFormat } from './format';
import { toFoundryLanguage } from './languages';
import { FOUNDRY_SPEECH_MODEL } from './limits';

export type RequestOptions = Pick<TranscriptionInput, 'languageHint' | 'keyterms'>;

/** What is optional is left out when unset: the language for Auto-detect, an empty glossary. */
export function buildDefinition({ languageHint, keyterms }: RequestOptions) {
  return {
    ...(languageHint === 'auto' ? {} : { locales: [toFoundryLanguage(languageHint)] }),
    // Never `maxSpeakers`: MAI refuses the whole request (live check FY2).
    diarization: { enabled: true },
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

/** What the file is called in the request. */
export type UploadName = `audio.${SpeechFormat}`;

/** `fileName` is a fixed name, never the recording's own, which can contain a participant's. */
export function buildFormData(
  audio: Blob,
  fileName: UploadName,
  options: RequestOptions,
): FormData {
  const form = new FormData();
  form.append('audio', new File([audio], fileName, { type: audio.type }));
  form.append('definition', JSON.stringify(buildDefinition(options)));
  return form;
}
