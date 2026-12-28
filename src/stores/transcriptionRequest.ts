// What each transcription engine takes from Settings, for Setup and the job store: the counterpart of llmRequest.ts. The
// one place that tells the engines apart by what they need. Each engine's own type says what that is, so a setup that
// lacks something can't be made, and the rest of a run doesn't know which engine it has.
import type { GpuChoice } from '../domain/gpuCard';
import type { TranscriptionProviderId } from '../domain/transcript';
import { ProviderError } from '../providers/errors';
import type { FoundryConnection } from '../providers/foundry/types';
import type { EngineSetup } from '../providers/index';

/** What the setups are made from. The settings store is one. */
export interface EngineSettings {
  readonly elevenLabsKey: string;
  /** `null` until Foundry is set up. */
  readonly foundry: FoundryConnection | null;
  readonly localDevice: 'cpu' | GpuChoice;
  readonly localTextCleanUp: boolean;
}

/** What Settings lacks: ElevenLabs' key, or Foundry's setup, which is more than a key. */
export type MissingSetup = 'key' | 'setup';

export type SetupResult =
  { setup: EngineSetup; missing: null } | { setup: null; missing: MissingSetup };

export const TRANSCRIPTION_MISSING_MESSAGES: Readonly<Record<MissingSetup, string>> = {
  key: 'Add your ElevenLabs API key in Settings.',
  setup: 'Set up Microsoft Foundry in Settings.',
};

const ready = (setup: EngineSetup): SetupResult => ({ setup, missing: null });
const lacks = (missing: MissingSetup): SetupResult => ({ setup: null, missing });

/**
 * The setup of engine `id` as Settings has it now, or what is missing. This computer lacks nothing: it is offered only
 * while its speech models are ready.
 */
export function setupFor(id: TranscriptionProviderId, settings: EngineSettings): SetupResult {
  switch (id) {
    case 'elevenlabs': {
      const apiKey = settings.elevenLabsKey;
      return apiKey.trim() === '' ? lacks('key') : ready({ id, setup: { apiKey } });
    }
    case 'foundry':
      return settings.foundry ? ready({ id, setup: settings.foundry }) : lacks('setup');
    case 'local': {
      const { localDevice, localTextCleanUp } = settings;
      // The saved card, even when Settings doesn't list it: Rust runs on the processor when it's gone (Phase 37).
      const device = localDevice === 'cpu' ? null : { ...localDevice };
      return ready({ id, setup: { device, cleanUp: localTextCleanUp } });
    }
  }
}

/**
 * The setup for running `previous` again: signed in as Settings is now, so that a key changed after a quota or rate-limit
 * error is used. The card and the clean-up are choices of that run, so they stay.
 */
export function setupAgain(previous: EngineSetup, settings: EngineSettings): SetupResult {
  return previous.id === 'local' ? ready(previous) : setupFor(previous.id, settings);
}

/** The same run on the processor (Phase 37, decision 6), or `null` for an engine that doesn't run on this computer. */
export function onProcessor(previous: EngineSetup): EngineSetup | null {
  if (previous.id !== 'local') return null;
  return { id: previous.id, setup: { ...previous.setup, device: null } };
}

/** Whether this run drops fillers and doubled words, or `null` for an engine without the choice. */
export function cleanUpOf(engine: EngineSetup): boolean | null {
  return engine.id === 'local' ? engine.setup.cleanUp : null;
}

/** Why a run can't start. Foundry needs more than a key, so its error offers Settings, then Try again. */
export function transcriptionMissingError(missing: MissingSetup): ProviderError {
  return new ProviderError(
    'validation',
    TRANSCRIPTION_MISSING_MESSAGES[missing],
    missing === 'setup' ? { fixIn: 'settings', retryOnceFixed: true } : {},
  );
}
