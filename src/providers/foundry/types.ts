// The user's Foundry resource as Settings saves it and the providers take it (Phase 42, decisions 4, 8 and 12).
import type { FoundryAuth } from './auth';

/** The Claude models a deployment can run: DeScribe's own Claude models. */
export const FOUNDRY_CLAUDE_MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5'] as const;
export type FoundryClaudeModel = (typeof FOUNDRY_CLAUDE_MODELS)[number];

/** One resource and how to sign in to it: all that transcription needs. */
export interface FoundryConnection {
  resource: string;
  auth: FoundryAuth;
}

export interface FoundryDeployment {
  /** Sent as `model`. It means nothing to anyone else, so it never goes into a file (decision 9). */
  name: string;
  /** The user's word for what the deployment runs: effort, prices, labels, and what work records. */
  model: FoundryClaudeModel;
}

/** A Foundry set up in Settings (decision 4): `settings.foundry`, and what the LLM factories take. */
export interface FoundrySetup extends FoundryConnection {
  deployment: FoundryDeployment;
}
