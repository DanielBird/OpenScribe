import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCorpusCache } from '../storage/corpusCache';
import { rememberFolder, resetFolderMocks } from '../testing/folderMocks';
import { memoryFolder, type MemoryFolder } from '../testing/memoryFolder';
import {
  projectFiles,
  summaryFileText,
  summaryPath,
  TEST_BRIEF,
  transcriptFileText,
  transcriptPath,
} from '../testing/projectSeed';
import { docAt, withTranslation } from '../testing/transcriptDoc';
import { useProjectStore } from './project';
import { useStaleNoticeStore } from './staleNotice';

// The browser side of storage/folder.ts is replaced: a "handle" here carries the MemoryFolder it opens.
vi.mock('../storage/folder', async (importOriginal) =>
  (await import('../testing/folderMocks')).mockFolderModule(await importOriginal()),
);

const english = (n: number) => withTranslation(docAt(n));

/** The project store, ready on `folder`. */
async function readyStore(folder: MemoryFolder) {
  rememberFolder(folder);
  const project = useProjectStore();
  await project.init();
  return project;
}

beforeEach(async () => {
  localStorage.clear();
  resetFolderMocks();
  await clearCorpusCache();
  setActivePinia(createPinia());
});

describe('dismissing the out-of-date notice (D73)', () => {
  /** Two sessions whose summaries were made from older transcripts. */
  async function twoStale() {
    const [a, b] = [english(1), english(2)];
    const older = { transcriptHash: 'older text' };
    const folder = memoryFolder('P', {
      ...projectFiles([a, b]),
      [summaryPath(a)]: summaryFileText(a, older),
      [summaryPath(b)]: summaryFileText(b, older),
    });
    return { a, b, folder, project: await readyStore(folder), notice: useStaleNoticeStore() };
  }

  it('holds for that session only, also after a restart, and the summary stays out of date', async () => {
    const { a, b, folder, project, notice } = await twoStale();
    expect(notice.isStaleDismissed(a.id)).toBe(false);
    notice.dismissStale(a.id);
    expect(notice.isStaleDismissed(a.id)).toBe(true);
    expect(notice.isStaleDismissed(b.id)).toBe(false);
    expect(project.session(a.id)!.status).toBe('stale');

    setActivePinia(createPinia());
    await readyStore(folder);
    const restarted = useStaleNoticeStore();
    expect(restarted.isStaleDismissed(a.id)).toBe(true);
    expect(restarted.isStaleDismissed(b.id)).toBe(false);
  });

  it('ends when the transcript is edited again, and can be repeated', async () => {
    const { a, folder, project, notice } = await twoStale();
    notice.dismissStale(a.id);
    const edited = { ...a, speakers: a.speakers.map((s) => ({ ...s, label: `${s.label}!` })) };
    folder.put(transcriptPath(a), transcriptFileText(edited, '2026-12-01T10:00:00.000Z'));
    await project.refresh();
    expect(project.session(a.id)!.status).toBe('stale');
    expect(notice.isStaleDismissed(a.id)).toBe(false);
    notice.dismissStale(a.id);
    expect(notice.isStaleDismissed(a.id)).toBe(true);
  });

  it('ends when the brief is edited', async () => {
    const { a, project, notice } = await twoStale();
    notice.dismissStale(a.id);
    await project.saveBrief('P', TEST_BRIEF, project.projectStat!);
    expect(notice.isStaleDismissed(a.id)).toBe(false);
  });

  it('does not carry over to a newer summary', async () => {
    const { a, folder, project, notice } = await twoStale();
    notice.dismissStale(a.id);
    folder.put(
      summaryPath(a),
      summaryFileText(a, { transcriptHash: 'other', createdAt: '2026-12-01T10:00:00.000Z' }),
    );
    await project.refresh();
    expect(project.session(a.id)!.status).toBe('stale');
    expect(notice.isStaleDismissed(a.id)).toBe(false);
  });

  it('keeps a dismissal made in another window', async () => {
    const { a, b, folder, notice } = await twoStale();
    setActivePinia(createPinia());
    await readyStore(folder);
    useStaleNoticeStore().dismissStale(b.id);
    notice.dismissStale(a.id);
    setActivePinia(createPinia());
    await readyStore(folder);
    const restarted = useStaleNoticeStore();
    expect(restarted.isStaleDismissed(a.id)).toBe(true);
    expect(restarted.isStaleDismissed(b.id)).toBe(true);
  });

  it('is forgotten with the saved data', async () => {
    const { a, folder, notice } = await twoStale();
    notice.dismissStale(a.id);
    notice.forget();
    expect(localStorage.getItem('describe.v1.dismissedStale')).toBeNull();
    setActivePinia(createPinia());
    await readyStore(folder);
    expect(useStaleNoticeStore().isStaleDismissed(a.id)).toBe(false);
  });
});
