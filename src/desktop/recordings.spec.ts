import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostMessage } from './ipc';
import {
  chooseRecordings,
  onDroppedRecordings,
  RecordingError,
  tokenOf,
  type DroppedRecordings,
} from './recordings';

// What Rust does, faked: the command's reply, and the messages WebView2 delivers (src-tauri/src/shared/recording.rs).
const ipc = vi.hoisted(() => ({
  invokeCommand: vi.fn<(command: string, args: { multiple: boolean }) => Promise<unknown>>(),
  listener: null as ((message: HostMessage) => void) | null,
}));
vi.mock('./ipc', () => ({
  invokeCommand: ipc.invokeCommand,
  onHostMessage: (listener: (message: HostMessage) => void) => {
    ipc.listener = listener;
    return () => {};
  },
}));

// The module remembers tokens between tests, so each test uses its own.
let next = 0;
const newToken = () => (++next).toString(16).padStart(32, '0');
const handle = (file: File) => ({ kind: 'file', getFile: () => Promise.resolve(file) });
const refusingHandle = () => ({
  kind: 'file',
  getFile: () => Promise.reject(new DOMException('gone', 'NotFoundError')),
});
const post = (data: unknown, objects: unknown[] = []) => ipc.listener!({ data, objects });
const chosen = (...tokens: string[]) => ({ kind: 'describe.recording', tokens, via: 'dialog' });
const dropped = (...tokens: string[]) => ({
  kind: 'describe.recording',
  tokens,
  via: 'drop',
  x: 5,
  y: 6,
});

/** Chooses with the command replying `tokens`, and waits until the page is waiting for the files. */
async function choosing(...tokens: string[]): Promise<{ promise: Promise<File[]> }> {
  ipc.invokeCommand.mockResolvedValueOnce(tokens);
  const promise = chooseRecordings(tokens.length > 1);
  await vi.waitFor(() => expect(ipc.invokeCommand).toHaveBeenCalled());
  await Promise.resolve();
  return { promise }; // wrapped: an async function would wait for a returned promise
}

afterEach(() => {
  ipc.invokeCommand.mockReset();
  vi.useRealTimers();
});

describe('chooseRecordings', () => {
  it('resolves with the file handed over, and remembers its token', async () => {
    const token = newToken();
    const { promise } = await choosing(token);
    const file = new File(['x'], 'a.wav');
    post(chosen(token), [handle(file)]);
    expect(await promise).toEqual([file]);
    expect(tokenOf(file)).toBe(token);
  });

  it('takes a file that arrived before the command returned', async () => {
    const token = newToken();
    const file = new File(['x'], 'a.wav');
    let reply: (value: unknown) => void = () => {};
    ipc.invokeCommand.mockReturnValueOnce(new Promise((resolve) => (reply = resolve)));
    const promise = chooseRecordings(false);
    post(chosen(token), [handle(file)]);
    await vi.waitFor(() => expect(tokenOf(file)).toBe(token));
    reply([token]);
    expect(await promise).toEqual([file]);
  });

  it('is empty when the user cancels', async () => {
    ipc.invokeCommand.mockResolvedValueOnce([]);
    expect(await chooseRecordings(true)).toEqual([]);
  });

  it('asks Rust for one file or for several', async () => {
    ipc.invokeCommand.mockResolvedValue([]);
    await chooseRecordings(false);
    await chooseRecordings(true);
    expect(ipc.invokeCommand.mock.calls).toEqual([
      ['stt_choose_recording', { multiple: false }],
      ['stt_choose_recording', { multiple: true }],
    ]);
  });

  it('keeps several files in the order of the message, each with its own token', async () => {
    const tokens = [newToken(), newToken(), newToken()];
    const files = ['c.wav', 'a.wav', 'b.wav'].map((name) => new File(['x'], name));
    const { promise } = await choosing(...tokens);
    // The first file is the last to open.
    let open: (file: File) => void = () => {};
    const slow = { kind: 'file', getFile: () => new Promise<File>((resolve) => (open = resolve)) };
    post(chosen(...tokens), [slow, handle(files[1]!), handle(files[2]!)]);
    await Promise.resolve();
    open(files[0]!);
    expect(await promise).toEqual(files);
    expect(files.map(tokenOf)).toEqual(tokens);
  });

  it('gives none of several files when one fails, and says which', async () => {
    const tokens = [newToken(), newToken(), newToken()];
    const first = new File(['x'], 'a.wav');
    const { promise } = await choosing(...tokens);
    post(chosen(...tokens), [handle(first), refusingHandle(), handle(new File(['z'], 'c.wav'))]);
    await expect(promise).rejects.toMatchObject({
      reason: 'recordings',
      detail: "couldn't open file 2 of 3 handed over: NotFoundError: gone",
    });
    expect(tokenOf(first)).toBeNull();
  });

  it.each([
    ['fewer', 1],
    ['more', 3],
  ])('rejects at once when %s files come than tokens', async (_, count) => {
    const tokens = [newToken(), newToken()];
    const { promise } = await choosing(...tokens);
    const objects = Array.from({ length: count }, () => handle(new File(['x'], 'a.wav')));
    post(chosen(...tokens), objects);
    await expect(promise).rejects.toMatchObject({
      reason: 'recordings',
      detail: 'files came without their handles',
    });
  });

  it('keeps two choices that overlap apart', async () => {
    const [one, two, three] = [newToken(), newToken(), newToken()];
    const [a, b, c] = ['a.wav', 'b.wav', 'c.wav'].map((name) => new File(['x'], name));
    const { promise: first } = await choosing(one, two);
    const { promise: second } = await choosing(three);
    post(chosen(three), [handle(c!)]);
    post(chosen(one, two), [handle(a!), handle(b!)]);
    expect(await second).toEqual([c]);
    expect(await first).toEqual([a, b]);
  });

  it('says when there were too many files', async () => {
    ipc.invokeCommand.mockRejectedValueOnce({ kind: 'too-many', detail: '21 files' });
    await expect(chooseRecordings(true)).rejects.toMatchObject({
      reason: 'too-many',
      detail: '21 files',
    });
  });

  it("rejects with Rust's detail when the dialog or the handover failed", async () => {
    ipc.invokeCommand.mockRejectedValueOnce({
      kind: 'recording',
      detail: "couldn't hand the file to the page: No such interface supported (0x80004002)",
    });
    const error = await chooseRecordings(false).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RecordingError);
    expect((error as RecordingError).detail).toBe(
      "couldn't hand the file to the page: No such interface supported (0x80004002)",
    );
  });

  it('rejects when the file comes without its handle', async () => {
    const token = newToken();
    const { promise } = await choosing(token);
    post(chosen(token));
    await expect(promise).rejects.toMatchObject({ detail: 'the file came without its handle' });
  });

  it('rejects when getFile() fails', async () => {
    const token = newToken();
    const { promise } = await choosing(token);
    post(chosen(token), [refusingHandle()]);
    await expect(promise).rejects.toMatchObject({
      detail: "couldn't open the file handed over: NotFoundError: gone",
    });
  });

  it('gives up when the file never arrives, and lets one that comes late go quietly', async () => {
    vi.useFakeTimers();
    const logged = vi.spyOn(console, 'error');
    const token = newToken();
    const { promise } = await choosing(token);
    const settled = promise.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await settled).toMatchObject({ detail: 'the file never reached the page' });

    post(chosen(token), [handle(new File(['x'], 'late.wav'))]);
    await vi.advanceTimersByTimeAsync(0);
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
    const again = newToken();
    const { promise: next } = await choosing(again);
    const file = new File(['y'], 'b.wav');
    post(chosen(again), [handle(file)]);
    expect(await next).toEqual([file]);
  });

  it('rejects on a reply that is not a list of tokens', async () => {
    ipc.invokeCommand.mockResolvedValueOnce(['../../etc/passwd']);
    await expect(chooseRecordings(false)).rejects.toBeInstanceOf(RecordingError);
  });
});

describe('dropped recordings', () => {
  function listen(): DroppedRecordings[] {
    const drops: DroppedRecordings[] = [];
    stop = onDroppedRecordings((drop) => drops.push(drop));
    return drops;
  }
  let stop: () => void = () => {};
  afterEach(() => stop());

  it('hears the files of a drop together, with where they landed', async () => {
    const drops = listen();
    const tokens = [newToken(), newToken()];
    const files = [new File(['x'], 'c.wav'), new File(['y'], 'b.wav')];
    post(dropped(...tokens), files.map(handle));
    await vi.waitFor(() => expect(drops).toEqual([{ files, x: 5, y: 6 }]));
    expect(files.map(tokenOf)).toEqual(tokens);
  });

  it("hears why when Rust couldn't hand a dropped file over", async () => {
    const drops = listen();
    post({
      kind: 'describe.drop-failed',
      x: 1,
      y: 2,
      reason: 'recordings',
      detail: 'refused',
    });
    await vi.waitFor(() => expect(drops).toHaveLength(1));
    expect(drops[0]).toMatchObject({
      x: 1,
      y: 2,
      error: { detail: 'refused', reason: 'recordings' },
    });
    expect((drops[0] as { error: unknown }).error).toBeInstanceOf(RecordingError);
  });

  it('hears why when getFile() fails on a dropped file', async () => {
    const drops = listen();
    post(dropped(newToken()), [refusingHandle()]);
    await vi.waitFor(() => expect(drops).toHaveLength(1));
    expect(drops[0]).toMatchObject({
      x: 5,
      y: 6,
      error: { detail: "couldn't open the file handed over: NotFoundError: gone" },
    });
  });
});
