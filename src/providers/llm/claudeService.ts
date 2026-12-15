// Where Claude runs: Anthropic's API, or the user's Foundry deployment (Phase 42, decision 9). `claude.ts` and
// `claudeAgent.ts` make the requests and read the replies on any of them, so another host is another `ClaudeService`.
import type Anthropic from '@anthropic-ai/sdk';
import type { ProviderError } from '../errors';

/** The one call DeScribe makes. Foundry's client lacks other parts of `Anthropic`, so it can't stand in for all of it. */
export interface ClaudeClient {
  readonly beta: { readonly messages: Pick<Anthropic['beta']['messages'], 'stream'> };
}

export interface ClaudeService {
  readonly id: 'claude' | 'foundry';
  readonly client: ClaudeClient;
  /** Sent as `model`: the model's id, or the name of the deployment that runs it. */
  readonly requestModel: string;
  /** Whether the API can re-run a refused request on another model (DECISIONS.md T9). */
  readonly serverFallback: boolean;
  /** What a request threw, in the service's own words and without the key. */
  toError(err: unknown): ProviderError;
}

/** What a test, or Verify, can change about a service's client. */
export interface ClaudeClientOptions {
  /** Tests inject a fake; the browser's fetch otherwise. */
  fetch?: typeof globalThis.fetch;
  /** Retries of 408/409/429/5xx and connection errors (SDK default 2). Tests and Foundry's Verify set 0. */
  maxRetries?: number;
}
