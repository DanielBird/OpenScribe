import { describe, expect, it } from 'vitest';
import type { ChatFileMessage } from '../../domain/chat';
import { compactedHistory } from '../../features/agent/compact';
import { createCorpusReader } from '../../features/agent/corpus';
import { questionForAgent } from '../../features/agent/question';
import { ProviderError } from '../../providers/errors';
import { NO_USAGE } from '../../providers/llm/types';
import { makeChatFile, SAVED_MODEL } from '../../testing/projectSeed';
import {
  CHAT_MESSAGES,
  chatError,
  hasNewAnswers,
  messagesFromFile,
  pastExchanges,
  settledMessages,
  type ChatAssistantMessage,
  type ChatCompactionMessage,
  type ChatMessage,
  type ChatUserMessage,
} from './messages';

const AT = '2026-12-22T10:00:00.000Z';

const user = (id: string, text = id): ChatUserMessage => ({ role: 'user', id, text, at: AT });
const answer = (id: string, status: ChatAssistantMessage['status']): ChatMessage => ({
  role: 'assistant',
  id,
  text: `Text of ${id}`,
  blocks: [],
  activity: [],
  usage: NO_USAGE,
  costUsd: 0.1,
  status,
  error: null,
  at: AT,
  model: SAVED_MODEL.id,
});
const compaction = (id: string, status: ChatCompactionMessage['status']): ChatMessage => ({
  role: 'compaction',
  id,
  summary: `Summary ${id}`,
  blocks: [],
  focus: '',
  usage: NO_USAGE,
  costUsd: 0.1,
  status,
  error: null,
  at: AT,
  model: SAVED_MODEL.id,
});

const ids = (list: readonly { id: string }[]) => list.map((m) => m.id);

describe('settledMessages', () => {
  it('keeps questions whose answer ended, and compactions that did', () => {
    const list = [
      ...[user('q1'), answer('a1', 'done')],
      ...[user('q2'), answer('a2', 'error')],
      ...[user('q3'), answer('a3', 'stopped')],
      compaction('c1', 'error'),
      compaction('c2', 'done'),
      ...[user('q4'), answer('a4', 'limit')],
      ...[user('q5'), answer('a5', 'streaming')],
    ];
    expect(ids(settledMessages(list))).toEqual(['q1', 'a1', 'q3', 'a3', 'c2', 'q4', 'a4']);
  });
});

describe('messagesFromFile', () => {
  it('gives back what settledMessages kept', () => {
    const saved: ChatFileMessage[] = settledMessages([
      ...[user('q1'), answer('a1', 'limit')],
      compaction('c1', 'done'),
    ]);
    const shown = messagesFromFile(
      makeChatFile({ messages: saved }),
      createCorpusReader([], new Map()),
    );
    expect(settledMessages(shown)).toEqual(saved);
  });

  it('carries the sessions named in a question both ways, and no field when there are none', () => {
    const mentions = [{ key: 's1', label: 'P01' }];
    const asked: ChatMessage[] = [
      ...[{ ...user('q1'), mentions }, answer('a1', 'done')],
      ...[user('q2'), answer('a2', 'done')],
      ...[{ ...user('q3'), mentions: [] }, answer('a3', 'done')],
    ];
    const saved = settledMessages(asked);
    expect(saved[0]).toHaveProperty('mentions', mentions);
    expect(saved[2]).not.toHaveProperty('mentions');
    expect(saved[4]).not.toHaveProperty('mentions');

    // A file may have an empty list, though we never write one.
    const file = makeChatFile({
      messages: saved.map((m) => (m.id === 'q3' ? { ...m, mentions: [] } : m)),
    });
    const shown = messagesFromFile(file, createCorpusReader([], new Map()));
    expect(shown[0]).toStrictEqual(asked[0]);
    expect(shown[2]).toStrictEqual(asked[2]);
    expect(shown[4]).not.toHaveProperty('mentions');
  });
});

describe('pastExchanges', () => {
  it('leaves out stopped answers', () => {
    const list = [user('q1'), answer('a1', 'done'), user('q2'), answer('a2', 'stopped')];
    expect(pastExchanges(list)).toEqual([{ question: 'q1', answer: 'Text of a1' }]);
  });

  it('starts from the latest summary', () => {
    const past = pastExchanges([
      ...[user('q1'), answer('a1', 'done')],
      compaction('c1', 'done'),
      ...[user('q2'), answer('a2', 'done')],
    ]);
    const text = JSON.stringify(past);
    expect(text).toContain('Summary c1');
    expect(text).toContain('Text of a2');
    expect(text).not.toContain('Text of a1');
  });

  describe('with sessions named in a question', () => {
    const mentions = [{ key: 's1', label: 'P01' }];
    const list: ChatMessage[] = [
      ...[{ ...user('q1', 'And @P01?'), mentions }, answer('a1', 'done')],
      ...[user('q2'), answer('a2', 'done')],
    ];
    const asked = [
      { question: questionForAgent('And @P01?', mentions), answer: 'Text of a1' },
      { question: 'q2', answer: 'Text of a2' },
    ];

    it('sends the note again, as part of the question', () => {
      expect(pastExchanges(list)).toStrictEqual(asked);
    });

    it('sends it after the latest summary too', () => {
      const past = pastExchanges([
        user('q0'),
        answer('a0', 'done'),
        compaction('c1', 'done'),
        ...list,
      ]);
      expect(past).toStrictEqual(compactedHistory('Summary c1', asked));
    });

    it('sends the same text from an opened chat', () => {
      const file = makeChatFile({ messages: settledMessages(list) });
      const opened = messagesFromFile(file, createCorpusReader([], new Map()));
      expect(pastExchanges(opened)).toStrictEqual(asked);
    });
  });
});

describe('hasNewAnswers', () => {
  it('is whether an answer finished since the last compaction that did', () => {
    const asked = [user('q1'), answer('a1', 'done')];
    expect(hasNewAnswers([])).toBe(false);
    expect(hasNewAnswers([user('q1'), answer('a1', 'stopped')])).toBe(false);
    expect(hasNewAnswers(asked)).toBe(true);
    expect(hasNewAnswers([...asked, compaction('c1', 'done')])).toBe(false);
    expect(hasNewAnswers([...asked, compaction('c1', 'error')])).toBe(true);
  });
});

describe('chatError', () => {
  it('passes on a provider error, and wraps anything else', () => {
    const err = new ProviderError('auth', 'Refused.');
    expect(chatError(err)).toBe(err);
    const wrapped = chatError(new Error('boom'));
    expect(wrapped.kind).toBe('unknown');
    expect(wrapped.message).toBe(CHAT_MESSAGES.unexpected);
    expect(wrapped.opts.detail).toBe('boom');
  });
});
