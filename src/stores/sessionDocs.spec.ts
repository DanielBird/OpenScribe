// A session's text read and changed through one interface, open on Output or only in its file (DES-2).
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { transcriptHash } from '../domain/corpus/sessionText';
import type { TranscriptDoc, Translation } from '../domain/transcript';
import { clearCorpusCache } from '../storage/corpusCache';
import { clearLastTranscript, saveTranscriptLink } from '../storage/idb';
import { pickNext, rememberFolder, resetFolderMocks } from '../testing/folderMocks';
import { memoryFolder, type MemoryFolder } from '../testing/memoryFolder';
import { projectFiles, transcriptFileText, transcriptPath } from '../testing/projectSeed';
import { makeDoc, withEditedTurn, withTranslation } from '../testing/transcriptDoc';
import { useProjectStore } from './project';
import { createSessionDocs } from './sessionDocs';
import { useTranscriptStore } from './transcript';

vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

const doc = makeDoc();
const other = makeDoc({ id: 'other', source: { ...doc.source, fileName: 'other.mp3' } });
const translation = withTranslation(doc).translations.en as Translation;

let folder: MemoryFolder;

const onDisk = (d: TranscriptDoc = doc) =>
  (JSON.parse(folder.text(transcriptPath(d))!) as { doc: TranscriptDoc }).doc;

async function ready() {
  const project = useProjectStore();
  await project.init();
  const transcript = useTranscriptStore();
  return { project, transcript, docs: createSessionDocs(project, transcript) };
}

beforeEach(async () => {
  resetFolderMocks();
  await clearCorpusCache();
  await clearLastTranscript();
  await saveTranscriptLink(null);
  setActivePinia(createPinia());
  folder = memoryFolder('P', projectFiles([doc, other]));
  rememberFolder(folder);
});

afterEach(() => {
  useTranscriptStore().$dispose();
  useProjectStore().$dispose();
});

describe('a session that is only in its file', () => {
  it('is read from the folder', async () => {
    const { docs } = await ready();
    expect(docs.needsEnglish(doc.id)).toBe(true);
    expect(await docs.read(doc.id)).toEqual(doc);
    expect((await docs.savedText(doc.id)).transcriptHash).toBe(transcriptHash(doc));
  });

  it('gets its translation in the file, and nothing on Output changes', async () => {
    const { docs, transcript } = await ready();
    await transcript.openFromProject('other');
    await docs.addTranslation(doc, translation);
    expect(onDisk().translations.en).toEqual(translation);
    expect(docs.needsEnglish(doc.id)).toBe(false);
    expect(transcript.doc?.translations.en).toBeUndefined();
    expect(transcript.view).toBe('original');
  });

  it("refuses a translation of text that isn't there any more", async () => {
    const { docs } = await ready();
    const theirs = withEditedTurn(doc, 't2', 'Danke.');
    folder.put(transcriptPath(doc), transcriptFileText(theirs));
    await expect(docs.addTranslation(doc, translation)).rejects.toMatchObject({ kind: 'changed' });
    expect(onDisk()).toEqual(theirs);
  });

  it("says so when the session isn't in the project", async () => {
    const { docs } = await ready();
    expect(docs.needsEnglish('nobody')).toBe(false);
    await expect(docs.read('nobody')).rejects.toMatchObject({ kind: 'not_found' });
    await expect(docs.savedText('nobody')).rejects.toMatchObject({ kind: 'not_found' });
  });
});

describe('a session open on Output', () => {
  it('is read there, with the changes its file gets first', async () => {
    const { docs, transcript } = await ready();
    await transcript.openFromProject(doc.id);
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    expect((await docs.read(doc.id)).speakers[0]?.label).toBe('Interviewer');
    expect(onDisk().speakers[0]?.label).not.toBe('Interviewer');
    expect((await docs.savedText(doc.id)).speakers[0]?.label).toBe('Interviewer');
    expect(onDisk().speakers[0]?.label).toBe('Interviewer');
  });

  it('gets its translation there and in the file', async () => {
    const { docs, transcript } = await ready();
    await transcript.openFromProject(doc.id);
    await docs.addTranslation(await docs.read(doc.id), translation);
    expect(transcript.view).toBe('en');
    expect(docs.needsEnglish(doc.id)).toBe(false);
    expect(onDisk().translations.en).toEqual(translation);
  });

  it("throws what keeps its file from getting the changes: a colleague's, or a failed save", async () => {
    const { docs, transcript } = await ready();
    await transcript.openFromProject(doc.id);
    folder.failOn(transcriptPath(doc), 'offline');
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await expect(docs.savedText(doc.id)).rejects.toMatchObject({ kind: 'offline' });
    folder.failOn(transcriptPath(doc), null);
    const theirs = withEditedTurn(doc, 't2', 'Danke.');
    folder.put(transcriptPath(doc), transcriptFileText(theirs));
    await expect(docs.addTranslation(doc, translation)).rejects.toMatchObject({ kind: 'changed' });
    expect(onDisk()).toEqual(theirs);
  });

  it('is taken from its file once another transcript replaces it during the save', async () => {
    const { docs, transcript } = await ready();
    await transcript.openFromProject(doc.id);
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    const release = folder.holdWrites();
    const text = docs.savedText(doc.id);
    await vi.waitFor(() => expect(folder.writes).toHaveLength(1));
    const replaced = transcript.setDoc(makeDoc({ id: 'unsaved' }));
    release();
    await replaced;
    expect(await text).toMatchObject({
      sessionId: doc.id,
      speakers: [{ label: 'Interviewer' }, {}],
    });
  });

  it("counts before it is in the project, but not when it is another project's", async () => {
    const { docs, project, transcript } = await ready();
    await transcript.setDoc(makeDoc({ id: 'new' }));
    expect(docs.needsEnglish('new')).toBe(true);

    await transcript.openFromProject(doc.id);
    expect(transcript.isOpenHere(doc.id)).toBe(true);
    const inB = withTranslation(doc);
    pickNext(memoryFolder('B', projectFiles([inB], { id: 'b', name: 'B' })));
    await project.openProject();
    expect(transcript.isOpenHere(doc.id)).toBe(false);
    expect(docs.needsEnglish(doc.id)).toBe(false);
    expect((await docs.read(doc.id)).translations.en).toBeDefined();
  });
});
