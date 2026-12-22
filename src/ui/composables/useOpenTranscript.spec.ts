// Opening a project session on Output: when it asks before it replaces the transcript there, and where it lands.
import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TranscriptDoc } from '../../domain/transcript';
import { useNavStore } from '../../stores/nav';
import { useProjectStore } from '../../stores/project';
import { useTranscriptStore } from '../../stores/transcript';
import { clearCorpusCache } from '../../storage/corpusCache';
import { FOLDER_MESSAGES } from '../../storage/folder';
import { clearLastTranscript, saveTranscriptLink } from '../../storage/idb';
import { pickNext, rememberFolder, resetFolderMocks } from '../../testing/folderMocks';
import { memoryFolder, type MemoryFolder } from '../../testing/memoryFolder';
import { projectFiles, transcriptPath } from '../../testing/projectSeed';
import { makeDoc, withTranslation } from '../../testing/transcriptDoc';
import { useOpenTranscript } from './useOpenTranscript';

vi.mock('../../storage/folder', async (importOriginal) =>
  (await import('../../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

const doc = withTranslation(makeDoc());
const other = makeDoc({ id: 'other', source: { ...doc.source, fileName: 'other.mp3' } });
const { openTranscript, openDialog } = useOpenTranscript();

let folder: MemoryFolder;

const label = (d: TranscriptDoc) =>
  (JSON.parse(folder.text(transcriptPath(d))!) as { doc: TranscriptDoc }).doc.speakers[0]!.label;

beforeEach(async () => {
  resetFolderMocks();
  await clearCorpusCache();
  await clearLastTranscript();
  await saveTranscriptLink(null);
  setActivePinia(createPinia());
  folder = memoryFolder('P', projectFiles([doc, other]));
  rememberFolder(folder);
  await useProjectStore().init();
});

afterEach(() => {
  openDialog.value.onCancel();
  useTranscriptStore().$dispose();
});

/** Waits for the question, and answers it. */
async function answer(ok: boolean): Promise<string> {
  await vi.waitFor(() => expect(openDialog.value.open).toBe(true));
  const { message, onConfirm, onCancel } = openDialog.value;
  if (ok) onConfirm();
  else onCancel();
  return message;
}

describe('openTranscript', () => {
  it('opens a session on Output without asking when there is nothing to lose', async () => {
    const transcript = useTranscriptStore();
    await expect(openTranscript(doc.id)).resolves.toBeNull();
    expect(transcript.doc?.id).toBe(doc.id);
    expect(useNavStore().step).toBe('output');
  });

  it('saves the changes of a transcript in the project, and replaces it without asking', async () => {
    const transcript = useTranscriptStore();
    await openTranscript(doc.id);
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await openTranscript('other');
    expect(openDialog.value.open).toBe(false);
    expect(transcript.doc?.id).toBe('other');
    expect(label(doc)).toBe('Interviewer');
  });

  it('asks before it replaces a transcript that is in no project, and Cancel keeps it', async () => {
    const transcript = useTranscriptStore();
    await transcript.setDoc(makeDoc({ id: 'unsaved' }));
    const cancelled = openTranscript(doc.id);
    expect(await answer(false)).toContain("isn't in a project");
    await expect(cancelled).resolves.toBeNull();
    expect(transcript.doc?.id).toBe('unsaved');

    const opened = openTranscript(doc.id);
    await answer(true);
    await opened;
    expect(transcript.doc?.id).toBe(doc.id);
  });

  it("asks before it replaces a transcript whose changes its file doesn't have", async () => {
    const transcript = useTranscriptStore();
    await openTranscript(doc.id);
    folder.failOn(transcriptPath(doc), 'offline');
    transcript.renameSpeaker('speaker_0', 'Interviewer');
    await transcript.flush();

    const cancelled = openTranscript('other');
    expect(await answer(false)).toContain("aren't saved in its project");
    await cancelled;
    expect(transcript.doc?.id).toBe(doc.id);
    expect(transcript.doc?.speakers[0]!.label).toBe('Interviewer');
  });

  it('shows a turn of the session that is open already, without reading it again', async () => {
    const transcript = useTranscriptStore();
    await openTranscript(doc.id);
    const shown = transcript.doc;
    const reads = folder.reads.length;
    await openTranscript(doc.id, { turnId: 't2', english: true });
    expect(transcript.doc).toBe(shown);
    expect(folder.reads).toHaveLength(reads);
    expect(transcript.view).toBe('en');
    expect(transcript.revealTurnId).toBe('t2');
  });

  it("opens the open project's copy of a session that Output has from another project", async () => {
    const transcript = useTranscriptStore();
    await openTranscript(doc.id);
    const inB = makeDoc({ speakers: doc.speakers.map((s) => ({ ...s, label: `B ${s.id}` })) });
    pickNext(memoryFolder('B', projectFiles([inB], { id: 'b', name: 'B' })));
    await useProjectStore().openProject();
    await expect(openTranscript(doc.id)).resolves.toBeNull();
    expect(transcript.doc?.speakers[0]!.label).toBe('B speaker_0');
    expect(transcript.projectLink?.projectId).toBe('b');
  });

  it("says why a session couldn't be opened, and keeps the one on Output", async () => {
    const transcript = useTranscriptStore();
    await openTranscript(doc.id);
    folder.failOn(transcriptPath(other), 'offline');
    await expect(openTranscript('other')).resolves.toBe(FOLDER_MESSAGES.offline);
    expect(transcript.doc?.id).toBe(doc.id);
  });
});
