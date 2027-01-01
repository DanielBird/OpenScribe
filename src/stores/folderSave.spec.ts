import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, type EffectScope } from 'vue';
import type { FileStat } from '../storage/folder';
import { folderError } from '../testing/memoryFolder';
import { createFolderSave, SAVE_DELAY_MS, type FolderSave, type FolderWrite } from './folderSave';

/** A write that has started, for the test to finish. */
interface Started {
  text: string;
  mode: 'check' | 'overwrite';
  finish: () => void;
  fail: (err: unknown) => void;
}

// A document that is only a string, in a file whose writes the test finishes itself.
let scope: EffectScope;
let saver: FolderSave;
let open: { id: number; text: string } | null;
let onFile: string;
let stats: FileStat[];
let started: Started[];

function writeNow(): FolderWrite {
  const taken = open!;
  return {
    write: (mode) =>
      new Promise((resolve, reject) => {
        started.push({
          text: taken.text,
          mode,
          finish: () => {
            onFile = taken.text;
            resolve({ size: taken.text.length, lastModified: started.length });
          },
          fail: reject,
        });
      }),
    isOpen: () => open?.id === taken.id,
    isLatest: () => open === taken,
    written: (stat) => stats.push(stat),
  };
}

function edit(text: string): void {
  open = { id: open!.id, text };
  saver.unsaved.value = true;
  saver.schedule();
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const afterDelay = () => vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);

function create(saveChange?: () => Promise<void>): void {
  scope = effectScope();
  saver = scope.run(() =>
    createFolderSave({
      next: () => (!open ? null : open.text === onFile ? 'saved' : writeNow()),
      ...(saveChange && { saveChange }),
    }),
  )!;
}

beforeEach(() => {
  vi.useFakeTimers();
  open = { id: 1, text: 'start' };
  onFile = 'start';
  stats = [];
  started = [];
  create();
});

afterEach(() => {
  scope.stop();
  vi.useRealTimers();
});

describe('saving a change', () => {
  it('waits until typing stops, then writes once and takes the new stat', async () => {
    edit('a');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
    edit('ab');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
    expect(started).toHaveLength(0);
    expect(saver.isWaiting()).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    expect(started.map((w) => [w.text, w.mode])).toEqual([['ab', 'check']]);
    expect(saver.isWaiting()).toBe(false);
    expect(saver.unsaved.value).toBe(true);

    started[0]!.finish();
    await settle();
    expect(saver.unsaved.value).toBe(false);
    expect(stats).toHaveLength(1);
    expect(saver.running()).toBeNull();
  });

  it('writes one at a time, and once more for changes made meanwhile', async () => {
    edit('a');
    await afterDelay();
    edit('b');
    await afterDelay();
    edit('c');
    await afterDelay();
    expect(started).toHaveLength(1);

    started[0]!.finish();
    await settle();
    expect(saver.unsaved.value).toBe(true);
    expect(started.map((w) => w.text)).toEqual(['a', 'c']);

    started[1]!.finish();
    await settle();
    expect(saver.unsaved.value).toBe(false);
  });

  it('stays unsaved while a change made during the write waits', async () => {
    edit('a');
    await afterDelay();
    edit('b');
    started[0]!.finish();
    await settle();
    expect(saver.unsaved.value).toBe(true);
    expect(saver.isWaiting()).toBe(true);
  });

  it('stays unsaved when the document changed during the write without a save of its own', async () => {
    edit('a');
    await afterDelay();
    open = { id: 1, text: 'b' };
    started[0]!.finish();
    await settle();
    expect(saver.unsaved.value).toBe(true);
  });

  it('writes nothing when the file already has it, or nothing can be written', async () => {
    edit('start');
    await afterDelay();
    expect(saver.unsaved.value).toBe(false);

    open = null;
    saver.unsaved.value = true;
    await saver.save();
    expect(saver.unsaved.value).toBe(true);
    expect(started).toHaveLength(0);
  });

  it('saves a change the way the store says', async () => {
    scope.stop();
    const saveChange = vi.fn(() => Promise.resolve());
    create(saveChange);
    edit('a');
    await afterDelay();
    edit('b');
    await saver.flush();
    edit('c');
    window.dispatchEvent(new Event('pagehide'));
    expect(saveChange).toHaveBeenCalledTimes(3);
    expect(started).toHaveLength(0);
  });

  it('leaves a waiting change waiting when asked to save now', async () => {
    edit('a');
    void saver.save();
    expect(saver.isWaiting()).toBe(true);
    started[0]!.finish();
    await settle();
    expect(saver.unsaved.value).toBe(true);
    await afterDelay();
    expect(saver.unsaved.value).toBe(false);
  });
});

describe('flush', () => {
  it('saves a waiting change at once, and waits for it', async () => {
    edit('a');
    let done = false;
    void saver.flush().then(() => (done = true));
    expect(started).toHaveLength(1);
    await settle();
    expect(done).toBe(false);
    started[0]!.finish();
    await settle();
    expect(done).toBe(true);
    await afterDelay();
    expect(started).toHaveLength(1);
  });

  it('waits for a save already running', async () => {
    edit('a');
    await afterDelay();
    let done = false;
    void saver.flush().then(() => (done = true));
    await settle();
    expect(done).toBe(false);
    started[0]!.finish();
    await settle();
    expect(done).toBe(true);
  });
});

describe('when a save fails', () => {
  it('stops at a conflict until the user chooses', async () => {
    edit('a');
    await afterDelay();
    started[0]!.fail(folderError('changed'));
    await settle();
    expect(saver.notice('Study')).toEqual({ kind: 'conflict' });
    expect(saver.error.value).toBeNull();

    edit('b');
    await afterDelay();
    expect(started).toHaveLength(1);
    expect(saver.unsaved.value).toBe(true);
  });

  it('says why, and tries again at the next save', async () => {
    edit('a');
    await afterDelay();
    started[0]!.fail(new Error('disk'));
    await settle();
    expect(saver.notice('Study')).toEqual({
      kind: 'retry',
      message: "DeScribe couldn't save this file. Try again.",
    });
    expect(saver.unsaved.value).toBe(true);

    void saver.save();
    started[1]!.finish();
    await settle();
    expect(saver.notice('Study')).toBeNull();
    expect(saver.unsaved.value).toBe(false);
  });

  it('takes the error away once the file has it all after all', async () => {
    edit('a');
    await afterDelay();
    started[0]!.fail(folderError('io'));
    await settle();
    expect(saver.error.value).not.toBeNull();
    onFile = 'a';
    await saver.save();
    expect(saver.error.value).toBeNull();
    expect(saver.unsaved.value).toBe(false);
    expect(started).toHaveLength(1);
  });

  it('keeps the error of a failed Reload during a conflict', async () => {
    edit('a');
    await afterDelay();
    started[0]!.fail(folderError('changed'));
    await settle();
    saver.fail(folderError('io'));
    onFile = 'a';
    await saver.save();
    expect(saver.conflict.value).toBe(true);
    expect(saver.error.value).not.toBeNull();
  });

  it('starts afresh after a reset', async () => {
    edit('a');
    await afterDelay();
    started[0]!.fail(folderError('io'));
    await settle();
    saver.conflict.value = true;
    saver.reset();
    expect(saver.conflict.value).toBe(false);
    expect(saver.error.value).toBeNull();
    expect(saver.unsaved.value).toBe(false);
  });

  it('offers Reconnect when access was lost', async () => {
    edit('a');
    await afterDelay();
    started[0]!.fail(folderError('permission'));
    await settle();
    expect(saver.notice('Study')).toEqual({ kind: 'reconnect', projectName: 'Study' });
  });

  it.each(['changed', 'io'] as const)(
    'ignores a failure (%s) for a document that is no longer open',
    async (kind) => {
      edit('a');
      await afterDelay();
      open = { id: 2, text: 'another' };
      saver.reset();
      started[0]!.fail(folderError(kind));
      await settle();
      expect(saver.notice('Study')).toBeNull();
    },
  );

  it("doesn't take the stat of a document that is no longer open", async () => {
    edit('a');
    await afterDelay();
    open = { id: 2, text: 'another' };
    started[0]!.finish();
    await settle();
    expect(stats).toEqual([]);
  });
});

describe('Keep mine', () => {
  beforeEach(async () => {
    edit('mine');
    await afterDelay();
    started[0]!.fail(folderError('changed'));
    await settle();
  });

  it('overwrites the file and ends the conflict', async () => {
    const done = saver.overwrite(writeNow());
    expect(started[1]).toMatchObject({ text: 'mine', mode: 'overwrite' });
    expect(saver.conflict.value).toBe(true);
    started[1]!.finish();
    await done;
    expect(saver.conflict.value).toBe(false);
    expect(saver.unsaved.value).toBe(false);
    expect(saver.isWaiting()).toBe(false);
    expect(stats).toHaveLength(1);
  });

  it('saves a change made while the file was written', async () => {
    const done = saver.overwrite(writeNow());
    open = { id: 1, text: 'mine, again' };
    started[1]!.finish();
    await done;
    expect(saver.unsaved.value).toBe(true);
    await afterDelay();
    expect(started[2]).toMatchObject({ text: 'mine, again', mode: 'check' });
  });

  it('says so when the write fails, and keeps the conflict', async () => {
    const done = saver.overwrite(writeNow());
    started[1]!.fail(folderError('permission'));
    await done;
    expect(saver.error.value?.kind).toBe('permission');
    expect(saver.conflict.value).toBe(true);
  });

  it.each(['finish', 'fail'] as const)(
    'changes nothing if another document was opened meanwhile (%s)',
    async (end) => {
      const done = saver.overwrite(writeNow());
      open = { id: 2, text: 'another' };
      saver.reset();
      saver.unsaved.value = true;
      started[1]![end](folderError('io'));
      await done;
      expect(stats).toEqual([]);
      expect(saver.unsaved.value).toBe(true);
      expect(saver.error.value).toBeNull();
      expect(saver.isWaiting()).toBe(false);
    },
  );
});

describe('leaving', () => {
  it('saves a waiting change on pagehide, once', async () => {
    window.dispatchEvent(new Event('pagehide'));
    expect(started).toHaveLength(0);
    edit('a');
    window.dispatchEvent(new Event('pagehide'));
    expect(started).toHaveLength(1);
    started[0]!.finish();
    await afterDelay();
    expect(started).toHaveLength(1);
  });

  it('stops with its store', async () => {
    edit('a');
    scope.stop();
    expect(saver.isWaiting()).toBe(false);
    saver.schedule();
    window.dispatchEvent(new Event('pagehide'));
    expect(started).toHaveLength(0);
    saver.cancelWait();
  });
});
