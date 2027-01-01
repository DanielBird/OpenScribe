// Saving what the user edits back to its file in the project folder (PROJECTS.md §5.2): after a short delay, one write
// at a time, and stopping when somebody else changed the file or a write fails. The transcript store and the summary
// editor each make one, and say what to write; this knows nothing about either document.
import { onScopeDispose, ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import { FolderError, type FileStat } from '../storage/folder';

/** Edits are saved this long after the last keystroke. */
export const SAVE_DELAY_MS = 500;

/** Why saving to the project folder has stopped, for `FolderNotice.vue` (Phase 15). */
export type FolderNotice =
  | { kind: 'conflict' }
  | { kind: 'reconnect'; projectName: string }
  | { kind: 'retry'; message: string }
  | { kind: 'otherProject'; projectName: string };

const SAVE_FAILED = "DeScribe couldn't save this file. Try again.";

export function asFolderError(err: unknown): FolderError {
  return err instanceof FolderError ? err : new FolderError('io', SAVE_FAILED);
}

/** One write of the document as it is now. The document can change, or be replaced, while the file is written. */
export interface FolderWrite {
  /** Writes the file. `'check'` refuses (`changed`) if somebody else changed it; `'overwrite'` doesn't look. */
  write(mode: 'check' | 'overwrite'): Promise<FileStat>;
  /** Whether the document is still the open one. If not, how the write went no longer matters. */
  isOpen(): boolean;
  /** Whether the document is still exactly what was written. */
  isLatest(): boolean;
  /** Keeps the stat the file has now: the next write checks against it. */
  written(stat: FileStat): void;
}

export interface FolderSaveOptions {
  /** What to write now: `null` when it can't be written, `'saved'` when the file already has it. */
  next(): FolderWrite | 'saved' | null;
  /** Saves a change once the delay is over. By default, `save`. */
  saveChange?(): Promise<void>;
}

export interface FolderSave {
  /** The file changed since DeScribe last read or wrote it: saves stop until the user chooses. */
  readonly conflict: Ref<boolean>;
  /** The last save failed; the next one tries again. */
  readonly error: ShallowRef<FolderError | null>;
  /** Changes the file doesn't have yet. */
  readonly unsaved: Ref<boolean>;
  /** The notice for a conflict or a failed save, or `null`. */
  notice(projectName: string): FolderNotice | null;
  /** Saves after the delay, counted from the last call. */
  schedule(): void;
  /** Whether a change is waiting for the delay. */
  isWaiting(): boolean;
  /** Stops the wait. The change is still unsaved: the caller saves it, or drops it. */
  cancelWait(): void;
  /** Saves now, after any save already running. Resolves when every queued save is done. Leaves a wait running. */
  save(): Promise<void>;
  /** The saves in progress, or `null`. */
  running(): Promise<void> | null;
  /** Saves a waiting change at once, and waits for every save. */
  flush(): Promise<void>;
  /** **Keep mine**: overwrites the file, and ends the conflict. A change made meanwhile is saved next. */
  overwrite(write: FolderWrite): Promise<void>;
  /** Notes an error that stopped something other than a save, e.g. **Reload**. */
  fail(err: unknown): void;
  /** No conflict, no error, nothing unsaved: the document was replaced by another, or by the file's version. */
  reset(): void;
}

/** Call in a store's setup: it saves a waiting change when the page is left, and stops with the store. */
export function createFolderSave(options: FolderSaveOptions): FolderSave {
  const conflict = ref(false);
  const error = shallowRef<FolderError | null>(null);
  const unsaved = ref(false);

  let timer: ReturnType<typeof setTimeout> | null = null;
  /** The saves in progress; they run one at a time, each from the stat the last one returned. */
  let run: Promise<void> | null = null;
  /** Another save was asked for since the running one took its copy. */
  let again = false;

  const saveChange = options.saveChange ?? save;

  function notice(projectName: string): FolderNotice | null {
    if (conflict.value) return { kind: 'conflict' };
    if (!error.value) return null;
    return error.value.kind === 'permission'
      ? { kind: 'reconnect', projectName }
      : { kind: 'retry', message: error.value.userMessage };
  }

  function isWaiting(): boolean {
    return timer !== null;
  }

  function cancelWait(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function schedule(): void {
    cancelWait();
    timer = setTimeout(() => {
      timer = null;
      void saveChange();
    }, SAVE_DELAY_MS);
  }

  /** The file has the document, unless a newer change is on its way. */
  function markSaved(): void {
    if (timer === null && !again) unsaved.value = false;
  }

  async function saveOnce(): Promise<void> {
    if (conflict.value) return;
    const next = options.next();
    if (next === null) return;
    if (next === 'saved') {
      // Also after a save that failed: the file can have got the change, or a later one, in another way (GLO-12).
      error.value = null;
      markSaved();
      return;
    }
    try {
      const stat = await next.write('check');
      if (!next.isOpen()) return;
      next.written(stat);
      error.value = null;
      if (next.isLatest()) markSaved();
    } catch (err) {
      if (!next.isOpen()) return;
      const failure = asFolderError(err);
      if (failure.kind === 'changed') conflict.value = true;
      else error.value = failure;
    }
  }

  function save(): Promise<void> {
    again = true;
    run ??= (async () => {
      try {
        while (again) {
          again = false;
          await saveOnce();
        }
      } finally {
        run = null;
      }
    })();
    return run;
  }

  async function flush(): Promise<void> {
    if (timer !== null) {
      cancelWait();
      await saveChange();
    }
    if (run) await run;
  }

  async function overwrite(write: FolderWrite): Promise<void> {
    try {
      const stat = await write.write('overwrite');
      if (!write.isOpen()) return;
      write.written(stat);
      conflict.value = false;
      error.value = null;
      unsaved.value = !write.isLatest();
      if (unsaved.value) schedule();
    } catch (err) {
      if (write.isOpen()) fail(err);
    }
  }

  function fail(err: unknown): void {
    error.value = asFolderError(err);
  }

  function reset(): void {
    again = false;
    conflict.value = false;
    error.value = null;
    unsaved.value = false;
  }

  // A change typed just before the tab closes would otherwise be lost. Best effort: the write may not finish while
  // the page unloads.
  const onPageHide = () => {
    if (timer === null) return;
    cancelWait();
    void saveChange();
  };
  window.addEventListener('pagehide', onPageHide);
  onScopeDispose(() => {
    window.removeEventListener('pagehide', onPageHide);
    cancelWait();
  });

  return {
    conflict,
    error,
    unsaved,
    notice,
    schedule,
    isWaiting,
    cancelWait,
    save,
    running: () => run,
    flush,
    overwrite,
    fail,
    reset,
  };
}
