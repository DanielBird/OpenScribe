// The lists of models the user chooses from, with their defaults, and what is looked up by a model's id. All of it is made
// from the records in modelFacts.ts (DECISIONS.md T7, D83), where a new model is added first; here it gets an entry in
// each list that should offer it.
import type { LlmProviderId } from '../../domain/transcript';
import {
  CARBON,
  CLOUD_CHAT,
  HYDROGEN,
  LOCAL_MODEL,
  MODELS,
  OPUS,
  SONNET,
  type ChatLimits,
  type ModelFacts,
} from './modelFacts';
import type { AgentEffort, AgentUsage } from './types';

export { CLOUD_CHAT, LOCAL_MODEL };

/** The facts about a model under any of its ids; none for a retired or unknown one, which can't be chosen. */
function factsOf(id: string): ModelFacts | undefined {
  const model = recordedModel(id);
  return MODELS.find((m) => m.id === model);
}

/** The chat's limits on `model`, a project model's id. */
export function chatLimitsOf(model: string): ChatLimits {
  return factsOf(model)?.chat ?? CLOUD_CHAT;
}

/**
 * How much Claude thinks per request (DECISIONS.md T9). Thinking can't be turned off on Opus 5.5, so effort
 * is the control for cost and depth; set explicitly because the API default differs between models.
 */
export const CLAUDE_EFFORT = 'medium' as const;

/**
 * How much Gemini thinks per request (DECISIONS.md T15), set explicitly as `CLAUDE_EFFORT` is. `MEDIUM` is Gemini 4
 * Carbon's default (Gemini 4 Hydrogen's is `high`), and both project models take it. The value of the SDK's
 * `ThinkingLevel`, written as a literal so this file doesn't import the SDK.
 */
export const GEMINI_THINKING = 'MEDIUM' as const;

/**
 * The project agent's effort, as the user sets it (DECISIONS.md D48). `CLAUDE_EFFORT` and `GEMINI_THINKING` stay for
 * translation and summaries. Claude takes these names as they are; every project model supports all three.
 */
export const AGENT_EFFORTS = ['low', 'medium', 'high'] as const satisfies readonly AgentEffort[];
export const DEFAULT_AGENT_EFFORT: AgentEffort = 'medium';

/** Gemini's name for each effort: values of the SDK's `ThinkingLevel`, as for `GEMINI_THINKING`. */
export const GEMINI_THINKING_FOR = {
  low: 'LOW',
  medium: 'MEDIUM',
  high: 'HIGH',
} as const satisfies Record<AgentEffort, string>;

/** Whether Gemma thinks, per effort (D48). It has no levels, so medium and high are the same. */
export const LOCAL_THINKING_FOR = {
  low: false,
  medium: true,
  high: true,
} as const satisfies Record<AgentEffort, boolean>;

/**
 * The models each provider offers, in the order of the project's list. The Translate dialog offers some of them. A Foundry
 * deployment runs DeScribe's own Claude models, which cost and hold there what they do at Anthropic.
 */
const OFFERED = {
  claude: [SONNET, OPUS],
  gemini: [HYDROGEN, CARBON],
  foundry: [SONNET, OPUS],
  local: [LOCAL_MODEL],
} as const satisfies Record<LlmProviderId, readonly ModelFacts[]>;
type OfferedId<P extends LlmProviderId> = (typeof OFFERED)[P][number]['id'];

export type FoundryClaudeModel = OfferedId<'foundry'>;
export const FOUNDRY_CLAUDE_MODELS: readonly FoundryClaudeModel[] = OFFERED.foundry.map(
  (m) => m.id,
);
/** For translation, and for a saved project model in Foundry that can't be used (`defaultProjectModelFor`). */
const FOUNDRY_DEFAULT: FoundryClaudeModel = SONNET.id;

export function isFoundryClaudeModel(id: string): id is FoundryClaudeModel {
  return (FOUNDRY_CLAUDE_MODELS as readonly string[]).includes(id);
}

const FOUNDRY_PREFIX = 'foundry:';

/**
 * A Claude model in Foundry as a project model, and as the model a chat keeps (Phase 42, decision 9):
 * "foundry:claude-sonnet-5-5". Never the deployment's name.
 */
export const foundryModelId = (model: FoundryClaudeModel): string => `${FOUNDRY_PREFIX}${model}`;

/**
 * The model that work on a project model records: "claude-sonnet-5-5" in Foundry too, where the provider it records says
 * the rest. Any other id as it is.
 */
export function recordedModel(id: string): string {
  return id.startsWith(FOUNDRY_PREFIX) ? id.slice(FOUNDRY_PREFIX.length) : id;
}

/** The name of a model in Foundry, from its record's. */
const inFoundry = (label: string): string => `${label} in Foundry`;

export interface ProjectModel {
  id: string;
  provider: LlmProviderId;
  label: string;
}

const projectModel = ({ id, provider, label }: ModelFacts): ProjectModel => ({
  id,
  provider,
  label,
});

/**
 * The model for project work: the pipeline's translation, summaries and chat (DECISIONS.md D23, D26). Sonnet by
 * default, for cost. Claude models use `CLAUDE_EFFORT`, Gemini models `GEMINI_THINKING`, except in the chat, which
 * uses the effort the user set (D48). The Translate dialog has `TRANSLATION_MODELS`. Claude's models in Foundry
 * (Phase 42) come after the others, and Gemma (Phase 40, decision 11) last, in the desktop app only.
 */
export const PROJECT_MODELS: {
  readonly default: string;
  readonly options: readonly ProjectModel[];
} = {
  default: SONNET.id,
  options: [
    ...[...OFFERED.claude, ...OFFERED.gemini].map(projectModel),
    ...OFFERED.foundry.map((m): ProjectModel => ({
      id: foundryModelId(m.id),
      provider: 'foundry',
      label: inFoundry(m.label),
    })),
    ...(__DESKTOP__
      ? [{ ...projectModel(LOCAL_MODEL), label: `${LOCAL_MODEL.label} (this computer)` }]
      : []),
  ],
};

/** Whether `id` is one of the project models. */
export function isProjectModel(id: string): boolean {
  return PROJECT_MODELS.options.some((o) => o.id === id);
}

/**
 * What a saved project model that can't be used becomes, when nothing says what replaced it: the default model, but
 * Foundry's own for one in Foundry. Text meant for the user's resource must not go to Anthropic by default (D66).
 */
export function defaultProjectModelFor(saved: string | undefined): string {
  return saved?.startsWith(FOUNDRY_PREFIX)
    ? foundryModelId(FOUNDRY_DEFAULT)
    : PROJECT_MODELS.default;
}

/**
 * A model that a provider no longer offers (D65). `provider` is the one its id alone means, never Foundry, and
 * `replacedBy` says what a saved choice moves to at each provider that has dropped it: always a model of the same
 * provider, and one it offers, or it doesn't compile. So when a replacement is itself replaced, the older entries must
 * name the new one: replacements aren't followed from one to the next.
 *
 * `label` is the name old work shows, only for a model whose record is gone: one that Foundry still offers has its own.
 */
type RetiredModel = { readonly label?: string } & (
  | {
      readonly provider: 'claude';
      readonly replacedBy: {
        readonly claude?: OfferedId<'claude'>;
        readonly foundry?: OfferedId<'foundry'>;
      };
    }
  | { readonly provider: 'gemini'; readonly replacedBy: { readonly gemini: OfferedId<'gemini'> } }
  | { readonly provider: 'local'; readonly replacedBy: { readonly local: OfferedId<'local'> } }
);

export const RETIRED_MODELS: Readonly<Record<string, RetiredModel>> = {
  'gemini-3.8-flash': {
    provider: 'gemini',
    label: 'Gemini 3.8 Flash',
    replacedBy: { gemini: HYDROGEN.id },
  },
  'gemini-4-argon': {
    provider: 'gemini',
    label: 'Gemini 4 Argon',
    replacedBy: { gemini: CARBON.id },
  },
  'gemini-3.6-flash': {
    provider: 'gemini',
    label: 'Gemini 3.6 Flash',
    replacedBy: { gemini: HYDROGEN.id },
  },
  'gemini-3.5-flash-lite': {
    provider: 'gemini',
    label: 'Gemini 3.5 Flash-Lite',
    replacedBy: { gemini: HYDROGEN.id },
  },
};

/** `id`'s entry in `RETIRED_MODELS`. An own property only: a saved id could be `toString`. */
function retired(id: string): RetiredModel | undefined {
  return Object.hasOwn(RETIRED_MODELS, id) ? RETIRED_MODELS[id] : undefined;
}

/**
 * What replaces `id` at `provider`, or `undefined` when that isn't known or `provider` still offers it. Both are ids that
 * work records, in Foundry too; `projectReplacementOf` takes a project model's.
 */
export function replacementOf(provider: LlmProviderId, id: string): string | undefined {
  const replacedBy: Partial<Record<LlmProviderId, string>> | undefined = retired(id)?.replacedBy;
  return replacedBy?.[provider];
}

/** `replacementOf` for a project model: one in Foundry stays there, and any other stays with its own provider. */
export function projectReplacementOf(id: string): string | undefined {
  if (id.startsWith(FOUNDRY_PREFIX)) {
    const replacement = replacementOf('foundry', recordedModel(id));
    return replacement && `${FOUNDRY_PREFIX}${replacement}`;
  }
  const provider = retired(id)?.provider;
  return provider && replacementOf(provider, id);
}

/** The provider of a project model or a chat's. Claude for an unknown id, which can't be selected anyway. */
export function projectProviderOf(model: string): LlmProviderId {
  if (model.startsWith(FOUNDRY_PREFIX)) return 'foundry';
  return PROJECT_MODELS.options.find((o) => o.id === model)?.provider ?? 'claude';
}

/**
 * A model's name from its record, whichever lists offer it, or a retired model's (D65); an unknown model's id. "in
 * Foundry" is added for a project model there. Gemma's record is in both builds, so the HTML file shows a desktop
 * colleague's Gemma summary as Gemma's (Phase 40, decision 10).
 */
export function projectModelLabel(id: string): string {
  const model = recordedModel(id);
  const label = factsOf(model)?.label ?? retired(model)?.label;
  if (label === undefined) return model;
  return id.startsWith(FOUNDRY_PREFIX) ? inFoundry(label) : label;
}

/** One provider's models in the Translate dialog. */
interface TranslationModels {
  readonly default: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
}

/**
 * The models for translation, for every provider (DECISIONS.md T7). Claude's labels say how its two differ. The ids are
 * those that work records, in Foundry too.
 */
export const TRANSLATION_MODELS: Readonly<Record<LlmProviderId, TranslationModels>> = {
  claude: {
    default: OPUS.id,
    options: [
      { id: OPUS.id, label: `Claude ${OPUS.label} (best quality)` },
      { id: SONNET.id, label: `Claude ${SONNET.label} (faster, cheaper)` },
    ],
  },
  gemini: { default: HYDROGEN.id, options: [{ id: HYDROGEN.id, label: HYDROGEN.label }] },
  foundry: {
    default: FOUNDRY_DEFAULT,
    // Named as in the project's list.
    options: OFFERED.foundry.map(({ id, label }) => ({ id, label: inFoundry(label) })),
  },
  local: { default: LOCAL_MODEL.id, options: [{ id: LOCAL_MODEL.id, label: LOCAL_MODEL.label }] },
};

/** Whether `id` is one of the translation models of `provider`. */
export function isKnownModel(provider: LlmProviderId, id: string): boolean {
  return TRANSLATION_MODELS[provider].options.some((o) => o.id === id);
}

/**
 * Whether an API key is all that a provider needs, so it is asked for where the work starts. Foundry is set up in
 * Settings, and Gemma is downloaded there.
 */
const NEEDS_ONLY_A_KEY = {
  claude: true,
  gemini: true,
  foundry: false,
  local: false,
} as const satisfies Record<LlmProviderId, boolean>;

/** The providers that need only a key: not Foundry or Gemma. */
export type CatalogProviderId = {
  [P in LlmProviderId]: (typeof NEEDS_ONLY_A_KEY)[P] extends true ? P : never;
}[LlmProviderId];

export function isCatalogProvider(p: LlmProviderId): p is CatalogProviderId {
  return NEEDS_ONLY_A_KEY[p];
}

/**
 * The approximate cost of `usage` on `model`, or `null` for a model without prices. Claude in Foundry costs what Claude
 * does, except 1.1 times as much for a US Data Zone deployment, which DeScribe can't recognise (D66).
 */
export function estimateCostUsd(model: string, usage: AgentUsage): number | null {
  const prices = factsOf(model)?.prices;
  if (!prices) return null;
  return (
    (usage.inputTokens * prices.input +
      usage.outputTokens * prices.output +
      usage.cacheReadTokens * prices.cacheRead +
      usage.cacheWriteTokens * prices.cacheWrite) /
    1_000_000
  );
}
