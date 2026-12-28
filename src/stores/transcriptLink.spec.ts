// The transcript store's link to its file in the project folder (Phase 15, DECISIONS.md D25): saving back with the
// change check, the conflict and permission notices, and the link across a reload.
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranscriptDoc } from '../domain/transcript';
import { clearCorpusCache } from '../storage/corpusCache';
import {
  clearLastTranscript,
  loadLastTranscript,
  loadTranscriptLink,
  saveTranscriptLink,
} from '../storage/idb';
import { folderMocks, pickNext, rememberFolder, resetFolderMocks } from '../testing/folderMocks';
import { memoryFolder, type MemoryFolder } from '../testing/memoryFolder';
import {
  makeProjectFile,
  projectFiles,
  projectFileText,
  summaryFileText,
  summaryPath,
  TEST_PROJECT_ID,
  transcriptFileText,
  transcriptPath,
} from '../testing/projectSeed';
import {
  makeDoc,
  TEST_TRANSLATION_TEXTS,
  withFutureFields,
  withSourceHashes,
  withTranslation,
} from '../testing/transcriptDoc';
import { useProjectStore } from './project';
import { SAVE_DELAY_MS, useTranscriptStore } from './transcript';

vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

const doc = makeDoc();
const path = transcriptPath(doc);
const fileName = path.slice('sessions/'.length);

const fileDoc = (folder: MemoryFolder, p = path): TranscriptDoc =>
  (JSON.parse(folder.text(p)!) as { doc: TranscriptDoc }).doc;

const relabelled = (d: TranscriptDoc, label: string): TranscriptDoc => ({
  ...d,
  speakers: d.speakers.map((s, i) => (i === 0 ? { ...s, label } : s)),
});

const labels = (d: TranscriptDoc | null) => d?.speakers.map((s) => s.label);

/** Resolves once `folder` has been asked for its `n`th write (held or done). */
const writeStarted = (folder: MemoryFolder, n = 1) =>
  vi.waitFor(() => expect(folder.writes).toHaveLength(n));

/** The project store, ready on `folder` (remembered, access granted). */
async function readyProject(folder: MemoryFolder) {
  rememberFolder(folder);
  const project = useProjectStore();
  await project.init();
  expect(project.status).toBe('ready');
  return project;
}

/** A reload: new stores, the remembered folder with access to ask for again (file://), the last transcript. */
async function reload(permission: PermissionState) {
  useTranscriptStore().$dispose();
  setActivePinia(createPinia());
  folderMocks.permission = permission;
  const transcript = useTranscriptStore();
  const project = useProjectStore();
  await transcript.loadAutosave();
  await project.init();
  return { transcript, project };
}

/** A session opened from the project on Output. */
async function openLinked(folder: MemoryFolder) {
  const project = await readyProject(folder);
  const transcript = useTranscriptStore();
  await transcript.openFromProject(doc.id);
  return { project, transcript };
}

beforeEach(async () => {
  resetFolderMocks();
  await clearCorpusCache();
  await clearLastTranscript();
  await saveTranscriptLink(null);
  setActivePinia(createPinia());
});

afterEach(() => {
  useTranscriptStore().$dispose();
  vi.useRealTimers();
});

describe('the link', () => {
  it('stays when the project folder is gone, and later changes are saved once it is back', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { project, transcript } = await openLinked(folder);
    folder.failAll('not_found');
    await project.refresh();
    expect(transcript.projectLink?.fileName).toBe(fileName);
    transcript.renameSpeaker(doc.speakers[0]!.id, 'Anna');
    await transcript.flush();
    expect(transcript.unsavedInProject).toBe(true);
    expect(transcript.folderNotice).not.toBeNull();

    folder.failAll(null);
    await project.retry();
    await vi.waitFor(() => expect(labels(fileDoc(folder))?.[0]).toBe('Anna'));
    expect(transcript.folderNotice).toBeNull();
  });

  it('Add to project links to the project it wrote to, also if another was opened meanwhile', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const project = await readyProject(folder);
    const transcript = useTranscriptStore();
    await transcript.setDoc(doc);
    const release = folder.holdWrites();
    const adding = transcript.addToProject();
    await writeStarted(folder);
    pickNext(
      memoryFolder('B', {
        'describe-project.json': projectFileText(makeProjectFile({ id: 'other', name: 'B' })),
      }),
    );
    await project.openProject();
    release();
    await adding;
    expect(transcript.projectLink?.projectId).toBe(TEST_PROJECT_ID);
  });

  it('a save that ends after its project was opened again is no conflict', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { project, transcript } = await openLinked(folder);
    const release = folder.holdWrites();
    transcript.renameSpeaker('speaker_0', 'Ingrid');
    const saving = transcript.flush();
    await writeStarted(folder);
    pickNext({ ...folder, name: 'P' }); // another folder object, as the browser would give
    await project.openProject();
    release();
    await saving;
    const stat = await folder.stat(path);
    // The rescan that follows sees the saved file.
    await vi.waitFor(() => expect(project.sessions[0]!.transcriptFile.stat).toEqual(stat));
    expect(transcript.folderConflict).toBe(false);
    transcript.renameSpeaker('speaker_0', 'Anna');
    await transcript.flush();
    expect(transcript.folderNotice).toBeNull();
    expect(folder.text(path)).toContain('Anna');
  });

  it('Open transcript shows the session linked to its file, and remembers the link', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    expect(transcript.doc).toEqual(doc);
    const link = {
      docId: doc.id,
      projectId: TEST_PROJECT_ID,
      projectName: 'Hearing at home 2026',
      fileName,
      stat: await folder.stat(path),
    };
    expect(transcript.projectLink).toEqual(link);
    await expect(loadTranscriptLink()).resolves.toEqual(link);
    expect(folder.writes).toEqual([]);
    expect(transcript.folderNotice).toBeNull();
  });

  it('is dropped by a new transcript and by Clear saved data', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    await transcript.setDoc(makeDoc({ id: 'another' }));
    expect(transcript.projectLink).toBeNull();
    await expect(loadTranscriptLink()).resolves.toBeNull();

    await transcript.openFromProject(doc.id);
    await transcript.clear();
    expect(transcript.projectLink).toBeNull();
    await expect(loadTranscriptLink()).resolves.toBeNull();
  });

  it('Add to project writes the file and links it; a session already there is linked instead', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    const project = await readyProject(folder);
    const transcript = useTranscriptStore();
    await transcript.setDoc(doc);
    await transcript.addToProject();
    expect(fileDoc(folder)).toEqual(doc);
    expect(transcript.projectLink).toMatchObject({ fileName, stat: await folder.stat(path) });
    expect(project.session(doc.id)).toBeDefined();

    await transcript.setDoc(doc); // the same transcript, unlinked
    const writes = folder.writes.length;
    await transcript.addToProject();
    expect(folder.writes).toHaveLength(writes);
    expect(transcript.projectLink).toMatchObject({ fileName });
  });

  it('is dropped when its files are deleted from the folder, so Add to project is offered again', async () => {
    const folder = memoryFolder('P', {
      ...projectFiles([doc]),
      [summaryPath(doc)]: summaryFileText(doc),
    });
    const { project, transcript } = await openLinked(folder);
    folder.remove(path);
    folder.remove(summaryPath(doc));

    await project.refresh();
    expect(project.session(doc.id)).toBeUndefined();
    expect(transcript.projectLink).toBeNull();
    expect(transcript.folderNotice).toBeNull();
    await expect(loadTranscriptLink()).resolves.toBeNull();
    expect(transcript.doc).toEqual(doc);

    // Added again: a new file, linked.
    await transcript.addToProject();
    expect(fileDoc(folder)).toEqual(doc);
    expect(transcript.projectLink).toMatchObject({ fileName });
  });

  it('is dropped after a reload when the file was deleted meanwhile', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    await openLinked(folder);
    folder.remove(path);
    const { transcript, project } = await reload('granted');
    expect(project.status).toBe('ready');
    expect(transcript.projectLink).toBeNull();
    await expect(loadTranscriptLink()).resolves.toBeNull();
  });

  it('is kept while its file is there but cannot be read', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { project, transcript } = await openLinked(folder);
    folder.put(path, transcriptFileText(relabelled(doc, 'Theirs')));
    folder.failOn(path, 'offline');

    await project.refresh();
    expect(project.session(doc.id)).toBeUndefined();
    expect(transcript.projectLink).toMatchObject({ fileName });
  });
});

describe('saving to the folder', () => {
  it('saves renames and edits after the debounce, each from the stat the last save left', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript, project } = await openLinked(folder);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
    expect(folder.writes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => expect(folder.writes).toEqual([path]));
    await transcript.flush();
    expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer');

    transcript.editTurnText('t1', 'Changed text.');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    await vi.waitFor(() => expect(folder.writes).toHaveLength(2));
    await transcript.flush();
    expect(fileDoc(folder).turns[0]!.text).toBe('Changed text.');
    expect(transcript.projectLink?.stat).toEqual(await folder.stat(path));
    expect(transcript.folderNotice).toBeNull();
    expect(project.session(doc.id)?.text.turns[0]!.text).toBe('Changed text.');
  });

  it('keeps fields a newer build added, through edits and a reload (D38)', async () => {
    const future = withFutureFields(doc);
    const folder = memoryFolder('P', projectFiles([future]));
    const first = await openLinked(folder);
    first.transcript.renameSpeaker('speaker_0', 'Interviewer');
    first.transcript.editTurnText('t1', 'Changed text.');
    await first.transcript.flush();
    const edited: TranscriptDoc = {
      ...relabelled(future, 'Interviewer'),
      turns: future.turns.map((t) => (t.id === 't1' ? { ...t, text: 'Changed text.' } : t)),
    };
    expect(fileDoc(folder)).toEqual(edited);

    // The next save starts from the copy in IndexedDB.
    const { transcript } = await reload('granted');
    transcript.renameSpeaker('speaker_1', 'Respondent');
    await transcript.flush();
    expect(fileDoc(folder)).toEqual({
      ...edited,
      speakers: edited.speakers.map((s) =>
        s.id === 'speaker_1' ? { ...s, label: 'Respondent' } : s,
      ),
    });
  });

  it('saves merged speakers to the file, and Reload drops the undo (D72)', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    const kept = doc.speakers[0]!;
    transcript.renameSpeaker('speaker_0', 'Anna');
    transcript.renameSpeaker('speaker_1', 'Anna');
    transcript.mergeSpeakers('speaker_0');
    await transcript.flush();
    expect(fileDoc(folder).speakers).toEqual([{ ...kept, label: 'Anna' }]);
    expect(new Set(fileDoc(folder).turns.map((t) => t.speakerId))).toEqual(new Set([kept.id]));

    folder.put(path, transcriptFileText(relabelled(doc, 'Theirs')));
    transcript.renameSpeaker('speaker_0', 'Mine');
    await transcript.flush();
    expect(transcript.mergeUndo).not.toBeNull();
    await transcript.resolveConflict('reload');
    expect(transcript.doc!.speakers).toHaveLength(2);
    expect(transcript.mergeUndo).toBeNull();
  });

  it('deletes turns from the file at once, with their English (D77)', async () => {
    const full = withSourceHashes(withTranslation(doc));
    const folder = memoryFolder('P', projectFiles([full]));
    const { transcript, project } = await openLinked(folder);
    await transcript.deleteTurns(new Set(['t2']));
    expect(transcript.unsavedInProject).toBe(false);
    expect(fileDoc(folder).turns.map((t) => t.id)).toEqual(['t1', 't3', 't4', 't5']);
    expect(folder.text(path)).not.toContain(doc.turns[1]!.text);
    expect(folder.text(path)).not.toContain(TEST_TRANSLATION_TEXTS.t2);
    // Search and the chat read the project's own copy of the text.
    expect(JSON.stringify(project.session(doc.id)!.text)).not.toContain(doc.turns[1]!.text);
  });

  it('stops for a choice when turns are deleted from a file someone else changed', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    folder.put(path, transcriptFileText(relabelled(doc, 'Theirs')));
    await transcript.deleteTurns(new Set(['t2']));
    expect(transcript.folderNotice).toEqual({ kind: 'conflict' });
    expect(fileDoc(folder).turns).toHaveLength(5);
    await transcript.resolveConflict('keep');
    expect(fileDoc(folder).turns).toHaveLength(4);
  });

  it('stops at a file someone else changed; Keep mine overwrites theirs', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    folder.put(path, transcriptFileText(relabelled(doc, 'Theirs')));

    transcript.renameSpeaker('speaker_0', 'Mine');
    await transcript.flush();
    expect(transcript.folderNotice).toEqual({ kind: 'conflict' });
    expect(fileDoc(folder).speakers[0]!.label).toBe('Theirs');

    // Saving to the folder has stopped; IndexedDB carries on.
    const writes = folder.writes.length;
    transcript.renameSpeaker('speaker_1', 'Anna');
    await transcript.flush();
    expect(folder.writes).toHaveLength(writes);

    await transcript.resolveConflict('keep');
    expect(transcript.folderNotice).toBeNull();
    expect(fileDoc(folder).speakers.map((s) => s.label)).toEqual(['Mine', 'Anna']);
    expect(transcript.projectLink?.stat).toEqual(await folder.stat(path));
  });

  it("Reload replaces the open transcript with the folder's version", async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    folder.put(path, transcriptFileText(relabelled(doc, 'Theirs')));
    transcript.renameSpeaker('speaker_0', 'Mine');
    await transcript.flush();

    await transcript.resolveConflict('reload');
    expect(transcript.doc?.speakers[0]!.label).toBe('Theirs');
    expect(transcript.folderNotice).toBeNull();
    expect(transcript.projectLink?.stat).toEqual(await folder.stat(path));

    // Saving goes on from their version.
    transcript.renameSpeaker('speaker_1', 'Anna');
    await transcript.flush();
    expect(fileDoc(folder).speakers.map((s) => s.label)).toEqual(['Theirs', 'Anna']);
  });

  it("Reload takes a colleague's version from a conflict copy, and saving goes on there", async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { project, transcript } = await openLinked(folder);
    const copy = path.replace('.json', '-LAPTOP.json');
    folder.put(copy, transcriptFileText(relabelled(doc, 'Theirs'), '2099-01-01T00:00:00.000Z'));
    await project.refresh();
    await vi.waitFor(() => expect(transcript.folderConflict).toBe(true));

    await transcript.resolveConflict('reload');
    expect(labels(transcript.doc)?.[0]).toBe('Theirs');
    expect(transcript.folderNotice).toBeNull();
    expect(transcript.projectLink?.fileName).toBe(copy.slice('sessions/'.length));

    transcript.renameSpeaker('speaker_1', 'Anna');
    await transcript.flush();
    expect(labels(fileDoc(folder, copy))).toEqual(['Theirs', 'Anna']);
    expect(labels(fileDoc(folder))).toEqual(labels(doc));
  });

  it('offers Reconnect when access ends, keeps saving to IndexedDB, and saves once reconnected', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript, project } = await openLinked(folder);
    folder.failAll('permission');
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();
    expect(transcript.folderNotice).toEqual({
      kind: 'reconnect',
      projectName: 'Hearing at home 2026',
    });
    expect(project.status).toBe('reconnect');
    expect(transcript.saveFailed).toBe(false);

    folder.failAll(null);
    folderMocks.permission = 'prompt';
    await transcript.reconnectFolder();
    expect(folderMocks.requests).toBe(1);
    expect(transcript.folderNotice).toBeNull();
    expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer');
  });

  it('says which project to open when another one is open', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript, project } = await openLinked(folder);
    const other = memoryFolder('Other', {
      'describe-project.json': projectFileText({ id: 'other-project', name: 'Other' }),
    });
    folderMocks.picks.push(other);
    await project.openProject();
    expect(project.project?.id).toBe('other-project');

    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();
    expect(transcript.folderNotice).toEqual({
      kind: 'otherProject',
      projectName: 'Hearing at home 2026',
    });
    expect(other.writes).toEqual([]);
  });
});

// What happens while a save is still being written, e.g. to a slow OneDrive folder.
describe('every edit', () => {
  type Store = ReturnType<typeof useTranscriptStore>;
  const [first, second] = doc.speakers;
  const { en } = withSourceHashes(withTranslation(doc)).translations;
  const text = doc.turns[0]!.text;
  const start = text.search(/\S+/);
  const word = /^[\p{L}\p{N}]+/u.exec(text.slice(start))![0];

  // An edit added to the store belongs here too (audit MNT-3).
  const edits: [name: string, edit: (store: Store) => unknown, before?: (store: Store) => void][] =
    [
      ['setTranslation', (store) => store.setTranslation(doc.id, en!)],
      ['renameSpeaker', (store) => store.renameSpeaker(first!.id, 'Anna')],
      ['setTurnSpeaker', (store) => store.setTurnSpeaker('t1', second!.id)],
      [
        'mergeSpeakers',
        (store) => store.mergeSpeakers(first!.id),
        (store) => store.renameSpeaker(second!.id, first!.label),
      ],
      [
        'undoMergeSpeakers',
        (store) => store.undoMergeSpeakers(),
        (store) => {
          store.renameSpeaker(second!.id, first!.label);
          store.mergeSpeakers(first!.id);
        },
      ],
      ['matchSpeakers', (store) => store.matchSpeakers(new Map([[second!.id, first!.id]]))],
      [
        'undoMergeSpeakers, after a matching',
        (store) => store.undoMergeSpeakers(),
        (store) => store.matchSpeakers(new Map([[second!.id, first!.id]])),
      ],
      ['editTurnText', (store) => store.editTurnText('t1', 'Something else.')],
      [
        'replaceMatches',
        (store) =>
          store.replaceMatches(
            'original',
            [{ textId: 't1', start, end: start + word.length }],
            'P1',
            word,
            'one',
          ),
      ],
      ['deleteTurns', (store) => store.deleteTurns(new Set(['t1']))],
    ];

  it.each(edits)('%s counts as unsaved until the file has it', async (_name, edit, before) => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    before?.(transcript);
    await transcript.flush();
    expect(transcript.unsavedInProject).toBe(false);
    const was = transcript.doc;

    const done = edit(transcript);
    expect(transcript.doc).not.toBe(was);
    expect(transcript.unsavedInProject).toBe(true);

    await done;
    await transcript.flush();
    expect(transcript.unsavedInProject).toBe(false);
    expect(fileDoc(folder)).toEqual(transcript.doc);
    await expect(loadLastTranscript()).resolves.toEqual(transcript.doc);
  });
});

describe('while a save is running', () => {
  it('saves a later change after it, one write at a time', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    const release = folder.holdWrites();
    transcript.renameSpeaker('speaker_0', 'One');
    const first = transcript.flush();
    await writeStarted(folder);

    transcript.renameSpeaker('speaker_0', 'Two');
    const second = transcript.flush();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(folder.writes).toHaveLength(1);

    release();
    await Promise.all([first, second]);
    expect(folder.writes).toHaveLength(2);
    expect(fileDoc(folder).speakers[0]!.label).toBe('Two');
    expect(transcript.folderNotice).toBeNull();
    expect(transcript.unsavedInProject).toBe(false);
  });

  it('a change made meanwhile still counts as unsaved, and is no conflict', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    const release = folder.holdWrites();
    transcript.renameSpeaker('speaker_0', 'One');
    const first = transcript.flush();
    await writeStarted(folder);
    transcript.renameSpeaker('speaker_0', 'Two');

    release();
    await first;
    expect(fileDoc(folder).speakers[0]!.label).toBe('One');
    expect(transcript.unsavedInProject).toBe(true);
    expect(transcript.folderNotice).toBeNull();

    await transcript.flush();
    expect(fileDoc(folder).speakers[0]!.label).toBe('Two');
    expect(transcript.unsavedInProject).toBe(false);
  });

  it('flush waits for it', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    const release = folder.holdWrites();
    transcript.renameSpeaker('speaker_0', 'One');
    void transcript.flush();
    await writeStarted(folder);

    let flushed = false;
    const waiting = transcript.flush().then(() => (flushed = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(flushed).toBe(false);
    release();
    await waiting;
    expect(fileDoc(folder).speakers[0]!.label).toBe('One');
  });

  it("a transcript that replaces the open one doesn't take over its link", async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    const release = folder.holdWrites();
    transcript.renameSpeaker('speaker_0', 'One');
    const saving = transcript.flush();
    await writeStarted(folder);
    await transcript.setDoc(makeDoc({ id: 'another' }));

    release();
    await saving;
    expect(fileDoc(folder)).toMatchObject({ id: doc.id, speakers: [{ label: 'One' }, {}] });
    expect(transcript.projectLink).toBeNull();
    await expect(loadTranscriptLink()).resolves.toBeNull();
  });

  it('Add to project saves a change made while it writes the first file', async () => {
    const folder = memoryFolder('P', projectFiles([]));
    await readyProject(folder);
    const transcript = useTranscriptStore();
    await transcript.setDoc(doc);
    const release = folder.holdWrites();
    const adding = transcript.addToProject();
    await writeStarted(folder);
    transcript.renameSpeaker('speaker_0', 'Interviewer');

    release();
    await adding;
    expect(transcript.folderNotice).toBeNull();
    await vi.waitFor(() => expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer'));
    await transcript.flush();
    expect(transcript.unsavedInProject).toBe(false);
  });

  it("Add to project doesn't link a transcript that replaced the one it adds", async () => {
    const folder = memoryFolder('P', projectFiles([]));
    await readyProject(folder);
    const transcript = useTranscriptStore();
    await transcript.setDoc(doc);
    const release = folder.holdWrites();
    const adding = transcript.addToProject();
    await writeStarted(folder);
    await transcript.setDoc(makeDoc({ id: 'another' }));

    release();
    await adding;
    expect(fileDoc(folder).id).toBe(doc.id);
    expect(transcript.doc?.id).toBe('another');
    expect(transcript.projectLink).toBeNull();
  });
});

describe('other ways a change reaches the folder', () => {
  it('saves a new translation', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    const translated = withTranslation(doc);
    await transcript.setTranslation(doc.id, translated.translations.en!);
    expect(fileDoc(folder).translations.en?.texts).toEqual(TEST_TRANSLATION_TEXTS);
    expect(transcript.unsavedInProject).toBe(false);
  });

  it('saves a pending change before another session opens', async () => {
    const other = makeDoc({ id: 'other', source: { ...doc.source, fileName: 'other.mp3' } });
    const folder = memoryFolder('P', projectFiles([doc, other]));
    const { transcript } = await openLinked(folder);
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.openFromProject('other');
    expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer');
    expect(transcript.doc?.id).toBe('other');
    expect(transcript.projectLink?.docId).toBe('other');
    expect(labels(fileDoc(folder, transcriptPath(other)))).toEqual(labels(other));
  });

  it('waits, without a notice, for a project that is still loading', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript, project } = await openLinked(folder);
    const release = folder.hold();
    const loading = project.retry();
    expect(project.status).toBe('loading');
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();
    expect(transcript.folderNotice).toBeNull();
    expect(transcript.unsavedInProject).toBe(true);

    release();
    await loading;
    await vi.waitFor(() => expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer'));
  });

  it('saves a pending change when the page is hidden', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    window.dispatchEvent(new Event('pagehide'));
    // Sooner than the delay after typing would have saved it.
    await vi.waitFor(() => expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer'), {
      timeout: SAVE_DELAY_MS - 100,
    });
  });
});

describe('Reload and Keep mine', () => {
  /** A linked transcript renamed to "Mine" here and "Theirs" in the folder. */
  async function inConflict(theirs = relabelled(doc, 'Theirs')) {
    const folder = memoryFolder('P', projectFiles([doc]));
    const linked = await openLinked(folder);
    folder.put(path, transcriptFileText(theirs));
    linked.transcript.renameSpeaker('speaker_0', 'Mine');
    await linked.transcript.flush();
    expect(linked.transcript.folderNotice).toEqual({ kind: 'conflict' });
    return { folder, ...linked };
  }

  it('Keep mine includes a change whose save is still waiting', async () => {
    const { folder, transcript } = await inConflict();
    transcript.renameSpeaker('speaker_1', 'Anna');
    await transcript.resolveConflict('keep');
    expect(labels(fileDoc(folder))).toEqual(['Mine', 'Anna']);
    expect(transcript.unsavedInProject).toBe(false);
  });

  it('saves a change made while Keep mine was writing', async () => {
    const { folder, transcript } = await inConflict();
    const release = folder.holdWrites();
    const keeping = transcript.resolveConflict('keep');
    await writeStarted(folder);
    transcript.renameSpeaker('speaker_1', 'Anna');
    release();
    await keeping;
    expect(labels(fileDoc(folder))).toEqual(['Mine', 'Speaker 2']);
    expect(transcript.folderNotice).toBeNull();
    expect(transcript.unsavedInProject).toBe(true);

    await transcript.flush();
    expect(labels(fileDoc(folder))).toEqual(['Mine', 'Anna']);
    expect(transcript.unsavedInProject).toBe(false);
  });

  it('saves that change even when its own save came while Keep mine was still writing', async () => {
    const { folder, transcript } = await inConflict();
    const release = folder.holdWrites();
    const keeping = transcript.resolveConflict('keep');
    await writeStarted(folder);
    transcript.renameSpeaker('speaker_1', 'Anna');
    await transcript.flush(); // the conflict still stands, so this reaches only the browser's copy
    release();
    await keeping;
    expect(transcript.unsavedInProject).toBe(true);
    // By itself, without another change.
    await vi.waitFor(() => expect(labels(fileDoc(folder))).toEqual(['Mine', 'Anna']), {
      timeout: SAVE_DELAY_MS * 3,
    });
  });

  it("Keep mine doesn't link a transcript that replaced the one it writes", async () => {
    const { folder, transcript } = await inConflict();
    const release = folder.holdWrites();
    const keeping = transcript.resolveConflict('keep');
    await writeStarted(folder);
    await transcript.setDoc(makeDoc({ id: 'another' }));
    release();
    await keeping;
    expect(fileDoc(folder).id).toBe(doc.id);
    expect(transcript.projectLink).toBeNull();
    await expect(loadTranscriptLink()).resolves.toBeNull();
  });

  it('Keep mine writes nothing for a transcript that was replaced before it could', async () => {
    const { folder, transcript } = await inConflict();
    transcript.renameSpeaker('speaker_1', 'Anna');
    const keeping = transcript.resolveConflict('keep');
    await transcript.setDoc(makeDoc({ id: 'another' }));
    await keeping;
    expect(labels(fileDoc(folder))).toEqual(['Theirs', 'Speaker 2']);
    expect(transcript.projectLink).toBeNull();
  });

  it("leaves the choice open when Keep mine can't write, and it can be chosen again", async () => {
    const { folder, transcript } = await inConflict();
    folder.failOn(path, 'offline');
    await transcript.resolveConflict('keep');
    expect(transcript.folderNotice).not.toBeNull();
    expect(transcript.unsavedInProject).toBe(true);
    expect(labels(transcript.doc)).toEqual(['Mine', 'Speaker 2']);

    folder.failOn(path, null);
    await transcript.resolveConflict('keep');
    expect(transcript.folderNotice).toBeNull();
    expect(labels(fileDoc(folder))).toEqual(['Mine', 'Speaker 2']);
  });

  it('is over once another session opens', async () => {
    const other = makeDoc({ id: 'other', source: { ...doc.source, fileName: 'other.mp3' } });
    const { folder, transcript, project } = await inConflict();
    folder.put(transcriptPath(other), transcriptFileText(other));
    await project.refresh();
    await transcript.openFromProject('other');
    expect(transcript.folderNotice).toBeNull();
    expect(transcript.unsavedInProject).toBe(false);
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();
    expect(fileDoc(folder, transcriptPath(other)).speakers[0]!.label).toBe('Interviewer');
    expect(fileDoc(folder).speakers[0]!.label).toBe('Theirs');
  });

  it("Reload is what the browser's copy holds too, so it is still there after a reload", async () => {
    const { transcript } = await inConflict();
    await transcript.resolveConflict('reload');
    expect(labels(await loadLastTranscript())).toEqual(['Theirs', 'Speaker 2']);
  });

  it('Reload goes back to the Original when their version has no English', async () => {
    const translated = withSourceHashes(withTranslation(doc));
    const folder = memoryFolder('P', projectFiles([translated]));
    const { transcript } = await openLinked(folder);
    transcript.view = 'en';
    folder.put(path, transcriptFileText(doc));
    transcript.renameSpeaker('speaker_0', 'Mine');
    await transcript.flush();
    await transcript.resolveConflict('reload');
    expect(transcript.doc?.translations.en).toBeUndefined();
    expect(transcript.view).toBe('original');
  });

  it("keeps the transcript and the choice when Reload can't read the file, and says why", async () => {
    const { folder, transcript } = await inConflict();
    folder.failOn(path, 'io');
    await transcript.resolveConflict('reload');
    expect(labels(transcript.doc)).toEqual(['Mine', 'Speaker 2']);
    expect(transcript.folderConflict).toBe(true);
    expect(transcript.folderSaveError?.kind).toBe('io');

    folder.failOn(path, null);
    await transcript.resolveConflict('reload');
    expect(labels(transcript.doc)).toEqual(['Theirs', 'Speaker 2']);
    expect(transcript.folderNotice).toBeNull();
  });

  it("Reload doesn't replace a transcript opened while it was reading", async () => {
    const { folder, transcript } = await inConflict();
    const release = folder.hold();
    const reloading = transcript.resolveConflict('reload');
    await transcript.setDoc(makeDoc({ id: 'another' }));
    release();
    await reloading;
    expect(transcript.doc?.id).toBe('another');
    expect(transcript.projectLink).toBeNull();
  });
});

describe('after a save that failed', () => {
  async function failedSave() {
    const folder = memoryFolder('P', projectFiles([doc]));
    const linked = await openLinked(folder);
    folder.failOn(path, 'offline');
    linked.transcript.renameSpeaker('speaker_0', 'Interviewer');
    await linked.transcript.flush();
    expect(linked.transcript.folderNotice).toMatchObject({ kind: 'retry' });
    expect(linked.transcript.unsavedInProject).toBe(true);
    return { folder, ...linked };
  }

  it('Try again saves what the folder missed', async () => {
    const { folder, transcript } = await failedSave();
    await transcript.retryFolderSave();
    expect(transcript.folderNotice).toMatchObject({ kind: 'retry' });

    folder.failOn(path, null);
    await transcript.retryFolderSave();
    expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer');
    expect(transcript.folderNotice).toBeNull();
    expect(transcript.unsavedInProject).toBe(false);
  });

  it('the next change saves both, and the notice goes', async () => {
    const { folder, transcript } = await failedSave();
    folder.failOn(path, null);
    transcript.renameSpeaker('speaker_1', 'Anna');
    await transcript.flush();
    expect(labels(fileDoc(folder))).toEqual(['Interviewer', 'Anna']);
    expect(transcript.folderNotice).toBeNull();
  });

  it('keeps offering Reconnect when access is refused', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    folder.failAll('permission');
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();
    folder.failAll(null);
    folderMocks.permission = 'prompt';
    folderMocks.grantOnRequest = false;
    await transcript.reconnectFolder();
    expect(transcript.folderNotice).toMatchObject({ kind: 'reconnect' });
    expect(transcript.unsavedInProject).toBe(true);
    expect(labels(fileDoc(folder))).toEqual(labels(doc));
  });

  it('saves once the folder is reconnected from Analyse instead', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript, project } = await openLinked(folder);
    folder.failAll('permission');
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();
    folder.failAll(null);
    await project.reconnect();
    await vi.waitFor(() => expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer'));
    await transcript.flush();
    expect(transcript.folderNotice).toBeNull();
  });
});

// Colleagues' changes arrive through OneDrive: the project store rescans, and the link follows.
describe('when a rescan finds something', () => {
  it('stops for a choice as soon as the file changed, before anything is typed', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript, project } = await openLinked(folder);
    folder.put(path, transcriptFileText(relabelled(doc, 'Theirs')));
    await project.refresh();
    await vi.waitFor(() => expect(transcript.folderNotice).toEqual({ kind: 'conflict' }));
    expect(transcript.unsavedInProject).toBe(true);
    expect(fileDoc(folder).speakers[0]!.label).toBe('Theirs');
  });

  it('keeps an open conflict, and never writes over their version by itself', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const transcript = useTranscriptStore();
    await transcript.setDoc(relabelled(doc, 'Mine'));
    const project = await readyProject(folder);
    await vi.waitFor(() => expect(transcript.folderNotice).toEqual({ kind: 'conflict' }));

    const other = makeDoc({ id: 'other', source: { ...doc.source, fileName: 'other.mp3' } });
    folder.put(transcriptPath(other), transcriptFileText(other));
    await project.refresh();
    expect(project.session('other')).toBeDefined();
    transcript.renameSpeaker('speaker_1', 'Anna');
    await transcript.flush();
    expect(transcript.folderNotice).toEqual({ kind: 'conflict' });
    expect(folder.writes).toEqual([]);
  });

  it('follows a file that was renamed, and saves there', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript, project } = await openLinked(folder);
    const renamed = fileName.replace('interview', 'P07 interview');
    folder.remove(path);
    folder.put(`sessions/${renamed}`, transcriptFileText(doc));
    await project.refresh();
    await vi.waitFor(() => expect(transcript.projectLink?.fileName).toBe(renamed));
    expect(transcript.folderNotice).toBeNull();

    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();
    expect(folder.writes).toEqual([`sessions/${renamed}`]);
  });

  it("follows the project's new name", async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript, project } = await openLinked(folder);
    await project.saveBrief('Renamed', project.project!.brief, project.projectStat!);
    await vi.waitFor(() => expect(transcript.projectLink?.projectName).toBe('Renamed'));
    await expect(loadTranscriptLink()).resolves.toMatchObject({ projectName: 'Renamed' });
  });

  it('saves what the file missed when its project is opened again', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript, project } = await openLinked(folder);
    const other = memoryFolder('Other', {
      'describe-project.json': projectFileText({ id: 'other-project', name: 'Other' }),
    });
    folderMocks.picks.push(other);
    await project.openProject();
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();
    expect(transcript.folderNotice).toMatchObject({ kind: 'otherProject' });

    folderMocks.picks.push(folder);
    await project.openProject();
    await vi.waitFor(() => expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer'));
    await transcript.flush();
    expect(transcript.folderNotice).toBeNull();
  });
});

describe('after a reload', () => {
  it('keeps the link; a change waits for Reconnect, then saves without a false conflict', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    await openLinked(folder);

    const { transcript, project } = await reload('prompt');
    expect(project.status).toBe('reconnect');
    expect(transcript.projectLink).toMatchObject({ fileName, projectName: 'Hearing at home 2026' });

    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();
    expect(transcript.folderNotice).toMatchObject({ kind: 'reconnect' });

    await transcript.reconnectFolder();
    expect(transcript.folderNotice).toBeNull();
    expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer');
  });

  it('saves changes the folder missed as soon as the project is ready', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const first = await openLinked(folder);
    folder.failAll('permission');
    first.transcript.renameSpeaker('speaker_0', 'Interviewer');
    await first.transcript.flush();
    folder.failAll(null);

    const { transcript } = await reload('granted');
    await vi.waitFor(() => expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer'));
    await transcript.flush();
    expect(transcript.folderNotice).toBeNull();
  });

  it('stops for a choice when a colleague changed the file meanwhile', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    await openLinked(folder);
    folder.put(path, transcriptFileText(relabelled(doc, 'Theirs')));

    const { transcript } = await reload('granted');
    await vi.waitFor(() => expect(transcript.folderNotice).toEqual({ kind: 'conflict' }));
  });

  it('takes the new stat when the file changed but holds the same text', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    await openLinked(folder);
    folder.put(path, transcriptFileText(doc, '2026-10-19T09:00:00.000Z'));

    const { transcript } = await reload('granted');
    await vi.waitFor(async () =>
      expect(transcript.projectLink?.stat).toEqual(await folder.stat(path)),
    );
    expect(transcript.folderNotice).toBeNull();
  });

  it('links by id a transcript that is in the project but has no link, and asks if they differ', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const transcript = useTranscriptStore();
    await transcript.setDoc(relabelled(doc, 'Mine'));
    await readyProject(folder);
    await vi.waitFor(() => expect(transcript.projectLink).toMatchObject({ fileName }));
    expect(transcript.folderNotice).toEqual({ kind: 'conflict' });
  });

  it('ignores a remembered link to another transcript', async () => {
    await useTranscriptStore().setDoc(doc);
    await saveTranscriptLink({
      docId: 'someone-else',
      projectId: makeProjectFile().id,
      projectName: 'P',
      fileName,
      stat: { size: 1, lastModified: 1 },
    });
    const { transcript: reloaded } = await reload('prompt');
    expect(reloaded.doc?.id).toBe(doc.id);
    expect(reloaded.projectLink).toBeNull();
  });
});

// Run and Clear saved data warn with this before they replace or delete the transcript (audit BUG-4).
describe('unsavedInProject', () => {
  it('is false while the file has every change', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    const { transcript } = await openLinked(folder);
    expect(transcript.unsavedInProject).toBe(false);

    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();
    expect(fileDoc(folder).speakers[0]!.label).toBe('Interviewer');
    expect(transcript.unsavedInProject).toBe(false);
  });

  it('is true for a change made after a reload until Reconnect saves it', async () => {
    const folder = memoryFolder('P', projectFiles([doc]));
    await openLinked(folder);
    const { transcript } = await reload('prompt');
    expect(transcript.unsavedInProject).toBe(false);

    transcript.renameSpeaker('speaker_0', 'Interviewer');
    expect(transcript.unsavedInProject).toBe(true);
    await transcript.flush();
    expect(transcript.folderNotice).toMatchObject({ kind: 'reconnect' });
    expect(transcript.unsavedInProject).toBe(true);

    await transcript.reconnectFolder();
    expect(transcript.unsavedInProject).toBe(false);
  });

  it('is false for a transcript in no project, even with a change', async () => {
    const transcript = useTranscriptStore();
    await transcript.setDoc(doc);
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    expect(transcript.unsavedInProject).toBe(false);
    await transcript.flush();
    expect(transcript.unsavedInProject).toBe(false);
  });
});
