// Claude on one of the user's Foundry deployments, and the check for Settings' Verify (Phase 42, decisions 3 and 9).
import { claudeSignIn } from '../../foundry/auth';
import type { FoundryConnection, FoundryDeployment } from '../../foundry/types';
import type { KeyCheckResult } from '../../transcription/types';
import { CLAUDE_MESSAGES } from '../claude';
import type { ClaudeClientOptions, ClaudeService } from '../claudeService';
import { foundryClient } from './client';
import { toFoundryClaudeError } from './errors';

export const FOUNDRY_CLAUDE_OK = 'The key and the deployment work.';

/** Foundry has no server-side fallback, so a refusal ends as `refused`. */
export function foundryService(
  { resource, auth }: FoundryConnection,
  deployment: FoundryDeployment,
  opts?: ClaudeClientOptions,
): ClaudeService {
  const signIn = claudeSignIn(auth);
  return {
    id: 'foundry',
    client: foundryClient(resource, signIn, opts),
    requestModel: deployment.name,
    serverFallback: false,
    toError: (err) =>
      toFoundryClaudeError(err, { deployment: deployment.name, secret: signIn.secret() }),
  };
}

/**
 * Checks the key and the deployment's name by counting the tokens of one word, which is free and generates nothing. It
 * can't tell which model the deployment runs. Sent once, as the speech half is, so the user isn't kept waiting. Rejects
 * only when `signal` aborts.
 */
export async function verifyFoundryClaude(
  connection: FoundryConnection,
  deployment: FoundryDeployment,
  signal: AbortSignal,
  opts?: ClaudeClientOptions,
): Promise<KeyCheckResult> {
  const signIn = claudeSignIn(connection.auth);
  if (signIn.empty) return { ok: false, message: CLAUDE_MESSAGES.keyEmpty };
  try {
    const client = foundryClient(connection.resource, signIn, { maxRetries: 0, ...opts });
    await client.messages.countTokens(
      { model: deployment.name, messages: [{ role: 'user', content: 'Hi' }] },
      { signal },
    );
    return { ok: true, message: FOUNDRY_CLAUDE_OK };
  } catch (err) {
    const error = toFoundryClaudeError(err, {
      deployment: deployment.name,
      secret: signIn.secret(),
    });
    if (error.kind === 'aborted') throw error;
    return { ok: false, message: error.userMessage };
  }
}
