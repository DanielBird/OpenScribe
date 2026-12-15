import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeLlmBridge, textTokens } from '../testing/localLlmBridge';
import {
  getAgentProvider,
  getLlmProvider,
  getLocalLlmBridge,
  getTranscriptionProvider,
  setLocalLlmBridgeForTests,
} from './index';
import { LOCAL_MODEL } from './llm/models';

afterEach(() => {
  setLocalLlmBridgeForTests(null);
  vi.unstubAllGlobals();
});

describe('Microsoft Foundry in the provider factories (D66)', () => {
  it.each([false, true])(
    'throws until its providers are built, never another provider (desktop: %s)',
    (desktop) => {
      vi.stubGlobal('__DESKTOP__', desktop);
      expect(() => getTranscriptionProvider('foundry')).toThrow(/not available/);
      expect(() => getLlmProvider('foundry', 'test-key', 'claude-sonnet-5-5')).toThrow(
        /not available/,
      );
      expect(() => getAgentProvider('foundry', 'test-key', 'claude-sonnet-5-5')).toThrow(
        /not available/,
      );
    },
  );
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
    const provider = getLlmProvider('local', '', LOCAL_MODEL.id, { device: card });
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
