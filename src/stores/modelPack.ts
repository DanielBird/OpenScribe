import { computed, ref, shallowRef } from 'vue';
import { formatDownloadSize } from '../domain/filecheck';
import type { ProviderError } from '../providers/errors';
import { toPackError, type PackBridge, type PackStatus } from '../providers/packs/bridge';
import {
  toDownloadProviderError,
  toRemoveProviderError,
  type PackWording,
} from '../providers/packs/errors';

/** How a download or removal ended, for the section's announcement. */
export type PackOutcome = 'installed' | 'cancelled' | 'removed' | 'failed' | 'refused';

export interface ModelPackOptions<S extends PackStatus, B extends PackBridge<S>> {
  /** The pack's commands. Asked only in the desktop app; null when there are none. */
  bridge: () => B | null;
  /** What the pack's failures call it: null in the web build, so none of it gets there. */
  words: PackWording | null;
  /** Whose status is unreadable, for the console: "Gemma’s". */
  whose: string;
  /** Called with each `refresh`, also the ones after a download or removal. */
  onRefresh?: (bridge: B) => void;
}

/**
 * The state of one model pack (DECISIONS.md D88): its status, the download and its progress, and removal, for the speech
 * models' store and Gemma's. Every action returns at once in the web build.
 */
export function createModelPack<S extends PackStatus, B extends PackBridge<S>>({
  bridge: bridgeOf,
  words,
  whose,
  onRefresh,
}: ModelPackOptions<S, B>) {
  /** What Rust last said, or null before the first answer. */
  const status = shallowRef<S | null>(null);
  /** Rust couldn't say, or isn't there: the status stays null, but the check is over. */
  const unreadable = ref(false);
  /** Rust has answered once, or couldn't. Until then Settings trusts the saved engine (audit BUG-6). */
  const checked = computed(() => status.value !== null || unreadable.value);
  /**
   * Bytes of the whole download so far, while one runs, and of the check that follows: null until a file is in, and
   * always for a pack that doesn't report it.
   */
  const progress = ref<{ received: number; total: number; checked: number | null } | null>(null);
  /** The last download's or removal's failure, until the next attempt. */
  const error = shallowRef<ProviderError | null>(null);
  const busy = ref<'downloading' | 'removing' | null>(null);
  let controller: AbortController | null = null;
  let checking: Promise<void> | null = null;

  /** The download's size as shown beside its button: from pack.json, through Rust, never typed by hand. */
  const size = computed(() =>
    status.value ? formatDownloadSize(status.value.pack.downloadBytes, true) : '',
  );

  /** Asks Rust for the status. It may hash the files, which takes about a second a gigabyte. */
  function refresh(): Promise<void> {
    if (!__DESKTOP__) return Promise.resolve();
    const bridge = bridgeOf();
    if (!bridge) {
      unreadable.value = true;
      return Promise.resolve();
    }
    onRefresh?.(bridge);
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
        console.warn(`DeScribe: ${whose} status is unreadable`, cause);
      })
      .finally(() => {
        checking = null;
      });
    return checking;
  }

  /** Downloads the pack. Resolves with how it ended; a failure is in `error`. */
  async function download(): Promise<PackOutcome> {
    const bridge = __DESKTOP__ ? bridgeOf() : null;
    if (!bridge || !words || busy.value) return 'refused';
    error.value = null;
    busy.value = 'downloading';
    controller = new AbortController();
    progress.value = { received: 0, total: status.value?.pack.downloadBytes ?? 0, checked: null };
    let outcome: PackOutcome = 'installed';
    try {
      await bridge.download({
        signal: controller.signal,
        onProgress: (received, total, checkedBytes) => {
          progress.value = { received, total, checked: checkedBytes ?? null };
        },
      });
    } catch (cause) {
      const failure = toPackError(cause);
      if (failure.kind === 'cancelled') outcome = 'cancelled';
      else {
        outcome = 'failed';
        error.value = toDownloadProviderError(failure, size.value, words);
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

  /** Deletes the pack's files (Settings asks first). */
  async function remove(): Promise<PackOutcome> {
    const bridge = __DESKTOP__ ? bridgeOf() : null;
    if (!bridge || !words || busy.value) return 'refused';
    error.value = null;
    busy.value = 'removing';
    let outcome: PackOutcome = 'removed';
    try {
      await bridge.remove();
    } catch (cause) {
      outcome = 'failed';
      error.value = toRemoveProviderError(toPackError(cause), words);
    } finally {
      busy.value = null;
    }
    await refresh();
    return outcome;
  }

  return { status, checked, progress, error, busy, size, refresh, download, cancel, remove };
}

/** A pack's store as Settings' section uses it: the speech models' or Gemma's. */
export interface ModelPackStore {
  readonly status: PackStatus | null;
  readonly progress: { received: number; total: number; checked: number | null } | null;
  readonly error: ProviderError | null;
  readonly busy: 'downloading' | 'removing' | null;
  readonly size: string;
  refresh(): Promise<void>;
  download(): Promise<PackOutcome>;
  cancel(): void;
  remove(): Promise<PackOutcome>;
}
