import { computed, onScopeDispose, shallowRef } from 'vue';
import { checkFile, type FileCheck } from '../../domain/filecheck';
import { probeDuration } from '../../media/probeDuration';
import { useSettingsStore } from '../settings';

/** One recording in a list. The same `File` can be in it twice, so an entry is known by its `id`. */
export interface ChosenRecording {
  id: string;
  file: File;
  /** `null` while `probing`, and when the length couldn't be read. */
  durationSec: number | null;
  /** The length isn't known yet: it is being read, or waits for the files before it. */
  probing: boolean;
}

/** An entry for a file that was just chosen. Its length is read once it is in a list. */
export function newRecording(file: File): ChosenRecording {
  return { id: crypto.randomUUID(), file, durationSec: null, probing: true };
}

/**
 * A list of recordings that reads their lengths, one after another, and checks each against the engine's limits. The
 * recording store has one. A window that edits a draft makes its own from the store's entries, and hands them back.
 * Reading stops when the scope that made the list ends.
 */
export function createProbedRecordings() {
  const settings = useSettingsStore();
  /** Entries are replaced, never changed, since another list may have been made from them. */
  const list = shallowRef<readonly ChosenRecording[]>([]);
  let running: { file: File; controller: AbortController } | null = null;

  function stop(): void {
    running?.controller.abort();
    running = null;
  }

  /** Reads the first length that is missing, unless one that is still wanted is being read. */
  function probeNext(): void {
    const waiting = list.value.filter((entry) => entry.probing);
    if (running && waiting.some((entry) => entry.file === running?.file)) return;
    stop();
    if (waiting[0]) void probe(waiting[0].file);
  }

  async function probe(file: File): Promise<void> {
    const own = { file, controller: new AbortController() };
    running = own;
    let durationSec: number | null = null;
    try {
      durationSec = await probeDuration(file, undefined, own.controller.signal);
    } catch {
      // Its length stays unknown, which is a warning, and the next file gets its turn.
    }
    if (running !== own) return; // no longer wanted
    running = null;
    list.value = list.value.map((entry) =>
      entry.probing && entry.file === file ? { ...entry, durationSec, probing: false } : entry,
    );
    probeNext();
  }

  /** Replaces the list. A length that is known, in `next` or here for the same `id`, isn't read again. */
  function set(next: readonly ChosenRecording[]): void {
    const known = new Map(list.value.filter((e) => !e.probing).map((e) => [e.id, e]));
    list.value = next.map((entry) => ({
      ...entry,
      ...(entry.probing ? known.get(entry.id) : undefined),
    }));
    probeNext();
  }

  /** By `id`. An entry whose length isn't known yet has none. */
  const checks = computed<ReadonlyMap<string, FileCheck>>(
    () =>
      new Map(
        list.value
          .filter((entry) => !entry.probing)
          .map(({ id, file, durationSec }) => [
            id,
            checkFile(
              { name: file.name, size: file.size, type: file.type, durationSec },
              settings.limits,
            ),
          ]),
      ),
  );

  onScopeDispose(stop);

  return { recordings: computed(() => list.value), checks, set };
}
