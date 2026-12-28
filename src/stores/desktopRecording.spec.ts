import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordingError, type DroppedRecordings } from '../desktop/recordings';
import { ProviderError, technicalDetails } from '../providers/errors';
import { useDesktopRecordingStore, type DroppedOnWindow } from './desktopRecording';

const recordings = vi.hoisted(() => ({
  chooseRecordings: vi.fn<(multiple: boolean) => Promise<File[]>>(),
  dropListener: null as ((drop: DroppedRecordings) => void) | null,
}));
vi.mock('../desktop/recordings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../desktop/recordings')>()),
  chooseRecordings: recordings.chooseRecordings,
  onDragOverWindow: () => () => {},
  onDroppedRecordings: (listener: (drop: DroppedRecordings) => void) => {
    recordings.dropListener = listener;
    return () => {};
  },
}));

const MESSAGE =
  "DeScribe couldn't open this file. Try again, or restart DeScribe if it keeps happening.";

describe('the desktop recording store', () => {
  beforeEach(() => {
    vi.stubGlobal('__DESKTOP__', true);
    setActivePinia(createPinia());
    recordings.chooseRecordings.mockReset();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('gives the chosen files, or null when the user cancelled', async () => {
    const files = [new File(['x'], 'b.wav'), new File(['y'], 'a.wav')];
    recordings.chooseRecordings.mockResolvedValueOnce(files).mockResolvedValueOnce([]);
    const store = useDesktopRecordingStore();
    expect(await store.choose(true)).toEqual({ files });
    expect(await store.choose(false)).toBeNull();
    expect(recordings.chooseRecordings.mock.calls).toEqual([[true], [false]]);
  });

  it("says when the file couldn't be opened, with the detail for Technical details", async () => {
    recordings.chooseRecordings.mockRejectedValueOnce(new RecordingError('the window was gone'));
    const chosen = await useDesktopRecordingStore().choose(false);
    const error = (chosen as { error: ProviderError }).error;
    expect(error).toBeInstanceOf(ProviderError);
    expect(error.userMessage).toBe(MESSAGE);
    expect(technicalDetails(error)).toBe('unknown\nrecording: the window was gone');
  });

  it('says that none of several files was added when one failed', async () => {
    recordings.chooseRecordings.mockRejectedValueOnce(new RecordingError('gone', 'recordings'));
    expect(await useDesktopRecordingStore().choose(true)).toMatchObject({
      error: {
        userMessage:
          "DeScribe couldn't open all of these files, so none were added. Try again, or restart DeScribe if it keeps happening.",
      },
    });
  });

  it('says when there were too many files, chosen or dropped', async () => {
    const tooMany = new RecordingError('21 files', 'too-many');
    recordings.chooseRecordings.mockRejectedValueOnce(tooMany);
    const store = useDesktopRecordingStore();
    expect(await store.choose(true)).toEqual({ tooMany: true });
    const drops: DroppedOnWindow[] = [];
    store.onDrop((drop) => drops.push(drop));
    recordings.dropListener!({ error: tooMany, x: 1, y: 2 });
    expect(drops).toEqual([{ tooMany: true, x: 1, y: 2 }]);
  });

  it('passes dropped files on, and says why a drop failed', () => {
    const drops: DroppedOnWindow[] = [];
    useDesktopRecordingStore().onDrop((drop) => drops.push(drop));
    const files = [new File(['x'], 'b.wav'), new File(['y'], 'a.wav')];
    recordings.dropListener!({ files, x: 1, y: 2 });
    recordings.dropListener!({ error: new RecordingError('refused'), x: 3, y: 4 });
    expect(drops[0]).toEqual({ files, x: 1, y: 2 });
    expect(drops[1]).toMatchObject({ x: 3, y: 4, error: { userMessage: MESSAGE } });
  });

  it('does nothing in the web build', async () => {
    vi.stubGlobal('__DESKTOP__', false);
    expect(await useDesktopRecordingStore().choose(false)).toBeNull();
    expect(recordings.chooseRecordings).not.toHaveBeenCalled();
  });
});
