// What the SDK throws for Claude in Foundry, as a ProviderError (Phase 42, decision 13).
import { APIConnectionError, APIError, APIUserAbortError } from '@anthropic-ai/sdk';
import { ProviderError, redactSecret, withoutSecret } from '../../errors';
import {
  FOUNDRY_MESSAGES,
  foundryError,
  foundryErrorAs,
  parseFoundryError,
  type FoundryErrorBody,
} from '../../foundry/errors';
import { CLAUDE_MESSAGES, connectionDropped, withReason } from '../claude';

/** Foundry bills Claude through the Azure subscription, so `CLAUDE_MESSAGES.quota` doesn't fit. */
export const FOUNDRY_CLAUDE_BILLING =
  "Microsoft Foundry couldn't bill your Azure subscription for Claude. Ask whoever manages it.";

const COULD_NOT_PROCESS = "Microsoft Foundry couldn't process the request";

/** The request itself was refused: bad, too large, or well formed but not acceptable. */
const REFUSED_REQUEST: readonly number[] = [400, 413, 422];

export const noDeployment = (name: string) =>
  `Microsoft Foundry has no deployment named "${name}". Check it in Settings.`;

/**
 * The SDK parses a JSON body into `error`. Any other body is in its message, after the status; without a body, the
 * message is the SDK's own.
 */
function bodyOf(err: APIError): FoundryErrorBody {
  const body: unknown = err.error;
  if (!body && err.message === `${err.status} status code (no body)`) return {};
  const text =
    body === undefined || body === null
      ? err.message.replace(/^\d{3} /, '')
      : typeof body === 'string'
        ? body
        : JSON.stringify(body);
  const { code, message } = parseFoundryError(text);
  // Claude's errors have a `type` where Azure's have a `code`.
  return { code: err.type ?? code, message };
}

interface FoundryClaudeContext {
  deployment: string;
  secret: string;
}

/**
 * A rate limit lasts: a pay-as-you-go Foundry allows Claude so few tokens a minute that the next requests would meet it
 * too, and the SDK has retried already (reference/foundry.md).
 */
export function toFoundryClaudeError(err: unknown, context: FoundryClaudeContext): ProviderError {
  const error = mapped(err, context);
  if (error.kind !== 'rate_limit') return error;
  return new ProviderError(error.kind, error.userMessage, { ...error.opts, lasting: true });
}

function mapped(err: unknown, { deployment, secret }: FoundryClaudeContext): ProviderError {
  if (err instanceof ProviderError) return withoutSecret(err, secret);
  if (err instanceof APIUserAbortError) {
    return new ProviderError('aborted', CLAUDE_MESSAGES.aborted);
  }
  const context = { notFound: noDeployment(deployment), secret };
  if (err instanceof APIConnectionError || (err instanceof Error && connectionDropped(err))) {
    return foundryError({ status: 0, message: err.message }, context);
  }
  if (!(err instanceof APIError)) {
    const message = err instanceof Error ? err.message : undefined;
    return foundryErrorAs('unknown', FOUNDRY_MESSAGES.unexpected, { message }, secret);
  }

  const { status } = err;
  const failure = {
    ...bodyOf(err),
    requestId: err.headers?.get('apim-request-id') ?? err.requestID,
  };
  if (err.type === 'billing_error' || status === 402) {
    return foundryErrorAs('quota', FOUNDRY_CLAUDE_BILLING, { ...failure, status }, secret);
  }
  if (status === undefined) {
    // A stream that fails part-way ends with an `error` event: no HTTP status, only the error's type.
    switch (err.type) {
      case 'overloaded_error':
      case 'api_error':
      case 'timeout_error':
        return foundryErrorAs('server', FOUNDRY_MESSAGES.server, failure, secret);
      case 'rate_limit_error':
        return foundryErrorAs('rate_limit', FOUNDRY_MESSAGES.rateLimit, failure, secret);
      default:
        return foundryErrorAs('unknown', FOUNDRY_MESSAGES.unexpected, failure, secret);
    }
  }
  if (REFUSED_REQUEST.includes(status)) {
    // The reason is shortened after the key is gone, so half a key can't be left at the cut.
    const reason = failure.message && redactSecret(failure.message, secret);
    const message = withReason(COULD_NOT_PROCESS, reason, `${COULD_NOT_PROCESS}.`);
    return foundryErrorAs('validation', message, { ...failure, status }, secret);
  }
  return foundryError({ ...failure, status }, context);
}
