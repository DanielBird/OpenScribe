import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addTerms,
  editTerm,
  GLOSSARY_FILE,
  removeTerm,
  termsOf,
  type GlossaryFile,
} from '../domain/projectGlossary';
import { clearCorpusCache } from '../storage/corpusCache';
import { FOLDER_MESSAGES } from '../storage/folder';
import {
  folderMocks as mocks,
  handleFor,
  pickNext,
  resetFolderMocks,
} from '../testing/folderMocks';
import { folderError, memoryFolder, type MemoryFolder } from '../testing/memoryFolder';
import { glossaryFileText, glossaryTexts, projectFiles } from '../testing/projectSeed';
import { docAt } from '../testing/transcriptDoc';
import { SAVE_DELAY_MS } from './folderSave';
import { useProjectStore } from './project';
import { WRITE_BACK_MIN_MS, WRITE_BACK_SPREAD_MS } from './project/glossary';
import { useSavedDataStore } from './savedData';
import { anyGuardHeld } from './unloadGuard';

// The glossary in the project folder (D97): what the store reads, merges and saves.
vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

const COPY = 'describe-glossary-LAPTOP.json';
const DAMAGED = "It's damaged. Restore an earlier version of it in OneDrive.";
const CANT_READ = `DeScribe can't read ${GLOSSARY_FILE}.`;

function projectFolder(terms?: string[], id?: string): MemoryFolder {
  return memoryFolder('P', {
    ...projectFiles([docAt(1)], id ? { id, name: id } : {}),
    ...(terms && { [GLOSSARY_FILE]: glossaryFileText(terms) }),
  });
}

async function readyStore(folder: MemoryFolder) {
  mocks.stored = { handle: handleFor(folder), projectName: 'Remembered' };
  mocks.permission = 'granted';
  const project = useProjectStore();
  await project.init();
  expect(project.status).toBe('ready');
  return project;
}

type Project = ReturnType<typeof useProjectStore>;
const shown = (project: Project) => termsOf(project.glossaryEntries).map((t) => t.text);
const inFile = (folder: MemoryFolder) => glossaryTexts(folder.text(GLOSSARY_FILE));
const add = (project: Project, ...terms: string[]) =>
  project.changeGlossary((entries) => addTerms(entries, terms, Date.now()).entries);
const idOf = (project: Project, text: string) =>
  termsOf(project.glossaryEntries).find((t) => t.text === text)!.id;
/** A colleague's computer adds a term to the file as it is now. */
function colleagueAdds(folder: MemoryFolder, text: string): void {
  const file = JSON.parse(folder.text(GLOSSARY_FILE) ?? glossaryFileText([])) as GlossaryFile;
  const terms = addTerms(file.terms, [text], Date.now()).entries;
  folder.put(GLOSSARY_FILE, glossaryFileText(terms));
}

beforeEach(async () => {
  localStorage.clear();
  resetFolderMocks();
  await clearCorpusCache();
  setActivePinia(createPinia());
});

afterEach(() => {
  useProjectStore().$dispose();
  vi.restoreAllMocks();
});

describe('reading', () => {
  it('reads the glossary with the project', async () => {
    const project = await readyStore(projectFolder(['Oticon', 'Philips']));
    expect(project.glossaryStatus).toBe('ready');
    expect(shown(project)).toEqual(['Oticon', 'Philips']);
  });

  it('is empty in a project that has none, and makes no file until a term is added', async () => {
    const folder = projectFolder();
    const project = await readyStore(folder);
    expect(project.glossaryStatus).toBe('ready');
    expect(shown(project)).toEqual([]);
    expect(folder.writes).toEqual([]);
    add(project, 'Oticon');
    await project.saveGlossary();
    expect(inFile(folder)).toEqual(['Oticon']);
  });

  it('is there before the sessions are', async () => {
    const folder = projectFolder(['Oticon']);
    const list = folder.list.bind(folder);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(folder, 'list').mockImplementation(async (dir) => {
      if (dir === 'sessions') await gate;
      return list(dir);
    });
    pickNext(folder);
    const project = useProjectStore();
    expect(await project.openProject({ wait: false })).toBe(true);
    await vi.waitFor(() => expect(project.glossaryStatus).toBe('ready'));
    expect(project.status).toBe('loading');
    expect(shown(project)).toEqual(['Oticon']);
    add(project, 'Philips');
    await project.saveGlossary();
    expect(inFile(folder)).toEqual(['Oticon', 'Philips']);
    release();
    await vi.waitFor(() => expect(project.status).toBe('ready'));
  });

  describe("while the project folder's listing is slow (GLO-10)", () => {
    /** Opens a project with a copy of the glossary. The first listing of its folder waits until `listed` settles. */
    async function opening(listed: Promise<void>) {
      const folder = projectFolder(['Oticon']);
      folder.put(COPY, glossaryFileText(['Philips']));
      const list = folder.list.bind(folder);
      let isFirst = true;
      vi.spyOn(folder, 'list').mockImplementation(async (dir) => {
        if (!dir && isFirst) {
          isFirst = false;
          await listed;
        }
        return list(dir);
      });
      pickNext(folder);
      const project = useProjectStore();
      let isLoaded = false;
      const loaded = project.openProject().then(() => (isLoaded = true));
      await vi.waitFor(() => expect(project.status).toBe('ready'));
      return { folder, project, loaded, isLoaded: () => isLoaded };
    }

    it('shows the sessions, and the terms only with those of the copies', async () => {
      let release!: () => void;
      const { project, loaded, isLoaded } = await opening(
        new Promise((resolve) => (release = resolve)),
      );
      expect(project.sessions).toHaveLength(1);
      expect(project.glossaryStatus).toBe('loading');
      add(project, 'too soon');
      expect(shown(project)).toEqual([]);
      expect(isLoaded()).toBe(false);
      release();
      await loaded;
      expect(project.glossaryStatus).toBe('ready');
      expect(shown(project)).toEqual(['Oticon', 'Philips']);
    });

    it('asks to reconnect if access ends meanwhile', async () => {
      let fail!: (err: unknown) => void;
      const { project, loaded } = await opening(new Promise((_, reject) => (fail = reject)));
      fail(folderError('permission'));
      await loaded;
      expect(project.status).toBe('reconnect');
    });

    it('keeps what a rescan read meanwhile, and saves over nothing', async () => {
      let release!: () => void;
      const { folder, project, loaded } = await opening(
        new Promise((resolve) => (release = resolve)),
      );
      await vi.waitFor(() => expect(folder.reads).toContain(GLOSSARY_FILE));
      colleagueAdds(folder, 'Sonova');
      await project.refresh();
      expect(shown(project)).toEqual(['Oticon', 'Sonova', 'Philips']);
      // Opening ends last, with the older file.
      release();
      await loaded;
      expect(shown(project)).toEqual(['Oticon', 'Sonova', 'Philips']);
      add(project, 'mine');
      await project.saveGlossary();
      expect(inFile(folder)).toEqual(['Oticon', 'Sonova', 'Philips', 'mine']);
    });
  });

  it('reports access that ended while the sessions are still being read', async () => {
    const folder = projectFolder(['Oticon']);
    const list = folder.list.bind(folder);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(folder, 'list').mockImplementation(async (dir) => {
      if (!dir) throw folderError('permission');
      await gate;
      return list(dir);
    });
    pickNext(folder);
    const project = useProjectStore();
    const loaded = project.openProject();
    // Long enough for a rejection that nobody handles to be reported, which fails the run.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(project.status).toBe('loading');
    release();
    await loaded;
    expect(project.status).toBe('reconnect');
  });

  it("shows a colleague's changes after a rescan", async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    colleagueAdds(folder, 'Philips');
    await project.refresh();
    expect(shown(project)).toEqual(['Oticon', 'Philips']);
  });

  it('merges a conflict copy, and never deletes it', async () => {
    const folder = projectFolder(['Oticon']);
    folder.put(COPY, glossaryFileText(['Philips']));
    const project = await readyStore(folder);
    expect(shown(project)).toEqual(['Oticon', 'Philips']);
    expect(folder.writes).toEqual([]);

    project.changeGlossary((e) => removeTerm(e, 'id-Philips', Date.now()));
    await project.saveGlossary();
    expect(inFile(folder)).toEqual(['Oticon']);
    expect(folder.text(COPY)).toBeDefined();
    await project.refresh();
    expect(shown(project)).toEqual(['Oticon']);
  });

  it("lists a copy it can't read, and uses the rest", async () => {
    const folder = projectFolder(['Oticon']);
    folder.put(COPY, 'x');
    const project = await readyStore(folder);
    expect(shown(project)).toEqual(['Oticon']);
    expect(project.glossaryProblems.map((p) => p.file)).toEqual([COPY]);
  });

  it("never writes over a file it can't read, and reads it on Try again", async () => {
    const folder = projectFolder();
    folder.put(GLOSSARY_FILE, 'x');
    const project = await readyStore(folder);
    expect(project.glossaryStatus).toBe('error');
    expect(project.glossaryError).toBe(`${CANT_READ} ${DAMAGED}`);
    expect(project.glossaryProblems).toEqual([{ file: GLOSSARY_FILE, message: DAMAGED }]);
    add(project, 'Oticon');
    await project.saveGlossary();
    expect(folder.text(GLOSSARY_FILE)).toBe('x');

    folder.put(GLOSSARY_FILE, glossaryFileText(['Philips']));
    await project.retryGlossary();
    expect(project.glossaryStatus).toBe('ready');
    expect(shown(project)).toEqual(['Philips']);
    expect(project.glossaryProblems).toEqual([]);
  });

  it('says to update DeScribe when the file is from a newer version', async () => {
    const folder = projectFolder();
    folder.put(GLOSSARY_FILE, JSON.stringify({ kind: 'describe.glossary', schemaVersion: 2 }));
    const project = await readyStore(folder);
    expect(project.glossaryError).toBe(
      `${CANT_READ} It's from a newer version of DeScribe. Update DeScribe.`,
    );
  });

  it('keeps the reason of any other failure', async () => {
    const folder = projectFolder(['Oticon']);
    folder.failOn(GLOSSARY_FILE, 'offline');
    const project = await readyStore(folder);
    expect(project.glossaryError).toBe(FOLDER_MESSAGES.offline);
  });

  it('lists a file damaged while it is open, keeps the terms, and saves once it is restored', async () => {
    const folder = projectFolder(['Oticon']);
    folder.put(COPY, 'x');
    const project = await readyStore(folder);
    folder.put(GLOSSARY_FILE, 'x');
    await project.refresh();
    expect(project.glossaryStatus).toBe('ready');
    expect(shown(project)).toEqual(['Oticon']);
    const listed = project.glossaryProblems;
    expect(listed.map((p) => p.file)).toEqual([GLOSSARY_FILE, COPY]);
    await project.refresh();
    expect(project.glossaryProblems).toBe(listed); // not published again

    add(project, 'mine');
    await project.saveGlossary();
    expect(project.glossaryNotice).toEqual({ kind: 'retry', message: `${CANT_READ} ${DAMAGED}` });
    expect(folder.text(GLOSSARY_FILE)).toBe('x');

    folder.put(GLOSSARY_FILE, glossaryFileText(['Oticon']));
    await project.refresh();
    expect(project.glossaryProblems.map((p) => p.file)).toEqual([COPY]);
    await vi.waitFor(() => expect(inFile(folder)).toEqual(['Oticon', 'mine']));
    expect(project.glossaryNotice).toBeNull();
  });
});

describe('saving', () => {
  it('saves by itself, shortly after the last change', async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    vi.useFakeTimers();
    try {
      add(project, 'a');
      add(project, 'b');
      expect(folder.writes).toEqual([]);
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
      expect(folder.writes).toEqual([GLOSSARY_FILE]);
    } finally {
      vi.useRealTimers();
    }
    expect(inFile(folder)).toEqual(['Oticon', 'a', 'b']);
  });

  it("saves a correction and a deletion of terms whose time isn't a date", async () => {
    const folder = projectFolder();
    folder.put(GLOSSARY_FILE, glossaryFileText(['Oticn', 'Philips'], 'yesterday'));
    const project = await readyStore(folder);
    project.changeGlossary((e) => editTerm(e, 'id-Oticn', 'Oticon', Date.now()));
    project.changeGlossary((e) => removeTerm(e, 'id-Philips', Date.now()));
    await project.saveGlossary();
    expect(inFile(folder)).toEqual(['Oticon']);
    await project.refresh();
    expect(shown(project)).toEqual(['Oticon']);
  });

  it("keeps both when a colleague's change came first", async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    colleagueAdds(folder, 'theirs');
    add(project, 'mine');
    await project.saveGlossary();
    expect(inFile(folder)).toEqual(['Oticon', 'theirs', 'mine']);
    expect(shown(project)).toEqual(['Oticon', 'theirs', 'mine']);
  });

  it('starts again when the file changes just before the write', async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    const stat = folder.stat.bind(folder);
    let looks = 0;
    vi.spyOn(folder, 'stat').mockImplementation(async (path) => {
      // Between the read and the check before the write.
      if (path === GLOSSARY_FILE && ++looks === 2) colleagueAdds(folder, 'theirs');
      return stat(path);
    });
    add(project, 'mine');
    await project.saveGlossary();
    expect(inFile(folder)).toEqual(['Oticon', 'theirs', 'mine']);
    expect(project.glossaryNotice).toBeNull();
  });

  it('offers Try again, never a choice, when the file keeps changing', async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    const stat = folder.stat.bind(folder);
    let n = 0;
    const spy = vi.spyOn(folder, 'stat').mockImplementation(async (path) => {
      if (path === GLOSSARY_FILE) colleagueAdds(folder, `theirs ${n++}`);
      return stat(path);
    });
    add(project, 'mine');
    await project.saveGlossary();
    expect(project.glossaryNotice).toMatchObject({ kind: 'retry' });
    spy.mockRestore();
    await project.saveGlossary();
    expect(project.glossaryNotice).toBeNull();
    expect(inFile(folder)).toContain('mine');
    expect(inFile(folder)).toContain('theirs 0');
  });

  it('keeps a change that failed to save, asks before leaving, and saves it on Try again', async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    folder.failOn(GLOSSARY_FILE, 'io');
    add(project, 'mine');
    await project.saveGlossary();
    expect(project.glossaryNotice).toMatchObject({ kind: 'retry' });
    expect(shown(project)).toEqual(['Oticon', 'mine']);
    expect(anyGuardHeld()).toBe(true);

    folder.failOn(GLOSSARY_FILE, null);
    await project.saveGlossary();
    expect(inFile(folder)).toEqual(['Oticon', 'mine']);
    expect(project.glossaryNotice).toBeNull();
    expect(anyGuardHeld()).toBe(false);
  });

  it("drops the error when a colleague's later edit of the term takes the failed one's place (GLO-12)", async () => {
    const folder = projectFolder(['Oticn']);
    const project = await readyStore(folder);
    folder.failOn(GLOSSARY_FILE, 'io');
    project.changeGlossary((e) => editTerm(e, 'id-Oticn', 'Otikon', Date.now()));
    await project.saveGlossary();
    expect(project.glossaryNotice).toMatchObject({ kind: 'retry' });

    const writesBefore = folder.writes.length; // the one that failed
    folder.failOn(GLOSSARY_FILE, null);
    const { terms } = JSON.parse(folder.text(GLOSSARY_FILE)!) as GlossaryFile;
    const theirs = editTerm(terms, 'id-Oticn', 'Oticon', Date.now() + 60_000);
    folder.put(GLOSSARY_FILE, glossaryFileText(theirs));
    await project.refresh();
    expect(shown(project)).toEqual(['Oticon']);
    await vi.waitFor(() => expect(project.glossaryNotice).toBeNull());
    expect(anyGuardHeld()).toBe(false);
    expect(folder.writes).toHaveLength(writesBefore);
  });

  it('saves what is waiting once access is back', async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    folder.failAll('permission');
    add(project, 'mine');
    await project.saveGlossary();
    expect(project.status).toBe('reconnect');
    folder.failAll(null);
    await project.reconnect();
    await vi.waitFor(() => expect(inFile(folder)).toEqual(['Oticon', 'mine']));
    expect(anyGuardHeld()).toBe(false);
  });

  it('a later edit by a colleague wins over an older one here', async () => {
    const folder = projectFolder(['Oticn']);
    const project = await readyStore(folder);
    const edit = (text: string, now: number) =>
      editTerm(
        (JSON.parse(glossaryFileText(['Oticn'])) as GlossaryFile).terms,
        'id-Oticn',
        text,
        now,
      );
    folder.put(GLOSSARY_FILE, glossaryFileText(edit('Oticon', Date.now() + 60_000)));
    project.changeGlossary((e) => editTerm(e, idOf(project, 'Oticn'), 'Otikon', Date.now()));
    await project.saveGlossary();
    expect(inFile(folder)).toEqual(['Oticon']);
    expect(shown(project)).toEqual(['Oticon']);
  });
});

describe('asking before DeScribe is closed (GLO-5)', () => {
  afterEach(() => void vi.useRealTimers());

  it('asks from the change until it is in the file', async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    expect(anyGuardHeld()).toBe(false);
    const release = folder.holdWrites();
    vi.useFakeTimers();
    add(project, 'mine');
    expect(anyGuardHeld()).toBe(true);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(folder.writes).toHaveLength(1);
    expect(anyGuardHeld()).toBe(true);
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(inFile(folder)).toEqual(['Oticon', 'mine']);
    expect(anyGuardHeld()).toBe(false);
  });

  it('stops asking when the file turns out to have everything', async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    const before = project.glossaryEntries;
    vi.useFakeTimers();
    add(project, 'mine');
    project.changeGlossary(() => [...before]);
    expect(anyGuardHeld()).toBe(true);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(anyGuardHeld()).toBe(false);
    expect(folder.writes).toEqual([]);
  });

  it('stops asking when a copy was found during the write', async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    const release = folder.holdWrites();
    add(project, 'mine');
    void project.saveGlossary();
    await vi.waitFor(() => expect(folder.writes).toHaveLength(1));
    folder.put(COPY, glossaryFileText(['Philips']));
    await project.refresh();
    expect(anyGuardHeld()).toBe(true);
    release();
    await vi.waitFor(() => expect(anyGuardHeld()).toBe(false));
    expect(inFile(folder)?.sort()).toEqual(['Oticon', 'Philips', 'mine']);
  });

  it('goes on asking while another project is opened', async () => {
    const first = projectFolder(['Oticon'], 'first');
    const project = await readyStore(first);
    const release = first.holdWrites();
    add(project, 'mine');
    const removed = vi.spyOn(window, 'removeEventListener');
    const releases = () => removed.mock.calls.filter(([type]) => type === 'beforeunload').length;
    pickNext(projectFolder([], 'second'));
    await project.openProject();
    expect(releases()).toBe(0);
    release();
    await vi.waitFor(() => expect(anyGuardHeld()).toBe(false));
    expect(releases()).toBe(1);
  });

  it('stops asking when the store ends', async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    folder.failOn(GLOSSARY_FILE, 'io');
    add(project, 'mine');
    await project.saveGlossary();
    expect(anyGuardHeld()).toBe(true);
    project.$dispose();
    expect(anyGuardHeld()).toBe(false);
  });
});

describe('with another project', () => {
  it('saves a waiting change to the project it was made in', async () => {
    const first = projectFolder(['Oticon'], 'first');
    const second = projectFolder(['Philips'], 'second');
    const project = await readyStore(first);
    add(project, 'mine');
    pickNext(second);
    await project.openProject();
    expect(shown(project)).toEqual(['Philips']);
    await vi.waitFor(() => expect(inFile(first)).toEqual(['Oticon', 'mine']));
    expect(inFile(second)).toEqual(['Philips']);
    await vi.waitFor(() => expect(anyGuardHeld()).toBe(false));
  });

  it('keeps a change that could not be saved until the project is open again', async () => {
    const first = projectFolder(['Oticon'], 'first');
    const second = projectFolder([], 'second');
    const project = await readyStore(first);
    first.failOn(GLOSSARY_FILE, 'io');
    add(project, 'mine');
    await project.saveGlossary();
    pickNext(second);
    await project.openProject();
    expect(shown(project)).toEqual([]);
    expect(anyGuardHeld()).toBe(true);

    first.failOn(GLOSSARY_FILE, null);
    pickNext(first);
    await project.openProject();
    expect(shown(project)).toEqual(['Oticon', 'mine']);
    await vi.waitFor(() => expect(inFile(first)).toEqual(['Oticon', 'mine']));
    expect(anyGuardHeld()).toBe(false);
    expect(glossaryTexts(second.text(GLOSSARY_FILE))).toEqual([]);
  });

  it("doesn't mix the lists of two folders with the same project id", async () => {
    const project = await readyStore(projectFolder(['Oticon']));
    pickNext(projectFolder(['Philips']));
    await project.openProject();
    expect(shown(project)).toEqual(['Philips']);
  });
});

describe('changes left in a closed project (GLO-6)', () => {
  /** "a" is being written in the first project, "b" is newer, and the second is opened. Returns the writes' release. */
  async function leaveDuringWrite({ queued = false } = {}) {
    const first = projectFolder(['Oticon'], 'first');
    const second = projectFolder(['Philips'], 'second');
    const project = await readyStore(first);
    const release = first.holdWrites();
    add(project, 'a');
    void project.saveGlossary();
    await vi.waitFor(() => expect(first.writes).toHaveLength(1));
    add(project, 'b');
    if (queued) void project.saveGlossary();
    pickNext(second);
    await project.openProject();
    return { first, second, project, release };
  }

  /** The first project's "mine" couldn't be saved, and the second is open. */
  async function leftBehind() {
    const first = projectFolder(['Oticon'], 'first');
    const second = projectFolder(['Philips'], 'second');
    const project = await readyStore(first);
    first.failOn(GLOSSARY_FILE, 'io');
    add(project, 'mine');
    pickNext(second);
    await project.openProject();
    await vi.waitFor(() => expect(project.unsavedGlossaries).toHaveLength(1));
    return { first, second, project, key: project.unsavedGlossaries[0]!.key };
  }

  it.each([{ queued: false }, { queued: true }])(
    'are written after the save that was running (queued: $queued)',
    async (options) => {
      const { first, second, project, release } = await leaveDuringWrite(options);
      expect(anyGuardHeld()).toBe(true);
      expect(project.unsavedGlossaries).toEqual([]);
      release();
      await vi.waitFor(() => expect(inFile(first)).toEqual(['Oticon', 'a', 'b']));
      await vi.waitFor(() => expect(anyGuardHeld()).toBe(false));
      expect(first.writes).toHaveLength(2);
      expect(second.writes).toEqual([]);
      expect(shown(project)).toEqual(['Philips']);
    },
  );

  it('are written once, if the running save has them all', async () => {
    const first = projectFolder(['Oticon'], 'first');
    const project = await readyStore(first);
    const release = first.holdWrites();
    add(project, 'a');
    void project.saveGlossary();
    await vi.waitFor(() => expect(first.writes).toHaveLength(1));
    pickNext(projectFolder([], 'second'));
    await project.openProject();
    release();
    await vi.waitFor(() => expect(anyGuardHeld()).toBe(false));
    expect(inFile(first)).toEqual(['Oticon', 'a']);
    expect(first.writes).toHaveLength(1);
  });

  it('are still written when the running save fails', async () => {
    const { first, project, release } = await leaveDuringWrite();
    const write = first.writeText.bind(first);
    // Only the write that is held fails, not the next one.
    vi.spyOn(first, 'writeText').mockImplementation((path, text) => {
      first.failOn(GLOSSARY_FILE, null);
      return write(path, text);
    });
    first.failOn(GLOSSARY_FILE, 'io');
    release();
    await vi.waitFor(() => expect(inFile(first)).toEqual(['Oticon', 'a', 'b']));
    await vi.waitFor(() => expect(anyGuardHeld()).toBe(false));
    expect(project.unsavedGlossaries).toEqual([]);
  });

  it('are shown and saved when the project is opened again meanwhile, one write at a time', async () => {
    const { first, project, release } = await leaveDuringWrite();
    const write = first.writeText.bind(first);
    let running = 0;
    let most = 0;
    vi.spyOn(first, 'writeText').mockImplementation(async (path, text) => {
      most = Math.max(most, ++running);
      try {
        return await write(path, text);
      } finally {
        running--;
      }
    });
    pickNext(first);
    await project.openProject();
    expect(shown(project)).toEqual(['Oticon', 'a', 'b']);
    release();
    await vi.waitFor(() => expect(inFile(first)).toEqual(['Oticon', 'a', 'b']));
    await project.saveGlossary();
    expect(shown(project)).toEqual(['Oticon', 'a', 'b']);
    expect(most).toBe(1);
    expect(anyGuardHeld()).toBe(false);
  });

  it('are shown when they are written between the read and the end of opening', async () => {
    const { first, project, key } = await leftBehind();
    first.failOn(GLOSSARY_FILE, null);
    const writesBefore = first.writes.length;
    const list = first.list.bind(first);
    let isWritten = false;
    vi.spyOn(first, 'list').mockImplementation(async (dir) => {
      if (!dir && !isWritten) {
        isWritten = true;
        await project.retryUnsavedGlossary(key);
        expect(inFile(first)).toEqual(['Oticon', 'mine']);
      }
      return list(dir);
    });
    pickNext(first);
    await project.openProject();
    expect(shown(project)).toEqual(['Oticon', 'mine']);
    await project.saveGlossary();
    expect(first.writes).toHaveLength(writesBefore + 1);
    expect(anyGuardHeld()).toBe(false);
  });

  it("that can't be written name their project, and don't stop the open one's saves", async () => {
    const { first, second, project } = await leftBehind();
    expect(project.unsavedGlossaries).toMatchObject([{ projectName: 'first', reason: null }]);
    expect(anyGuardHeld()).toBe(true);
    add(project, 'theirs');
    await project.saveGlossary();
    expect(inFile(second)).toEqual(['Philips', 'theirs']);
    expect(inFile(first)).toEqual(['Oticon']);
  });

  it('are listed for each project', async () => {
    const { second, project } = await leftBehind();
    second.failOn(GLOSSARY_FILE, 'offline');
    add(project, 'theirs');
    pickNext(projectFolder([], 'third'));
    await project.openProject();
    await vi.waitFor(() => expect(project.unsavedGlossaries).toHaveLength(2));
    const [one, two] = project.unsavedGlossaries;
    expect([one!.projectName, two!.projectName]).toEqual(['first', 'second']);
    expect(two!.reason).toContain('offline');
    expect(one!.key).not.toBe(two!.key);
  });

  it('Try again asks for access, and saves without opening the project', async () => {
    const { first, project, key } = await leftBehind();
    first.failOn(GLOSSARY_FILE, null);
    const before = mocks.requests;
    mocks.grantOnRequest = false;
    const refused = project.retryUnsavedGlossary(key);
    expect(mocks.requests).toBe(before + 1); // at once, during the click
    await refused;
    expect(project.unsavedGlossaries).toHaveLength(1);
    expect(inFile(first)).toEqual(['Oticon']);

    mocks.grantOnRequest = true;
    await project.retryUnsavedGlossary(key);
    expect(inFile(first)).toEqual(['Oticon', 'mine']);
    expect(project.unsavedGlossaries).toEqual([]);
    expect(anyGuardHeld()).toBe(false);
    expect(shown(project)).toEqual(['Philips']);
  });

  it('Discard changes drops them', async () => {
    const { first, project, key } = await leftBehind();
    project.discardUnsavedGlossary(key);
    expect(project.unsavedGlossaries).toEqual([]);
    expect(anyGuardHeld()).toBe(false);
    first.failOn(GLOSSARY_FILE, null);
    pickNext(first);
    await project.openProject();
    expect(shown(project)).toEqual(['Oticon']);
  });

  it('are still written after Clear saved data, which keeps nothing here', async () => {
    const { first, project, release } = await leaveDuringWrite();
    await useSavedDataStore().clearSavedData();
    expect(anyGuardHeld()).toBe(false);
    release();
    await vi.waitFor(() => expect(inFile(first)).toEqual(['Oticon', 'a', 'b']));
    expect(project.unsavedGlossaries).toEqual([]);
  });
});

describe('a copy of the project folder, which has the same project id (GLO-7)', () => {
  const original = () => projectFolder(['Oticon']);
  const copyOfIt = () => projectFolder(['Philips']);

  async function open(project: Project, folder: MemoryFolder): Promise<void> {
    pickNext(folder);
    await project.openProject();
  }

  it("doesn't get a change that was waiting in the original", async () => {
    const [first, copy] = [original(), copyOfIt()];
    const project = await readyStore(first);
    add(project, 'mine');
    await open(project, copy);
    expect(shown(project)).toEqual(['Philips']);
    await vi.waitFor(() => expect(inFile(first)).toEqual(['Oticon', 'mine']));
    await vi.waitFor(() => expect(anyGuardHeld()).toBe(false));
    await project.refresh();
    expect(shown(project)).toEqual(['Philips']);
    expect(copy.writes).toEqual([]);
  });

  it("doesn't get a change that couldn't be saved in the original, which Try again still saves there", async () => {
    const [first, copy] = [original(), copyOfIt()];
    const project = await readyStore(first);
    first.failOn(GLOSSARY_FILE, 'io');
    add(project, 'mine');
    await open(project, projectFolder([], 'second'));
    await vi.waitFor(() => expect(project.unsavedGlossaries).toHaveLength(1));
    await open(project, copy);
    expect(shown(project)).toEqual(['Philips']);
    expect(project.unsavedGlossaries).toHaveLength(1);
    expect(anyGuardHeld()).toBe(true);

    first.failOn(GLOSSARY_FILE, null);
    await project.retryUnsavedGlossary(project.unsavedGlossaries[0]!.key);
    expect(inFile(first)).toEqual(['Oticon', 'mine']);
    expect(project.unsavedGlossaries).toEqual([]);
    expect(anyGuardHeld()).toBe(false);
    expect(copy.writes).toEqual([]);
  });

  it("isn't taken for the same folder opened again, which shows a waiting change", async () => {
    const folder = original();
    const project = await readyStore(folder);
    add(project, 'mine');
    await open(project, { ...folder });
    expect(shown(project)).toEqual(['Oticon', 'mine']);
    await vi.waitFor(() => expect(inFile(folder)).toEqual(['Oticon', 'mine']));
    await vi.waitFor(() => expect(anyGuardHeld()).toBe(false));
  });
});

describe('what the file lacks is written back (GLO-1)', () => {
  const LONGEST_WAIT_MS = WRITE_BACK_MIN_MS + WRITE_BACK_SPREAD_MS;
  const wait = (ms = LONGEST_WAIT_MS) => vi.advanceTimersByTimeAsync(ms);

  beforeEach(() => {
    // Only these: the text cache needs the rest.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(Math, 'random').mockReturnValue(0.5); // every window waits as long: the worst case
  });
  afterEach(() => vi.useRealTimers());

  /** DeScribe started again: nothing is left in memory. */
  async function restart(folder: MemoryFolder): Promise<Project> {
    useProjectStore().$dispose();
    setActivePinia(createPinia());
    return readyStore(folder);
  }

  /** The list has "mine", and then an older version of the file, without it, takes its place. */
  async function overwritten() {
    const folder = projectFolder(['Oticon', 'mine']);
    const project = await readyStore(folder);
    folder.put(GLOSSARY_FILE, glossaryFileText(['Oticon']));
    await project.refresh();
    expect(shown(project)).toEqual(['Oticon', 'mine']);
    return { folder, project };
  }

  it("a copy's term, which then survives deleting the copy", async () => {
    const folder = projectFolder(['Oticon']);
    folder.put(COPY, glossaryFileText(['Demant']));
    await readyStore(folder);
    await wait(WRITE_BACK_MIN_MS - 1);
    expect(folder.writes).toEqual([]);
    await wait();
    expect(inFile(folder)).toEqual(['Oticon', 'Demant']);
    expect(folder.text(COPY)).toBeDefined();
    folder.remove(COPY);
    expect(shown(await restart(folder))).toEqual(['Oticon', 'Demant']);
  });

  it('a term that an older version of the file lacks', async () => {
    const { folder } = await overwritten();
    await wait();
    expect(inFile(folder)).toEqual(['Oticon', 'mine']);
    expect(anyGuardHeld()).toBe(false);
  });

  it('the whole list, if the file was deleted', async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    folder.remove(GLOSSARY_FILE);
    await project.refresh();
    await wait();
    expect(inFile(folder)).toEqual(['Oticon']);
  });

  it("isn't put off by rescans", async () => {
    const { folder, project } = await overwritten();
    for (let waited = 0; waited < LONGEST_WAIT_MS; waited += 10_000) {
      await wait(10_000);
      await project.refresh();
    }
    expect(inFile(folder)).toEqual(['Oticon', 'mine']);
    expect(folder.writes).toHaveLength(1);
  });

  it('a failure shows nothing, and is tried again only after a later rescan', async () => {
    const { folder, project } = await overwritten();
    const write = vi.spyOn(folder, 'writeText').mockRejectedValue(folderError('permission'));
    await wait();
    await wait();
    expect(write).toHaveBeenCalledTimes(1);
    expect(project.status).toBe('ready');
    expect(project.glossaryNotice).toBeNull();
    expect(project.glossaryUnsaved).toBe(false);
    expect(anyGuardHeld()).toBe(false);

    write.mockRestore();
    await project.refresh();
    await wait();
    expect(inFile(folder)).toEqual(['Oticon', 'mine']);
  });

  it('nothing, if the file has it all by then', async () => {
    const { folder } = await overwritten();
    folder.put(GLOSSARY_FILE, glossaryFileText(['Oticon', 'mine', 'theirs']));
    await wait();
    expect(folder.writes).toEqual([]);
  });

  it("together with the user's change, if there is one meanwhile", async () => {
    const { folder, project } = await overwritten();
    add(project, 'new');
    await wait();
    expect(inFile(folder)).toEqual(['Oticon', 'mine', 'new']);
    expect(folder.writes).toHaveLength(1);
  });

  it('with a change made during the write, which is saved next', async () => {
    const { folder, project } = await overwritten();
    const release = folder.holdWrites();
    await wait();
    expect(folder.writes).toHaveLength(1);
    add(project, 'new');
    release();
    await wait();
    expect(inFile(folder)).toEqual(['Oticon', 'mine', 'new']);
    expect(folder.writes).toHaveLength(2);
    expect(anyGuardHeld()).toBe(false);
  });

  it.each<[string, (folder: MemoryFolder, project: Project) => unknown]>([
    [
      'another project was opened',
      (_folder, project) => {
        pickNext(projectFolder(['Philips'], 'second'));
        return project.openProject();
      },
    ],
    ['the saved data was cleared', () => useSavedDataStore().clearSavedData()],
    ['the store has ended', (_folder, project) => project.$dispose()],
    ['the file is damaged by then', (folder) => folder.put(GLOSSARY_FILE, 'x')],
    [
      'the folder was emptied',
      async (folder, project) => {
        for (const path of folder.paths()) folder.remove(path);
        await project.refresh();
        expect(project.status).toBe('error');
      },
    ],
  ])('nothing, if %s', async (_name, happens) => {
    const { folder, project } = await overwritten();
    await happens(folder, project);
    await wait();
    expect(folder.writes).toEqual([]);
  });

  it('nothing in a project without terms', async () => {
    const folder = projectFolder();
    const project = await readyStore(folder);
    await project.refresh();
    await wait();
    expect(folder.writes).toEqual([]);
  });

  describe('with two windows or computers', () => {
    const stores: Project[] = [];
    async function another(folder: MemoryFolder): Promise<Project> {
      setActivePinia(createPinia());
      const project = await readyStore(folder);
      stores.push(project);
      return project;
    }
    afterEach(() => stores.splice(0).forEach((project) => project.$dispose()));

    it('a term that the other window wrote over comes back, and then nobody writes', async () => {
      const folder = projectFolder(['Oticon']);
      const both = [await another(folder), await another(folder)];
      const release = folder.holdWrites();
      add(both[0]!, 'a');
      add(both[1]!, 'b');
      await wait(SAVE_DELAY_MS);
      release(); // both had looked before either wrote: the last one wins (F12)
      await wait(0);
      expect(inFile(folder)).toEqual(['Oticon', 'b']);

      for (let round = 0; round < 6; round++) {
        for (const project of both) await project.refresh();
        await wait();
      }
      expect(inFile(folder)).toEqual(['Oticon', 'b', 'a']);
      for (const project of both) expect(shown(project).sort()).toEqual(['Oticon', 'a', 'b']);
      expect(folder.writes).toHaveLength(3);
    });

    it('two computers that always write at once make a few conflict copies, and then stop', async () => {
      const online = projectFolder(['Oticon']);
      const laptop = projectFolder(['Oticon']);
      const both = [await another(online), await another(laptop)];
      const seen = [0, 0];
      let conflicts = 0;
      /** As OneDrive: if both wrote, `online`'s version keeps the name, and the laptop's becomes a copy, on both. */
      function sync(): void {
        const [first, second] = [online, laptop].map((f, i) => f.writes.length > seen[i]!);
        const mine = laptop.text(GLOSSARY_FILE)!;
        if (first && second) {
          const name = `describe-glossary-LAPTOP-${++conflicts}.json`;
          for (const folder of [online, laptop]) folder.put(name, mine);
        }
        if (first) laptop.put(GLOSSARY_FILE, online.text(GLOSSARY_FILE)!);
        else if (second) online.put(GLOSSARY_FILE, mine);
        seen.splice(0, 2, online.writes.length, laptop.writes.length);
      }
      const writes = () => online.writes.length + laptop.writes.length;

      add(both[0]!, 'a');
      add(both[1]!, 'b');
      await wait(SAVE_DELAY_MS);
      const history: number[] = [];
      for (let round = 0; round < 8; round++) {
        sync();
        for (const project of both) await project.refresh();
        await wait();
        history.push(writes());
      }
      // Two saves, one conflict, and both write the whole list back at once. That makes one more copy, with nothing new.
      expect(history).toEqual(Array(8).fill(4));
      expect(conflicts).toBe(2);
      for (const folder of [online, laptop]) expect(inFile(folder)).toEqual(['Oticon', 'a', 'b']);
      for (const project of both) expect(shown(project)).toEqual(['Oticon', 'a', 'b']);
    });
  });
});

it('Clear saved data leaves the glossary in the project folder as it is', async () => {
  const folder = projectFolder(['Oticon', 'Philips']);
  const before = folder.text(GLOSSARY_FILE);
  const project = await readyStore(folder);
  await useSavedDataStore().clearSavedData();
  expect(project.glossaryEntries).toEqual([]);
  await new Promise((resolve) => setTimeout(resolve, SAVE_DELAY_MS + 50));
  expect(folder.text(GLOSSARY_FILE)).toBe(before);
  expect(folder.writes).toEqual([]);
});
