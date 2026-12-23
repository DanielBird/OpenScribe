// What each language model provider takes from Settings, for the stores that make a request (translation, the pipeline and
// the chat) and for Settings' own `llmMissing`: the counterpart of transcriptionRequest.ts. The one place that tells the
// providers apart by what they need. Each provider's own type says what that is, so a setup that lacks something can't be
// made (Phase 42, task 4).
import type { CloudLlmProviderId, LlmProviderId } from '../domain/transcript';
import { ProviderError } from '../providers/errors';
import { deploymentOf, type FoundrySetup } from '../providers/foundry/types';
import type { LlmSetup } from '../providers/index';
import { isFoundryClaudeModel, recordedModel } from '../providers/llm/models';
import type { GpuChoice } from '../providers/transcription/types';
import { gemmaWaitOf, type GemmaWait } from './localModel';
import type { MissingSetup } from './transcriptionRequest';

/** What the setups are made from. The settings store is one. */
export interface LlmSettings {
  readonly claudeKey: string;
  readonly geminiKey: string;
  /** `null` until Foundry is set up. */
  readonly foundry: FoundrySetup | null;
  /** The saved card for Gemma; none means the default card. */
  readonly llmDevice: GpuChoice | undefined;
}

export const LLM_MISSING_MESSAGES = {
  claude: 'Enter your Claude API key first.',
  gemini: 'Enter your Gemini API key first.',
  foundry: 'Set up Microsoft Foundry in Settings first.',
} as const satisfies Record<CloudLlmProviderId, string>;

/** Foundry is set up, but not for the model asked for. */
export const NO_FOUNDRY_DEPLOYMENT =
  'This model has no deployment. Add it under Microsoft Foundry in Settings.';

/** What Settings lacks, and what to say about it. */
export interface LlmMissing {
  setup: null;
  missing: MissingSetup;
  message: string;
}
export type LlmSetupResult = { setup: LlmSetup; missing: null } | LlmMissing;

const ready = (setup: LlmSetup): LlmSetupResult => ({ setup, missing: null });
const lacks = (missing: MissingSetup, message: string): LlmSetupResult => ({
  setup: null,
  missing,
  message,
});

/**
 * The setup of `provider` for `model` as Settings has it now, or what is missing. `model` is a Claude model in Foundry
 * under either of its names: its own id, or its project model's. Gemma lacks nothing: its own errors say that it isn't
 * downloaded. `onGemma` hears when Gemma waits to load or for another request (Phase 40, decision 13).
 */
export function llmSetupFor(
  provider: LlmProviderId,
  model: string,
  settings: LlmSettings,
  onGemma?: (wait: GemmaWait) => void,
): LlmSetupResult {
  switch (provider) {
    case 'claude':
    case 'gemini': {
      const apiKey = (provider === 'claude' ? settings.claudeKey : settings.geminiKey).trim();
      return apiKey === ''
        ? lacks('key', LLM_MISSING_MESSAGES[provider])
        : ready({ id: provider, setup: { apiKey, model } });
    }
    case 'foundry': {
      const { foundry } = settings;
      if (!foundry) return lacks('setup', LLM_MISSING_MESSAGES.foundry);
      const claude = recordedModel(model);
      const deployment = isFoundryClaudeModel(claude) ? deploymentOf(foundry, claude) : null;
      if (!deployment) return lacks('setup', NO_FOUNDRY_DEPLOYMENT);
      const { resource, auth } = foundry;
      return ready({ id: provider, setup: { resource, auth, deployment } });
    }
    case 'local':
      return ready({
        id: provider,
        setup: {
          model,
          device: settings.llmDevice ?? null,
          onActivity: (activity) => onGemma?.(gemmaWaitOf(activity)),
        },
      });
  }
}

/**
 * Why a request can't be made. Foundry needs more than a key, so its error offers Settings; a missing key is asked for
 * where the work starts.
 */
export function llmMissingError(
  { missing, message }: LlmMissing,
  kind: 'auth' | 'validation',
): ProviderError {
  return new ProviderError(kind, message, missing === 'setup' ? { fixIn: 'settings' } : {});
}
