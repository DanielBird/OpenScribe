import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderError, technicalDetails } from '../../errors';
import { send, wait, type SendRequest, type Wait } from './send';
import type { SpeechPost, SpeechReply } from './transport';

const KEY = 'test-key-SENTINEL';
const reply = (status: number, bodyText = ''): SpeechReply => ({
  status,
  bodyText,
  requestId: 'r',
});

/** Answers with `replies` in turn. Each request uploads something first, unless it gets no reply. */
function setUp(replies: (SpeechReply | Error)[], overrides: Partial<SendRequest> = {}) {
  const queue = [...replies];
  const post = vi.fn<SpeechPost>(async (_url, _body, _headers, opts) => {
    const next = queue.shift()!;
    if (next instanceof Error) throw next;
    if (next.status !== 0) {
      opts.onUploadProgress?.(10, 10);
      opts.onUploadDone?.();
    }
    return next;
  });
  const pause = vi.fn<Wait>(async () => {});
  const onUpload = vi.fn();
  const request: SendRequest = {
    connection: { resource: 'contoso', auth: { kind: 'key', key: KEY } },
    form: new FormData(),
    signal: new AbortController().signal,
    onUpload,
    onUploaded: vi.fn(),
    reached: false,
    ...overrides,
  };
  return { post, pause, request, run: () => send(request, post, pause) };
}

describe('send', () => {
  it('posts to the resource’s speech address, signed in with the key', async () => {
    const { post, request, run } = setUp([reply(200, '{}')]);
    expect(await run()).toEqual({ ok: true, bodyText: '{}' });
    expect(post).toHaveBeenCalledExactlyOnceWith(
      'https://contoso.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15',
      request.form,
      { 'Ocp-Apim-Subscription-Key': KEY },
      expect.objectContaining({ signal: request.signal }),
    );
  });

  it.each([408, 429, 500, 502, 503, 504])(
    'sends again after a %s, with longer waits',
    async (status) => {
      const { post, pause, run } = setUp([reply(status), reply(status), reply(200, 'ok')]);
      expect(await run()).toEqual({ ok: true, bodyText: 'ok' });
      expect(post).toHaveBeenCalledTimes(3);
      expect(pause.mock.calls.map(([ms]) => ms)).toEqual([5000, 30_000]);
    },
  );

  it('gives up after the third time, with the last failure', async () => {
    const { post, run } = setUp([reply(503), reply(500), reply(503, 'still busy')]);
    expect(await run()).toEqual({
      ok: false,
      failure: { status: 503, requestId: 'r', message: 'still busy' },
      secret: KEY,
    });
    expect(post).toHaveBeenCalledTimes(3);
  });

  it.each([
    [400, ''],
    [401, ''],
    [403, ''],
    [404, ''],
    [413, ''],
    [429, 'The daily audio limit was reached.'],
  ])('doesn’t send again after a %s %s', async (status, body) => {
    const { post, pause, run } = setUp([reply(status, body)]);
    expect(await run()).toMatchObject({ ok: false, failure: { status } });
    expect([post.mock.calls.length, pause.mock.calls.length]).toEqual([1, 0]);
  });

  it('reports at once that nothing answers at the endpoint', async () => {
    const { post, run } = setUp([reply(0)]);
    expect(await run()).toMatchObject({ ok: false, failure: { status: 0 } });
    expect(post).toHaveBeenCalledOnce();
  });

  it('sends again when a connection that worked is lost', async () => {
    expect(await setUp([reply(0), reply(200)], { reached: true }).run()).toMatchObject({
      ok: true,
    });
    expect(await setUp([reply(503), reply(0), reply(200)]).run()).toMatchObject({ ok: true });

    const dropped = setUp([]);
    dropped.post.mockImplementationOnce(async (_url, _body, _headers, opts) => {
      opts.onUploadProgress?.(5, 10);
      return reply(0);
    });
    dropped.post.mockResolvedValueOnce(reply(200));
    expect(await dropped.run()).toMatchObject({ ok: true });
  });

  it('removes a key that the browser quotes when it refuses the header', async () => {
    const { run } = setUp([new TypeError(`'${KEY}' is not a valid HTTP header field value`)]);
    const error = await run().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ProviderError);
    expect(technicalDetails(error)).toContain('not a valid HTTP header');
    expect(technicalDetails(error)).not.toContain(KEY);
  });

  it('ends with a cancel, during a request or a wait', async () => {
    const controller = new AbortController();
    const during = setUp([reply(503)], { signal: controller.signal });
    during.pause.mockImplementation((ms, signal) => {
      controller.abort();
      return wait(ms, signal);
    });
    await expect(during.run()).rejects.toMatchObject({ kind: 'aborted' });
    expect(during.post).toHaveBeenCalledOnce();

    const late = setUp([reply(200)], { signal: AbortSignal.abort() });
    await expect(late.run()).rejects.toMatchObject({ kind: 'aborted' });
  });
});

describe('wait', () => {
  afterEach(() => vi.useRealTimers());

  it('waits that long, and no longer once it is cancelled', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const done = vi.fn();
    void wait(5000, controller.signal).then(done);
    await vi.advanceTimersByTimeAsync(4999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledOnce();

    const cancelled = wait(5000, controller.signal);
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ kind: 'aborted' });
    expect(vi.getTimerCount()).toBe(0);
  });
});
