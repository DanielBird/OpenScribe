// A Microsoft Foundry set up in Settings (Phase 42), in either build.
import { FOUNDRY_CLAUDE_MODELS, type FoundryClaudeModel } from '../providers/llm/models';
import type { useSettingsStore } from '../stores/settings';
import { DEFAULT_FOUNDRY } from './modelRoles';

/** A name that says nothing about the model, so a spec can check that no file has it. */
export const TEST_DEPLOYMENT = 'contoso-deployment-7';

/** Foundry with a deployment of `model` alone. */
export function setUpFoundry(
  settings: ReturnType<typeof useSettingsStore>,
  model: FoundryClaudeModel = DEFAULT_FOUNDRY.id,
): void {
  settings.foundryResource = 'contoso';
  settings.foundryKey = 'test-key-foundry';
  for (const other of FOUNDRY_CLAUDE_MODELS) settings.setFoundryDeployed(other, false);
  settings.setFoundryDeployment(model, TEST_DEPLOYMENT);
}
