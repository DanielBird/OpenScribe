import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranscriptionProvider, setLocalSttBridgeForTests } from '../providers/index';
import { resetKeysForTests } from '../storage/secrets';
import { setUpFoundry } from '../testing/foundry';
import { fakeLocalBridge, TEST_PACK } from '../testing/localBridge';
import { useSettingsStore } from './settings';
import { signInFor, transcriptionMissingError } from './transcriptionRequest';

describe('what a transcription needs from Settings', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    setActivePinia(createPinia());
    vi.stubGlobal('__DESKTOP__', true);
    setLocalSttBridgeForTests(fakeLocalBridge({ state: 'ready', pack: TEST_PACK }));
  });

  afterEach(() => {
    setLocalSttBridgeForTests(null);
    vi.unstubAllGlobals();
  });

  it('ElevenLabs needs its key, and gets nothing else', () => {
    const settings = useSettingsStore();
    const provider = getTranscriptionProvider('elevenlabs');
    setUpFoundry(settings);
    settings.elevenLabsKey = '  ';
    expect(transcriptionMissingError(settings, provider)).toMatchObject({
      kind: 'validation',
      userMessage: 'Add your ElevenLabs API key in Settings.',
    });
    settings.elevenLabsKey = 'test-key';
    expect(transcriptionMissingError(settings, provider)).toBeNull();
    expect(signInFor(settings, provider)).toEqual({ apiKey: 'test-key' });
  });

  it('Foundry needs its setup, and gets no ElevenLabs key', () => {
    const settings = useSettingsStore();
    const provider = getTranscriptionProvider('foundry');
    settings.elevenLabsKey = 'test-key';
    expect(transcriptionMissingError(settings, provider)).toMatchObject({
      kind: 'validation',
      userMessage: 'Set up Microsoft Foundry in Settings.',
      opts: { fixIn: 'settings' },
    });
    expect(signInFor(settings, provider)).toEqual({ apiKey: '' });
    setUpFoundry(settings);
    expect(transcriptionMissingError(settings, provider)).toBeNull();
    expect(signInFor(settings, provider)).toEqual({ apiKey: '', foundry: settings.foundry });
  });

  it('this computer needs nothing', () => {
    const settings = useSettingsStore();
    const provider = getTranscriptionProvider('local');
    settings.elevenLabsKey = 'test-key';
    expect(provider.id).toBe('local');
    expect(transcriptionMissingError(settings, provider)).toBeNull();
    expect(signInFor(settings, provider)).toEqual({ apiKey: '' });
  });
});
