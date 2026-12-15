import { beforeEach, describe, expect, it, vi } from 'vitest';

// The bridge talks to Rust only through these two modules: both are faked here.
const invoke = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>();
let channelListener: ((message: unknown) => void) | null = null;
vi.mock('../../../desktop/ipc', () => ({
  invokeCommand: (command: string, args?: Record<string, unknown>) => invoke(command, args),
  openChannel: (listener: (message: unknown) => void) => {
    channelListener = listener;
    return { id: 1 };
  },
}));
const token = vi.fn<(file: File) => string | null>();
vi.mock('../../../desktop/recordings', () => ({ tokenOf: (file: File) => token(file) }));

const { createTauriFoundryBridge } = await import('./bridge');

const MIB = 1024 * 1024;
const PREPARED = { job: 'job-1', bytes: 40 * MIB, sampleRate: 16_000, dataStart: 44 };
const FILE = new File(['x'], 'a.m4a');

type Answer = (args: Record<string, unknown>) => unknown;
/** What each command answers; a thrown value is what Rust rejects with. */
let answers: Record<string, Answer>;
const called = (command: string) =>
  invoke.mock.calls.filter(([name]) => name === command).map(([, args]) => args ?? {});

const prepare = (
  signal: AbortSignal = new AbortController().signal,
  onProgress: (p: { doneSec: number; totalSec: number | null }) => void = () => {},
) => createTauriFoundryBridge().prepare(FILE, { signal, onProgress });

beforeEach(() => {
  channelListener = null;
  token.mockReset().mockReturnValue('0'.repeat(32));
  answers = {
    foundry_prepare: () => PREPARED,
    foundry_read: ({ length }) => new ArrayBuffer(length as number),
    foundry_cancel: () => null,
    foundry_release: () => null,
  };
  invoke.mockReset().mockImplementation(async (command, args = {}) => answers[command]!(args));
});

describe('prepare', () => {
  it('names the recording by its token, and gives the copy’s shape without its job', async () => {
    const audio = await prepare();
    expect(audio).toMatchObject({ bytes: 40 * MIB, sampleRate: 16_000, dataStart: 44 });
    expect(audio).not.toHaveProperty('job');
    const [args] = called('foundry_prepare');
    expect(args).toMatchObject({
      token: '0'.repeat(32),
      runId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(called('foundry_cancel')).toEqual([]);
  });

  it('reports progress, and ignores what it can’t read', async () => {
    const progress = vi.fn();
    answers.foundry_prepare = () => {
      channelListener!({ phase: 'converting', doneSec: 0, totalSec: null });
      channelListener!({ phase: 'converting', doneSec: 'x' });
      channelListener!({ phase: 'converting', doneSec: 30, totalSec: 60 });
      return PREPARED;
    };
    await prepare(undefined, progress);
    expect(progress.mock.calls).toEqual([
      [{ doneSec: 0, totalSec: null }],
      [{ doneSec: 30, totalSec: 60 }],
    ]);
  });

  it('refuses a file the app didn’t choose', async () => {
    token.mockReturnValue(null);
    await expect(prepare()).rejects.toMatchObject({ kind: 'recording' });
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([
    [{ kind: 'ogg-opus', detail: 'd' }, 'ogg-opus', 'd'],
    [{ kind: 'disk', detail: 'd' }, 'disk', 'd'],
    [{ kind: 'cpu', detail: 'd' }, 'engine', 'cpu: d'],
    [new Error('no such command'), 'engine', 'no such command'],
    [42, 'engine', 'an unreadable reply'],
  ])('passes on why it failed: %o', async (thrown, kind, detail) => {
    answers.foundry_prepare = () => {
      throw thrown;
    };
    await expect(prepare()).rejects.toMatchObject({ name: 'FoundryAudioError', kind, detail });
  });

  it('refuses a result it can’t read', async () => {
    answers.foundry_prepare = () => ({ ...PREPARED, sampleRate: 0 });
    await expect(prepare()).rejects.toMatchObject({ kind: 'engine' });
  });
});

describe('a cancel', () => {
  it('before the start calls nothing', async () => {
    await expect(prepare(AbortSignal.abort())).rejects.toMatchObject({ kind: 'cancelled' });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('during the conversion names the run', async () => {
    const controller = new AbortController();
    answers.foundry_prepare = () => {
      controller.abort();
      throw { kind: 'cancelled', detail: 'cancelled' };
    };
    await expect(prepare(controller.signal)).rejects.toMatchObject({ kind: 'cancelled' });
    expect(called('foundry_cancel')).toEqual([{ runId: called('foundry_prepare')[0]!.runId }]);
  });

  it('as the conversion ends deletes the copy', async () => {
    const controller = new AbortController();
    answers.foundry_prepare = () => {
      controller.abort();
      return PREPARED;
    };
    await expect(prepare(controller.signal)).rejects.toMatchObject({ kind: 'cancelled' });
    expect(called('foundry_release')).toEqual([{ job: 'job-1' }]);
  });

  it('after the conversion isn’t sent', async () => {
    const controller = new AbortController();
    await prepare(controller.signal);
    controller.abort();
    expect(called('foundry_cancel')).toEqual([]);
  });
});

describe('the copy', () => {
  it('is read in pieces of at most 16 MiB, in order', async () => {
    const blob = await (await prepare()).read(100, 33 * MIB);
    expect(blob.size).toBe(33 * MIB);
    expect(called('foundry_read')).toEqual([
      { job: 'job-1', start: 100, length: 16 * MIB },
      { job: 'job-1', start: 100 + 16 * MIB, length: 16 * MIB },
      { job: 'job-1', start: 100 + 32 * MIB, length: MIB },
    ]);
    expect((await (await prepare()).read(0, 0)).size).toBe(0);
  });

  it.each([
    ['too short', () => new ArrayBuffer(3)],
    ['not bytes', () => [1, 2, 3, 4]],
  ])('fails when a piece is %s', async (_name, piece) => {
    answers.foundry_read = piece;
    const audio = await prepare();
    await expect(audio.read(0, 4)).rejects.toMatchObject({ kind: 'engine' });
  });

  it('passes on why a read failed', async () => {
    answers.foundry_read = () => {
      throw { kind: 'recording', detail: 'gone' };
    };
    const audio = await prepare();
    await expect(audio.read(0, 4)).rejects.toMatchObject({ kind: 'recording', detail: 'gone' });
  });

  it('is released by its job, and a release that fails is no error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const audio = await prepare();
    await audio.release();
    expect(called('foundry_release')).toEqual([{ job: 'job-1' }]);
    expect(warn).not.toHaveBeenCalled();
    answers.foundry_release = () => {
      throw { kind: 'engine', detail: 'd' };
    };
    await expect(audio.release()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
