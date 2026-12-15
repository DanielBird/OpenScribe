// The selectable translation models and the defaults (DECISIONS.md T7). Changing a model is a one-line edit.
import type { LlmProviderId } from '../../domain/transcript';
import type { FoundryClaudeModel } from '../foundry/types';
import type { AgentEffort, AgentUsage } from './types';

export const LLM_MODELS = {
  claude: {
    default: 'claude-opus-5-5',
    options: [
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best quality)' },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, cheaper)' },
    ],
  },
  gemini: {
    default: 'gemini-4-hydrogen',
    options: [{ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' }],
  },
} as const;

/**
 * How much Claude thinks per request (DECISIONS.md T9). Thinking can't be turned off on Opus 5.5, so effort
 * is the control for cost and depth; set explicitly because the API default differs between models.
 */
export const CLAUDE_EFFORT = 'medium' as const;

/** The providers with models to choose from: not Gemma, or Foundry, whose models the user deploys. */
export type CatalogProviderId = keyof typeof LLM_MODELS;

export function isCatalogProvider(p: LlmProviderId): p is CatalogProviderId {
  return Object.hasOwn(LLM_MODELS, p);
}

/** Whether `id` is one of the selectable models for `provider`. */
export function isKnownModel(provider: CatalogProviderId, id: string): boolean {
  return LLM_MODELS[provider].options.some((o) => o.id === id);
}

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

/**
 * Gemma 4 26B A4B on this computer, in the desktop app (Phase 40, DECISIONS.md D63). Its id is stable: a new file of the
 * same model keeps it, so a saved choice survives the next pack (decision 10). The context and the reply caps repeat
 * `src-tauri/llm-pack/pack.json`, which Rust caps requests with (`models.spec.ts` checks they agree). The chat's
 * reading levels and `longChatTokens` fit its 65,536-token context (decision 6).
 */
export const LOCAL_MODEL = {
  id: 'gemma-4-26b-a4b',
  label: 'Gemma 4',
  contextTokens: 65_536,
  replyTokens: { structured: 16_384, chat: 8_192 },
  readingTokens: { low: 12_000, medium: 24_000, high: 36_000 },
  longChatTokens: 24_000,
} as const;

/** Whether Gemma thinks, per effort (D48). It has no levels, so medium and high are the same. */
export const LOCAL_THINKING_FOR = {
  low: false,
  medium: true,
  high: true,
} as const satisfies Record<AgentEffort, boolean>;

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
export const recordedModel = (id: string): string =>
  id.startsWith(FOUNDRY_PREFIX) ? id.slice(FOUNDRY_PREFIX.length) : id;

export interface ProjectModel {
  id: string;
  provider: LlmProviderId;
  label: string;
}

/**
 * The model for project work: the pipeline's translation, summaries and chat (DECISIONS.md D23, D26). Sonnet 5.5 by
 * default, for cost. Claude models use `CLAUDE_EFFORT`, Gemini models `GEMINI_THINKING`, except in the chat, which
 * uses the effort the user set (D48). The Translate dialog keeps `LLM_MODELS`. Claude's models in Foundry (Phase 42) and
 * Gemma (Phase 40, decision 11) come last, in the desktop app only.
 */
export const PROJECT_MODELS: {
  readonly default: string;
  readonly options: readonly ProjectModel[];
} = {
  default: 'claude-sonnet-5-5',
  options: [
    { id: 'claude-sonnet-5-5', provider: 'claude', label: 'Sonnet 5.5' },
    { id: 'claude-opus-5-5', provider: 'claude', label: 'Opus 5.5' },
    { id: 'gemini-4-hydrogen', provider: 'gemini', label: 'Gemini 4 Hydrogen' },
    { id: 'gemini-4-carbon', provider: 'gemini', label: 'Gemini 4 Carbon' },
    ...(__DESKTOP__
      ? ([
          {
            id: foundryModelId('claude-sonnet-5-5'),
            provider: 'foundry',
            label: 'Sonnet 5.5 in Foundry',
          },
          {
            id: foundryModelId('claude-opus-5-5'),
            provider: 'foundry',
            label: 'Opus 5.5 in Foundry',
          },
          { id: LOCAL_MODEL.id, provider: 'local', label: 'Gemma 4 (this computer)' },
        ] as const)
      : []),
  ],
};

/** Whether `id` is one of the project models. */
export function isProjectModel(id: string): boolean {
  return PROJECT_MODELS.options.some((o) => o.id === id);
}

/** Models DeScribe no longer offers (D65): what a saved choice moves to, and the name old work shows. */
export const RETIRED_MODELS: Readonly<Record<string, { label: string; replacedBy: string }>> = {
  'gemini-3.8-flash': { label: 'Gemini 3.8 Flash', replacedBy: 'gemini-4-hydrogen' },
  'gemini-4-argon': { label: 'Gemini 4 Argon', replacedBy: 'gemini-4-carbon' },
  'gemini-3.6-flash': { label: 'Gemini 3.6 Flash', replacedBy: 'gemini-4-hydrogen' },
  'gemini-3.5-flash-lite': { label: 'Gemini 3.5 Flash-Lite', replacedBy: 'gemini-4-hydrogen' },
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

/**
 * List prices for an answer's approximate cost (PROJECTS.md §5.5), keyed by model id (DECISIONS.md D26).
 * - Claude: from the `claude-api` skill (2026-11-03) and Anthropic's pricing page (2026-12-15).
 * - Gemini: Google's pricing page, standard paid tier (2026-12-02). Neither model costs more above some prompt size.
 *   Output includes thinking.
 */
export const MODEL_PRICES: Readonly<Record<string, ModelPrices>> = {
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'gemini-4-hydrogen': { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 0 },
  'gemini-4-carbon': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 0 },
};

/**
 * The approximate cost of `usage` on `model`, or `null` for a model without prices. Claude in Foundry costs what Claude
 * does, except 1.1 times as much for a US Data Zone deployment, which DeScribe can't recognise (D66).
 */
export function estimateCostUsd(model: string, usage: AgentUsage): number | null {
  const prices = MODEL_PRICES[recordedModel(model)];
  if (!prices) return null;
  return (
    (usage.inputTokens * prices.input +
      usage.outputTokens * prices.output +
      usage.cacheReadTokens * prices.cacheRead +
      usage.cacheWriteTokens * prices.cacheWrite) /
    1_000_000
  );
}
