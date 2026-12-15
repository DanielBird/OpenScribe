// Settings' Verify for the speech half of Microsoft Foundry (Phase 42, decision 3). The Claude half is
// ../../llm/foundry/service.ts.
import { ProviderError } from '../../errors';
import type { FoundryConnection } from '../../foundry/types';
import type { KeyCheckResult } from '../types';
import { FOUNDRY_SPEECH_MESSAGES, speechError } from './errors';
import { FOUNDRY_SPEECH_MODEL } from './limits';
import type { FoundryProviderDeps } from './provider';
import { buildFormData } from './request';
import { sendOnce } from './send';
import { postSpeech } from './transport';
import { BYTES_PER_SAMPLE, wavHeader } from './wav';

// Functions, so that nothing is worked out at import and the web build can leave this module out (AGENTS.md rule 1).
export const speechWorks = () => `The key and ${FOUNDRY_SPEECH_MODEL} work.`;
/** Starts the message for a refused request. A real run's blames the recording, and here there is none. */
const couldNotRun = () => `Microsoft Foundry couldn't run ${FOUNDRY_SPEECH_MODEL}`;

const SAMPLE_RATE = 16_000;

function oneSecondOfSilence(): Blob {
  const samples = new Uint8Array(SAMPLE_RATE * BYTES_PER_SAMPLE);
  return new Blob([wavHeader(SAMPLE_RATE, samples.byteLength), samples], { type: 'audio/wav' });
}

/**
 * Checks the key, the address and that the resource has MAI-Transcribe, by transcribing one second of silence. Sent once:
 * the waits of a real run would keep the user here. Rejects only when `signal` aborts.
 */
export async function verifyFoundrySpeech(
  connection: FoundryConnection,
  signal: AbortSignal,
  { post = postSpeech, now = () => new Date() }: Pick<FoundryProviderDeps, 'post' | 'now'> = {},
): Promise<KeyCheckResult> {
  // As a real run's, but with a language: there is none to detect in silence, which Microsoft can answer with an error.
  const form = buildFormData(oneSecondOfSilence(), 'audio.wav', {
    languageHint: 'en',
    numSpeakers: null,
    keyterms: [],
  });
  try {
    const outcome = await sendOnce({ connection, form, signal }, post);
    // Any reply will do: silence has no words.
    if (outcome.ok) return { ok: true, message: speechWorks() };
    const { failure, secret } = outcome;
    const error = speechError(failure, secret, now(), couldNotRun());
    return { ok: false, message: error.userMessage };
  } catch (err) {
    if (!(err instanceof ProviderError)) {
      return { ok: false, message: FOUNDRY_SPEECH_MESSAGES.unexpected };
    }
    if (err.kind === 'aborted') throw err;
    return { ok: false, message: err.userMessage };
  }
}
