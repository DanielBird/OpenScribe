// Sending one file to MAI-Transcribe, and again after a wait when that can help (Phase 42, decision 15).
import { ProviderError } from '../../errors';
import { speechSignIn } from '../../foundry/auth';
import { foundryErrorAs, parseFoundryError, type FoundryFailure } from '../../foundry/errors';
import { speechUrl } from '../../foundry/resource';
import type { FoundryConnection } from '../../foundry/types';
import { FOUNDRY_SPEECH_MESSAGES, isTemporary, speechAborted } from './errors';
import type { SpeechPost } from './transport';

/** The waits before a file is sent again. The page can't read `Retry-After`: CORS doesn't expose it. */
const SEND_AGAIN_AFTER_MS = [5_000, 30_000];

/** Waits, or rejects as `aborted` when `signal` aborts. */
export type Wait = (ms: number, signal: AbortSignal) => Promise<void>;

export const wait: Wait = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(speechAborted());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(speechAborted());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });

export type SendOutcome =
  | { ok: true; bodyText: string }
  /** `secret` is what to remove from anything shown about the failure. */
  | { ok: false; failure: FoundryFailure; secret: string };

export interface SendRequest {
  connection: FoundryConnection;
  form: FormData;
  signal: AbortSignal;
  onUpload: (loaded: number, total: number) => void;
  onUploaded: () => void;
  /**
   * The resource has answered before in this run. Without that, a connection that fails before anything was uploaded is
   * probably a wrong endpoint, and sending again only delays saying so.
   */
  reached: boolean;
}

type OneRequest = Pick<SendRequest, 'connection' | 'form' | 'signal'> &
  Partial<Pick<SendRequest, 'onUpload' | 'onUploaded'>>;

/** Sends `form` once. Rejects only for a cancel or a request that couldn't be made. */
export async function sendOnce(
  { connection, form, signal, onUpload, onUploaded }: OneRequest,
  post: SpeechPost,
): Promise<SendOutcome> {
  const { headers, secret } = await speechSignIn(connection.auth);
  const reply = await post(speechUrl(connection.resource), form, headers, {
    signal,
    onUploadProgress: onUpload,
    onUploadDone: onUploaded,
  }).catch((err: unknown) => {
    if (err instanceof ProviderError) throw err;
    // The browser quotes a header it refuses, so the key has to be removed.
    const message = err instanceof Error ? err.message : undefined;
    throw foundryErrorAs('unknown', FOUNDRY_SPEECH_MESSAGES.unexpected, { message }, secret);
  });
  if (signal.aborted) throw speechAborted();
  const { status, bodyText, requestId } = reply;
  if (status >= 200 && status < 300) return { ok: true, bodyText };
  return { ok: false, failure: { status, requestId, ...parseFoundryError(bodyText) }, secret };
}

/** Sends `form`, and again after a wait when that can help. Rejects as `sendOnce` does. */
export async function send(
  { reached, ...request }: SendRequest,
  post: SpeechPost,
  pause: Wait,
): Promise<SendOutcome> {
  let connected = reached;
  const onUpload = (loaded: number, total: number) => {
    if (loaded > 0) connected = true;
    request.onUpload(loaded, total);
  };
  for (let attempt = 0; ; attempt++) {
    // Signs in for each attempt, since a token can run out between two of them (decision 12).
    const outcome = await sendOnce({ ...request, onUpload }, post);
    if (outcome.ok) return outcome;

    if (outcome.failure.status !== 0) connected = true;
    const delay = SEND_AGAIN_AFTER_MS[attempt];
    if (delay === undefined || !connected || !isTemporary(outcome.failure)) return outcome;
    await pause(delay, request.signal);
  }
}
