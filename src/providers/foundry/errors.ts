// What the speech API and Claude in Foundry have in common when a request fails (Phase 42, decision 13). Each half
// checks its own cases first (a missing deployment, the daily audio hours, a refused recording), then comes here.
import { ProviderError, redactSecret, withoutSecret, type ProviderErrorKind } from '../errors';

const MAX_DETAIL_CHARS = 300;

export const FOUNDRY_MESSAGES = {
  auth: "Microsoft Foundry doesn't accept this key. Check it in Settings.",
  forbidden:
    'Your Foundry resource refused the request. It may accept only some networks: ask whoever manages it.',
  resourceNotFound:
    "Microsoft Foundry couldn't find this resource. Check the endpoint in Settings.",
  rateLimit:
    "Microsoft Foundry is busy or your resource's limit was reached. Try again in a minute.",
  server: 'Microsoft Foundry had a problem. Try again.',
  network: "Couldn't reach your Foundry resource. Check the endpoint and your connection.",
  /** Verify only: a transcription may take many minutes. */
  noAnswer:
    "Microsoft Foundry didn't answer in time. Check the endpoint and your connection, then try again.",
  unexpected: 'Something went wrong while talking to Microsoft Foundry. Try again.',
} as const;

export interface FoundryErrorBody {
  /** The most specific code, e.g. "AudioLengthLimitExceeded" or "diarization_unavailable". */
  code?: string;
  message?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A code or message as text; a code can be a number. `undefined` for anything empty or of another type. */
function textOf(value: unknown): string | undefined {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    const json: unknown = JSON.parse(text);
    return isRecord(json) ? json : null;
  } catch {
    return null;
  }
}

/** The error in `json`, with or without an `error` around it. Each nested `innerError` is more specific. */
function errorIn(json: Record<string, unknown>): FoundryErrorBody {
  const result: FoundryErrorBody = {};
  let level: unknown = isRecord(json.error) ? json.error : json;
  while (isRecord(level)) {
    const code = textOf(level.code);
    const message = textOf(level.message);
    if (code !== undefined) result.code = code;
    if (message !== undefined) result.message = message;
    level = level.innerError;
  }
  return result;
}

/**
 * Reads prose that may have an error's JSON in it. The JSON becomes its own message and the words around it stay, since
 * they can say what the JSON doesn't. JSON that isn't an error, such as a quoted part of the request, is only text.
 */
function readProse(text: string): FoundryErrorBody {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}') + 1;
  const json = start === -1 ? null : parseObject(text.slice(start, end));
  if (!json) return { message: text };
  const { code, message } = errorIn(json);
  if (!isRecord(json.error) && (code === undefined || message === undefined)) {
    return { message: text };
  }
  const inner = message === undefined ? {} : readProse(message);
  const result: FoundryErrorBody = {
    message:
      inner.message === undefined ? text : text.slice(0, start) + inner.message + text.slice(end),
  };
  const specific = inner.code ?? code;
  if (specific !== undefined) result.code = specific;
  return result;
}

/**
 * The code and message of an error body (docs/reference/foundry.md, "Errors"). Azure sends JSON, sometimes with more
 * specific errors nested in it. An error passed on from MAI is prose around JSON, as the body or as Azure's message.
 * Other plain text is the message. A web page, broken JSON or an empty body yields nothing.
 */
export function parseFoundryError(bodyText: string): FoundryErrorBody {
  const text = bodyText.trim();
  const json = parseObject(text);
  if (!json) return text === '' || /^[<[{]/.test(text) ? {} : readProse(text);
  const error = errorIn(json);
  // What the message passes on is more specific than the code beside it.
  return error.message === undefined ? error : { ...error, ...readProse(error.message) };
}

export interface FoundryFailure extends FoundryErrorBody {
  /** The HTTP status, or 0 when there was no reply (also how a refused preflight looks). */
  status: number;
  /** The reply's `apim-request-id`, which Microsoft's support asks for. */
  requestId?: string | null;
}

/** "<code>: <message> (request <id>)", for Technical details. */
function technicalDetail({
  code,
  message,
  requestId,
}: Omit<FoundryFailure, 'status'>): string | undefined {
  const summary = [code, message].filter(Boolean).join(': ');
  const short =
    summary.length > MAX_DETAIL_CHARS ? `${summary.slice(0, MAX_DETAIL_CHARS - 1)}…` : summary;
  const request = requestId ? `request ${requestId}` : '';
  if (short && request) return `${short} (${request})`;
  return short || request || undefined;
}

/**
 * An error in a half's own words, with the technical detail every Foundry error has. A stream that fails part-way has no
 * status.
 */
export function foundryErrorAs(
  kind: ProviderErrorKind,
  userMessage: string,
  failure: Partial<FoundryFailure>,
  secret: string,
): ProviderError {
  // The detail is shortened after the key is gone, so half a key can't be left at the cut.
  const message = failure.message && redactSecret(failure.message, secret);
  const detail = technicalDetail({ ...failure, message });
  return withoutSecret(
    new ProviderError(kind, userMessage, { status: failure.status, detail }),
    secret,
  );
}

/**
 * The error for a failure that means the same for both halves. `notFound` is the half's own message for a 404: a wrong
 * endpoint for speech, a wrong deployment name for Claude. `secret` is the key, which is removed from everything shown.
 */
export function foundryError(
  failure: FoundryFailure,
  { notFound, secret }: { notFound: string; secret: string },
): ProviderError {
  // The detail is shortened after the key is gone, so half a key can't be left at the cut.
  const message = failure.message && redactSecret(failure.message, secret);
  return withoutSecret(toError({ ...failure, message }, notFound), secret);
}

function toError(failure: FoundryFailure, notFound: string): ProviderError {
  const { status } = failure;
  const opts = { status, detail: technicalDetail(failure) };
  if (status === 0) return new ProviderError('network', FOUNDRY_MESSAGES.network, opts);
  if (status === 401) {
    return new ProviderError('auth', FOUNDRY_MESSAGES.auth, {
      ...opts,
      fixIn: 'settings',
      retryOnceFixed: true,
    });
  }
  // A 403 ends once the user is on a network the resource accepts.
  if (status === 403) {
    return new ProviderError('auth', FOUNDRY_MESSAGES.forbidden, { ...opts, retryOnceFixed: true });
  }
  if (status === 404) {
    return new ProviderError('validation', notFound, {
      ...opts,
      fixIn: 'settings',
      retryOnceFixed: true,
    });
  }
  if (status === 429) return new ProviderError('rate_limit', FOUNDRY_MESSAGES.rateLimit, opts);
  // 408 is what Microsoft sends when a long recording takes too long: not the user's connection.
  if (status === 408 || status >= 500) {
    return new ProviderError('server', FOUNDRY_MESSAGES.server, opts);
  }
  return new ProviderError('unknown', FOUNDRY_MESSAGES.unexpected, opts);
}
