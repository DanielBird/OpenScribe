// The user's Foundry resource as Settings saves it and the providers take it (Phase 42, decisions 4, 8 and 12).
import type { FoundryAuth } from './auth';

/** The Claude models a deployment can run: DeScribe's own Claude models. */
export const FOUNDRY_CLAUDE_MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5'] as const;
export type FoundryClaudeModel = (typeof FOUNDRY_CLAUDE_MODELS)[number];

export function isFoundryClaudeModel(id: string): id is FoundryClaudeModel {
  return (FOUNDRY_CLAUDE_MODELS as readonly string[]).includes(id);
}

/** One resource and how to sign in to it: all that transcription needs. */
export interface FoundryConnection {
  resource: string;
  auth: FoundryAuth;
}

/** The deployment one request goes to. */
export interface FoundryDeployment {
  /** Sent as `model`. It means nothing to anyone else, so it never goes into a file (decision 9). */
  name: string;
  /** The user's word for what the deployment runs: effort, prices, labels, and what work records. */
  model: FoundryClaudeModel;
}

/** The name of each Claude model's deployment. A model without one isn't deployed. */
export type FoundryDeployments = Readonly<Partial<Record<FoundryClaudeModel, string>>>;

/** A Foundry set up in Settings (decision 4): `settings.foundry`. */
export interface FoundrySetup extends FoundryConnection {
  deployments: FoundryDeployments;
}

/** The deployment of `model`, or `null` when the user has set none up. */
export function deploymentOf(
  { deployments }: FoundrySetup,
  model: FoundryClaudeModel,
): FoundryDeployment | null {
  const name = deployments[model];
  return name === undefined ? null : { name, model };
}

/** What Claude in Foundry needs for a request: the resource, how to sign in, and the deployment that runs the model. */
export interface FoundryClaudeSetup extends FoundryConnection {
  deployment: FoundryDeployment;
}
