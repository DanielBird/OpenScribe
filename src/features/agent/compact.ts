// Compacting the project chat (Phase 22, D33): the agent summarises the conversation so far, and the chat goes on
// from that summary alone, "simple compaction" in reference/llm-providers.md. The summary is one ordinary run on the
// conversation with the same instructions, context, tools and settings as a question, so its whole prefix is read
// from the cache. Its tools run on a spent budget, so a call gets "Tool budget reached" instead of more reading.
// A chat too long for its model (Gemma's) is summarised from its questions and answers as text, in parts if need be.
import { ProviderError } from '../../providers/errors';
import {
  addUsage,
  NO_USAGE,
  type AgentConversation,
  type AgentEffort,
  type AgentEvent,
  type AgentExchange,
  type AgentProvider,
  type AgentUsage,
} from '../../providers/llm/types';
import type { CorpusReader } from './corpus';
import { AGENT_INSTRUCTIONS } from './instructions';
import { AGENT_LIMITS } from './limits';
import { createAgentTools, spentBudget } from './tools';

export const COMPACT_MESSAGES = {
  noSummary: "The chat couldn't be summarised. Try again.",
  tooLong: 'This chat is too long to summarise. Start a new chat; it can use another model.',
} as const;

const COMPACT_PROMPT = `Summarise this chat so far, for yourself. From now on you will see only this summary, not the earlier questions, answers or tool results, and the researcher will go on asking.

Keep
- each question, and what you concluded and how sure you were;
- the evidence: session titles with their keys, speaker labels, and the quotes the answers relied on, each on its own line as <quote ref="s12/t412">exact words</quote>, copied unchanged;
- what you searched for (the queries) and read, what you didn't find, and the relevant sessions you haven't read;
- anything the researcher asked you to do or avoid, and the questions still open.

Write only the summary, in English, with no preamble. Don't use the tools.`;

/** The question the summary answers in the conversation that goes on from it. */
export const COMPACTED_LEAD =
  'Summarise this chat so far, for yourself. From now on you will see only this summary, not the earlier questions, answers or tool results.';

/** The compaction request: the prompt, and what `/compact` was asked to keep. */
export function compactPrompt(focus: string): string {
  const keep = focus.trim();
  return keep === ''
    ? COMPACT_PROMPT
    : `${COMPACT_PROMPT}\n\nThe researcher asked you to keep this in particular: ${keep}`;
}

/** A compacted chat's history for `AgentProvider.resume`: the summary as the answer to `COMPACTED_LEAD`, then the rest. */
export function compactedHistory(
  summary: string,
  exchanges: readonly AgentExchange[] = [],
): AgentExchange[] {
  return [{ question: COMPACTED_LEAD, answer: summary }, ...exchanges];
}

export interface CompactOptions {
  provider: AgentProvider;
  corpus: CorpusReader;
  context: string; // the conversation's, unchanged, so the cached prefix holds
  /** The latest question's conversation, its tool results included; `null` for an opened chat. */
  conversation: AgentConversation | null;
  /** The same chat as questions and answers, from its latest summary if there is one. */
  history: readonly AgentExchange[];
  /** What `/compact` was asked to keep; '' for nothing. */
  focus: string;
  effort: AgentEffort; // the chat's, so the cache holds
  signal: AbortSignal;
  onEvent(event: AgentEvent): void;
}

export interface CompactResult {
  summary: string;
  /** A new conversation that starts from the summary. */
  conversation: AgentConversation;
  usage: AgentUsage;
}

/** The model refused the request before any work: the conversation doesn't fit in its context. */
const isTooLong = (err: unknown): err is ProviderError =>
  err instanceof ProviderError && err.opts.local === 'too-long';

/** Throws `ProviderError`. `opts.conversation` is left as it was, so a chat whose compaction failed goes on from it. */
export async function compactChat(opts: CompactOptions): Promise<CompactResult> {
  if (opts.conversation) {
    try {
      return await summarise(opts, opts.conversation);
    } catch (err) {
      if (!isTooLong(err) || opts.history.length === 0) throw err;
    }
  }
  return summariseInParts(opts);
}

/**
 * The chat from its questions and answers as text, without tool results: all of it if it fits, else the most that does
 * by halving, then the rest from that summary, until nothing is left. A refusal comes before any work, so it's cheap.
 */
async function summariseInParts(opts: CompactOptions): Promise<CompactResult> {
  let rest = opts.history;
  let usage = NO_USAGE;
  let done: CompactResult | null = null;
  let take = rest.length;
  for (;;) {
    const part = rest.slice(0, take);
    const history = done ? compactedHistory(done.summary, part) : part;
    try {
      done = await summarise(opts, opts.provider.resume(history));
    } catch (err) {
      if (!isTooLong(err)) throw err;
      if (take <= 1) {
        throw new ProviderError(err.kind, COMPACT_MESSAGES.tooLong, err.opts);
      }
      take = Math.ceil(take / 2);
      continue;
    }
    usage = addUsage(usage, done.usage);
    rest = rest.slice(take);
    if (rest.length === 0) return { ...done, usage };
    take = rest.length;
  }
}

/** One request for a summary of `conversation`. */
async function summarise(
  opts: CompactOptions,
  conversation: AgentConversation,
): Promise<CompactResult> {
  const result = await opts.provider.run({
    instructions: AGENT_INSTRUCTIONS,
    context: opts.context,
    tools: createAgentTools(opts.corpus, spentBudget()),
    conversation,
    userMessage: compactPrompt(opts.focus),
    maxIterations: AGENT_LIMITS.compactIterations,
    effort: opts.effort,
    signal: opts.signal,
    onEvent: opts.onEvent,
  });
  const summary = result.text.trim();
  if (summary === '' || result.stopped === 'limit') {
    throw new ProviderError('bad_output', COMPACT_MESSAGES.noSummary, {
      detail: summary === '' ? 'empty summary' : 'summary stopped at a limit',
    });
  }
  return {
    summary,
    conversation: opts.provider.resume(compactedHistory(summary)),
    usage: result.usage,
  };
}
