import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalLlmEvent } from './bridge';

// The bridge talks to Rust only through ipc.ts: faked here.
const invoke = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>();
let channelListener: ((message: unknown) => void) | null = null;
vi.mock('../../../desktop/ipc', () => ({
  invokeCommand: (command: string, args?: Record<string, unknown>) => invoke(command, args),
  openChannel: (listener: (message: unknown) => void) => {
    channelListener = listener;
    return { id: 7 };
  },
}));

const { createTauriLlmBridge, LocalLlmError, toLocalLlmError } = await import('./bridge');
const { SpeechPackError } = await import('../../transcription/local/bridge');

const PACK = {
  id: 'google-gemma-4-26b-a4b-it-q4_0-1',
  version: '1.0.0',
  downloadBytes: 14_439_363_584,
};
const RESULT = {
  stop: 'end',
  usage: { promptTokens: 10, cachedTokens: 4, outputTokens: 2 },
  timings: {
    card: { name: 'NVIDIA GeForce RTX 2070 SUPER', nth: 0 },
    placement: 'experts-on-processor',
    loadSec: 1.5,
    loadedNow: true,
    promptSec: 1,
    outputSec: 2,
    promptPerSec: 6,
    outputPerSec: 1,
  },
};
const REQUEST = {
  segments: [{ text: '<bos>', special: true }, { text: 'Hello <|turn>' }],
  grammar: 'root ::= "x"',
  maxTokens: 64,
};

beforeEach(() => {
  invoke.mockReset();
  channelListener = null;
});

const generate = (
  signal = new AbortController().signal,
  onEvent: (e: LocalLlmEvent) => void = () => {},
) => createTauriLlmBridge().generate(REQUEST, { device: null, signal, onEvent });

describe('the Gemma bridge', () => {
  it('reads each status', async () => {
    for (const reply of [
      { state: 'ready', pack: PACK },
      { state: 'missing', pack: PACK },
      { state: 'unusable', pack: PACK, reason: 'cpu' },
      { state: 'downloading', pack: PACK, receivedBytes: 5, totalBytes: 9 },
    ]) {
      invoke.mockResolvedValueOnce(reply);
      await expect(createTauriLlmBridge().status()).resolves.toEqual(reply);
    }
    expect(invoke).toHaveBeenCalledWith('llm_status', undefined);
    invoke.mockResolvedValueOnce({ state: 'unusable', pack: PACK, reason: 'later' });
    await expect(createTauriLlmBridge().status()).rejects.toMatchObject({ kind: 'engine' });
  });

  it('sends the request as Rust reads it, and only those fields', async () => {
    invoke.mockResolvedValueOnce(RESULT);
    const bridge = createTauriLlmBridge();
    await bridge.generate(
      { ...REQUEST, lazyGrammar: { grammar: 'root ::= x', triggers: ['<|tool_call>'] } },
      {
        device: { name: 'Intel UHD 770', nth: 1 },
        signal: new AbortController().signal,
        onEvent: () => {},
      },
    );
    const [command, args] = invoke.mock.calls[0] ?? [];
    expect(command).toBe('llm_generate');
    expect(args).toEqual({
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
      device: { name: 'Intel UHD 770', nth: 1 },
      request: {
        segments: [{ text: '<bos>', special: true }, { text: 'Hello <|turn>' }],
        grammar: 'root ::= "x"',
        lazyGrammar: { grammar: 'root ::= x', triggers: ['<|tool_call>'] },
        maxTokens: 64,
      },
      onEvent: { id: 7 },
    });
  });

  it('names no card when none is saved, and keeps the last timings', async () => {
    invoke.mockResolvedValueOnce(RESULT);
    const bridge = createTauriLlmBridge();
    expect(bridge.lastTimings()).toBeNull();
    expect(bridge.lastRun()).toBeNull();
    await expect(
      bridge.generate(REQUEST, {
        device: null,
        signal: new AbortController().signal,
        onEvent: () => {},
      }),
    ).resolves.toEqual(RESULT);
    expect(invoke.mock.calls[0]?.[1]?.device).toBeNull();
    expect(bridge.lastTimings()).toEqual(RESULT.timings);
    expect(bridge.lastRun()).toEqual({ usage: RESULT.usage, timings: RESULT.timings });
  });

  it('passes on the events it can read, and drops the rest', async () => {
    const events: LocalLlmEvent[] = [];
    invoke.mockImplementationOnce(() => {
      channelListener?.({ event: 'waiting' });
      channelListener?.({ event: 'loading' });
      channelListener?.({ event: 'prompt', done: 1, total: 2 });
      channelListener?.({ event: 'token', text: '<|tool_call>', special: true });
      channelListener?.({ event: 'token', text: 'x' }); // no special: dropped
      channelListener?.({ event: 'later' });
      return Promise.resolve(RESULT);
    });
    await generate(undefined, (e) => events.push(e));
    expect(events).toEqual([
      { event: 'waiting' },
      { event: 'loading' },
      { event: 'prompt', done: 1, total: 2 },
      { event: 'token', text: '<|tool_call>', special: true },
    ]);
  });

  it('reads an unreadable result as an engine failure', async () => {
    invoke.mockResolvedValueOnce({ stop: 'end' });
    await expect(generate()).rejects.toMatchObject({
      kind: 'engine',
      detail: 'Gemma sent an unreadable result',
    });
  });

  it('reads what Rust rejected with', async () => {
    invoke.mockRejectedValueOnce({ kind: 'not-ready', detail: 'Gemma is not downloaded' });
    const err = await generate().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LocalLlmError);
    expect(err).toMatchObject({ kind: 'not-ready', detail: 'Gemma is not downloaded' });
    expect(toLocalLlmError('boom')).toMatchObject({ kind: 'engine', detail: 'boom' });
  });

  it('cancels by the request’s id, and not before it starts', async () => {
    const ctrl = new AbortController();
    invoke.mockImplementation((command) =>
      command === 'llm_generate'
        ? (ctrl.abort(), Promise.reject({ kind: 'cancelled', detail: 'cancelled' }))
        : Promise.resolve(undefined),
    );
    await expect(generate(ctrl.signal)).rejects.toMatchObject({ kind: 'cancelled' });
    const requestId = invoke.mock.calls[0]?.[1]?.requestId;
    expect(invoke).toHaveBeenCalledWith('llm_cancel', { requestId });

    invoke.mockClear();
    await expect(generate(ctrl.signal)).rejects.toMatchObject({ kind: 'cancelled' });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('downloads with progress, cancels by the download’s id, and removes', async () => {
    const progress: [number, number, number | undefined][] = [];
    const ctrl = new AbortController();
    invoke.mockImplementation((command) => {
      if (command === 'llm_download') {
        channelListener?.({ receivedBytes: 4, totalBytes: 10 });
        channelListener?.({ receivedBytes: 10, totalBytes: 10, checkedBytes: 3 });
        channelListener?.({ receivedBytes: 'lots' });
        ctrl.abort();
        return Promise.reject({ kind: 'cancelled', detail: 'stopped' });
      }
      return Promise.resolve(undefined);
    });
    const err = await createTauriLlmBridge()
      .download({ signal: ctrl.signal, onProgress: (r, t, c) => progress.push([r, t, c]) })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SpeechPackError);
    expect(progress).toEqual([
      [4, 10, undefined],
      [10, 10, 3],
    ]);
    const downloadId = invoke.mock.calls[0]?.[1]?.downloadId;
    expect(invoke).toHaveBeenCalledWith('llm_download_cancel', { downloadId });

    invoke.mockReset();
    invoke.mockRejectedValueOnce({ kind: 'in-use', detail: 'a request is running' });
    await expect(createTauriLlmBridge().removeModel()).rejects.toMatchObject({ kind: 'in-use' });
    expect(invoke).toHaveBeenCalledWith('llm_remove_model', undefined);
  });
});
