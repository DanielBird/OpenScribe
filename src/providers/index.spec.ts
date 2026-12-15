import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeLlmBridge, textTokens } from '../testing/localLlmBridge';
import {
  getAgentProvider,
  getLlmProvider,
  getLocalLlmBridge,
  getTranscriptionProvider,
  setLocalLlmBridgeForTests,
  verifyFoundry,
} from './index';
import type { FoundrySetup } from './foundry/types';
import { FOUNDRY_CLAUDE_OK } from './llm/foundry/service';
import { LOCAL_MODEL } from './llm/models';

afterEach(() => {
  setLocalLlmBridgeForTests(null);
  vi.unstubAllGlobals();
});

describe('Microsoft Foundry in the provider factories (D66)', () => {
  const foundry: FoundrySetup = {
    resource: 'contoso',
    auth: { kind: 'key', key: 'test-key' },
    deployment: { name: 'team-claude', model: 'claude-sonnet-5-5' },
  };
  const MODEL = 'claude-sonnet-5-5';
  const CHAT_MODEL = 'foundry:claude-sonnet-5-5';

  it.each([false, true])(
    'throws for transcription until its provider is built, never another one (desktop: %s)',
    (desktop) => {
      vi.stubGlobal('__DESKTOP__', desktop);
      expect(() => getTranscriptionProvider('foundry')).toThrow(/not available/);
    },
  );

  it('is not in the web build', async () => {
    const message = /only in the desktop app/;
    expect(() => getLlmProvider('foundry', '', MODEL, { foundry })).toThrow(message);
    expect(() => getAgentProvider('foundry', '', CHAT_MODEL, { foundry })).toThrow(message);
    const { signal } = new AbortController();
    await expect(verifyFoundry(foundry, foundry.deployment, signal)).rejects.toThrow(message);
  });

  it('makes Claude on the deployment in the desktop app, named by its Claude model', () => {
    vi.stubGlobal('__DESKTOP__', true);
    const provider = getLlmProvider('foundry', '', MODEL, { foundry });
    expect([provider.id, provider.model]).toEqual(['foundry', MODEL]);
    expect(getAgentProvider('foundry', '', CHAT_MODEL, { foundry }).model).toBe(CHAT_MODEL);
  });

  it('refuses a model the deployment doesn’t run, or no setup', () => {
    vi.stubGlobal('__DESKTOP__', true);
    const opus = 'claude-opus-5-5';
    expect(() => getLlmProvider('foundry', '', opus, { foundry })).toThrow(/runs claude-sonnet/);
    expect(() => getAgentProvider('foundry', '', `foundry:${opus}`, { foundry })).toThrow(
      /runs foundry:claude-sonnet/,
    );
    expect(() => getLlmProvider('foundry', '', MODEL)).toThrow(/needs its setup/);
    expect(() => getAgentProvider('foundry', '', CHAT_MODEL)).toThrow(/needs its setup/);
  });

  it('verifies the Claude deployment', async () => {
    vi.stubGlobal('__DESKTOP__', true);
    const fetch = vi.fn(async () => Response.json({ input_tokens: 8 }));
    vi.stubGlobal('fetch', fetch);
    const { signal } = new AbortController();
    expect(await verifyFoundry(foundry, foundry.deployment, signal)).toEqual({
      claude: { ok: true, message: FOUNDRY_CLAUDE_OK },
    });
    expect(fetch).toHaveBeenCalledOnce();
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
