import { describe, expect, it, vi } from 'vitest';
import type { FoundrySetup } from '../providers/foundry/types';
import {
  llmMissingError,
  llmSetupFor,
  NO_FOUNDRY_DEPLOYMENT,
  type LlmMissing,
  type LlmSettings,
} from './llmRequest';
import { DEFAULT_FOUNDRY, DEFAULT_GEMINI, STRONG_FOUNDRY } from '../testing/modelRoles';

const CARD = { name: 'NVIDIA GeForce RTX 2070 SUPER', nth: 0 };
const SONNET = DEFAULT_FOUNDRY.id;
const OPUS = STRONG_FOUNDRY.id;
const FOUNDRY: FoundrySetup = {
  resource: 'contoso',
  auth: { kind: 'key', key: 'test-key-foundry' },
  deployments: { [SONNET]: 'team-claude' },
};

/** Set up for every provider, so a setup that takes from another's shows. */
const settings = (overrides: Partial<LlmSettings> = {}): LlmSettings => ({
  claudeKey: 'test-key-claude',
  geminiKey: 'test-key-gemini',
  foundry: FOUNDRY,
  llmDevice: CARD,
  ...overrides,
});
const BARE: LlmSettings = { claudeKey: '', geminiKey: '', foundry: null, llmDevice: undefined };

describe('what each language model provider takes from Settings', () => {
  it.each([
    ['claude', 'claudeKey', 'Enter your Claude API key first.'],
    ['gemini', 'geminiKey', 'Enter your Gemini API key first.'],
  ] as const)('%s takes its own key, trimmed, and nothing else', (id, key, message) => {
    expect(llmSetupFor(id, 'any', { ...BARE, [key]: ' test-key ' })).toEqual({
      setup: { id, setup: { apiKey: 'test-key', model: 'any' } },
      missing: null,
    });
    for (const none of ['', '  ']) {
      expect(llmSetupFor(id, 'any', settings({ [key]: none }))).toEqual({
        setup: null,
        missing: 'key',
        message,
      });
    }
  });

  it('Foundry takes its connection and the model’s own deployment, under either name of the model', () => {
    for (const model of [SONNET, `foundry:${SONNET}`]) {
      expect(llmSetupFor('foundry', model, { ...BARE, foundry: FOUNDRY })).toEqual({
        setup: {
          id: 'foundry',
          setup: {
            resource: 'contoso',
            auth: FOUNDRY.auth,
            deployment: { name: 'team-claude', model: SONNET },
          },
        },
        missing: null,
      });
    }
  });

  it('Foundry needs to be set up, with a deployment of the model', () => {
    expect(llmSetupFor('foundry', SONNET, settings({ foundry: null }))).toEqual({
      setup: null,
      missing: 'setup',
      message: 'Set up Microsoft Foundry in Settings first.',
    });
    for (const model of [OPUS, `foundry:${OPUS}`, DEFAULT_GEMINI.id, 'toString', '']) {
      expect(llmSetupFor('foundry', model, settings())).toEqual({
        setup: null,
        missing: 'setup',
        message: NO_FOUNDRY_DEPLOYMENT,
      });
      // Set up with only a deployment of a model DeScribe doesn't know (Phase 50).
      const foundry = { ...FOUNDRY, deployments: {} };
      expect(llmSetupFor('foundry', model, settings({ foundry }))).toMatchObject({
        setup: null,
        message: NO_FOUNDRY_DEPLOYMENT,
      });
    }
  });

  it('Gemma needs nothing, runs on the saved card and says what it waits for', () => {
    const onGemma = vi.fn();
    const { setup } = llmSetupFor('local', 'gemma', { ...BARE, llmDevice: CARD }, onGemma);
    expect(setup).toMatchObject({ id: 'local', setup: { model: 'gemma', device: CARD } });
    if (setup?.id !== 'local') throw new Error('not Gemma');
    setup.setup.onActivity?.({ state: 'loading' });
    setup.setup.onActivity?.({ state: 'reading', done: 1, total: 4 });
    expect(onGemma.mock.calls).toEqual([['loading'], [null]]);
    // No saved card is the default one.
    expect(llmSetupFor('local', 'gemma', BARE).setup).toMatchObject({ setup: { device: null } });
  });
});

describe('llmMissingError', () => {
  it('names the key, or offers Settings for Foundry', () => {
    const error = (id: 'claude' | 'foundry', kind: 'auth' | 'validation') =>
      llmMissingError(llmSetupFor(id, SONNET, BARE) as LlmMissing, kind);
    expect(error('claude', 'auth')).toMatchObject({
      kind: 'auth',
      userMessage: 'Enter your Claude API key first.',
      opts: {},
    });
    expect(error('claude', 'auth').opts).toEqual({});
    expect(error('foundry', 'validation')).toMatchObject({
      kind: 'validation',
      userMessage: 'Set up Microsoft Foundry in Settings first.',
      opts: { fixIn: 'settings' },
    });
  });
});
