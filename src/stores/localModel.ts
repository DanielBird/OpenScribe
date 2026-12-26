import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
import { getLocalLlmBridge } from '../providers';
import type { LocalLlmBridge, LocalLlmRun, LocalLlmStatus } from '../providers/llm/local/bridge';
import { gemmaCredits } from '../providers/llm/local/credit';
import type { LocalLlmActivity } from '../providers/llm/local/provider';
import { GEMMA_WORDING } from '../providers/llm/local/wording';
import type { ModelCredit } from '../providers/packs/credits';
import { createModelPack } from './modelPack';

/** What a Gemma request is waiting for, for "Loading Gemma…" and "Waiting for Gemma…" (decision 13). */
export type GemmaWait = 'waiting' | 'loading' | null;

/** The wait an activity means: a request that reads or writes waits for nothing. */
export function gemmaWaitOf(activity: LocalLlmActivity): GemmaWait {
  return activity.state === 'waiting' || activity.state === 'loading' ? activity.state : null;
}

/** "Loading Gemma…" or "Waiting for Gemma…", or '' while Gemma works. Desktop only, as everything of Gemma's. */
export function gemmaWaitText(wait: GemmaWait): string {
  if (!__DESKTOP__ || wait === null) return '';
  return wait === 'loading' ? 'Loading Gemma…' : 'Waiting for Gemma…';
}

// Gemma on this computer (Phase 40, decision 12): its status, the download and its progress, removal (modelPack.ts), and
// the last request's timings for Settings. Desktop only. The store outlives Settings, so a download keeps going when the
// user leaves it. The model lists read `ready` (decision 11).
export const useLocalModelStore = defineStore('localModel', () => {
  /** The last finished request's tokens and timings, as of the last `refresh()`. */
  const lastRun = shallowRef<LocalLlmRun | null>(null);
  const pack = createModelPack<LocalLlmStatus, LocalLlmBridge>({
    bridge: getLocalLlmBridge,
    words: __DESKTOP__ ? GEMMA_WORDING : null,
    whose: 'Gemma’s',
    onRefresh: (bridge) => {
      lastRun.value = bridge.lastRun();
    },
  });
  /** Downloaded and checked: Gemma can be chosen. The card is checked when it runs (decision 11). */
  const ready = computed(() => __DESKTOP__ && pack.status.value?.state === 'ready');

  /** About's credit for the model. None in the web build. */
  function credits(): readonly ModelCredit[] {
    return __DESKTOP__ ? gemmaCredits() : [];
  }

  return { ...pack, ready, lastRun, credits };
});
