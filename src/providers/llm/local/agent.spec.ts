import { describe, expect, it, vi } from 'vitest';
import { z } from '../../../lib/zod';
import {
  fakeLlmBridge,
  textTokens,
  tok,
  type ScriptedReply,
} from '../../../testing/localLlmBridge';
import { ProviderError } from '../../errors';
import { createConversations } from '../agentLoop';
import { LOCAL_MODEL } from '../models';
import type { AgentEffort, AgentEvent, AgentRunRequest, AgentTool } from '../types';
import { createLocalAgent, NO_ROOM, roughTokens } from './agent';
import { LocalLlmError, type LocalLlmRequest } from './bridge';

const Q = tok('<|"|>', true);
const thought = (text: string) => [
  tok('<|channel>', true),
  tok(`thought\n${text}`),
  tok('<channel|>', true),
];
const call = (...body: ReturnType<typeof tok>[]) => [
  tok('<|tool_call>', true),
  ...body,
  tok('<tool_call|>', true),
];

function themesTool(content = 'Cost; Time.') {
  const run = vi.fn(() => Promise.resolve({ content, activity: 'Listed the themes' }));
  const tool: AgentTool = {
    name: 'list_themes',
    description: "The project's themes.",
    input: z.object({}),
    run,
  };
  return { tool, run };
}

const searchTool: AgentTool<{ query: string }> = {
  name: 'search_transcripts',
  description: 'Search.',
  input: z.object({ query: z.string() }),
  run: (input) =>
    Promise.resolve({ content: `Hits for ${input.query}`, activity: `Searched ${input.query}` }),
};

function setup(replies: ScriptedReply[]) {
  const bridge = fakeLlmBridge(replies);
  const agent = createLocalAgent({ bridge, model: LOCAL_MODEL.id });
  return { bridge, agent };
}

function request(
  tools: readonly AgentTool[],
  overrides: Partial<AgentRunRequest> = {},
): { req: AgentRunRequest; events: AgentEvent[] } {
  const events: AgentEvent[] = [];
  return {
    events,
    req: {
      instructions: 'You answer about the project.',
      context: 'Sessions: s1.',
      tools,
      conversation: null,
      userMessage: 'What came up?',
      maxIterations: 10,
      effort: 'medium',
      signal: new AbortController().signal,
      onEvent: (e) => events.push(e),
      ...overrides,
    },
  };
}

const promptOf = (r: LocalLlmRequest | undefined) =>
  (r?.segments ?? []).map((s) => s.text).join('');
const streamed = (events: AgentEvent[]) =>
  events.flatMap((e) => (e.type === 'text' ? [e.delta] : [])).join('');

describe('createLocalAgent', () => {
  it('answers, streaming the text and never the thought', async () => {
    const { agent, bridge } = setup([
      { tokens: [...thought('Think hard.'), ...textTokens('Mostly the budget.')] },
    ]);
    const { req, events } = request([themesTool().tool]);
    const result = await agent.run(req);
    expect(result.text).toBe('Mostly the budget.');
    expect(result.stopped).toBe('done');
    expect(streamed(events)).toBe('Mostly the budget.');
    expect(JSON.stringify(events)).not.toContain('Think hard');

    const sent = bridge.requests[0]?.request;
    expect(sent?.maxTokens).toBe(LOCAL_MODEL.replyTokens.chat);
    expect(sent?.lazyGrammar?.triggers).toEqual(['<|tool_call>']);
    expect(sent?.lazyGrammar?.grammar).toContain('"list_themes"');
    expect(sent?.grammar).toBeUndefined();
    expect(promptOf(sent)).toContain(
      '<|turn>system\n<|think|>\nYou answer about the project.\n\nSessions: s1.<|tool>declaration:list_themes{',
    );
  });

  it('runs a call, sends its result, then answers', async () => {
    const { tool, run } = themesTool();
    const { agent, bridge } = setup([
      { tokens: [...thought('Look first.'), ...call(tok('call:list_themes{}'))] },
      { tokens: [...thought('Found.'), ...textTokens('Two themes.')] },
    ]);
    const { req, events } = request([tool]);
    const result = await agent.run(req);
    expect(run).toHaveBeenCalledOnce();
    expect(result.text).toBe('Two themes.');
    expect(events.filter((e) => e.type === 'tool')).toEqual([
      { type: 'tool', name: 'list_themes', activity: 'Listed the themes', isError: false },
    ]);
    const second = promptOf(bridge.requests[1]?.request);
    expect(second).toContain(
      '<|turn>model\n<|channel>thought\nLook first.\n<channel|><|tool_call>call:list_themes{}<tool_call|>' +
        '<|tool_response>response:list_themes{value:<|"|>Cost; Time.<|"|>}<tool_response|>',
    );
    // Thinking on after the results: the prompt opened the thought.
    expect(second.endsWith('<tool_response|><|channel>thought\n')).toBe(true);
  });

  it('reads string arguments from the quote tokens', async () => {
    const { agent, bridge } = setup([
      { tokens: call(tok('call:search_transcripts{query:'), Q, tok('budget cuts'), Q, tok('}')) },
      { tokens: textTokens('Done.') },
    ]);
    const { req, events } = request([searchTool], { effort: 'low' });
    await agent.run(req);
    expect(events.find((e) => e.type === 'tool')).toMatchObject({
      activity: 'Searched budget cuts',
    });
    expect(promptOf(bridge.requests[1]?.request)).toContain(
      '<|tool_response>response:search_transcripts{value:<|"|>Hits for budget cuts<|"|>}',
    );
  });

  it('sends a malformed call again once, taking back what it streamed', async () => {
    const { tool, run } = themesTool();
    const { agent, bridge } = setup([
      { tokens: [...textTokens('Hm.'), ...call(tok('call:list_themes{'))] },
      { tokens: call(tok('call:list_themes{}')) },
      { tokens: textTokens('Done.') },
    ]);
    const { req, events } = request([tool], { effort: 'low' });
    const result = await agent.run(req);
    expect(run).toHaveBeenCalledOnce();
    expect(events.find((e) => e.type === 'retry')).toEqual({ type: 'retry', discard: 3 });
    expect(result.text).toBe('Done.');
    expect(bridge.requests).toHaveLength(3);
  });

  it('fails with bad_output after a second malformed call', async () => {
    const bad = { tokens: call(tok('call:list_themes')) };
    const { agent } = setup([bad, bad]);
    const err = await agent.run(request([themesTool().tool]).req).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe('bad_output');
  });

  it('keeps a call marker written as text: no tool runs', async () => {
    const { tool, run } = themesTool();
    const { agent } = setup([
      { tokens: textTokens('She typed <|tool_call>call:list_themes{}<tool_call|>.') },
    ]);
    const result = await agent.run(request([tool]).req);
    expect(run).not.toHaveBeenCalled();
    expect(result.text).toBe('She typed <|tool_call>call:list_themes{}<tool_call|>.');
  });

  it.each([
    ['low', false],
    ['medium', true],
    ['high', true],
  ] as [AgentEffort, boolean][])('thinks at %s effort: %s', async (effort, thinks) => {
    const { agent, bridge } = setup([{ tokens: textTokens('Yes.') }]);
    await agent.run(request([], { effort }).req);
    const prompt = promptOf(bridge.requests[0]?.request);
    expect(prompt.includes('<|think|>')).toBe(thinks);
    expect(prompt.endsWith('<|turn>model\n<|channel>thought\n<channel|>')).toBe(!thinks);
    // No tools: no lazy grammar.
    expect(bridge.requests[0]?.request.lazyGrammar).toBeUndefined();
  });

  it('reports usage with the reused prefix as cached', async () => {
    const { agent } = setup([
      {
        tokens: textTokens('Yes.'),
        usage: { promptTokens: 3202, cachedTokens: 3174, outputTokens: 12 },
      },
    ]);
    const { req, events } = request([]);
    const result = await agent.run(req);
    expect(result.usage).toEqual({
      inputTokens: 28,
      outputTokens: 12,
      cacheReadTokens: 3174,
      cacheWriteTokens: 0,
    });
    expect(events.filter((e) => e.type === 'usage')).toHaveLength(1);
  });

  it('stops at the reply cap without a call as the limit, and with one as bad_output', async () => {
    const { agent } = setup([
      { tokens: textTokens('A long'), stop: 'length' },
      { tokens: call(tok('call:list_themes{')).slice(0, 2), stop: 'length' },
    ]);
    expect((await agent.run(request([]).req)).stopped).toBe('limit');
    const err = await agent.run(request([themesTool().tool]).req).catch((e: unknown) => e);
    expect((err as ProviderError).kind).toBe('bad_output');
  });

  describe('the room guard (decision 6)', () => {
    it('answers a call as spent once little room is left, without running it', async () => {
      const { tool, run } = themesTool();
      const { agent } = setup([
        {
          tokens: call(tok('call:list_themes{}')),
          usage: { promptTokens: 52_000, outputTokens: 20 },
        },
        { tokens: textTokens('With what I have.') },
      ]);
      const { req, events } = request([tool], { effort: 'low' });
      const result = await agent.run(req);
      expect(run).not.toHaveBeenCalled();
      expect(events.find((e) => e.type === 'tool')).toEqual({
        type: 'tool',
        name: 'list_themes',
        activity: NO_ROOM,
        isError: true,
      });
      expect(result.text).toBe('With what I have.');
    });

    it('answers a result too large for what is left as spent', async () => {
      const { tool, run } = themesTool('x'.repeat(60_000));
      const { agent, bridge } = setup([
        { tokens: call(tok('call:list_themes{}')), usage: { promptTokens: 40_000 } },
        { tokens: textTokens('Short.') },
      ]);
      await agent.run(request([tool]).req);
      expect(run).toHaveBeenCalledOnce();
      expect(promptOf(bridge.requests[1]?.request)).toContain(
        `response:list_themes{error:<|"|>${NO_ROOM}<|"|>}`,
      );
    });

    it('lets results through while there is room', async () => {
      const { tool } = themesTool();
      const { agent, bridge } = setup([
        { tokens: call(tok('call:list_themes{}')), usage: { promptTokens: 2_000 } },
        { tokens: textTokens('Fine.') },
      ]);
      await agent.run(request([tool]).req);
      expect(promptOf(bridge.requests[1]?.request)).toContain('{value:<|"|>Cost; Time.<|"|>}');
    });

    it('estimates tokens high', () => {
      expect(roughTokens('abcdef')).toBe(2);
      expect(roughTokens('会議の予算')).toBe(5);
    });
  });

  it('words too-long for the chat, with /compact only when there is something to compact', async () => {
    const tooLong = { error: new LocalLlmError('too-long', 'x') };
    const { agent } = setup([tooLong, tooLong]);
    const conversation = agent.resume([{ question: 'What came up?', answer: 'The budget.' }]);
    const errorFor = async (overrides: Partial<AgentRunRequest>) =>
      (await agent.run(request([], overrides).req).catch((e: unknown) => e)) as ProviderError;

    const later = await errorFor({ conversation });
    expect(later.opts.local).toBe('too-long');
    expect(later.userMessage).toMatch(/This chat is too long for Gemma.*\/compact/);
    const first = await errorFor({});
    expect(first.opts.local).toBe('too-long');
    expect(first.userMessage).not.toContain('/compact');
  });

  it('is aborted when stopped', async () => {
    const ctrl = new AbortController();
    const { agent, bridge } = setup([{ tokens: textTokens('Partly') }]);
    bridge.midway = () => ctrl.abort();
    const err = (await agent
      .run(request([], { signal: ctrl.signal }).req)
      .catch((e: unknown) => e)) as ProviderError;
    expect(err.kind).toBe('aborted');
  });

  it('resumes a saved chat as text, and continues it', async () => {
    const { agent, bridge } = setup([{ tokens: textTokens('Anna.') }]);
    const conversation = agent.resume([{ question: 'What came up?', answer: 'The budget.' }]);
    const result = await agent.run(
      request([], { conversation, userMessage: 'Who?', effort: 'low' }).req,
    );
    expect(promptOf(bridge.requests[0]?.request)).toContain(
      '<|turn>user\nWhat came up?<turn|>\n<|turn>model\nThe budget.<turn|>\n<|turn>user\nWho?<turn|>\n',
    );
    expect(result.conversation.model).toBe(LOCAL_MODEL.id);
  });

  it('refuses a conversation it didn’t make', async () => {
    const other = createConversations<string>('geminiAgent').make(LOCAL_MODEL.id, []);
    const { agent } = setup([]);
    await expect(agent.run(request([], { conversation: other }).req)).rejects.toThrow(
      /unknown conversation/,
    );
  });
});
