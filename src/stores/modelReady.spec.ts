import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocalLlmBridgeForTests } from '../providers';
import { LOCAL_MODEL } from '../providers/llm/models';
import { resetKeysForTests } from '../storage/secrets';
import { setUpFoundry } from '../testing/foundry';
import { fakeLlmBridge, TEST_LLM_PACK } from '../testing/localLlmBridge';
import { useLocalModelStore } from './localModel';
import { useModelReady } from './modelReady';
import { useSettingsStore } from './settings';

describe('useModelReady', () => {
  beforeEach(() => {
    vi.stubGlobal('__DESKTOP__', true);
    localStorage.clear();
    resetKeysForTests();
    setActivePinia(createPinia());
  });

  afterEach(() => {
    setLocalLlmBridgeForTests(null);
    vi.unstubAllGlobals();
  });

  it('always offers Claude and Gemini, whose key is asked for later', () => {
    const isReady = useModelReady();
    expect(isReady('claude', 'claude-opus-5-5')).toBe(true);
    expect(isReady('gemini', 'gemini-4-carbon')).toBe(true);
  });

  it('offers a model in Foundry once it has a deployment, under either of its ids', () => {
    const isReady = useModelReady();
    expect(isReady('foundry', 'claude-opus-5-5')).toBe(false);
    setUpFoundry(useSettingsStore(), 'claude-opus-5-5');
    expect(isReady('foundry', 'claude-opus-5-5')).toBe(true);
    expect(isReady('foundry', 'foundry:claude-opus-5-5')).toBe(true);
    expect(isReady('foundry', 'claude-sonnet-5-5')).toBe(false);
  });

  it('offers Gemma once it is downloaded', async () => {
    const bridge = fakeLlmBridge();
    setLocalLlmBridgeForTests(bridge);
    const isReady = useModelReady();
    bridge.next = { state: 'missing', pack: TEST_LLM_PACK };
    await useLocalModelStore().refresh();
    expect(isReady('local', LOCAL_MODEL.id)).toBe(false);
    bridge.next = { state: 'ready', pack: TEST_LLM_PACK };
    await useLocalModelStore().refresh();
    expect(isReady('local', LOCAL_MODEL.id)).toBe(true);
  });
});
