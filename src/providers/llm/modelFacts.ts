// What DeScribe knows about each model, once per model, and which provider offers it (DECISIONS.md T7, D83). A new model is
// added here: one `ModelFacts`, in `MODELS` too, and in `OFFERED` at each provider that has it. models.ts makes the lists
// the user sees from them. Features, stores and the UI import models.ts, never this file (D85). It doesn't read
// `__DESKTOP__`, nor import a value, so Playwright's specs can use the records.
import type { LlmProviderId } from '../../domain/transcript';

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
export interface ModelFacts {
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

export const SONNET = {
  id: 'claude-sonnet-5-5',
  provider: 'claude',
  label: 'Sonnet 5.5',
  prices: { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  chat: CLOUD_CHAT,
} as const satisfies ModelFacts;

export const OPUS = {
  id: 'claude-opus-5-5',
  provider: 'claude',
  label: 'Opus 5.5',
  prices: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  chat: CLOUD_CHAT,
} as const satisfies ModelFacts;

export const HYDROGEN = {
  id: 'gemini-4-hydrogen',
  provider: 'gemini',
  label: 'Gemini 4 Hydrogen',
  prices: { input: 1.5, output: 7.5, cacheRead: 0.075, cacheWrite: 0 },
  chat: CLOUD_CHAT,
} as const satisfies ModelFacts;

export const CARBON = {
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

/** Every record. `models.ts` looks a model up here, so one that is missing here has no label or price. */
export const MODELS: readonly ModelFacts[] = [SONNET, OPUS, HYDROGEN, CARBON, LOCAL_MODEL];

/**
 * The models each provider offers, in the order of the project's list. The Translate dialog offers some of them. A Foundry
 * deployment runs DeScribe's own Claude models, which cost and hold there what they do at Anthropic.
 *
 * Keep each provider's default first (Claude's is the project's default; the Translate dialog has its own). models.ts
 * names the defaults itself: `src/testing/modelRoles.spec.ts` fails if the two disagree.
 */
export const OFFERED = {
  claude: [SONNET, OPUS],
  gemini: [HYDROGEN, CARBON],
  foundry: [SONNET, OPUS],
  local: [LOCAL_MODEL],
} as const satisfies Record<LlmProviderId, readonly ModelFacts[]>;
