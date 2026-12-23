// Whether a model can be chosen now: the one rule behind every list of models (DECISIONS.md D83). A module of its own,
// since it takes both Settings and Gemma's status.
import type { LlmProviderId } from '../domain/transcript';
import { useLocalModelStore } from './localModel';
import { useSettingsStore } from './settings';

/** `model` is a project model's id, or the id that work records. */
export type IsModelReady = (provider: LlmProviderId, model: string) => boolean;

export function useModelReady(): IsModelReady {
  const settings = useSettingsStore();
  const localModel = useLocalModelStore();
  const ready: Record<LlmProviderId, (model: string) => boolean> = {
    // A missing key is asked for where the work starts, so these can always be chosen.
    claude: () => true,
    gemini: () => true,
    // It has a deployment (Phase 42, decision 4).
    foundry: (model) => settings.foundryRuns(model),
    // It is downloaded (Phase 40, decision 11).
    local: () => localModel.ready,
  };
  return (provider, model) => ready[provider](model);
}
