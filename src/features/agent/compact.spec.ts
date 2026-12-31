import { describe, expect, it } from 'vitest';
import { ProviderError } from '../../providers/errors';
import { createClaudeAgent } from '../../providers/llm/claudeAgent';
import { createGeminiAgent } from '../../providers/llm/geminiAgent';
import { createLocalAgent } from '../../providers/llm/local/agent';
import { LocalLlmError } from '../../providers/llm/local/bridge';
import { LOCAL_MODEL } from '../../providers/llm/models';
import type {
  AgentConversation,
  AgentEffort,
  AgentExchange,
  AgentProvider,
} from '../../providers/llm/types';
import {
  agentMessage,
  scriptedFetch,
  textBlock,
  thinkingBlock,
  toolUseBlock,
  type ScriptedReply,
} from '../../testing/agent';
import { makeAgentCorpus } from '../../testing/agentCorpus';
import { geminiTurn, scriptedGeminiFetch, textPart } from '../../testing/geminiAgent';
import { fakeLlmBridge, textTokens } from '../../testing/localLlmBridge';
import { DEFAULT_CLAUDE, DEFAULT_GEMINI } from '../../testing/modelRoles';
import { askProject } from './ask';
import {
  COMPACT_MESSAGES,
  COMPACTED_LEAD,
  compactChat,
  compactedHistory,
  compactPrompt,
} from './compact';
import { DEFAULT_AGENT_LIMITS } from './limits';
import { TOOL_BUDGET_REACHED } from './tools';

const corpus = makeAgentCorpus();
const CONTEXT = 'Sessions (3): …';
const SUMMARY = 'You asked who charges at night: Mary, by the bed (s1).';

type Body = Record<string, unknown>;
type Message = { role: string; content: unknown };

function claude(replies: readonly ScriptedReply[]) {
  const scripted = scriptedFetch(replies);
  const provider = createClaudeAgent({
    apiKey: 'test-key',
    model: DEFAULT_CLAUDE.id,
    fetch: scripted.fetch,
    maxRetries: 0,
  });
  return { provider, ...scripted };
}

const ask = (provider: AgentProvider, conversation: AgentConversation | null, question: string) =>
  askProject({
    provider,
    corpus,
    context: CONTEXT,
    conversation,
    question,
    effort: 'medium',
    limits: DEFAULT_AGENT_LIMITS,
    signal: new AbortController().signal,
    onEvent: () => {},
  });

const compact = (
  provider: AgentProvider,
  conversation: AgentConversation,
  focus = '',
  effort: AgentEffort = 'medium',
) =>
  compactChat({
    provider,
    corpus,
    context: CONTEXT,
    conversation,
    history: [],
    focus,
    effort,
    signal: new AbortController().signal,
    onEvent: () => {},
  });

const messagesOf = (body: Body) => body.messages as Message[];

describe('compactPrompt', () => {
  it('adds what to keep, when there is something', () => {
    expect(compactPrompt('')).toBe(compactPrompt('  '));
    expect(compactPrompt('the charging quotes')).toBe(
      `${compactPrompt('')}\n\nThe researcher asked you to keep this in particular: the charging quotes`,
    );
  });
});

describe('compactedHistory', () => {
  it('puts the summary first, as the answer to the lead', () => {
    expect(compactedHistory(SUMMARY, [{ question: 'Who?', answer: 'Mary.' }])).toEqual([
      { question: COMPACTED_LEAD, answer: SUMMARY },
      { question: 'Who?', answer: 'Mary.' },
    ]);
  });
});

describe('compactChat', () => {
  it('asks for the summary on the same prefix, then goes on from the summary alone (Claude)', async () => {
    const { provider, requests } = claude([
      { message: agentMessage([thinkingBlock('sig-1'), textBlock('Mary, by the bed.')]) },
      { message: agentMessage([thinkingBlock('sig-2'), textBlock(` ${SUMMARY}\n`)]) },
      { message: agentMessage([textBlock('Her husband.')]) },
    ]);
    const first = await ask(provider, null, 'Who charges at night?');
    const result = await compact(provider, first.conversation, 'the charging quotes');

    expect(result.summary).toBe(SUMMARY);
    const [asked, summarised] = requests.map((r) => r.body);
    // The cached prefix holds: nothing before the messages changes, and neither does what would drop their cache.
    for (const key of ['model', 'system', 'tools', 'thinking', 'output_config', 'cache_control']) {
      expect(summarised![key]).toEqual(asked![key]);
    }
    expect(summarised).not.toHaveProperty('tool_choice');
    // The conversation as it was, its thinking included, then the prompt.
    const sent = messagesOf(summarised!);
    expect(sent).toHaveLength(3);
    expect(sent[0]).toEqual(messagesOf(asked!)[0]);
    expect(sent[1]).toMatchObject({
      role: 'assistant',
      content: [{ type: 'thinking', signature: 'sig-1' }, { type: 'text' }],
    });
    expect(sent[2]).toEqual({ role: 'user', content: compactPrompt('the charging quotes') });

    await ask(provider, result.conversation, 'Who helps?');
    expect(messagesOf(requests[2]!.body)).toEqual([
      { role: 'user', content: COMPACTED_LEAD },
      { role: 'assistant', content: [{ type: 'text', text: SUMMARY }] },
      { role: 'user', content: 'Who helps?' },
    ]);
    expect(requests[2]!.body.system).toEqual(asked!.system);
    expect(requests[2]!.body.tools).toEqual(asked!.tools);
  });

  it('sends the effort it is given (D48)', async () => {
    const { provider, requests } = claude([
      { message: agentMessage([textBlock('Mary.')]) },
      { message: agentMessage([textBlock(SUMMARY)]) },
    ]);
    const first = await ask(provider, null, 'Who?');
    await compact(provider, first.conversation, '', 'high');
    expect(requests[1]!.body).toMatchObject({ output_config: { effort: 'high' } });
  });

  it('answers a tool call with the budget reply, then takes the summary', async () => {
    const { provider, requests } = claude([
      { message: agentMessage([textBlock('Mary.')]) },
      { message: agentMessage([toolUseBlock('tu_1', 'search_transcripts', { query: 'bed' })]) },
      { message: agentMessage([textBlock(SUMMARY)]) },
    ]);
    const first = await ask(provider, null, 'Who?');
    const result = await compact(provider, first.conversation);

    expect(result.summary).toBe(SUMMARY);
    const results = messagesOf(requests[2]!.body).at(-1)!.content as { content: string }[];
    expect(results[0]!.content).toBe(TOOL_BUDGET_REACHED);
  });

  it('throws when there is no summary, or it stopped at a limit', async () => {
    const { provider } = claude([
      { message: agentMessage([textBlock('Mary.')]) },
      { message: agentMessage([textBlock('  ')]) },
      { message: agentMessage([textBlock('Half a summ')], { stop_reason: 'max_tokens' }) },
    ]);
    const first = await ask(provider, null, 'Who?');

    for (const _ of [1, 2]) {
      const error = await compact(provider, first.conversation).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ProviderError);
      expect(error).toMatchObject({ kind: 'bad_output', userMessage: COMPACT_MESSAGES.noSummary });
    }
  });

  it('refuses a summary that stopped for a reason it does not know (audit UPD-3)', async () => {
    const { provider } = claude([
      { message: agentMessage([textBlock('Mary.')]) },
      { message: agentMessage([textBlock('Half a summ')], { stop_reason: 'something_new' }) },
      { message: agentMessage([textBlock(SUMMARY)]) },
    ]);
    const first = await ask(provider, null, 'Who?');

    const error = await compact(provider, first.conversation).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ kind: 'bad_output' });
    // The chat is as it was, so it can be compacted again.
    expect((await compact(provider, first.conversation)).summary).toBe(SUMMARY);
  });

  it('goes on from the summary alone with Gemini, its turns still alternating', async () => {
    const { fetch, requests } = scriptedGeminiFetch([
      { response: geminiTurn([textPart('Mary, by the bed.', 'sig-a')]) },
      { response: geminiTurn([textPart(SUMMARY)]) },
      { response: geminiTurn([textPart('Her husband.')]) },
    ]);
    const provider = createGeminiAgent({
      apiKey: 'test-key',
      model: DEFAULT_GEMINI.id,
      fetch,
      maxRetries: 0,
    });
    const first = await ask(provider, null, 'Who charges at night?');
    const result = await compact(provider, first.conversation);
    await ask(provider, result.conversation, 'Who helps?');

    const [asked, summarised, after] = requests.map((r) => r.body);
    for (const key of ['systemInstruction', 'tools', 'generationConfig']) {
      expect(summarised![key]).toEqual(asked![key]);
    }
    expect(summarised).not.toHaveProperty('toolConfig');
    expect((summarised!.contents as unknown[]).at(-1)).toEqual({
      role: 'user',
      parts: [{ text: compactPrompt('') }],
    });
    expect(after!.contents).toEqual([
      { role: 'user', parts: [{ text: COMPACTED_LEAD }] },
      { role: 'model', parts: [{ text: SUMMARY }] },
      { role: 'user', parts: [{ text: 'Who helps?' }] },
    ]);
  });
});

describe('compactChat, when the chat is too long for its model (audit BUG-4)', () => {
  /** Gemma, whose worker refuses a prompt that leaves no room for the reply, at 4 characters a token. */
  function gemma() {
    const bridge = fakeLlmBridge();
    const generate = bridge.generate.bind(bridge);
    /** The prompts that were read, and how many were refused. */
    const seen = { read: [] as string[], refused: 0 };
    bridge.generate = (request, opts) => {
      if (opts.signal.aborted) return generate(request, opts);
      const prompt = request.segments.map((s) => s.text).join('');
      if (prompt.length / 4 + request.maxTokens > LOCAL_MODEL.contextTokens) {
        seen.refused++;
        return Promise.reject(new LocalLlmError('too-long', 'no room'));
      }
      seen.read.push(prompt);
      bridge.replies.push({ tokens: textTokens(`Summary ${seen.read.length}.`) });
      return generate(request, opts);
    };
    return { provider: createLocalAgent({ bridge, model: LOCAL_MODEL.id }), seen };
  }

  /** `count` questions, each about `tokens` long with its answer. */
  const exchanges = (count: number, tokens: number): AgentExchange[] =>
    Array.from({ length: count }, (_, i) => ({
      question: `Question ${i + 1}?`,
      answer: `Answer ${i + 1}. ${'word '.repeat((tokens * 4) / 5)}`,
    }));

  const run = (
    provider: AgentProvider,
    history: AgentExchange[],
    conversation: AgentConversation | null = null,
    signal = new AbortController().signal,
    onUsage: () => void = () => {},
  ) =>
    compactChat({
      provider,
      corpus,
      context: CONTEXT,
      conversation,
      history,
      focus: 'the charging quotes',
      effort: 'medium',
      signal,
      onEvent: (e) => {
        if (e.type === 'usage') onUsage();
      },
    });

  const questionsIn = (prompt: string) =>
    [...prompt.matchAll(/Question (\d+)\?/g)].map((m) => +m[1]!);

  it('summarises it in parts, each from the summary before it, and loses no question', async () => {
    const { provider, seen } = gemma();
    const history = exchanges(29, 2000);
    let usages = 0;
    const result = await run(provider, history, null, undefined, () => usages++);

    expect(seen.read.length).toBeGreaterThan(1);
    expect(seen.read.flatMap(questionsIn)).toEqual(history.map((_, i) => i + 1));
    seen.read.forEach((prompt, i) => {
      expect(prompt).toContain(compactPrompt('the charging quotes'));
      if (i > 0) expect(prompt).toContain(`Summary ${i}.`);
    });
    expect(result.summary).toBe(`Summary ${seen.read.length}.`);
    expect(usages).toBe(seen.read.length);

    // A question fits again, and starts from the last summary alone.
    await ask(provider, result.conversation, 'Who helps?');
    expect(questionsIn(seen.read.at(-1)!)).toEqual([]);
    expect(seen.read.at(-1)).toContain(result.summary);
  });

  it('leaves the tool results behind first, and keeps the chat whole if that is enough', async () => {
    const { provider, seen } = gemma();
    const history = exchanges(3, 2000);
    const withResults = provider.resume([
      ...history,
      { question: 'What the tools found', answer: 'hit '.repeat(60_000) },
    ]);
    const result = await run(provider, history, withResults);
    expect(result.summary).toBe('Summary 1.');
    expect(seen).toMatchObject({ refused: 1 });
    expect(questionsIn(seen.read[0]!)).toEqual([1, 2, 3]);
  });

  it("says so, without suggesting /compact, when one question alone doesn't fit", async () => {
    const { provider } = gemma();
    const error = await run(provider, exchanges(2, 70_000)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ kind: 'validation', userMessage: COMPACT_MESSAGES.tooLong });
    expect(COMPACT_MESSAGES.tooLong).not.toContain('/compact');
  });

  it('stops between parts when cancelled', async () => {
    const { provider, seen } = gemma();
    const controller = new AbortController();
    const error = await run(provider, exchanges(29, 2000), null, controller.signal, () =>
      controller.abort(),
    ).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'aborted' });
    expect(seen.read).toHaveLength(1);
  });

  it('does not try again after another error', async () => {
    const bridge = fakeLlmBridge([{ error: new LocalLlmError('gpu', 'x') }]);
    const provider = createLocalAgent({ bridge, model: LOCAL_MODEL.id });
    const error = await run(provider, exchanges(4, 10)).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'server' });
    expect(bridge.requests).toHaveLength(1);
  });
});
