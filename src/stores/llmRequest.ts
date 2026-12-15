// What a request to a language model takes from Settings, for the stores that make one: translation, the pipeline and
// the chat. The one place that tells the providers apart by what they need (Phase 42, task 4).
import { isCatalogProvider } from '../providers/llm/models';
import type { CloudLlmProviderId, LlmProviderId } from '../domain/transcript';
import { ProviderError } from '../providers/errors';
import type { LlmProviderOptions } from '../providers/index';
import { gemmaWaitOf, type GemmaWait } from './localModel';
import type { useSettingsStore } from './settings';

type Settings = ReturnType<typeof useSettingsStore>;

export const LLM_MISSING_MESSAGES = {
  claude: 'Enter your Claude API key first.',
  gemini: 'Enter your Gemini API key first.',
  foundry: 'Set up Microsoft Foundry in Settings first.',
} as const satisfies Record<CloudLlmProviderId, string>;

/**
 * Why `provider` can't be asked yet, or `null` when it can. Foundry needs more than a key, so its error offers Settings;
 * a missing key is asked for where the work starts.
 */
export function missingError(
  settings: Settings,
  provider: LlmProviderId,
  kind: 'auth' | 'validation',
): ProviderError | null {
  if (provider === 'local' || settings.llmMissing(provider) === null) return null;
  return new ProviderError(
    kind,
    LLM_MISSING_MESSAGES[provider],
    provider === 'foundry' ? { fixIn: 'settings' } : {},
  );
}

/**
 * The key and options for `getLlmProvider` and `getAgentProvider`, as Settings has them now. Gemma runs on the saved
 * card, and `onGemma` hears when it waits to load or for another request (Phase 40, decision 13).
 */
export function llmRequestFor(
  settings: Settings,
  provider: LlmProviderId,
  onGemma: (wait: GemmaWait) => void,
): { apiKey: string; options: LlmProviderOptions } {
  if (provider === 'local') {
    return {
      apiKey: '',
      options: {
        local: {
          device: settings.llmDevice ?? null,
          onActivity: (activity) => onGemma(gemmaWaitOf(activity)),
        },
      },
    };
  }
  if (isCatalogProvider(provider)) return { apiKey: settings.keyFor(provider).trim(), options: {} };
  return { apiKey: '', options: { foundry: settings.foundry ?? undefined } };
}
