import { defineStore } from 'pinia';
import { ref, shallowRef, watch } from 'vue';
import { verifyFoundry, type FoundryCheckResults } from '../providers';
import { FOUNDRY_CLAUDE_MODELS } from '../providers/foundry/types';
import { useSettingsStore } from './settings';

const FAILED = { ok: false, message: "Microsoft Foundry couldn't be checked. Try again." };

// Settings' Verify for Microsoft Foundry (Phase 42, decision 3). Desktop only. A result belongs to the Foundry it
// tested, so any change to the resource, the key or the deployments clears it, as a key's check does in settings.ts.
// Marked pure so that the web build, where nothing uses the store, leaves it out (AGENTS.md rule 1).
export const useFoundryCheckStore = /* @__PURE__ */ defineStore('foundryCheck', () => {
  const settings = useSettingsStore();
  const status = ref<'idle' | 'checking' | 'done'>('idle');
  const results = shallowRef<FoundryCheckResults | null>(null);
  let controller: AbortController | null = null;

  /** Stops a running check and forgets the last result. */
  function reset(): void {
    controller?.abort();
    controller = null;
    status.value = 'idle';
    results.value = null;
  }
  watch(() => settings.foundry, reset, { flush: 'sync' });

  /** Checks Foundry as Settings has it now. Does nothing until it is set up. */
  async function check(): Promise<void> {
    const setup = settings.foundry;
    if (!setup) return;
    reset();
    const current = new AbortController();
    controller = current;
    status.value = 'checking';
    let found: FoundryCheckResults;
    try {
      found = await verifyFoundry(setup, current.signal);
    } catch {
      // verifyFoundry rejects only when aborted; anything else is unexpected.
      const claude = FOUNDRY_CLAUDE_MODELS.filter((model) => settings.foundryRuns(model));
      found = { speech: FAILED, claude: claude.map((model) => ({ model, result: FAILED })) };
    }
    if (current.signal.aborted) return; // something changed, or a newer check started
    controller = null;
    results.value = found;
    status.value = 'done';
  }

  return { status, results, check, reset };
});
