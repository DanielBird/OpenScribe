// The project agent's caps, in one place (PROJECTS.md §5.5, A18). Tuned after the live checks A1–A3.
// What depends on the model is in its facts (`ChatLimits` in providers/llm/modelFacts.ts).
import { CLOUD_CHAT } from '../../providers/llm/models';

/** How much a question may use, as the user sets it in the chat settings (DECISIONS.md D48). */
export type BudgetLevel = 'low' | 'medium' | 'high';
export const BUDGET_LEVELS = ['low', 'medium', 'high'] as const satisfies readonly BudgetLevel[];

/** Tool calls per question. After that every tool says to answer. */
export const TOOL_CALL_LEVELS: Readonly<Record<BudgetLevel, number>> = {
  low: 15,
  medium: 30,
  high: 60,
};

/** The cloud models' reading per question: transcript and summary text together, in estimated tokens. */
export const READING_LEVELS: Readonly<Record<BudgetLevel, number>> = CLOUD_CHAT.readingTokens;

/** The part of the reading that is summaries: always 3 in 13, so 75k beside 250k of transcript (D45, D48). */
const SUMMARY_SHARE = 3 / 13;

/** Replies per question beyond the tool calls: the backstop for a model that keeps making calls that are refused. */
const SPARE_ITERATIONS = 5;

/** Estimated tokens in an hour of transcript. Only for showing a reading level as hours. */
const TRANSCRIPT_TOKENS_PER_HOUR = 12_500;

/** One question's budgets. */
export interface AgentBudgetLimits {
  toolCalls: number;
  /** Transcript text that `read_transcript` returns, in estimated tokens. */
  transcriptTokens: number;
  /** Summary text that `get_summaries` returns, in estimated tokens. */
  summaryTokens: number;
  /** Requests: a backstop behind the tool-call budget. */
  maxIterations: number;
}

export function agentBudgetLimits(
  tools: BudgetLevel,
  reading: BudgetLevel,
  levels: Readonly<Record<BudgetLevel, number>> = READING_LEVELS,
): AgentBudgetLimits {
  const total = levels[reading];
  const summaryTokens = Math.round(total * SUMMARY_SHARE);
  return {
    toolCalls: TOOL_CALL_LEVELS[tools],
    transcriptTokens: total - summaryTokens,
    summaryTokens,
    maxIterations: TOOL_CALL_LEVELS[tools] + SPARE_ITERATIONS,
  };
}

/** What a question may use when nothing has been chosen: 30 tool calls, about 20 hours and about 30 summaries. */
export const DEFAULT_AGENT_LIMITS = agentBudgetLimits('medium', 'medium');

/**
 * About how many hours of transcript a reading level allows: whole hours, or tenths below 5 hours, so Gemma's small
 * levels (Phase 40) don't read as the same number.
 */
export function readingHours(
  level: BudgetLevel,
  levels: Readonly<Record<BudgetLevel, number>> = READING_LEVELS,
): number {
  const hours =
    agentBudgetLimits('medium', level, levels).transcriptTokens / TRANSCRIPT_TOKENS_PER_HOUR;
  return hours < 5 ? Math.round(hours * 10) / 10 : Math.round(hours);
}

export const AGENT_LIMITS = {
  /** Search hits per call, and per session within a call. A few named sessions share the call's hits instead (D81). */
  hitsPerCall: 60,
  hitsPerSession: 5,
  /** Sessions a search result names as not searched; the rest are only counted. */
  notSearchedListed: 20,
  /** Sessions per `get_summaries` call. */
  summariesPerCall: 10,
  /** Turns either side of `around` in `read_transcript`. */
  windowTurns: 8,
  /** Requests for a `/compact` summary: the tools only say to answer, so one is usually enough. */
  compactIterations: 3,
} as const;

/** Characters per token, roughly, for English and German text. Good enough for a budget, not for billing. */
const CHARS_PER_TOKEN = 3.5;
/** Chinese, Japanese and Korean: about a token per character, not 3.5 characters (DECISIONS.md T19). */
const DENSE_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

export function estimateTokens(text: string): number {
  const dense = text.match(DENSE_SCRIPT)?.length ?? 0;
  return Math.ceil(dense + (text.length - dense) / CHARS_PER_TOKEN);
}
