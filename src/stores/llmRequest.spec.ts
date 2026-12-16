import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetKeysForTests } from '../storage/secrets';
import { setUpFoundry } from '../testing/foundry';
import { llmRequestFor, missingError, NO_FOUNDRY_DEPLOYMENT } from './llmRequest';
import { useSettingsStore } from './settings';

describe('what a request to a language model takes from Settings', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    setActivePinia(createPinia());
    vi.stubGlobal('__DESKTOP__', true);
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['claude', 'Enter your Claude API key first.'],
    ['gemini', 'Enter your Gemini API key first.'],
  ] as const)('%s needs its key, and gets it trimmed', (provider, message) => {
    const settings = useSettingsStore();
    settings.setKey(provider, '  ');
    expect(missingError(settings, provider, 'any', 'auth')).toMatchObject({
      kind: 'auth',
      userMessage: message,
      opts: {},
    });
    settings.setKey(provider, ' test-key ');
    expect(missingError(settings, provider, 'any', 'auth')).toBeNull();
    expect(llmRequestFor(settings, provider, vi.fn())).toEqual({ apiKey: 'test-key', options: {} });
  });

  it('Foundry needs all of its setup, which is in Settings, and its key stays out of `apiKey`', () => {
    const settings = useSettingsStore();
    const SONNET = 'claude-sonnet-5-5';
    settings.foundryKey = 'test-key-foundry';
    expect(missingError(settings, 'foundry', SONNET, 'validation')).toMatchObject({
      kind: 'validation',
      userMessage: 'Set up Microsoft Foundry in Settings first.',
      opts: { fixIn: 'settings' },
    });
    setUpFoundry(settings);
    expect(missingError(settings, 'foundry', SONNET, 'validation')).toBeNull();
    expect(llmRequestFor(settings, 'foundry', vi.fn())).toEqual({
      apiKey: '',
      options: { foundry: settings.foundry },
    });
  });

  it('a Claude model in Foundry needs a deployment of its own', () => {
    const settings = useSettingsStore();
    setUpFoundry(settings, 'claude-sonnet-5-5');
    for (const opus of ['claude-opus-5-5', 'foundry:claude-opus-5-5']) {
      expect(missingError(settings, 'foundry', opus, 'validation')).toMatchObject({
        kind: 'validation',
        userMessage: NO_FOUNDRY_DEPLOYMENT,
        opts: { fixIn: 'settings' },
      });
    }
    settings.setFoundryDeployed('claude-opus-5-5', true);
    expect(missingError(settings, 'foundry', 'claude-opus-5-5', 'validation')).toBeNull();
  });

  it('Gemma needs nothing, runs on the saved card and says what it waits for', () => {
    const settings = useSettingsStore();
    settings.setLlmDevice({ name: 'NVIDIA GeForce RTX 2070 SUPER', nth: 0 });
    const onGemma = vi.fn();
    expect(missingError(settings, 'local', 'any', 'auth')).toBeNull();
    const { apiKey, options } = llmRequestFor(settings, 'local', onGemma);
    expect(apiKey).toBe('');
    expect(options.foundry).toBeUndefined();
    expect(options.local?.device).toEqual({ name: 'NVIDIA GeForce RTX 2070 SUPER', nth: 0 });
    options.local?.onActivity?.({ state: 'loading' });
    options.local?.onActivity?.({ state: 'reading', done: 1, total: 4 });
    expect(onGemma.mock.calls).toEqual([['loading'], [null]]);
  });
});
