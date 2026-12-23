// What DeScribe knows about each model, once per model, and the lists the user chooses from, which are made from those
// facts (DECISIONS.md T7, D83). A new model is one `ModelFacts`, and an entry in each list that should offer it.
import type { LlmProviderId } from '../../domain/transcript';
import type { AgentEffort, AgentUsage } from './types';

/**
 * US dollars per million tokens. Claude's cache writes are the 5-minute ones (1.25 × input), the only kind Describe
 * makes; Gemini's implicit caching has no write price.
 */
export interface ModelPrices {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Tokens a question may read at each level the user can set (D48). */
export type ReadingLevels = Readonly<Record<'low' | 'medium' | 'high', number>>;

/** What fits in a model's context when it answers questions about a project. */
export interface ChatLimits {
  /** Reading per question: transcript and summary text together, in estimated tokens. */
  readingTokens: ReadingLevels;
  /** Past this many tokens in a request, the chat suggests `/compact` or a new chat (Phases 17, 22). */
  longChatTokens: number;
}

/** Everything that differs between models. Each field is required, so a new model can't fall back to another's. */
interface ModelFacts {
  id: string;
  provider: LlmProviderId;
  /** Its name in the project's lists and beside its work: "Sonnet 5.5". */
  label: string;
  /**
   * List prices for an answer's approximate cost (PROJECTS.md §5.5, DECISIONS.md D26); `null` when it costs nothing.
   * - Claude: from the `claude-api` skill (2026-11-03) and Anthropic's pricing page (2026-12-15).
   * - Gemini: Google's pricing page, standard paid tier (2026-12-02). Neither model costs more above some prompt size.
   *   Output includes thinking.
   */
  prices: ModelPrices | null;
  chat: ChatLimits;
}

/** Every cloud model has room for these. */
export const CLOUD_CHAT = {
  readingTokens: { low: 162_500, medium: 325_000, high: 650_000 },
  longChatTokens: 600_000,
} as const satisfies ChatLimits;

const SONNET = {
  id: 'claude-sonnet-5-5',
  provider: 'claude',
  label: 'Sonnet 5.5',
  prices: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  chat: CLOUD_CHAT,
} as const satisfies ModelFacts;

const OPUS = {
  id: 'claude-opus-5-5',
  provider: 'claude',
  label: 'Opus 5.5',
  prices: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  chat: CLOUD_CHAT,
} as const satisfies ModelFacts;

const HYDROGEN = {
  id: 'gemini-4-hydrogen',
  provider: 'gemini',
  label: 'Gemini 4 Hydrogen',
  prices: { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 0 },
  chat: CLOUD_CHAT,
} as const satisfies ModelFacts;

const CARBON = {
  id: 'gemini-4-carbon',
  provider: 'gemini',
  label: 'Gemini 4 Carbon',
  prices: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 },
  chat: CLOUD_CHAT,
} as const satisfies ModelFacts;

/**
 * Gemma 4 26B A4B on this computer, in the desktop app (Phase 40, DECISIONS.md D63). Its id is stable: a new file of the
 * same model keeps it, so a saved choice survives the next pack (decision 10). The context and the reply caps repeat
 * `src-tauri/llm-pack/pack.json`, which Rust caps requests with (`models.spec.ts` checks they agree). The chat's limits
 * fit its 65,536-token context (decision 6).
 */
export const LOCAL_MODEL = {
  id: 'gemma-4-26b-a4b',
  provider: 'local',
  label: 'Gemma 4',
  prices: null,
  chat: {
    readingTokens: { low: 12_000, medium: 24_000, high: 36_000 },
    longChatTokens: 24_000,
  },
  contextTokens: 65_536,
  replyTokens: { structured: 16_384, chat: 8_192 },
} as const satisfies ModelFacts & { contextTokens: number; replyTokens: unknown };

const MODELS: readonly ModelFacts[] = [SONNET, OPUS, HYDROGEN, CARBON, LOCAL_MODEL];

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

/** The models a Foundry deployment can run: DeScribe's own Claude models, which cost and hold there what they do here. */
const IN_FOUNDRY = [SONNET, OPUS] as const;
export type FoundryClaudeModel = (typeof IN_FOUNDRY)[number]['id'];
export const FOUNDRY_CLAUDE_MODELS: readonly FoundryClaudeModel[] = IN_FOUNDRY.map((m) => m.id);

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
 * The model for project work: the pipeline's translation, summaries and chat (DECISIONS.md D23, D26). Sonnet 5.5 by
 * default, for cost. Claude models use `CLAUDE_EFFORT`, Gemini models `GEMINI_THINKING`, except in the chat, which
 * uses the effort the user set (D48). The Translate dialog has `TRANSLATION_MODELS`. Claude's models in Foundry
 * (Phase 42) and Gemma (Phase 40, decision 11) come last, in the desktop app only.
 */
export const PROJECT_MODELS: {
  readonly default: string;
  readonly options: readonly ProjectModel[];
} = {
  default: SONNET.id,
  options: [
    ...[SONNET, OPUS, HYDROGEN, CARBON].map(projectModel),
    ...(__DESKTOP__
      ? [
          ...IN_FOUNDRY.map((m): ProjectModel => ({
            id: foundryModelId(m.id),
            provider: 'foundry',
            label: `${m.label} in Foundry`,
          })),
          { ...projectModel(LOCAL_MODEL), label: `${LOCAL_MODEL.label} (this computer)` },
        ]
      : []),
  ],
};

/** Whether `id` is one of the project models. */
export function isProjectModel(id: string): boolean {
  return PROJECT_MODELS.options.some((o) => o.id === id);
}

/** Models DeScribe no longer offers (D65): what a saved choice moves to, and the name old work shows. */
export const RETIRED_MODELS: Readonly<Record<string, { label: string; replacedBy: string }>> = {
  'gemini-3.8-flash': { label: 'Gemini 3.8 Flash', replacedBy: HYDROGEN.id },
  'gemini-4-argon': { label: 'Gemini 4 Argon', replacedBy: CARBON.id },
  'gemini-3.6-flash': { label: 'Gemini 3.6 Flash', replacedBy: HYDROGEN.id },
  'gemini-3.5-flash-lite': { label: 'Gemini 3.5 Flash-Lite', replacedBy: HYDROGEN.id },
};

/** `id`'s entry in `RETIRED_MODELS`. An own property only: a saved id could be `toString`. */
function retired(id: string): { label: string; replacedBy: string } | undefined {
  return Object.hasOwn(RETIRED_MODELS, id) ? RETIRED_MODELS[id] : undefined;
}

/** The model a saved `id` stands for now: its replacement if it's retired, else `id`. */
export function replacementOf(id: string): string {
  return retired(id)?.replacedBy ?? id;
}

/** The provider of a project model or a chat's. Claude for an unknown id, which can't be selected anyway. */
export function projectProviderOf(model: string): LlmProviderId {
  if (model.startsWith(FOUNDRY_PREFIX)) return 'foundry';
  return PROJECT_MODELS.options.find((o) => o.id === model)?.provider ?? 'claude';
}

/**
 * A project model's label ("Sonnet 5.5"), a retired model's (D65), or the id itself for any other model. Gemma is
 * named in both builds, so the HTML file shows a desktop colleague's Gemma summary or chat as Gemma's (decision 10). So
 * is the Claude model of a Foundry chat there ("Sonnet 5.5"), which offers no Foundry models.
 */
export function projectModelLabel(id: string): string {
  if (id === LOCAL_MODEL.id) return LOCAL_MODEL.label;
  const listed = (model: string) => PROJECT_MODELS.options.find((o) => o.id === model)?.label;
  const model = recordedModel(id);
  return listed(id) ?? listed(model) ?? retired(model)?.label ?? model;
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
      { id: OPUS.id, label: 'Claude Opus 5.5 (best quality)' },
      { id: SONNET.id, label: 'Claude Sonnet 5.5 (faster, cheaper)' },
    ],
  },
  gemini: { default: HYDROGEN.id, options: [{ id: HYDROGEN.id, label: HYDROGEN.label }] },
  foundry: {
    default: SONNET.id,
    // Named as in the project's list, so the web build, which offers none of them, doesn't have the words.
    options: IN_FOUNDRY.map(({ id }) => ({ id, label: projectModelLabel(foundryModelId(id)) })),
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
