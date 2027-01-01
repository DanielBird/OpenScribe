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
import {
  folderMocks as mocks,
  handleFor,
  pickNext,
  resetFolderMocks,
} from '../testing/folderMocks';
import { memoryFolder, type MemoryFolder } from '../testing/memoryFolder';
import { glossaryFileText, glossaryTexts, projectFiles } from '../testing/projectSeed';
import { docAt } from '../testing/transcriptDoc';
import { SAVE_DELAY_MS } from './folderSave';
import { useProjectStore } from './project';
import { useSavedDataStore } from './savedData';
import { anyGuardHeld } from './unloadGuard';

// The glossary in the project folder (D97): what the store reads, merges and saves.
vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

const COPY = 'describe-glossary-LAPTOP.json';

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

  it("shows a colleague's changes after a rescan", async () => {
    const folder = projectFolder(['Oticon']);
    const project = await readyStore(folder);
    colleagueAdds(folder, 'Philips');
    await project.refresh();
    expect(shown(project)).toEqual(['Oticon', 'Philips']);
  });

  it('merges a conflict copy, saves it with the next edit, and never deletes it', async () => {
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
    expect(project.glossaryError).toContain("isn't one DeScribe can read");
    add(project, 'Oticon');
    await project.saveGlossary();
    expect(folder.text(GLOSSARY_FILE)).toBe('x');

    folder.put(GLOSSARY_FILE, glossaryFileText(['Philips']));
    await project.retryGlossary();
    expect(project.glossaryStatus).toBe('ready');
    expect(shown(project)).toEqual(['Philips']);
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
