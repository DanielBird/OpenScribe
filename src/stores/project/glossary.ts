// The glossary the open project's team shares (DECISIONS.md D97). What is here is always merged with what the file and
// its conflict copies say, never replaced by it, so a read that comes late or twice does no harm, and there is nothing to
// ask the user when two people change the list at once.
import { computed, onScopeDispose, ref, shallowRef, watch, type ShallowRef } from 'vue';
import {
  GLOSSARY_FILE,
  GLOSSARY_SCHEMA_VERSION,
  hasEveryEdit,
  mergeEntries,
  type GlossaryEntry,
  type GlossaryFile,
} from '../../domain/projectGlossary';
import {
  FolderError,
  isSameFolder,
  requestFolderPermission,
  type FileStat,
  type ProjectFolder,
} from '../../storage/folder';
import {
  listGlossaryCopies,
  readGlossary,
  statGlossary,
  writeGlossary,
  type StoredGlossary,
} from '../../storage/glossaryFile';
import { sameStat, type ListRoot } from '../../storage/projectFiles';
import { asFolderError, createFolderSave, type FolderWrite } from '../folderSave';
import { createUnloadGuard } from '../unloadGuard';
import { isPermissionError, messageOf, PROJECT_MESSAGES, sameProblems } from './messages';
import type { OpenProject, ProjectAccess } from './openProject';
import type { FileProblem, UnsavedGlossary } from './types';

/** How often a save starts again because a colleague's version came in between. */
const MAX_TRIES = 5;

/**
 * What the file lacks is written back after a random wait of at least this long (GLO-1), which also gives OneDrive time
 * to finish replacing the file.
 */
export const WRITE_BACK_MIN_MS = 30_000;
/** And up to this much longer. Computers that saw the same conflict at once then seldom cause the next one. */
export const WRITE_BACK_SPREAD_MS = 120_000;

export type GlossaryStatus = 'loading' | 'ready' | 'error';

interface GlossaryCopy extends StoredGlossary {
  name: string;
}

/** Changes that their project's file didn't have when it was closed. They are written to its own folder. */
interface Leftover {
  key: number;
  project: OpenProject;
  entries: GlossaryEntry[];
  /** Why the last try failed, or `null` while it is being written. */
  error: ShallowRef<FolderError | null>;
}

const unloadGuard = createUnloadGuard();

const newFile = (): GlossaryFile => ({
  kind: 'describe.glossary',
  schemaVersion: GLOSSARY_SCHEMA_VERSION,
  terms: [],
});

const isChanged = (err: unknown) => err instanceof FolderError && err.kind === 'changed';

/** For a message that stands alone: names the glossary's file if it can't be used. Other failures keep their own text. */
const named = (err: unknown) =>
  err instanceof FolderError && err.kind === 'invalid'
    ? new FolderError('invalid', PROJECT_MESSAGES.glossaryUnread(err.userMessage), err.path)
    : err;

export function createGlossaryRepository(
  access: Pick<ProjectAccess, 'ready' | 'isCurrent' | 'fail'>,
) {
  const entries = shallowRef<GlossaryEntry[]>([]);
  /** `loading` until the file has been read, so a list that isn't there yet doesn't look empty. */
  const glossaryStatus = ref<GlossaryStatus>('loading');
  /** Why the file couldn't be read (status `error`). It is never written over then (D18). */
  const glossaryError = ref<string | null>(null);
  /** The files that couldn't be read at the last look: the glossary, also if its terms are still shown, and its copies. */
  const glossaryProblems = shallowRef<FileProblem[]>([]);

  /** The project `entries` belongs to. */
  let owner: OpenProject | null = null;
  /** The file as it was last read or written, `null` if there is none, and its copies. */
  let known: StoredGlossary | null = null;
  let copies: GlossaryCopy[] = [];
  /** What closed projects' files still lack, until it is written, or its project is open again. */
  const left = shallowRef<readonly Leftover[]>([]);
  let lastKey = 0;
  /** The last write asked for. It never rejects. */
  let lastWrite: Promise<unknown> = Promise.resolve();
  let writeBackTimer: ReturnType<typeof setTimeout> | null = null;

  function drop(items: readonly Leftover[]): void {
    left.value = left.value.filter((item) => !items.includes(item));
  }

  const stored = (): GlossaryEntry[] =>
    copies.reduce((list, copy) => mergeEntries(list, copy.file.terms), known?.file.terms ?? []);

  // --- Saving --------------------------------------------------------------------------------------

  const save = createFolderSave({
    next() {
      const p = owner;
      if (!p || glossaryStatus.value !== 'ready') return null;
      if (hasEveryEdit(known?.file.terms ?? [], entries.value)) return 'saved';
      return writeOf(p);
    },
  });

  function writeOf(p: OpenProject): FolderWrite {
    const mine = entries.value;
    const from = { known, terms: mergeEntries(stored(), mine) };
    let written: StoredGlossary | null = null;
    return {
      async write() {
        try {
          written = await writeMerged(p.folder, from.known, from.terms);
        } catch (err) {
          access.fail(err, p);
        }
        return written.stat;
      },
      isOpen: () => owner?.folder === p.folder,
      isLatest: () => hasEveryEdit(known?.file.terms ?? [], entries.value),
      written: () => keep(written),
    };
  }

  /** The file as it was just written, which can have a colleague's changes too. */
  function keep(written: StoredGlossary | null): void {
    known = written;
    entries.value = mergeEntries(stored(), entries.value);
  }

  /**
   * Writes `terms` together with what the file says by now, after every write asked for before. One queue for all
   * folders: a folder opened again is another object, so two writes to one file couldn't be told from its folder.
   */
  function writeMerged(
    folder: ProjectFolder,
    from: StoredGlossary | null,
    terms: readonly GlossaryEntry[],
  ): Promise<StoredGlossary> {
    const write = lastWrite.then(() => mergeIntoFile(folder, from, terms));
    lastWrite = write.catch(() => undefined); // a failure is the caller's, and doesn't stop the next write
    return write;
  }

  /** Starts again if the file changes between the read and the write. */
  async function mergeIntoFile(
    folder: ProjectFolder,
    from: StoredGlossary | null,
    terms: readonly GlossaryEntry[],
  ): Promise<StoredGlossary> {
    let current = from;
    for (let tries = 1; ; tries++) {
      try {
        current = await readIfChanged(folder, current);
      } catch (err) {
        throw named(err);
      }
      if (current && hasEveryEdit(current.file.terms, terms)) return current;
      // Spread, so fields a newer build wrote are kept (D38).
      const base = current?.file ?? newFile();
      const file = { ...base, terms: mergeEntries(base.terms, terms) };
      try {
        return { file, stat: await writeGlossary(folder, file, current?.stat ?? 'new') };
      } catch (err) {
        if (!isChanged(err)) throw err;
        // Not `changed`: that would ask the user to choose, and there is nothing to choose between.
        if (tries === MAX_TRIES) throw new FolderError('io', PROJECT_MESSAGES.glossaryBusy);
      }
    }
  }

  async function readIfChanged(
    folder: ProjectFolder,
    before: StoredGlossary | null,
  ): Promise<StoredGlossary | null> {
    const stat: FileStat | null = await statGlossary(folder);
    if (stat === null) return null;
    return before && sameStat(before.stat, stat) ? before : readGlossary(folder);
  }

  /** A wait that is running goes on, or frequent rescans would put it off for ever. */
  function scheduleWriteBack(): void {
    writeBackTimer ??= setTimeout(
      () => {
        writeBackTimer = null;
        void writeBack();
      },
      WRITE_BACK_MIN_MS + Math.random() * WRITE_BACK_SPREAD_MS,
    );
  }

  function cancelWriteBack(): void {
    if (writeBackTimer !== null) clearTimeout(writeBackTimer);
    writeBackTimer = null;
  }
  onScopeDispose(cancelWriteBack);

  /**
   * Writes what the file lacks, though the user changed nothing: a conflict copy's terms, or some that an older version of
   * the file has lost. It ends once the file has every edit, since `mergeIntoFile` then writes nothing.
   * Accepted: what only this window still has is lost if the project is closed during the wait. Writing it then could put
   * a file in a folder that was just emptied.
   */
  async function writeBack(): Promise<void> {
    if (save.unsaved.value) return; // the user's own save writes everything
    try {
      const p = access.ready();
      const written = await writeMerged(p.folder, known, mergeEntries(stored(), entries.value));
      if (owner?.folder === p.folder) keep(written);
    } catch {
      // Not shown, as the user did nothing: the next scan starts another wait. Nor passed to `access.fail`, or a folder
      // that can only be read would ask to be reconnected each time.
    }
  }

  /** Writes a closed project's changes to its own folder, whichever project is open by now. */
  async function writeLeftover(item: Leftover, from: StoredGlossary | null): Promise<void> {
    item.error.value = null;
    try {
      await writeMerged(item.project.folder, from, item.entries);
      drop([item]);
    } catch (err) {
      item.error.value = asFolderError(err);
    }
  }

  /** The leftovers that couldn't be written. */
  const unsavedGlossaries = computed(() =>
    left.value.flatMap(({ key, project, error }): UnsavedGlossary[] => {
      if (!error.value) return [];
      const { kind, userMessage } = error.value;
      // These two say no more than the notice and its **Try again**.
      const reason = kind === 'io' || kind === 'permission' ? null : userMessage;
      return [{ key, projectName: project.read.file.name, reason }];
    }),
  );

  /** **Try again**, from a click: asks for access if it has ended. Without it, the notice stays. */
  async function retryUnsavedGlossary(key: number): Promise<void> {
    const item = left.value.find((l) => l.key === key);
    // Before any other await: the browser only shows its prompt during the click.
    if (!item || !(await requestFolderPermission(item.project.handle))) return;
    await writeLeftover(item, null);
  }

  /** **Discard changes**. */
  function discardUnsavedGlossary(key: number): void {
    drop(left.value.filter((item) => item.key === key));
  }

  /** Something would be lost with the page: a change that the open project's file, or a closed one's, doesn't have yet. */
  const atRisk = computed(() => save.unsaved.value || left.value.length > 0);
  watch(atRisk, (risk) => (risk ? unloadGuard.hold() : unloadGuard.release()), { flush: 'sync' });
  onScopeDispose(() => unloadGuard.release());

  /** **Try again**, after a save that failed. Saves now, with any change still waiting. */
  function saveGlossary(): Promise<void> {
    save.cancelWait();
    return save.save();
  }

  /** Changes the open project's list, and saves it shortly. Nothing happens before the file has been read. */
  function changeGlossary(change: (entries: readonly GlossaryEntry[]) => GlossaryEntry[]): void {
    if (!owner || glossaryStatus.value !== 'ready') return;
    entries.value = change(entries.value);
    if (hasEveryEdit(known?.file.terms ?? [], entries.value)) return;
    save.unsaved.value = true;
    save.schedule();
  }

  // --- Reading -------------------------------------------------------------------------------------

  function showProblems(problems: FileProblem[]): void {
    if (!sameProblems(problems, glossaryProblems.value)) glossaryProblems.value = problems;
  }

  /** What is left for this very folder. A copy of it has the same project id, but a list of its own. */
  async function leftIn(p: OpenProject): Promise<Leftover[]> {
    const sameId = left.value.filter((item) => item.project.read.file.id === p.read.file.id);
    const same = await Promise.all(
      sameId.map((item) => isSameFolder(item.project.handle, p.handle)),
    );
    return sameId.filter((_, i) => same[i]);
  }

  /** Reads the glossary and its copies, if they are new or changed. A lost permission is passed on. */
  async function scan(p: OpenProject, stale: () => boolean, listRoot: ListRoot): Promise<void> {
    // The same project from another folder: a copy of it, or the same one opened again.
    if (owner?.folder !== p.folder) clear();
    owner = p;
    // Taken before the read: one written during it may be missing from what was read, and would seem gone.
    const mine = await leftIn(p);
    if (stale()) return;
    let file: StoredGlossary | null;
    try {
      file = await readIfChanged(p.folder, known);
    } catch (err) {
      if (isPermissionError(err)) throw err;
      if (stale()) return;
      const ofCopies = glossaryProblems.value.filter((problem) => problem.file !== GLOSSARY_FILE);
      showProblems([{ file: GLOSSARY_FILE, message: messageOf(err) }, ...ofCopies]);
      // Terms that were read before are still shown.
      if (glossaryStatus.value !== 'ready') {
        glossaryError.value = messageOf(named(err));
        glossaryStatus.value = 'error';
      }
      return;
    }
    if (stale()) return;

    const nextCopies: GlossaryCopy[] = [];
    const failed: FileProblem[] = [];
    try {
      for (const { name, stat } of await listGlossaryCopies(p.folder, await listRoot())) {
        const prior = copies.find((copy) => copy.name === name && sameStat(copy.stat, stat));
        try {
          nextCopies.push(prior ?? { name, ...(await readGlossary(p.folder, name)) });
        } catch (err) {
          if (isPermissionError(err)) throw err;
          failed.push({ file: name, message: messageOf(err) });
        }
      }
    } catch (err) {
      if (isPermissionError(err)) throw err;
      // The listing failed: the file itself is enough, and the next rescan looks for copies again.
    }
    if (stale()) return;

    known = file;
    copies = nextCopies;
    showProblems(failed);
    const before = entries.value;
    const waiting = mine.reduce((list, item) => mergeEntries(list, item.entries), before);
    const merged = mergeEntries(stored(), waiting);
    if (!hasEveryEdit(before, merged)) entries.value = merged;
    glossaryError.value = null;
    glossaryStatus.value = 'ready';
    if (mine.length > 0) {
      if (!hasEveryEdit(known?.file.terms ?? [], waiting)) save.unsaved.value = true;
      drop(mine);
    }
    if (save.unsaved.value) {
      if (!save.isWaiting()) void save.save();
    } else if (!hasEveryEdit(known?.file.terms ?? [], entries.value)) scheduleWriteBack();
  }

  /** The project was closed. Changes its file doesn't have yet are still written there. */
  function clear(): void {
    if (owner && save.unsaved.value) {
      // Not by `save`: that follows the open project.
      const item: Leftover = {
        key: ++lastKey,
        project: owner,
        entries: entries.value,
        error: shallowRef(null),
      };
      left.value = [...left.value, item];
      void writeLeftover(item, known);
    }
    save.cancelWait();
    cancelWriteBack();
    owner = null;
    known = null;
    copies = [];
    entries.value = [];
    glossaryProblems.value = [];
    glossaryError.value = null;
    glossaryStatus.value = 'loading';
    save.reset();
  }

  /** **Clear saved data**: also drops what couldn't be saved. A write already asked for still ends. */
  function forget(): void {
    clear();
    left.value = [];
  }

  return {
    entries,
    glossaryStatus,
    glossaryError,
    glossaryProblems,
    glossaryUnsaved: atRisk,
    unsavedGlossaries,
    retryUnsavedGlossary,
    discardUnsavedGlossary,
    changeGlossary,
    scan,
    clear,
    forget,
    /** Why the last save failed, or `null`. */
    glossaryNotice: computed(() => save.notice(owner?.read.file.name ?? '')),
    saveGlossary,
  };
}
