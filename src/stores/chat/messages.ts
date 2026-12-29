// The chat's messages as the screen shows them, and as its file keeps them (DECISIONS.md D29): the types, and what is
// worked out from the messages alone.
import {
  historyOf,
  withMentions,
  type ChatFile,
  type ChatFileMessage,
  type ChatMention,
} from '../../domain/chat';
import { parseAnswer, type AnswerBlock } from '../../features/agent/answer';
import { compactedHistory } from '../../features/agent/compact';
import type { CorpusReader } from '../../features/agent/corpus';
import { questionForAgent } from '../../features/agent/question';
import { ProviderError } from '../../providers/errors';
import { NO_USAGE, type AgentExchange, type AgentUsage } from '../../providers/llm/types';

export interface ChatUserMessage {
  role: 'user';
  id: string;
  text: string;
  /** The sessions named with `@` in it (Phase 49); left out when there are none. */
  mentions?: ChatMention[];
  /** When it was asked (ISO); saved with the chat. */
  at?: string;
}

/** One tool call, as the answer's details list it. */
export interface ChatActivity {
  tool: string;
  line: string;
  isError: boolean;
}

export interface ChatAssistantMessage {
  role: 'assistant';
  id: string;
  text: string;
  blocks: AnswerBlock[];
  activity: ChatActivity[];
  usage: AgentUsage;
  costUsd: number | null;
  status: 'streaming' | 'done' | 'stopped' | 'limit' | 'error';
  error: ProviderError | null;
  /** When it ended (ISO), and the model that wrote it; saved with the chat. */
  at?: string;
  model?: string;
}

/** A `/compact` (Phase 22, D33): the summary that later questions start from. */
export interface ChatCompactionMessage {
  role: 'compaction';
  id: string;
  summary: string;
  blocks: AnswerBlock[];
  /** What `/compact` was asked to keep; '' for nothing. */
  focus: string;
  usage: AgentUsage;
  costUsd: number | null;
  status: 'running' | 'done' | 'error';
  error: ProviderError | null;
  /** When it ended (ISO), and the model that wrote it; saved with the chat. */
  at?: string;
  model?: string;
}

export type ChatMessage = ChatUserMessage | ChatAssistantMessage | ChatCompactionMessage;

export const CHAT_MESSAGES = {
  unexpected: 'Something went wrong. Try again.',
  notSaved: "DeScribe couldn't save this chat to the project folder.",
  nothingToCompact: 'Nothing to compact yet.',
} as const;

export const now = () => new Date().toISOString();

/** What went wrong, as a `ProviderError` the chat can show. */
export function chatError(err: unknown): ProviderError {
  return err instanceof ProviderError
    ? err
    : new ProviderError('unknown', CHAT_MESSAGES.unexpected, {
        detail: err instanceof Error ? err.message : String(err),
      });
}

/**
 * The messages a file keeps: each question with an answer that ended (D29), and each compaction that did (D33).
 * Failed and running ones are left out.
 */
export function settledMessages(list: readonly ChatMessage[]): ChatFileMessage[] {
  const kept: ChatFileMessage[] = [];
  list.forEach((message, i) => {
    if (message.role === 'compaction') {
      if (message.status !== 'done') return;
      kept.push({
        role: 'compaction',
        id: message.id,
        at: message.at ?? now(),
        summary: message.summary,
        focus: message.focus,
        costUsd: message.costUsd,
        model: message.model ?? '',
      });
      return;
    }
    const answer = list[i + 1];
    if (message.role !== 'user' || answer?.role !== 'assistant') return;
    if (answer.status !== 'done' && answer.status !== 'limit' && answer.status !== 'stopped')
      return;
    kept.push(
      {
        role: 'user',
        id: message.id,
        at: message.at ?? now(),
        text: message.text,
        ...withMentions(message.mentions),
      },
      {
        role: 'assistant',
        id: answer.id,
        at: answer.at ?? now(),
        text: answer.text,
        status: answer.status,
        activity: answer.activity,
        costUsd: answer.costUsd,
        model: answer.model ?? '',
      },
    );
  });
  return kept;
}

/**
 * What the next request goes on from (D29, D47): the questions and finished answers as text, from the latest
 * compaction's summary if there is one (D33). Each question has the note it was sent with (Phase 49). The same for a
 * live chat and an opened one.
 */
export function pastExchanges(list: readonly ChatMessage[]): AgentExchange[] {
  const { summary, exchanges } = historyOf(settledMessages(list));
  const asked = exchanges.map(({ question, mentions, answer }) => ({
    question: questionForAgent(question, mentions),
    answer,
  }));
  return summary === null ? asked : compactedHistory(summary, asked);
}

/** An answer that finished since the last compaction: something for `/compact` to summarise. */
export function hasNewAnswers(list: readonly ChatMessage[]): boolean {
  for (const m of [...list].reverse()) {
    if (m.role === 'compaction' && m.status === 'done') return false;
    if (m.role === 'assistant' && (m.status === 'done' || m.status === 'limit')) return true;
  }
  return false;
}

/** A saved chat's messages for the screen, with their quotes checked against `corpus`. */
export function messagesFromFile(file: ChatFile, corpus: CorpusReader): ChatMessage[] {
  return file.messages.map((m): ChatMessage => {
    switch (m.role) {
      case 'user':
        return { role: 'user', id: m.id, text: m.text, ...withMentions(m.mentions), at: m.at };
      case 'assistant':
        return {
          role: 'assistant',
          id: m.id,
          text: m.text,
          blocks: parseAnswer(m.text, corpus, { unfinished: m.status !== 'done' }),
          activity: m.activity,
          usage: NO_USAGE,
          costUsd: m.costUsd,
          status: m.status,
          error: null,
          at: m.at,
          model: m.model,
        };
      case 'compaction':
        return {
          role: 'compaction',
          id: m.id,
          summary: m.summary,
          blocks: parseAnswer(m.summary, corpus),
          focus: m.focus,
          usage: NO_USAGE,
          costUsd: m.costUsd,
          status: 'done',
          error: null,
          at: m.at,
          model: m.model,
        };
    }
  });
}
