import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '../domain/summary';
import { setBlockText } from '../domain/summaryEdit';
import type { TranscriptDoc } from '../domain/transcript';
import { setLlmProviderFactoryForTests } from '../providers/index';
import { clearCorpusCache } from '../storage/corpusCache';
import { folderMocks as mocks, handleFor, resetFolderMocks } from '../testing/folderMocks';
import { memoryFolder, type MemoryFolder } from '../testing/memoryFolder';
import {
  makeSummaryFile,
  projectFiles,
  summaryFileText,
  summaryPath,
  transcriptFileText,
  transcriptPath,
} from '../testing/projectSeed';
import { makeDoc, withTranslation } from '../testing/transcriptDoc';
import { usePipelineStore } from './pipeline';
import { useProjectStore } from './project';
import { useSettingsStore } from './settings';
import { useSummaryEditStore } from './summaryEdit';
import { SAVE_DELAY_MS } from './transcript';

vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

const known = () => false;
const titled = (s: SessionSummary, title: string) =>
  setBlockText(s, { kind: 'title' }, title, known);

let doc: TranscriptDoc;
let folder: MemoryFolder;

async function ready() {
  mocks.stored = { handle: handleFor(folder), projectName: 'Remembered' };
  mocks.permission = 'granted';
  const project = useProjectStore();
  await project.init();
  return { project, edit: useSummaryEditStore() };
}

/** Editing "Mine" here, with "theirs" in the folder: saving has stopped. */
async function inConflict() {
  const stores = await ready();
  await stores.edit.start(doc.id);
  folder.put(summaryPath(doc), summaryFileText(doc, { model: 'theirs' }));
  stores.edit.change(titled(stores.edit.draft!, 'Mine'));
  await stores.edit.flush();
  expect(stores.edit.conflict).toBe(true);
  return stores;
}

/** Resolves once the folder has been asked for its `n`th write (held or done). */
const writeStarted = (n = 1) => vi.waitFor(() => expect(folder.writes).toHaveLength(n));

/** The pipeline summarises the session until the returned function cancels it. */
function summarising(id: string): () => Promise<void> {
  useSettingsStore().claudeKey = 'test-key';
  setLlmProviderFactoryForTests(() => ({
    id: 'claude',
    model: 'test-model',
    generateStructured: () => new Promise(() => {}),
  }));
  const pipeline = usePipelineStore();
  const run = pipeline.summarise([id]);
  expect(pipeline.statusOf(id)).toBe('running');
  return () => {
    pipeline.cancel();
    return run;
  };
}

/** Whether leaving the page would ask first. */
function asksBeforeLeaving(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

const fileOnDisk = () => JSON.parse(folder.text(summaryPath(doc)) ?? '{}');

beforeEach(async () => {
  resetFolderMocks();
  await clearCorpusCache();
  setActivePinia(createPinia());
  doc = withTranslation(makeDoc());
  folder = memoryFolder('P', {
    ...projectFiles([doc]),
    [summaryPath(doc)]: JSON.stringify({ ...makeSummaryFile(doc), futureField: 1 }),
  });
});

afterEach(() => {
  // Removes the pagehide listener, the pending save and the unload guard.
  useSummaryEditStore().$dispose();
  setLlmProviderFactoryForTests(null);
  vi.useRealTimers();
});

describe('summaryEdit', () => {
  it('starts on a session with a summary, and saves a change after the delay', async () => {
    const { project, edit } = await ready();
    expect(await edit.start(doc.id)).toBe(true);
    expect(edit.draft).toBe(project.session(doc.id)!.summary!.summary);
    vi.useFakeTimers();
    edit.change(titled(edit.draft!, 'Edited'));
    expect(edit.unsaved).toBe(true);
    expect(fileOnDisk().summary.title).not.toBe('Edited');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    vi.useRealTimers();
    await edit.flush();
    const written = fileOnDisk();
    expect(written.summary.title).toBe('Edited');
    expect(written.futureField).toBe(1);
    expect(written.createdAt).toBe(makeSummaryFile(doc).createdAt);
    expect(written.transcriptHash).toBe(makeSummaryFile(doc).transcriptHash);
    expect(edit.unsaved).toBe(false);
    expect(project.session(doc.id)).toMatchObject({ title: 'Edited', status: 'ok' });
  });

  it('saves each change from the stat the last save returned', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    edit.change(titled(edit.draft!, 'One'));
    await edit.flush();
    edit.change(titled(edit.draft!, 'Two'));
    await edit.flush();
    expect(edit.conflict).toBe(false);
    expect(fileOnDisk().summary.title).toBe('Two');
  });

  it('saves a change back to what the summary said at first', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    const first = edit.draft!;
    edit.change(titled(first, 'Edited'));
    await edit.flush();
    edit.change(first);
    await edit.flush();
    expect(fileOnDisk().summary.title).toBe(first.title);
    expect(edit.unsaved).toBe(false);
  });

  it('flushes on Done, tidies the draft, and ends editing', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    const themes = edit.draft!.themes.length;
    const draft = titled(edit.draft!, 'Done title ');
    const empty = { name: '', description: '', turnIds: [], isNew: true, quotes: [] };
    edit.change({ ...draft, themes: [...draft.themes, empty] });
    expect(await edit.done()).toBe(true);
    expect(edit.sessionId).toBeNull();
    expect(fileOnDisk().summary.title).toBe('Done title');
    expect(fileOnDisk().summary.themes).toHaveLength(themes);
  });

  it('flushes on pagehide', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    edit.change(titled(edit.draft!, 'Closing'));
    window.dispatchEvent(new Event('pagehide'));
    await edit.flush();
    expect(fileOnDisk().summary.title).toBe('Closing');
  });

  it('stops saving when someone else changed the file, then Keep mine overwrites it', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    folder.put(summaryPath(doc), summaryFileText(doc, { model: 'theirs' }));
    edit.change(titled(edit.draft!, 'Mine'));
    await edit.flush();
    expect(edit.conflict).toBe(true);
    expect(edit.folderNotice).toEqual({ kind: 'conflict' });
    expect(fileOnDisk().model).toBe('theirs');
    expect(await edit.done()).toBe(false);
    expect(edit.sessionId).toBe(doc.id);
    await edit.resolveConflict('keep');
    expect(edit.conflict).toBe(false);
    expect(fileOnDisk().summary.title).toBe('Mine');
    expect(edit.unsaved).toBe(false);
  });

  it('Reload takes their version and goes on editing from it', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    const generation = edit.generation;
    const theirs = makeSummaryFile(doc, {
      summary: { ...makeSummaryFile(doc).summary, title: 'Theirs' },
    });
    folder.put(summaryPath(doc), JSON.stringify(theirs));
    edit.change(titled(edit.draft!, 'Mine'));
    await edit.flush();
    await edit.resolveConflict('reload');
    expect(edit.conflict).toBe(false);
    expect(edit.draft!.title).toBe('Theirs');
    expect(edit.generation).toBe(generation + 1);
    edit.change(titled(edit.draft!, 'After reload'));
    await edit.flush();
    expect(edit.conflict).toBe(false);
    expect(fileOnDisk().summary.title).toBe('After reload');
  });

  it('keeps the draft when a rescan reads a newer file', async () => {
    const { project, edit } = await ready();
    await edit.start(doc.id);
    edit.change(titled(edit.draft!, 'Mine'));
    const draft = edit.draft;
    folder.put(summaryPath(doc), summaryFileText(doc, { model: 'theirs' }));
    await project.refresh();
    expect(edit.draft).toBe(draft);
    await edit.flush();
    expect(edit.conflict).toBe(true);
  });

  it('shows a lost folder as Reconnect, and keeps the draft', async () => {
    const { project, edit } = await ready();
    await edit.start(doc.id);
    project.status = 'reconnect';
    edit.change(titled(edit.draft!, 'Mine'));
    await edit.flush();
    expect(edit.folderNotice).toMatchObject({ kind: 'reconnect' });
    expect(edit.draft!.title).toBe('Mine');
    expect(edit.unsaved).toBe(true);
  });

  it('saves a change made during a save after it, one write at a time', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    const release = folder.holdWrites();
    edit.change(titled(edit.draft!, 'One'));
    const first = edit.flush();
    await writeStarted();
    edit.change(titled(edit.draft!, 'Two'));
    const second = edit.flush();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(folder.writes).toHaveLength(1);

    release();
    await Promise.all([first, second]);
    expect(folder.writes).toHaveLength(2);
    expect(fileOnDisk().summary.title).toBe('Two');
    expect(edit.conflict).toBe(false);
    expect(edit.unsaved).toBe(false);
  });

  it('a change made during a save still counts as unsaved', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    const release = folder.holdWrites();
    edit.change(titled(edit.draft!, 'One'));
    const first = edit.flush();
    await writeStarted();
    edit.change(titled(edit.draft!, 'Two'));
    release();
    await first;
    expect(fileOnDisk().summary.title).toBe('One');
    expect(edit.unsaved).toBe(true);
    await edit.flush();
    expect(fileOnDisk().summary.title).toBe('Two');
  });

  it('saves a change made while Keep mine was writing', async () => {
    const { edit } = await inConflict();
    const release = folder.holdWrites();
    const keeping = edit.resolveConflict('keep');
    await writeStarted();
    edit.change(titled(edit.draft!, 'Typed meanwhile'));
    release();
    await keeping;
    expect(fileOnDisk().summary.title).toBe('Mine');
    expect(edit.unsaved).toBe(true);
    await edit.flush();
    expect(fileOnDisk().summary.title).toBe('Typed meanwhile');
    expect(edit.unsaved).toBe(false);
  });

  it('writes nothing while a conflict waits for a choice', async () => {
    const { edit } = await inConflict();
    edit.change(titled(edit.draft!, 'Still mine'));
    await edit.flush();
    await edit.retryFolderSave();
    expect(folder.writes).toEqual([]);
    expect(fileOnDisk().model).toBe('theirs');
  });

  it("leaves the choice open when Keep mine can't write", async () => {
    const { edit } = await inConflict();
    folder.failOn(summaryPath(doc), 'offline');
    await edit.resolveConflict('keep');
    expect(edit.folderNotice).not.toBeNull();
    expect(edit.unsaved).toBe(true);
    expect(edit.draft!.title).toBe('Mine');
    folder.failOn(summaryPath(doc), null);
    await edit.resolveConflict('keep');
    expect(edit.folderNotice).toBeNull();
    expect(fileOnDisk().summary.title).toBe('Mine');
  });

  it('a failed save keeps Done from ending the edit; Try again saves it', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    folder.failOn(summaryPath(doc), 'offline');
    edit.change(titled(edit.draft!, 'Mine'));
    expect(await edit.done()).toBe(false);
    expect(edit.sessionId).toBe(doc.id);
    expect(edit.folderNotice).toMatchObject({ kind: 'retry' });

    folder.failOn(summaryPath(doc), null);
    await edit.retryFolderSave();
    expect(edit.folderNotice).toBeNull();
    expect(fileOnDisk().summary.title).toBe('Mine');
    expect(await edit.done()).toBe(true);
  });

  it('the next change after a failed save saves, and the notice goes', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    folder.failOn(summaryPath(doc), 'offline');
    edit.change(titled(edit.draft!, 'One'));
    await edit.flush();
    folder.failOn(summaryPath(doc), null);
    edit.change(titled(edit.draft!, 'Two'));
    await edit.flush();
    expect(edit.folderNotice).toBeNull();
    expect(fileOnDisk().summary.title).toBe('Two');
  });

  it('Reconnect saves the draft, and stays when access is refused', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    folder.failAll('permission');
    edit.change(titled(edit.draft!, 'Mine'));
    await edit.flush();
    expect(edit.folderNotice).toMatchObject({ kind: 'reconnect' });
    folder.failAll(null);

    mocks.grantOnRequest = false;
    await edit.reconnectFolder();
    expect(edit.folderNotice).toMatchObject({ kind: 'reconnect' });

    mocks.grantOnRequest = true;
    await edit.reconnectFolder();
    expect(edit.folderNotice).toBeNull();
    expect(fileOnDisk().summary.title).toBe('Mine');
  });

  it('stop, as when another session is opened, saves the draft and ends editing', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    edit.change(titled(edit.draft!, 'Left'));
    await edit.stop();
    expect(edit.sessionId).toBeNull();
    expect(fileOnDisk().summary.title).toBe('Left');
  });

  it("stop keeps a draft that can't be saved, with its notice, until Keep mine saves it", async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    edit.change(titled(edit.draft!, 'Mine'));
    folder.put(summaryPath(doc), summaryFileText(doc, { model: 'theirs' }));
    expect(await edit.stop()).toBe(false); // only this last save finds the conflict
    expect(edit.isEditing(doc.id)).toBe(false);
    expect(edit.summaryOf(doc.id)?.title).toBe('Mine');
    expect(edit.folderNotice).toEqual({ kind: 'conflict' });
    expect(edit.needsUser(doc.id)).toBe(true);
    expect(asksBeforeLeaving()).toBe(true);
    await edit.resolveConflict('keep');
    expect(fileOnDisk().summary.title).toBe('Mine');
    expect(edit.sessionId).toBeNull();
    expect(asksBeforeLeaving()).toBe(false);
  });

  it('a kept draft can be edited again, or discarded', async () => {
    const { edit } = await inConflict();
    await edit.stop();
    expect(await edit.start(doc.id)).toBe(true);
    expect(edit.draft?.title).toBe('Mine');
    await edit.stop();
    edit.discard();
    expect(edit.sessionId).toBeNull();
    expect(edit.folderNotice).toBeNull();
    expect(asksBeforeLeaving()).toBe(false);
    expect(fileOnDisk().summary.title).not.toBe('Mine');
  });

  it("won't start on another session while the first one's changes can't be saved", async () => {
    const other = withTranslation(
      makeDoc({ id: 'other', source: { ...doc.source, fileName: 'other.mp3' } }),
    );
    folder.put(transcriptPath(other), transcriptFileText(other));
    folder.put(summaryPath(other), summaryFileText(other));
    const { edit } = await inConflict();
    expect(await edit.start('other')).toBe(false);
    expect(edit.summaryOf(doc.id)?.title).toBe('Mine');
  });

  it('a kept draft is saved once the folder is reconnected from elsewhere', async () => {
    const { edit, project } = await ready();
    await edit.start(doc.id);
    edit.change(titled(edit.draft!, 'Mine'));
    folder.failAll('permission');
    expect(await edit.stop()).toBe(false);
    expect(edit.folderNotice?.kind).toBe('reconnect');
    folder.failAll(null);
    await project.reconnect();
    await vi.waitFor(() => expect(edit.sessionId).toBeNull());
    expect(fileOnDisk().summary.title).toBe('Mine');
  });

  it('leaving while the folder loads again keeps the draft, and it is saved after', async () => {
    const { edit, project } = await ready();
    await edit.start(doc.id);
    edit.change(titled(edit.draft!, 'Mine'));
    const loading = project.load();
    expect(await edit.stop()).toBe(false);
    await loading;
    await vi.waitFor(() => expect(edit.sessionId).toBeNull());
    expect(fileOnDisk().summary.title).toBe('Mine');
  });

  it('starting on another session saves and ends the first', async () => {
    const other = withTranslation(
      makeDoc({ id: 'other', source: { ...doc.source, fileName: 'other.mp3' } }),
    );
    folder.put(transcriptPath(other), transcriptFileText(other));
    folder.put(summaryPath(other), summaryFileText(other));
    const { edit } = await ready();
    await edit.start(doc.id);
    edit.change(titled(edit.draft!, 'Left'));
    expect(await edit.start('other')).toBe(true);
    expect(edit.sessionId).toBe('other');
    expect(edit.unsaved).toBe(false);
    expect(fileOnDisk().summary.title).toBe('Left');
  });

  it("a draft that isn't saved waits for its own project, and touches no other", async () => {
    const { edit, project } = await ready();
    await edit.start(doc.id);
    const release = folder.holdWrites();
    edit.change(titled(edit.draft!, 'Mine'));
    const saving = edit.flush();
    await writeStarted();
    const other = memoryFolder(
      'Other',
      projectFiles([doc], { id: 'other-project', name: 'Other' }),
    );
    mocks.picks.push(other);
    await project.openProject();
    // The other project has a session with the same id: the draft isn't its.
    expect(edit.hasDraft(doc.id)).toBe(false);
    folder.failOn(summaryPath(doc), 'offline');
    release();
    await saving;
    expect(edit.folderNotice).toMatchObject({ kind: 'otherProject' });
    await edit.flush();
    expect(other.writes).toEqual([]);

    folder.failOn(summaryPath(doc), null);
    mocks.picks.push(folder);
    await project.openProject();
    await vi.waitFor(() => expect(edit.sessionId).toBeNull());
    expect(fileOnDisk().summary.title).toBe('Mine');
    expect(other.writes).toEqual([]);
  });

  it('asks before the page is left while a change is unsaved', async () => {
    const { edit } = await ready();
    await edit.start(doc.id);
    expect(asksBeforeLeaving()).toBe(false);
    edit.change(titled(edit.draft!, 'Mine'));
    expect(asksBeforeLeaving()).toBe(true);
    await edit.flush();
    expect(asksBeforeLeaving()).toBe(false);
  });

  it('won’t start while the pipeline works on the session, and the pipeline leaves an edited one alone', async () => {
    folder.put(summaryPath(doc), summaryFileText(doc, { transcriptHash: 'older text' }));
    const { edit } = await ready();
    const pipeline = usePipelineStore();
    expect(pipeline.summariseAllIds).toEqual([doc.id]);
    const cancel = summarising(doc.id);
    expect(await edit.start(doc.id)).toBe(false);
    await cancel();
    expect(await edit.start(doc.id)).toBe(true);
    expect(pipeline.summariseAllIds).toEqual([]);
    await pipeline.summarise([doc.id]);
    expect(pipeline.statusOf(doc.id)).toBe('stale');
  });

  describe('replaceMatches (D74)', () => {
    /** Replaces the title's "Summary" without Edit. */
    const inTitle = [{ textId: 'title', start: 0, end: 7 }];
    const rest = () => `of ${doc.source.fileName}`;

    it('saves a replacement without turning editing on, and the draft goes once saved', async () => {
      const { project, edit } = await ready();
      expect(edit.replaceMatches(doc.id, inTitle, ' Notes ', 'summary')).toBe(1);
      expect(edit.isEditing(doc.id)).toBe(false);
      expect(edit.hasDraft(doc.id)).toBe(true);
      expect(edit.needsUser(doc.id)).toBe(false);
      expect(edit.summaryOf(doc.id)!.title).toBe(`Notes ${rest()}`);
      expect(asksBeforeLeaving()).toBe(true);

      await edit.flush();
      expect(fileOnDisk()).toMatchObject({
        futureField: 1,
        createdAt: makeSummaryFile(doc).createdAt,
        summary: { title: `Notes ${rest()}` },
      });
      expect(edit.hasDraft(doc.id)).toBe(false);
      expect(asksBeforeLeaving()).toBe(false);
      expect(edit.summaryOf(doc.id)!.title).toBe(`Notes ${rest()}`);
      expect(project.session(doc.id)).toMatchObject({ title: `Notes ${rest()}`, status: 'ok' });

      // The next one starts from the file as it is then.
      const again = [{ textId: 'title', start: 0, end: 5 }];
      expect(edit.replaceMatches(doc.id, again, 'P1', 'Notes')).toBe(1);
      await edit.flush();
      expect(edit.conflict).toBe(false);
      expect(fileOnDisk().summary.title).toBe(`P1 ${rest()}`);
    });

    it('does nothing for an empty replacement, a stale match, no change or no summary', async () => {
      const { edit } = await ready();
      expect(edit.replaceMatches(doc.id, inTitle, ' \n ', 'Summary')).toBe(0);
      expect(edit.replaceMatches(doc.id, inTitle, 'P1', 'Other')).toBe(0);
      expect(edit.replaceMatches('nobody', inTitle, 'P1', 'Summary')).toBe(0);
      expect(edit.replaceMatches(doc.id, inTitle, 'Summary', 'Summary')).toBe(1);
      expect(edit.hasDraft(doc.id)).toBe(false);
      const cancel = summarising(doc.id);
      expect(edit.replaceMatches(doc.id, inTitle, 'P1', 'Summary')).toBe(0);
      expect(edit.hasDraft(doc.id)).toBe(false);
      await cancel();
    });

    it("keeps the draft when someone else changed the file; Keep mine saves it, and it's done", async () => {
      folder.put(summaryPath(doc), summaryFileText(doc, { transcriptHash: 'older text' }));
      const { edit } = await ready();
      const pipeline = usePipelineStore();
      folder.put(summaryPath(doc), summaryFileText(doc, { model: 'theirs' }));
      edit.replaceMatches(doc.id, inTitle, 'P1', 'Summary');
      // While it's only waiting to be saved, Summarise all still counts the session.
      expect(pipeline.summariseAllIds).toEqual([doc.id]);
      await edit.flush();
      expect(edit.folderNotice).toEqual({ kind: 'conflict' });
      expect(edit.needsUser(doc.id)).toBe(true);
      expect(pipeline.summariseAllIds).toEqual([]);
      expect(fileOnDisk().model).toBe('theirs');

      await edit.resolveConflict('keep');
      expect(fileOnDisk().summary.title).toBe(`P1 ${rest()}`);
      expect(edit.hasDraft(doc.id)).toBe(false);
    });

    it('Reload drops the replacement and shows their version', async () => {
      const { edit } = await ready();
      const theirs = { ...makeSummaryFile(doc).summary, title: 'Theirs' };
      folder.put(summaryPath(doc), summaryFileText(doc, { summary: theirs }));
      edit.replaceMatches(doc.id, inTitle, 'P1', 'Summary');
      await edit.flush();
      await edit.resolveConflict('reload');
      expect(edit.hasDraft(doc.id)).toBe(false);
      expect(edit.folderNotice).toBeNull();
      expect(edit.summaryOf(doc.id)!.title).toBe('Theirs');
      expect(fileOnDisk().summary.title).toBe('Theirs');
    });

    it('Edit goes on from a replacement that is not saved yet, and then stays on', async () => {
      const { edit } = await ready();
      edit.replaceMatches(doc.id, inTitle, 'P1', 'Summary');
      expect(await edit.start(doc.id)).toBe(true);
      expect(edit.isEditing(doc.id)).toBe(true);
      expect(edit.draft!.title).toBe(`P1 ${rest()}`);
      await edit.flush();
      expect(fileOnDisk().summary.title).toBe(`P1 ${rest()}`);
      expect(edit.isEditing(doc.id)).toBe(true);
    });

    it("leaves another session's draft alone", async () => {
      const other = withTranslation(
        makeDoc({ id: 'other', source: { ...doc.source, fileName: 'other.mp3' } }),
      );
      folder.put(transcriptPath(other), transcriptFileText(other));
      folder.put(summaryPath(other), summaryFileText(other));
      const { edit } = await ready();
      await edit.start(doc.id);
      expect(edit.replaceMatches('other', inTitle, 'P1', 'Summary')).toBe(0);
      expect(edit.sessionId).toBe(doc.id);
    });
  });
});
