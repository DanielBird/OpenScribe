import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocalLlmBridgeForTests } from '../providers';
import { LOCAL_MODEL } from '../providers/llm/models';
import { resetKeysForTests } from '../storage/secrets';
import { setUpFoundry } from '../testing/foundry';
import { fakeLlmBridge, TEST_LLM_PACK } from '../testing/localLlmBridge';
import {
  DEFAULT_FOUNDRY,
  STRONG_CLAUDE,
  STRONG_FOUNDRY,
  STRONG_GEMINI,
} from '../testing/modelRoles';
import { useLocalModelStore } from './localModel';
import { useModelReady } from './modelReady';
import { useSettingsStore } from './settings';

describe('useModelReady', () => {
  beforeEach(() => {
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
    expect(isReady('claude', STRONG_CLAUDE.id)).toBe(true);
    expect(isReady('gemini', STRONG_GEMINI.id)).toBe(true);
  });

  it('offers a model in Foundry once it has a deployment, under either of its ids', () => {
    const isReady = useModelReady();
    expect(isReady('foundry', STRONG_FOUNDRY.id)).toBe(false);
    setUpFoundry(useSettingsStore(), STRONG_FOUNDRY.id);
    expect(isReady('foundry', STRONG_FOUNDRY.id)).toBe(true);
    expect(isReady('foundry', STRONG_FOUNDRY.projectId)).toBe(true);
    expect(isReady('foundry', DEFAULT_FOUNDRY.id)).toBe(false);
  });

  it('offers Gemma once it is downloaded', async () => {
    vi.stubGlobal('__DESKTOP__', true);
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
