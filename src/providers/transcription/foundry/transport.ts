// The upload to Azure Speech, over the shared XHR code. Injectable for tests.
import { sendXhr, XhrFailure, type XhrOptions } from '../xhr';
import { speechAborted } from './errors';

export interface SpeechReply {
  /** 0 when there was no reply, which is also how a refused preflight looks. */
  status: number;
  bodyText: string;
  /** `apim-request-id`, which Microsoft's support asks for. */
  requestId: string | null;
}

export type SpeechPost = (
  url: string,
  body: FormData,
  headers: Record<string, string>,
  opts: XhrOptions & { signal: AbortSignal },
) => Promise<SpeechReply>;

/** Resolves for any outcome but a cancel, which rejects as `aborted`. */
export const postSpeech: SpeechPost = async (url, body, headers, opts) => {
  try {
    const { status, bodyText, header } = await sendXhr('POST', url, body, headers, opts);
    return { status, bodyText, requestId: header('apim-request-id') };
  } catch (err) {
    if (!(err instanceof XhrFailure)) throw err;
    if (err.reason === 'aborted') throw speechAborted();
    return { status: 0, bodyText: '', requestId: null };
  }
};
