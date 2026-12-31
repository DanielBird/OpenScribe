import { describe, expect, it } from 'vitest';
import { z } from '../../../lib/zod';
import {
  agentMessage,
  apiError,
  droppedReply,
  heldReply,
  scriptedFetch,
  textBlock,
  toolUseBlock,
  type ScriptedReply,
} from '../../../testing/agent';
import { DEFAULT_FOUNDRY, STRONG_FOUNDRY } from '../../../testing/modelRoles';
import { ProviderError, technicalDetails } from '../../errors';
import { FOUNDRY_MESSAGES } from '../../foundry/errors';
import { claudeBaseUrl } from '../../foundry/resource';
import type { FoundryConnection, FoundryDeployment } from '../../foundry/types';
import { CLAUDE_MESSAGES, claudeProviderOn, createClaudeProvider } from '../claude';
import { claudeAgentOn, createClaudeAgent } from '../claudeAgent';
import { foundryModelId } from '../models';
import type { AgentProvider, AgentRunRequest, AgentTool } from '../types';
import { FOUNDRY_CLAUDE_BILLING, noDeployment } from './errors';
import { FOUNDRY_CLAUDE_OK, foundryService, verifyFoundryClaude } from './service';

const KEY = 'test-key-foundry-123';
const MODEL = DEFAULT_FOUNDRY.id;
const SETUP: FoundryConnection = {
  resource: 'contoso',
  auth: { kind: 'key', key: ` ${KEY} ` },
};
const DEPLOYMENT: FoundryDeployment = { name: 'team-claude', model: MODEL };
const MESSAGES_URL = `${claudeBaseUrl('contoso')}/v1/messages`;

const Schema = z.object({ ok: z.boolean() });
const OUTPUT = agentMessage([textBlock('{"ok":true}')]);

const structured = (signal?: AbortSignal) => ({
  system: 'Translate.',
  input: '{}',
  schema: Schema,
  schemaName: 'x',
  signal,
});

function setup(...replies: ScriptedReply[]) {
  const { fetch, requests } = scriptedFetch(replies);
  const service = foundryService(SETUP, DEPLOYMENT, { fetch, maxRetries: 0 });
  return {
    requests,
    provider: claudeProviderOn(service, MODEL),
    agent: claudeAgentOn(service, foundryModelId(MODEL)),
  };
}

const reply =
  (status: number, body: BodyInit, headers: Record<string, string> = {}): ScriptedReply =>
  () =>
    new Response(body, { status, headers: { 'content-type': 'application/json', ...headers } });

async function errorOf(p: Promise<unknown>): Promise<ProviderError> {
  try {
    await p;
  } catch (err) {
    if (err instanceof ProviderError) return err;
    throw err;
  }
  throw new Error('expected a ProviderError');
}

const errorFor = (...replies: ScriptedReply[]) =>
  errorOf(setup(...replies).provider.generateStructured(structured()));

const tool: AgentTool<{ query: string }> = {
  name: 'search_transcripts',
  description: 'Find turns.',
  input: z.object({ query: z.string() }),
  run: async ({ query }) => ({ content: `hits for ${query}`, activity: 'Searched' }),
};

const question = (overrides: Partial<AgentRunRequest> = {}): AgentRunRequest => ({
  instructions: 'You help a research team.',
  context: 'Project',
  tools: [tool as AgentTool],
  conversation: null,
  userMessage: 'Why?',
  maxIterations: 5,
  effort: 'high',
  signal: new AbortController().signal,
  onEvent: () => {},
  ...overrides,
});

describe('Claude in Foundry: requests', () => {
  it('sends a structured request to the resource, with the deployment as the model', async () => {
    const { provider, requests } = setup({ message: OUTPUT });
    expect([provider.id, provider.model]).toEqual(['foundry', MODEL]);
    await expect(provider.generateStructured(structured())).resolves.toEqual({ ok: true });

    const [request] = requests;
    expect(request!.url.split('?')[0]).toBe(MESSAGES_URL);
    expect(request!.headers.get('x-api-key')).toBe(KEY); // trimmed
    expect(request!.headers.get('anthropic-beta')).toBeNull();
    expect(request!.body).toMatchObject({
      model: 'team-claude',
      stream: true,
      output_config: { effort: 'medium', format: { type: 'json_schema' } },
    });
    expect(request!.body).not.toHaveProperty('betas');
    expect(request!.body).not.toHaveProperty('fallbacks');
  });

  it('otherwise sends what it sends Anthropic', async () => {
    const run = question();
    const bodies = async (ask: (opts: { fetch: typeof fetch }) => Promise<unknown>) => {
      const scripted = scriptedFetch([{ message: OUTPUT }]);
      await ask({ fetch: scripted.fetch });
      return scripted.requests[0]!.body;
    };
    const anthropic = { apiKey: KEY, model: MODEL };
    const pairs = [
      [
        await bodies((o) =>
          claudeProviderOn(foundryService(SETUP, DEPLOYMENT, o), MODEL).generateStructured(
            structured(),
          ),
        ),
        await bodies((o) =>
          createClaudeProvider({ ...anthropic, ...o }).generateStructured(structured()),
        ),
      ],
      [
        await bodies((o) => claudeAgentOn(foundryService(SETUP, DEPLOYMENT, o), MODEL).run(run)),
        await bodies((o) => createClaudeAgent({ ...anthropic, ...o }).run(run)),
      ],
    ] as const;
    for (const [onFoundry, onAnthropic] of pairs) {
      const { fallbacks, ...same } = onAnthropic;
      expect(fallbacks).toBe('default');
      expect(onFoundry).toEqual({ ...same, model: 'team-claude' });
    }
  });

  it('runs the agent’s tools, and sends every request to the deployment', async () => {
    const { agent, requests } = setup(
      { message: agentMessage([toolUseBlock('tu_1', tool.name, { query: 'night' })]) },
      { message: agentMessage([textBlock('By the bed.')]) },
    );
    const result = await agent.run(question());
    expect(result.text).toBe('By the bed.');
    expect(requests.map((r) => r.body.model)).toEqual(['team-claude', 'team-claude']);
    expect(requests.every((r) => r.headers.get('anthropic-beta') === null)).toBe(true);
    expect(JSON.stringify(requests[1]!.body.messages)).toContain('hits for night');
  });

  it('keeps a conversation to the chat’s model, on Foundry', async () => {
    const { agent } = setup({ message: agentMessage([textBlock('Yes.')]) });
    expect(agent.model).toBe(DEFAULT_FOUNDRY.projectId);
    const { conversation } = await agent.run(question());

    const service = foundryService(SETUP, DEPLOYMENT);
    const others: AgentProvider[] = [
      claudeAgentOn(service, foundryModelId(STRONG_FOUNDRY.id)),
      createClaudeAgent({ apiKey: KEY, model: MODEL }),
    ];
    for (const other of others) {
      await expect(other.run(question({ conversation }))).rejects.toThrow(/can't continue on/);
    }
  });
});

describe('Claude in Foundry: failures', () => {
  it.each([
    [401, 'auth', FOUNDRY_MESSAGES.auth, 'settings'],
    [403, 'auth', FOUNDRY_MESSAGES.forbidden, undefined],
    [404, 'validation', noDeployment('team-claude'), 'settings'],
    [408, 'server', FOUNDRY_MESSAGES.server, undefined],
    [409, 'unknown', FOUNDRY_MESSAGES.unexpected, undefined],
    [429, 'rate_limit', FOUNDRY_MESSAGES.rateLimit, undefined],
    [500, 'server', FOUNDRY_MESSAGES.server, undefined],
    [529, 'server', FOUNDRY_MESSAGES.server, undefined],
  ] as const)('maps HTTP %i to `%s`', async (status, kind, message, fixIn) => {
    const err = await errorFor({ status, body: apiError('api_error', 'No.') });
    expect(err.kind).toBe(kind);
    expect(err.userMessage).toBe(message);
    expect(err.opts).toMatchObject({ status, detail: 'api_error: No.' });
    expect(err.opts.fixIn).toBe(fixIn);
    expect(err.lasting).toBe([401, 403, 404, 429].includes(status));
  });

  it.each([400, 413, 422])('gives the reason for a %i', async (status) => {
    const err = await errorFor({ status, body: apiError('invalid_request_error', 'Too long.') });
    expect(err.kind).toBe('validation');
    expect(err.userMessage).toBe("Microsoft Foundry couldn't process the request: Too long.");
    expect(err.opts.status).toBe(status);
  });

  it('reads Azure’s own errors, with the request id Microsoft asks for', async () => {
    const body = { error: { code: 'DeploymentNotFound', message: 'No such deployment.' } };
    const err = await errorFor(
      reply(404, JSON.stringify(body), { 'apim-request-id': 'abc-1', 'request-id': 'req-2' }),
    );
    expect(technicalDetails(err)).toBe(
      'validation · HTTP 404\nDeploymentNotFound: No such deployment. (request abc-1)',
    );
  });

  it('reads a body that isn’t JSON, and leaves a web page out', async () => {
    const plain = await errorFor(reply(502, 'Bad gateway', { 'request-id': 'req-2' }));
    expect(plain.opts.detail).toBe('Bad gateway (request req-2)');
    const page = await errorFor(reply(400, '<html>Blocked</html>'));
    expect(page.userMessage).toBe("Microsoft Foundry couldn't process the request.");
    expect(page.opts.detail).toBeUndefined();
  });

  it.each([
    ['overloaded_error', 'server', FOUNDRY_MESSAGES.server],
    ['api_error', 'server', FOUNDRY_MESSAGES.server],
    ['timeout_error', 'server', FOUNDRY_MESSAGES.server],
    ['rate_limit_error', 'rate_limit', FOUNDRY_MESSAGES.rateLimit],
    ['invalid_request_error', 'unknown', FOUNDRY_MESSAGES.unexpected],
  ] as const)('maps `%s` part-way through a reply to `%s`', async (type, kind, message) => {
    const err = await errorFor({ message: OUTPUT, error: { type, message: 'Stopped.' } });
    expect([err.kind, err.userMessage]).toEqual([kind, message]);
    expect(err.opts).toMatchObject({ detail: `${type}: Stopped.` });
    expect(err.opts.status).toBeUndefined();
    expect(err.lasting).toBe(kind === 'rate_limit');
  });

  it.each([400, 413, 422, 502])('says nothing of a missing body for a %i', async (status) => {
    const err = await errorFor(reply(status, ''));
    expect(err.userMessage).toBe(
      status === 502 ? FOUNDRY_MESSAGES.server : "Microsoft Foundry couldn't process the request.",
    );
    expect(err.opts.detail).toBeUndefined();
  });

  it('maps a billing failure to `quota`, whatever its status', async () => {
    const type = 'billing_error';
    const replies: ScriptedReply[] = [
      { status: 400, body: apiError(type, 'Unpaid.') },
      { status: 402, body: apiError('api_error', 'Unpaid.') },
      { message: OUTPUT, error: { type, message: 'Unpaid.' } },
    ];
    for (const scripted of replies) {
      const err = await errorFor(scripted);
      expect([err.kind, err.userMessage]).toEqual(['quota', FOUNDRY_CLAUDE_BILLING]);
      expect(err.opts.detail).toContain('Unpaid.');
    }
  });

  it('says the resource can’t be reached when the connection drops part-way', async () => {
    const expected = ['network', FOUNDRY_MESSAGES.network];
    const err = await errorFor(droppedReply(OUTPUT));
    expect([err.kind, err.userMessage]).toEqual(expected);

    const { agent, requests } = setup(droppedReply(OUTPUT));
    const agentErr = await errorOf(agent.run(question()));
    expect([agentErr.kind, agentErr.userMessage]).toEqual(expected);
    expect(requests).toHaveLength(1);
  });

  it('ends a refusal as `refused`', async () => {
    const refusal = agentMessage([], { stop_reason: 'refusal' });
    const err = await errorFor({ message: refusal });
    expect([err.kind, err.userMessage]).toEqual(['refused', CLAUDE_MESSAGES.refused]);
    const { agent } = setup({ message: refusal });
    expect((await errorOf(agent.run(question()))).kind).toBe('refused');
  });

  it('says when the resource can’t be reached', async () => {
    const err = await errorFor(() => Promise.reject(new TypeError('Failed to fetch')));
    expect([err.kind, err.userMessage]).toEqual(['network', FOUNDRY_MESSAGES.network]);
  });

  it('maps a cancel before and during the reply to `aborted`', async () => {
    const before = new AbortController();
    const waiting: ScriptedReply = (_, signal) =>
      new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
        before.abort();
      });
    const first = setup(waiting).provider.generateStructured(structured(before.signal));
    expect((await errorOf(first)).kind).toBe('aborted');

    const during = new AbortController();
    const held = heldReply(OUTPUT, () => during.abort());
    const second = setup(held).agent.run(question({ signal: during.signal }));
    expect((await errorOf(second)).kind).toBe('aborted');
  });

  it.each([400, 401, 404, 500])('never puts the key in a %i', async (status) => {
    // The second key is where the message is cut off.
    const body = apiError('api_error', `Key ${KEY} ${'x'.repeat(165)}${KEY} is wrong.`);
    const err = await errorFor({ status, body });
    const shown = `${err.message} ${err.userMessage} ${technicalDetails(err)}`;
    expect(shown).toContain('[redacted]');
    expect(shown).not.toContain(KEY.slice(0, 6));
  });
});

describe('verifyFoundryClaude', () => {
  const { signal } = new AbortController();
  const verify = (scripted: ScriptedReply, on = signal, connection = SETUP) => {
    const { fetch, requests } = scriptedFetch([scripted]);
    const result = verifyFoundryClaude(connection, DEPLOYMENT, on, { fetch, maxRetries: 0 });
    return { result, requests };
  };

  it('counts the tokens of one word on the deployment', async () => {
    const { result, requests } = verify({ status: 200, body: { input_tokens: 8 } });
    expect(await result).toEqual({ ok: true, message: FOUNDRY_CLAUDE_OK });
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url.split('?')[0]).toBe(`${MESSAGES_URL}/count_tokens`);
    expect(requests[0]!.headers.get('x-api-key')).toBe(KEY);
    expect(requests[0]!.body).toEqual({
      model: 'team-claude',
      messages: [{ role: 'user', content: 'Hi' }],
    });
  });

  it.each([
    [401, FOUNDRY_MESSAGES.auth],
    [403, FOUNDRY_MESSAGES.forbidden],
    [404, noDeployment('team-claude')],
    [429, FOUNDRY_MESSAGES.rateLimit],
  ])('explains a %i', async (status, message) => {
    const { result } = verify({ status, body: apiError('api_error', `Not ${KEY}.`) });
    expect(await result).toEqual({ ok: false, message });
  });

  it('is sent once, without the SDK’s repeats', async () => {
    const { fetch, requests } = scriptedFetch([
      { status: 503, body: apiError('api_error', 'Down.') },
    ]);
    const result = await verifyFoundryClaude(SETUP, DEPLOYMENT, signal, { fetch });
    expect(result).toEqual({ ok: false, message: FOUNDRY_MESSAGES.server });
    expect(requests).toHaveLength(1);
  });

  it('asks for a key without calling the API when it is empty', async () => {
    const noKey: FoundryConnection = { ...SETUP, auth: { kind: 'key', key: ' ' } };
    const { result, requests } = verify({ status: 200, body: {} }, signal, noKey);
    expect(await result).toEqual({ ok: false, message: CLAUDE_MESSAGES.keyEmpty });
    expect(requests).toHaveLength(0);
  });

  it('rejects only when it is cancelled', async () => {
    const offline = verify(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await offline.result).toEqual({ ok: false, message: FOUNDRY_MESSAGES.network });

    const controller = new AbortController();
    const { result } = verify((_, s) => {
      return new Promise<Response>((_resolve, reject) => {
        s?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
        controller.abort();
      });
    }, controller.signal);
    expect((await errorOf(result)).kind).toBe('aborted');
  });
});
