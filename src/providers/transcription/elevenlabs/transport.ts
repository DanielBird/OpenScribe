// ElevenLabs' requests, over the shared XHR code. Injectable for tests.
import { ProviderError } from '../../errors';
import { sendXhr, XhrFailure, type XhrOptions } from '../xhr';
import { ELEVENLABS_MESSAGES } from './errors';

export interface HttpResult {
  status: number;
  bodyText: string;
}

export interface Transport {
  post(
    url: string,
    body: FormData,
    headers: Record<string, string>,
    opts: {
      signal: AbortSignal;
      onUploadProgress?: (loaded: number, total: number) => void;
      onUploadDone?: () => void;
    },
  ): Promise<HttpResult>;
  get(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<HttpResult>;
}

/** Resolves for any HTTP status; status mapping happens in errors.ts. Rejects only on abort or network failure. */
async function send(
  method: 'GET' | 'POST',
  url: string,
  body: FormData | null,
  headers: Record<string, string>,
  opts: XhrOptions,
): Promise<HttpResult> {
  try {
    const { status, bodyText } = await sendXhr(method, url, body, headers, opts);
    return { status, bodyText };
  } catch (err) {
    if (err instanceof XhrFailure) {
      throw new ProviderError(err.reason, ELEVENLABS_MESSAGES[err.reason]);
    }
    throw err;
  }
}

export const xhrTransport: Transport = {
  post: (url, body, headers, opts) => send('POST', url, body, headers, opts),
  get: (url, headers, signal) => send('GET', url, null, headers, { signal }),
};
