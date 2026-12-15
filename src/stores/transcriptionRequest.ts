// What a transcription takes from Settings to sign in, for Setup and the job store: the counterpart of llmRequest.ts. The
// one place that tells the engines apart by what they need (Phase 42, task 8).
import { ProviderError } from '../providers/errors';
import type { TranscriptionInput, TranscriptionProvider } from '../providers/transcription/types';
import type { useSettingsStore } from './settings';

type Settings = ReturnType<typeof useSettingsStore>;

export const TRANSCRIPTION_MISSING_MESSAGES = {
  key: 'Add your ElevenLabs API key in Settings.',
  setup: 'Set up Microsoft Foundry in Settings.',
} as const;

/** Why `provider` can't transcribe yet, or `null` when it can. Foundry needs more than a key, so its error offers Settings. */
export function transcriptionMissingError(
  settings: Settings,
  provider: TranscriptionProvider,
): ProviderError | null {
  const missing = settings.transcriptionMissing(provider);
  if (missing === null) return null;
  return new ProviderError(
    'validation',
    TRANSCRIPTION_MISSING_MESSAGES[missing],
    missing === 'setup' ? { fixIn: 'settings' } : {},
  );
}

/** How a run signs in, as Settings has it now: ElevenLabs' key, the Foundry resource, or nothing on this computer. */
export function signInFor(
  settings: Settings,
  provider: TranscriptionProvider,
): Pick<TranscriptionInput, 'apiKey' | 'foundry'> {
  if (provider.id === 'foundry') return { apiKey: '', foundry: settings.foundry ?? undefined };
  return { apiKey: provider.needsKey ? settings.elevenLabsKey : '' };
}
