import type { CloudLlmProviderId } from '../domain/transcript';

export interface ProviderNames {
  /** The product: "Claude". */
  label: string;
  /** The company that receives the text: "Anthropic". */
  company: string;
  /** The key field's label. */
  keyLabel: string;
}

/** How the UI names each cloud LLM provider. Gemma on this computer has no key, and no company receives the text. */
export const PROVIDER_NAMES: Readonly<Record<CloudLlmProviderId, ProviderNames>> = {
  claude: { label: 'Claude', company: 'Anthropic', keyLabel: 'Claude (Anthropic) API key' },
  gemini: { label: 'Gemini', company: 'Google', keyLabel: 'Gemini (Google) API key' },
};

/** The providers in the order the UI lists them: the order of `PROVIDER_NAMES`. */
export const PROVIDER_LIST: readonly ({ id: CloudLlmProviderId } & ProviderNames)[] = (
  Object.keys(PROVIDER_NAMES) as CloudLlmProviderId[]
).map((id) => ({ id, ...PROVIDER_NAMES[id] }));
