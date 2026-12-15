// Claude's client for the user's Foundry resource (Phase 42, decisions 9 and 11). Nothing else imports the Foundry SDK.
import { AnthropicFoundry } from '@anthropic-ai/foundry-sdk';
import type { FoundryConnection } from '../../foundry/types';
import type { ClaudeClientOptions } from '../claudeService';

/** The key is the user's own, which is why `dangerouslyAllowBrowser` is acceptable here, as it is in `claude.ts`. */
export function foundryClient(
  { resource, auth }: FoundryConnection,
  opts: ClaudeClientOptions = {},
): AnthropicFoundry {
  return new AnthropicFoundry({
    resource,
    apiKey: auth.key.trim(),
    dangerouslyAllowBrowser: true,
    maxRetries: opts.maxRetries ?? 2,
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}
