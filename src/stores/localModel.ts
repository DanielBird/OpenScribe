import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { formatDownloadSize } from '../domain/filecheck';
import type { ProviderError } from '../providers/errors';
import { getLocalLlmBridge } from '../providers';
import type { LocalLlmRun, LocalLlmStatus } from '../providers/llm/local/bridge';
import { gemmaCredits } from '../providers/llm/local/credit';
import type { LocalLlmActivity } from '../providers/llm/local/provider';
import { toSpeechPackError } from '../providers/transcription/local/bridge';
import {
  toDownloadProviderError,
  toRemoveProviderError,
  type PackWording,
} from '../providers/transcription/local/downloadErrors';
import type { SpeechModelCredit } from '../providers/transcription/local/limits';

/** How a download or removal ended, for the band's announcement. */
export type LocalModelOutcome = 'installed' | 'cancelled' | 'removed' | 'failed' | 'refused';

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

/** What Gemma's download and removal failures call it. Desktop only, so none of it reaches the web build. */
function gemmaWording(): PackWording | undefined {
  return __DESKTOP__
    ? {
        need: (size) => `Gemma needs ${size}`,
        save: "DeScribe couldn't save Gemma.",
        gone: "This version of DeScribe can't download Gemma any more.",
        inUse: 'Wait for Gemma to finish, then try again.',
        otherWindow: 'Another DeScribe window is using Gemma. Close it, then try again.',
        remove: "DeScribe couldn't remove Gemma.",
      }
    : undefined;
}

// Gemma on this computer (Phase 40, decision 12): its status, the download and its progress, removal, and the last
// request's timings for Settings. Desktop only: every action returns at once in the web build. The store outlives
// Settings, so a download keeps going when the user leaves it. The model lists read `ready` (decision 11).
export const useLocalModelStore = defineStore('localModel', () => {
  /** What Rust last said, or null before the first answer. */
  const status = shallowRef<LocalLlmStatus | null>(null);
  /** Rust couldn't say, or isn't there: the status stays null, but the check is over. */
  const unreadable = ref(false);
  const checked = computed(() => status.value !== null || unreadable.value);
  /** Downloaded and checked: Gemma can be chosen. The card is checked when it runs (decision 11). */
  const ready = computed(() => __DESKTOP__ && status.value?.state === 'ready');
  /**
   * Bytes of the download so far, while one runs, and of the check that follows (null until the file is in). The check
   * reads all 14 GB again, so it gets its own progress.
   */
  const progress = ref<{ received: number; total: number; checked: number | null } | null>(null);
  /** The last download's or removal's failure, until the next attempt. */
  const error = shallowRef<ProviderError | null>(null);
  const busy = ref<'downloading' | 'removing' | null>(null);
  /** The last finished request's tokens and timings, as of the last `refresh()`. */
  const lastRun = shallowRef<LocalLlmRun | null>(null);
  let controller: AbortController | null = null;
  let checking: Promise<void> | null = null;

  /** The download's size as shown beside its button: from pack.json, through Rust. */
  const size = computed(() =>
    status.value ? formatDownloadSize(status.value.pack.downloadBytes, true) : '',
  );

  /** About's credit for the model. None in the web build. */
  function credits(): readonly SpeechModelCredit[] {
    return __DESKTOP__ ? gemmaCredits() : [];
  }

  /** Asks Rust for the status, and the bridge for the last request's timings. */
  function refresh(): Promise<void> {
    if (!__DESKTOP__) return Promise.resolve();
    const bridge = getLocalLlmBridge();
    if (!bridge) {
      unreadable.value = true;
      return Promise.resolve();
    }
    lastRun.value = bridge.lastRun();
    checking ??= bridge
      .status()
      .then((next) => {
        status.value = next;
        unreadable.value = false;
        if (next.state === 'downloading' && !controller) {
          progress.value = { received: next.receivedBytes, total: next.totalBytes, checked: null };
        }
      })
      .catch((cause: unknown) => {
        unreadable.value = true;
        console.warn('DeScribe: Gemma’s status is unreadable', cause);
      })
      .finally(() => {
        checking = null;
      });
    return checking;
  }

  /** Downloads Gemma. Resolves with how it ended; a failure is in `error`. */
  async function download(): Promise<LocalModelOutcome> {
    const bridge = __DESKTOP__ ? getLocalLlmBridge() : null;
    if (!bridge || busy.value) return 'refused';
    error.value = null;
    busy.value = 'downloading';
    controller = new AbortController();
    progress.value = { received: 0, total: status.value?.pack.downloadBytes ?? 0, checked: null };
    let outcome: LocalModelOutcome = 'installed';
    try {
      await bridge.download({
        signal: controller.signal,
        onProgress: (received, totalBytes, checkedBytes) => {
          progress.value = { received, total: totalBytes, checked: checkedBytes ?? null };
        },
      });
    } catch (cause) {
      const failure = toSpeechPackError(cause);
      if (failure.kind === 'cancelled') outcome = 'cancelled';
      else {
        outcome = 'failed';
        error.value = toDownloadProviderError(failure, size.value, gemmaWording());
      }
    } finally {
      controller = null;
      busy.value = null;
      progress.value = null;
    }
    await refresh();
    return outcome;
  }

  /** Stops the download. The part already on disk is kept for the next one. */
  function cancel(): void {
    controller?.abort();
  }

  /** Deletes Gemma's file (Settings asks first). Rust ends the idle worker first. */
  async function remove(): Promise<LocalModelOutcome> {
    const bridge = __DESKTOP__ ? getLocalLlmBridge() : null;
    if (!bridge || busy.value) return 'refused';
    error.value = null;
    busy.value = 'removing';
    let outcome: LocalModelOutcome = 'removed';
    try {
      await bridge.removeModel();
    } catch (cause) {
      outcome = 'failed';
      error.value = toRemoveProviderError(toSpeechPackError(cause), gemmaWording());
    } finally {
      busy.value = null;
    }
    await refresh();
    return outcome;
  }

  return {
    status,
    checked,
    ready,
    progress,
    error,
    busy,
    size,
    lastRun,
    credits,
    refresh,
    download,
    cancel,
    remove,
  };
});
