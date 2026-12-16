// Test only: what a fake provider factory was asked for, as the stores' specs compare it.
import type { LlmProviderId } from '../domain/transcript';
import type { LlmSetup } from '../providers/index';

export interface AskedFor {
  id: LlmProviderId;
  /** '' for a provider that takes no key of its own here: Foundry's is in its sign-in, and Gemma has none. */
  apiKey: string;
  /** The model that work records: for Foundry, the Claude model its deployment runs. */
  model: string;
}

export function askedFor(llm: LlmSetup): AskedFor {
  switch (llm.id) {
    case 'claude':
    case 'gemini':
      return { id: llm.id, apiKey: llm.setup.apiKey, model: llm.setup.model };
    case 'foundry':
      return { id: llm.id, apiKey: '', model: llm.setup.deployment.model };
    case 'local':
      return { id: llm.id, apiKey: '', model: llm.setup.model };
  }
}
