import type { CloudLlmProviderId } from '../domain/transcript';
import type { CatalogProviderId } from '../providers/llm/models';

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
  foundry: {
    label: 'Claude in Foundry',
    company: 'Microsoft',
    keyLabel: 'Microsoft Foundry API key',
  },
};

const LISTED = ['claude', 'gemini'] as const satisfies readonly CatalogProviderId[];

/**
 * The providers both builds offer, in the order the UI lists them. Claude in Foundry and Gemma are only in the desktop
 * app, and can be chosen only once they are set up, so the controls that offer them add them.
 */
export const PROVIDER_LIST: readonly ({ id: CatalogProviderId } & ProviderNames)[] = LISTED.map(
  (id) => ({ id, ...PROVIDER_NAMES[id] }),
);
