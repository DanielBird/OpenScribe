import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeLlmBridge, textTokens } from '../testing/localLlmBridge';
import {
  getAgentProvider,
  getLlmProvider,
  getLocalLlmBridge,
  getTranscriptionProvider,
  setLocalLlmBridgeForTests,
  verifyFoundry,
} from './index';
import { FOUNDRY_MESSAGES } from './foundry/errors';
import type { FoundrySetup } from './foundry/types';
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
    deployments: { 'claude-sonnet-5-5': 'team-claude' },
  };
  const MODEL = 'claude-sonnet-5-5';
  const CHAT_MODEL = 'foundry:claude-sonnet-5-5';

  it('transcribes in the desktop app, with one provider for every run', () => {
    vi.stubGlobal('__DESKTOP__', true);
    const provider = getTranscriptionProvider('foundry');
    expect([provider.id, provider.model]).toEqual(['foundry', 'MAI-Transcribe-2.5']);
    expect(getTranscriptionProvider('foundry')).toBe(provider);
  });

  it('is not in the web build, and never another provider instead', async () => {
    const message = /only in the desktop app/;
    expect(() => getTranscriptionProvider('foundry')).toThrow(message);
    expect(() => getLlmProvider('foundry', '', MODEL, { foundry })).toThrow(message);
    expect(() => getAgentProvider('foundry', '', CHAT_MODEL, { foundry })).toThrow(message);
    const { signal } = new AbortController();
    await expect(verifyFoundry(foundry, signal)).rejects.toThrow(message);
  });

  it('transcribes on this computer only in the desktop app, and never with ElevenLabs instead', () => {
    expect(() => getTranscriptionProvider('local')).toThrow(/only in the desktop app/);
    vi.stubGlobal('__DESKTOP__', true);
    expect(getTranscriptionProvider('local').id).toBe('local');
  });

  it('makes Claude on its deployment in the desktop app, named by its Claude model', () => {
    vi.stubGlobal('__DESKTOP__', true);
    const provider = getLlmProvider('foundry', '', MODEL, { foundry });
    expect([provider.id, provider.model]).toEqual(['foundry', MODEL]);
    expect(getAgentProvider('foundry', '', CHAT_MODEL, { foundry }).model).toBe(CHAT_MODEL);
  });

  it('refuses a model without a deployment, or no setup', () => {
    vi.stubGlobal('__DESKTOP__', true);
    const opus = 'claude-opus-5-5';
    expect(() => getLlmProvider('foundry', '', opus, { foundry })).toThrow(
      /no deployment of claude-opus/,
    );
    expect(() => getAgentProvider('foundry', '', `foundry:${opus}`, { foundry })).toThrow(
      /no deployment of claude-opus/,
    );
    expect(() => getLlmProvider('foundry', '', MODEL)).toThrow(/needs its setup/);
    expect(() => getAgentProvider('foundry', '', CHAT_MODEL)).toThrow(/needs its setup/);
  });

  it('sends each model to its own deployment', async () => {
    vi.stubGlobal('__DESKTOP__', true);
    const both: FoundrySetup = {
      ...foundry,
      deployments: { 'claude-sonnet-5-5': 'team-sonnet', 'claude-opus-5-5': 'team-opus' },
    };
    const sent: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      sent.push((JSON.parse(String(init?.body)) as { model: unknown }).model);
      return Response.json({ error: { type: 'invalid_request_error' } }, { status: 400 });
    });
    const { z } = await import('../lib/zod');
    const request = { system: 's', input: 'i', schema: z.object({}), schemaName: 'x' };
    for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5']) {
      const provider = getLlmProvider('foundry', '', model, { foundry: both });
      await expect(provider.generateStructured(request)).rejects.toThrow();
    }
    expect(sent).toEqual(['team-opus', 'team-sonnet']);
  });

  it('verifies every deployment, each with its own result', async () => {
    vi.stubGlobal('__DESKTOP__', true);
    vi.mocked(postSpeech).mockResolvedValueOnce({ status: 200, bodyText: '{}', requestId: null });
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) =>
      String(init?.body).includes('team-opus')
        ? Response.json({}, { status: 404 })
        : Response.json({ input_tokens: 8 }),
    );
    const deployments = { 'claude-opus-5-5': 'team-opus', 'claude-sonnet-5-5': 'team-sonnet' };
    const { signal } = new AbortController();
    expect(await verifyFoundry({ ...foundry, deployments }, signal)).toEqual({
      speech: { ok: true, message: speechWorks() },
      claude: [
        { model: 'claude-sonnet-5-5', result: { ok: true, message: FOUNDRY_CLAUDE_OK } },
        { model: 'claude-opus-5-5', result: { ok: false, message: noDeployment('team-opus') } },
      ],
    });
  });

  it('verifies both halves, whatever the other one finds', async () => {
    vi.stubGlobal('__DESKTOP__', true);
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
      vi.stubGlobal('__DESKTOP__', true);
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
  it('is not in the web build', () => {
    expect(getLocalLlmBridge()).toBeNull();
    expect(() => getLlmProvider('local', '', LOCAL_MODEL.id)).toThrow(/only in the desktop app/);
    expect(() => getAgentProvider('local', '', LOCAL_MODEL.id)).toThrow(/only in the desktop app/);
  });

  it('runs on the desktop app’s bridge, on the card it is given', async () => {
    vi.stubGlobal('__DESKTOP__', true);
    const bridge = fakeLlmBridge([{ tokens: textTokens('{"a":"b"}') }]);
    setLocalLlmBridgeForTests(bridge);
    const card = { name: 'Intel UHD 770', nth: 0 };
    const provider = getLlmProvider('local', '', LOCAL_MODEL.id, { local: { device: card } });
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
    expect(getAgentProvider('local', '', LOCAL_MODEL.id).model).toBe(LOCAL_MODEL.id);
  });

  it('still builds Claude and Gemini by their ids', () => {
    expect(getLlmProvider('claude', 'test-key', 'claude-sonnet-5-5').id).toBe('claude');
    expect(getLlmProvider('gemini', 'test-key', 'gemini-4-hydrogen').id).toBe('gemini');
  });
});
