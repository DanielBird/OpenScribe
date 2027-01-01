// The glossary the open project's team shares (DECISIONS.md D97). What is here is always merged with what the file and
// its conflict copies say, never replaced by it, so a read that comes late or twice does no harm, and there is nothing to
// ask the user when two people change the list at once.
import { computed, ref, shallowRef, watch } from 'vue';
import {
  GLOSSARY_SCHEMA_VERSION,
  hasEveryEdit,
  mergeEntries,
  type GlossaryEntry,
  type GlossaryFile,
} from '../../domain/projectGlossary';
import { FolderError, type FileStat, type ProjectFolder } from '../../storage/folder';
import {
  listGlossaryCopies,
  readGlossary,
  statGlossary,
  writeGlossary,
  type StoredGlossary,
} from '../../storage/glossaryFile';
import { sameStat } from '../../storage/projectFiles';
import { createFolderSave, type FolderWrite } from '../folderSave';
import { createUnloadGuard } from '../unloadGuard';
import { isPermissionError, messageOf, PROJECT_MESSAGES, sameProblems } from './messages';
import type { OpenProject, ProjectAccess } from './openProject';
import type { FileProblem } from './types';

/** How often a save starts again because a colleague's version came in between. */
const MAX_TRIES = 5;

export type GlossaryStatus = 'loading' | 'ready' | 'error';

interface GlossaryCopy extends StoredGlossary {
  name: string;
}

const unloadGuard = createUnloadGuard();

const newFile = (): GlossaryFile => ({
  kind: 'describe.glossary',
  schemaVersion: GLOSSARY_SCHEMA_VERSION,
  terms: [],
});

const isChanged = (err: unknown) => err instanceof FolderError && err.kind === 'changed';

export function createGlossaryRepository(access: Pick<ProjectAccess, 'isCurrent' | 'fail'>) {
  const entries = shallowRef<GlossaryEntry[]>([]);
  /** `loading` until the file has been read, so a list that isn't there yet doesn't look empty. */
  const glossaryStatus = ref<GlossaryStatus>('loading');
  /** Why the file couldn't be read (status `error`). It is never written over then (D18). */
  const glossaryError = ref<string | null>(null);
  /** The copies that couldn't be read. */
  const glossaryProblems = shallowRef<FileProblem[]>([]);

  /** The project `entries` belongs to. */
  let owner: OpenProject | null = null;
  /** The file as it was last read or written, `null` if there is none, and its copies. */
  let known: StoredGlossary | null = null;
  let copies: GlossaryCopy[] = [];
  /** Changes that weren't saved when their project was closed, by its id. They are saved once it is open again. */
  const kept = shallowRef<ReadonlyMap<string, GlossaryEntry[]>>(new Map());

  function keep(id: string, list: GlossaryEntry[] | null): void {
    const next = new Map(kept.value);
    if (list) next.set(id, list);
    else next.delete(id);
    kept.value = next;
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
        // Also for a project that was closed meanwhile: these changes needn't wait for it any more.
        const waiting = kept.value.get(p.read.file.id);
        if (waiting && hasEveryEdit(written.file.terms, waiting)) keep(p.read.file.id, null);
        return written.stat;
      },
      isOpen: () => owner?.folder === p.folder,
      isLatest: () => hasEveryEdit(known?.file.terms ?? [], entries.value),
      written() {
        known = written;
        entries.value = mergeEntries(stored(), entries.value);
      },
    };
  }

  /** Writes `terms` together with what the file says by now. Starts again if it changes in between. */
  async function writeMerged(
    folder: ProjectFolder,
    from: StoredGlossary | null,
    terms: readonly GlossaryEntry[],
  ): Promise<StoredGlossary> {
    let current = from;
    for (let tries = 1; ; tries++) {
      current = await readIfChanged(folder, current);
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

  /** Something would be lost with the page: a save failed, or its project is closed. */
  const atRisk = computed(
    () => (save.unsaved.value && save.error.value !== null) || kept.value.size > 0,
  );
  watch(atRisk, (risk) => (risk ? unloadGuard.hold() : unloadGuard.release()), { flush: 'sync' });

  /** Changes the open project's list, and saves it shortly. Nothing happens before the file has been read. */
  function changeGlossary(change: (entries: readonly GlossaryEntry[]) => GlossaryEntry[]): void {
    if (!owner || glossaryStatus.value !== 'ready') return;
    entries.value = change(entries.value);
    if (hasEveryEdit(known?.file.terms ?? [], entries.value)) return;
    save.unsaved.value = true;
    save.schedule();
  }

  // --- Reading -------------------------------------------------------------------------------------

  /** Reads the glossary and its copies, if they are new or changed. A lost permission is passed on. */
  async function scan(p: OpenProject, stale: () => boolean): Promise<void> {
    if (owner?.folder !== p.folder) {
      // The same project from another folder: a copy of it, or the same one opened again.
      if (!save.unsaved.value) entries.value = [];
      known = null;
      copies = [];
      glossaryStatus.value = 'loading';
    }
    owner = p;
    let file: StoredGlossary | null;
    try {
      file = await readIfChanged(p.folder, known);
    } catch (err) {
      if (isPermissionError(err)) throw err;
      // One that was read before is still shown; saving it says what is wrong.
      if (!stale() && glossaryStatus.value !== 'ready') {
        glossaryError.value = messageOf(err);
        glossaryStatus.value = 'error';
      }
      return;
    }
    if (stale()) return;

    const nextCopies: GlossaryCopy[] = [];
    const failed: FileProblem[] = [];
    try {
      for (const { name, stat } of await listGlossaryCopies(p.folder)) {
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
    if (!sameProblems(failed, glossaryProblems.value)) glossaryProblems.value = failed;
    const { id } = p.read.file;
    const waiting = kept.value.get(id);
    const before = entries.value;
    const merged = mergeEntries(stored(), waiting ? mergeEntries(before, waiting) : before);
    if (!hasEveryEdit(before, merged)) entries.value = merged;
    glossaryError.value = null;
    glossaryStatus.value = 'ready';
    if (waiting) {
      if (!hasEveryEdit(stored(), waiting)) save.unsaved.value = true;
      keep(id, null);
    }
    if (save.unsaved.value && !save.isWaiting()) void save.save();
  }

  /** The project was closed. Changes its file doesn't have yet are saved still, or kept for when it is open again. */
  function clear(): void {
    if (owner && save.unsaved.value) {
      keep(owner.read.file.id, entries.value);
      if (save.isWaiting()) {
        save.cancelWait();
        void save.save(); // takes its copy at once, before the lines below
      }
    }
    owner = null;
    known = null;
    copies = [];
    entries.value = [];
    glossaryProblems.value = [];
    glossaryError.value = null;
    glossaryStatus.value = 'loading';
    save.reset();
  }

  /** **Clear saved data**: also drops what couldn't be saved. The files are never touched. */
  function forget(): void {
    save.cancelWait();
    save.reset();
    clear();
    kept.value = new Map();
  }

  return {
    entries,
    glossaryStatus,
    glossaryError,
    glossaryProblems,
    glossaryUnsaved: atRisk,
    changeGlossary,
    scan,
    clear,
    forget,
    /** Why the last save failed, or `null`. */
    glossaryNotice: computed(() => save.notice(owner?.read.file.name ?? '')),
    /** **Try again**, after a save that failed. */
    saveGlossary: save.save,
  };
}
