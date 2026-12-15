// A Microsoft Foundry set up in Settings (Phase 42). `settings.foundry` is set only in the desktop build, so a spec also
// needs `vi.stubGlobal('__DESKTOP__', true)`.
import type { FoundryClaudeModel } from '../providers/foundry/types';
import type { useSettingsStore } from '../stores/settings';

/** A name that says nothing about the model, so a spec can check that no file has it. */
export const TEST_DEPLOYMENT = 'contoso-deployment-7';

/** Foundry with a deployment of `model` alone. */
export function setUpFoundry(
  settings: ReturnType<typeof useSettingsStore>,
  model: FoundryClaudeModel = 'claude-sonnet-5-5',
): void {
  settings.foundryResource = 'contoso';
  settings.foundryKey = 'test-key-foundry';
  settings.foundryDeployments = { [model]: TEST_DEPLOYMENT };
}
