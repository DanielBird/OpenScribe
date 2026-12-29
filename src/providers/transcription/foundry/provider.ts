// MAI-Transcribe-2.5 in the user's Microsoft Foundry resource (DECISIONS.md D66, D70): a third TranscriptionProvider. How
// a recording gets there is the build's `SpeechRoute`; the rest is here.
import { ProviderError } from '../../errors';
import { FOUNDRY_MESSAGES } from '../../foundry/errors';
import type { FoundryConnection } from '../../foundry/types';
import type { PartProgress, TranscriptionProgress, TranscriptionProvider } from '../types';
import { speechAborted } from './errors';
import { FOUNDRY_LANGUAGES, fromFoundryLocale } from './languages';
import { FOUNDRY_SPEECH_LIMITS, FOUNDRY_SPEECH_MODEL } from './limits';
import { mainLanguage, toTokens } from './mapper';
import type { SpeechRoute, SpeechRun } from './route';
import { send, wait, type SendRequest, type Wait } from './send';
import { postSpeech, type SpeechPost } from './transport';

export interface FoundryProviderDeps {
  post?: SpeechPost;
  pause?: Wait;
  now?: () => Date;
}

export function createFoundryProvider(
  route: SpeechRoute,
  { post = postSpeech, pause = wait, now = () => new Date() }: FoundryProviderDeps = {},
): TranscriptionProvider<FoundryConnection> {
  /**
   * The names of the resources that have answered. Only `send` adds to it. It outlives a run, since each file of a session
   * is a transcription of its own: a connection lost as the second file starts isn't a wrong endpoint.
   */
  const reached = new Set<string>();
  return {
    id: 'foundry',
    model: FOUNDRY_SPEECH_MODEL,
    supports: { keyterms: true, zeroRetention: false, numSpeakers: false, autoDetect: true },
    limits: { ...FOUNDRY_SPEECH_LIMITS, ...route.limits },
    languages: FOUNDRY_LANGUAGES.map(fromFoundryLocale),

    async transcribe(input, connection, { signal, onProgress }) {
      const run: SpeechRun = {
        options: input,
        now,
        signal,
        onProgress,
        deliver: (form, bytes, part) =>
          send(
            { connection, form, signal, reached, ...uploadProgress(onProgress, bytes, part) },
            post,
            pause,
          ),
      };
      try {
        const { words, durationSec } = await route.transcribe(input.file, run);
        return {
          providerTranscriptId: null,
          languageCode: mainLanguage(words),
          languageProbability: null,
          audioDurationSec: durationSec,
          tokens: toTokens(words),
        };
      } catch (err) {
        if (signal.aborted) throw speechAborted();
        if (err instanceof ProviderError) throw err;
        const detail = err instanceof Error ? err.message : undefined;
        throw new ProviderError('unknown', FOUNDRY_MESSAGES.unexpected, { detail });
      }
    },
  };
}

/** One file's progress: `uploading` from 0, then `processing`. A file sent again goes through both again. */
function uploadProgress(
  onProgress: (p: TranscriptionProgress) => void,
  bytes: number,
  part: PartProgress | undefined,
): Pick<SendRequest, 'onUpload' | 'onUploaded'> {
  const which = part ? { part } : {};
  const onUpload = (loaded: number, total: number) =>
    onProgress({ phase: 'uploading', loaded, total: total || bytes, ...which });
  onUpload(0, bytes);
  return { onUpload, onUploaded: () => onProgress({ phase: 'processing', ...which }) };
}
