// The user's Foundry resource as Settings saves it and the providers take it (Phase 42, decisions 4, 8 and 12).
import type { FoundryClaudeModel } from '../llm/models';
import type { FoundryAuth } from './auth';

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

/** The name of each deployment of a Claude model that DeScribe offers. A model without one isn't deployed. */
export type FoundryDeployments = Readonly<Partial<Record<FoundryClaudeModel, string>>>;

/** A Foundry set up in Settings (decision 4): `settings.foundry`. */
export interface FoundrySetup extends FoundryConnection {
  /** Empty when the only deployment saved is of a model this version doesn't know (Phase 50, decision 6). */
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
