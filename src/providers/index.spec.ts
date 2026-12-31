import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeLlmBridge, textTokens } from '../testing/localLlmBridge';
import {
  DEFAULT_CLAUDE,
  DEFAULT_FOUNDRY,
  DEFAULT_GEMINI,
  STRONG_FOUNDRY,
} from '../testing/modelRoles';
import {
  getAgentProvider,
  getLlmProvider,
  getLocalLlmBridge,
  getTranscriptionProvider,
  setLocalLlmBridgeForTests,
  verifyFoundry,
} from './index';
import { FOUNDRY_MESSAGES } from './foundry/errors';
import type { FoundryClaudeSetup, FoundrySetup } from './foundry/types';
import { noDeployment } from './llm/foundry/errors';
import { FOUNDRY_CLAUDE_OK } from './llm/foundry/service';
import { LOCAL_MODEL } from './llm/models';
import { speechAborted } from './transcription/foundry/errors';
import { postSpeech } from './transcription/foundry/transport';
import { speechWorks } from './transcription/foundry/verify';

vi.mock('./transcription/foundry/transport', () => ({ postSpeech: vi.fn<typeof postSpeech>() }));

afterEach(() => {
  setLocalLlmBridgeForTests(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('Microsoft Foundry in the provider factories (D66)', () => {
  const foundry: FoundrySetup = {
    resource: 'contoso',
    auth: { kind: 'key', key: 'test-key' },
    deployments: { [DEFAULT_FOUNDRY.id]: 'team-claude' },
  };
  const MODEL = DEFAULT_FOUNDRY.id;
  const setup: FoundryClaudeSetup = {
    resource: foundry.resource,
    auth: foundry.auth,
    deployment: { name: 'team-claude', model: MODEL },
  };

  const wholeFile = ['wav', 'wave', 'mp3', 'mpga', 'flac', 'ogg', 'oga', 'opus'];
  it.each([
    ['the desktop app, which converts the recording', true, 36_000, undefined],
    ['the HTML file, as the recording is', false, 7200, wholeFile],
  ])('transcribes in %s', async (_build, desktop, maxDurationSec, extensions) => {
    vi.stubGlobal('__DESKTOP__', desktop);
    vi.resetModules(); // the module keeps its provider, and a real page has one build
    const providers = await import('./index');
    const provider = providers.getTranscriptionProvider('foundry');
    expect([provider.id, provider.model]).toEqual(['foundry', 'MAI-Transcribe-2.5']);
    expect(provider.limits.maxDurationSec).toBe(maxDurationSec);
    expect(provider.limits.accepts?.extensions).toEqual(extensions);
    expect(providers.getTranscriptionProvider('foundry')).toBe(provider); // one for every run
  });

  it('transcribes on this computer only in the desktop app, and never with ElevenLabs instead', () => {
    expect(() => getTranscriptionProvider('local')).toThrow(/only in the desktop app/);
    vi.stubGlobal('__DESKTOP__', true);
    expect(getTranscriptionProvider('local').id).toBe('local');
  });

  it('makes Claude on its deployment, named by its Claude model', () => {
    const provider = getLlmProvider({ id: 'foundry', setup });
    expect([provider.id, provider.model]).toEqual(['foundry', MODEL]);
    // A chat's model says that it runs in Foundry, so it can't go on at Anthropic.
    expect(getAgentProvider({ id: 'foundry', setup }).model).toBe(DEFAULT_FOUNDRY.projectId);
  });

  it('can’t be asked for without its own setup: `npm run typecheck` fails if one of these compiles', () => {
    const unsound = () => [
      // @ts-expect-error: no setup
      getLlmProvider({ id: 'foundry' }),
      // @ts-expect-error: a key and a model are another provider's setup
      getLlmProvider({ id: 'foundry', setup: { apiKey: 'test-key', model: MODEL } }),
      // @ts-expect-error: no deployment, so nothing says where the model runs
      getAgentProvider({ id: 'foundry', setup: foundry }),
      // @ts-expect-error: Foundry's setup for a provider that needs a key
      getAgentProvider({ id: 'claude', setup }),
    ];
    expect(unsound).toBeTypeOf('function');
  });

  it('sends each model to its own deployment', async () => {
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      sent.push((JSON.parse(String(init?.body)) as { model: unknown }).model);
      return Response.json({ error: { type: 'invalid_request_error' } }, { status: 400 });
    });
    const { z } = await import('../lib/zod');
    const request = { system: 's', input: 'i', schema: z.object({}), schemaName: 'x' };
    for (const deployment of [
      { name: 'team-opus', model: STRONG_FOUNDRY.id },
      { name: 'team-sonnet', model: DEFAULT_FOUNDRY.id },
    ] as const) {
      const provider = getLlmProvider({ id: 'foundry', setup: { ...setup, deployment } });
      await expect(provider.generateStructured(request)).rejects.toThrow();
    }
    expect(sent).toEqual(['team-opus', 'team-sonnet']);
  });

  it('verifies every deployment, each with its own result', async () => {
    vi.mocked(postSpeech).mockResolvedValueOnce({ status: 200, bodyText: '{}', requestId: null });
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) =>
      String(init?.body).includes('team-opus')
        ? Response.json({}, { status: 404 })
        : Response.json({ input_tokens: 8 }),
    );
    const deployments = { [STRONG_FOUNDRY.id]: 'team-opus', [DEFAULT_FOUNDRY.id]: 'team-sonnet' };
    const { signal } = new AbortController();
    expect(await verifyFoundry({ ...foundry, deployments }, signal)).toEqual({
      speech: { ok: true, message: speechWorks() },
      claude: [
        { model: DEFAULT_FOUNDRY.id, result: { ok: true, message: FOUNDRY_CLAUDE_OK } },
        { model: STRONG_FOUNDRY.id, result: { ok: false, message: noDeployment('team-opus') } },
      ],
    });
  });

  it('verifies transcription alone without a deployment of a model it offers', async () => {
    vi.mocked(postSpeech).mockResolvedValueOnce({ status: 200, bodyText: '{}', requestId: null });
    const fetched = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetched);
    const { signal } = new AbortController();
    expect(await verifyFoundry({ ...foundry, deployments: {} }, signal)).toEqual({
      speech: { ok: true, message: speechWorks() },
      claude: [],
    });
    expect(fetched).not.toHaveBeenCalled();
  });

  it('verifies both halves, whatever the other one finds', async () => {
    const speech = (status: number) =>
      vi.mocked(postSpeech).mockResolvedValueOnce({ status, bodyText: '{}', requestId: null });
    const claude = (status: number) =>
      vi.stubGlobal('fetch', async () => Response.json({ input_tokens: 8 }, { status }));
    const { signal } = new AbortController();
    const verify = () => verifyFoundry(foundry, signal);
    const speechOk = { ok: true, message: speechWorks() };
    const claudeWorks = [{ model: MODEL, result: { ok: true, message: FOUNDRY_CLAUDE_OK } }];

    speech(200);
    claude(200);
    expect(await verify()).toEqual({ speech: speechOk, claude: claudeWorks });
    speech(401);
    expect(await verify()).toMatchObject({ speech: { ok: false }, claude: claudeWorks });
    speech(200);
    claude(404);
    expect(await verify()).toMatchObject({ speech: speechOk, claude: [{ result: { ok: false } }] });
  });

  describe('a half of Verify that gets no answer', () => {
    const aborts = (signal: AbortSignal | null | undefined, error: () => Error) =>
      new Promise<never>((_, reject) => {
        signal!.addEventListener('abort', () => reject(error()));
      });
    const silentSpeech = () =>
      vi
        .mocked(postSpeech)
        .mockImplementationOnce((_url, _form, _headers, { signal }) =>
          aborts(signal, speechAborted),
        );
    const silentClaude = () =>
      vi.stubGlobal('fetch', (_url: string, init?: RequestInit) =>
        aborts(init?.signal, () => new DOMException('', 'AbortError')),
      );
    const noAnswer = { ok: false, message: FOUNDRY_MESSAGES.noAnswer };

    beforeEach(() => {
      vi.useFakeTimers();
    });

    it('is ended after 30 s, and the other’s result is shown', async () => {
      const { signal } = new AbortController();
      silentSpeech();
      vi.stubGlobal('fetch', async () => Response.json({ input_tokens: 8 }));
      let found = verifyFoundry(foundry, signal);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await found).toEqual({
        speech: noAnswer,
        claude: [{ model: MODEL, result: { ok: true, message: FOUNDRY_CLAUDE_OK } }],
      });

      vi.mocked(postSpeech).mockResolvedValueOnce({ status: 200, bodyText: '', requestId: null });
      silentClaude();
      found = verifyFoundry(foundry, signal);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await found).toEqual({
        speech: { ok: true, message: speechWorks() },
        claude: [{ model: MODEL, result: noAnswer }],
      });
      expect(vi.getTimerCount()).toBe(0);
    });

    it('still rejects when the user changes something first', async () => {
      const controller = new AbortController();
      silentSpeech();
      silentClaude();
      const found = verifyFoundry(foundry, controller.signal);
      const rejected = expect(found).rejects.toMatchObject({ kind: 'aborted' });
      await vi.advanceTimersByTimeAsync(1000);
      controller.abort();
      await rejected;
    });
  });
});

describe('Gemma in the provider factories', () => {
  const model = LOCAL_MODEL.id;

  it('is not in the web build', () => {
    const message = /only in the desktop app/;
    expect(getLocalLlmBridge()).toBeNull();
    expect(() => getLlmProvider({ id: 'local', setup: { model } })).toThrow(message);
    expect(() => getAgentProvider({ id: 'local', setup: { model } })).toThrow(message);
  });

  it('runs on the desktop app’s bridge, on the card it is given', async () => {
    vi.stubGlobal('__DESKTOP__', true);
    const bridge = fakeLlmBridge([{ tokens: textTokens('{"a":"b"}') }]);
    setLocalLlmBridgeForTests(bridge);
    const card = { name: 'Intel UHD 770', nth: 0 };
    const provider = getLlmProvider({ id: 'local', setup: { model, device: card } });
    expect(provider.id).toBe('local');
    const { z } = await import('../lib/zod');
    await expect(
      provider.generateStructured({
        system: 's',
        input: 'i',
        schema: z.object({ a: z.string() }),
        schemaName: 'x',
      }),
    ).resolves.toEqual({ a: 'b' });
    expect(bridge.requests[0]?.device).toEqual(card);
    expect(getAgentProvider({ id: 'local', setup: { model } }).model).toBe(model);
  });

  it('still builds Claude and Gemini by their ids', () => {
    for (const [id, name] of [
      ['claude', DEFAULT_CLAUDE.id],
      ['gemini', DEFAULT_GEMINI.id],
    ] as const) {
      const llm = { id, setup: { apiKey: 'test-key', model: name } };
      const provider = getLlmProvider(llm);
      expect([provider.id, provider.model]).toEqual([id, name]);
      expect(getAgentProvider(llm).model).toBe(name);
    }
  });
});
