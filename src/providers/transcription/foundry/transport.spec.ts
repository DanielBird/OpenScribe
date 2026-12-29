import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { postSpeech } from './transport';

/** A scriptable stand-in for XMLHttpRequest. */
class FakeXHR {
  static last: FakeXHR | null = null;
  sent: { method: string; url: string; headers: Record<string, string>; body: unknown } = {
    method: '',
    url: '',
    headers: {},
    body: undefined,
  };
  status = 0;
  responseText = '';
  replyHeaders: Record<string, string> = {};
  upload: { onprogress: ((e: ProgressEvent) => void) | null; onload: (() => void) | null } = {
    onprogress: null,
    onload: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;

  constructor() {
    FakeXHR.last = this;
  }
  open(method: string, url: string) {
    Object.assign(this.sent, { method, url });
  }
  setRequestHeader(name: string, value: string) {
    this.sent.headers[name] = value;
  }
  /** As browsers do: lowercase names, and only the headers CORS lets the page read. */
  getAllResponseHeaders() {
    return Object.entries(this.replyHeaders)
      .map(([name, value]) => `${name.toLowerCase()}: ${value}\r\n`)
      .join('');
  }
  send(body: unknown) {
    this.sent.body = body;
  }
  abort() {
    this.onabort?.();
  }
}

beforeEach(() => {
  FakeXHR.last = null;
  vi.stubGlobal('XMLHttpRequest', FakeXHR);
});
afterEach(() => vi.unstubAllGlobals());

const HEADERS = { 'Ocp-Apim-Subscription-Key': 'test-key' };
const post = (opts: Partial<Parameters<typeof postSpeech>[3]> = {}) =>
  postSpeech('https://x.example/t', new FormData(), HEADERS, {
    signal: new AbortController().signal,
    ...opts,
  });

describe('postSpeech', () => {
  it('posts the form and gives the reply with its request id', async () => {
    const onUploadProgress = vi.fn();
    const onUploadDone = vi.fn();
    const reply = post({ onUploadProgress, onUploadDone });
    const xhr = FakeXHR.last!;
    expect(xhr.sent).toMatchObject({
      method: 'POST',
      url: 'https://x.example/t',
      headers: HEADERS,
      body: expect.any(FormData),
    });
    xhr.upload.onprogress!({ loaded: 5, total: 10, lengthComputable: true } as ProgressEvent);
    xhr.upload.onload!();
    Object.assign(xhr, { status: 503, responseText: 'busy' });
    xhr.replyHeaders['apim-request-id'] = 'req-1';
    xhr.onload!();
    expect(await reply).toEqual({ status: 503, bodyText: 'busy', requestId: 'req-1' });
    expect(onUploadProgress).toHaveBeenCalledExactlyOnceWith(5, 10);
    expect(onUploadDone).toHaveBeenCalledOnce();
  });

  it('gives status 0 when there is no reply', async () => {
    const reply = post();
    FakeXHR.last!.onerror!();
    expect(await reply).toEqual({ status: 0, bodyText: '', requestId: null });
  });

  it('says that the upload was done when the connection ends after it', async () => {
    const onUploadDone = vi.fn();
    const reply = post({ onUploadDone });
    FakeXHR.last!.upload.onload!();
    FakeXHR.last!.onerror!();
    expect((await reply).status).toBe(0);
    expect(onUploadDone).toHaveBeenCalledOnce();
  });

  it('rejects as aborted when it is cancelled', async () => {
    const controller = new AbortController();
    const reply = post({ signal: controller.signal });
    controller.abort();
    await expect(reply).rejects.toMatchObject({ kind: 'aborted' });
    await expect(post({ signal: controller.signal })).rejects.toMatchObject({ kind: 'aborted' });
  });
});
