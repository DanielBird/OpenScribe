import { afterEach, describe, expect, it, vi } from 'vitest';
import llmPack from '../../../src-tauri/llm-pack/pack.json';
import {
  estimateCostUsd,
  LOCAL_MODEL,
  LOCAL_THINKING_FOR,
  isProjectModel,
  PROJECT_MODELS,
  projectModelLabel,
  projectProviderOf,
} from './models';

const usage = {
  inputTokens: 100_000,
  outputTokens: 10_000,
  cacheReadTokens: 1_000_000,
  cacheWriteTokens: 50_000,
};

describe('estimateCostUsd', () => {
  it('prices Sonnet 5.5 and Opus 5.5 usage', () => {
    // 0.1 × $2 + 0.01 × $10 + 1 × $0.20 + 0.05 × $2.50
    expect(estimateCostUsd('claude-sonnet-5-5', usage)).toBeCloseTo(0.625, 10);
    // 0.1 × $4 + 0.01 × $20 + 1 × $0.20 + 0.05 × $5
    expect(estimateCostUsd('claude-opus-5-5', usage)).toBeCloseTo(1.05, 10);
  });

  it('prices Gemini 3.8 Flash and Gemini 4 Argon usage, with no cache writes', () => {
    const gemini = { ...usage, cacheWriteTokens: 0 };
    // 0.1 × $1.50 + 0.01 × $7.50 + 1 × $0.15
    expect(estimateCostUsd('gemini-3.8-flash', gemini)).toBeCloseTo(0.375, 10);
    // 0.1 × $4 + 0.01 × $20 + 1 × $0.20
    expect(estimateCostUsd('gemini-4-argon', gemini)).toBeCloseTo(0.8, 10);
  });

  it('prices every cloud project model, and Gemma on this computer at nothing', () => {
    for (const { id, provider } of PROJECT_MODELS.options) {
      if (provider !== 'local') expect(estimateCostUsd(id, usage)).not.toBeNull();
    }
    expect(estimateCostUsd(LOCAL_MODEL.id, usage)).toBeNull();
  });

  it('has no price for an unknown model', () => {
    expect(estimateCostUsd('gemini-9-ultra', usage)).toBeNull();
  });
});

describe('project models', () => {
  it.each([
    ['claude-sonnet-5-5', 'claude', 'Sonnet 5.5'],
    ['claude-opus-5-5', 'claude', 'Opus 5.5'],
    ['gemini-3.8-flash', 'gemini', 'Gemini 3.8 Flash'],
    ['gemini-4-argon', 'gemini', 'Gemini 4 Argon'],
  ] as const)('%s is a %s model labelled "%s"', (id, provider, label) => {
    expect(isProjectModel(id)).toBe(true);
    expect(projectProviderOf(id)).toBe(provider);
    expect(projectModelLabel(id)).toBe(label);
  });

  it('lists exactly those, with Sonnet 5.5 the default', () => {
    expect(PROJECT_MODELS.options.map((o) => o.id)).toEqual([
      'claude-sonnet-5-5',
      'claude-opus-5-5',
      'gemini-3.8-flash',
      'gemini-4-argon',
    ]);
    expect(PROJECT_MODELS.default).toBe('claude-sonnet-5-5');
  });

  it('reads an unknown id as Claude, labelled with the id itself', () => {
    expect(isProjectModel('gemini-9-ultra')).toBe(false);
    expect(projectProviderOf('gemini-9-ultra')).toBe('claude');
    expect(projectModelLabel('gemini-9-ultra')).toBe('gemini-9-ultra');
  });
});

describe('Gemma on this computer (Phase 40)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('agrees with the pack Rust caps requests with', () => {
    expect(LOCAL_MODEL.contextTokens).toBe(llmPack.contextTokens);
    expect(LOCAL_MODEL.replyTokens).toEqual(llmPack.replyTokens);
    // The saved id is the model's, not the file's: a new file keeps every saved choice (decision 10).
    expect(llmPack.id).not.toBe(LOCAL_MODEL.id);
    expect(llmPack.id.startsWith('google-gemma-4-26b-a4b-it-')).toBe(true);
  });

  it('fits the chat in its context (decision 6)', () => {
    const { low, medium, high } = LOCAL_MODEL.readingTokens;
    expect([low, medium, high]).toEqual([12_000, 24_000, 36_000]);
    expect(LOCAL_MODEL.longChatTokens + medium + LOCAL_MODEL.replyTokens.chat).toBeLessThan(
      LOCAL_MODEL.contextTokens,
    );
    expect(LOCAL_THINKING_FOR).toEqual({ low: false, medium: true, high: true });
  });

  it('is named Gemma 4 in both builds, and offered only in the desktop app', async () => {
    expect(projectModelLabel(LOCAL_MODEL.id)).toBe('Gemma 4');
    expect(isProjectModel(LOCAL_MODEL.id)).toBe(false);

    vi.stubGlobal('__DESKTOP__', true);
    vi.resetModules();
    const desktop = await import('./models');
    expect(desktop.PROJECT_MODELS.options.at(-1)).toEqual({
      id: 'gemma-4-26b-a4b',
      provider: 'local',
      label: 'Gemma 4 (this computer)',
    });
    expect(desktop.projectProviderOf(LOCAL_MODEL.id)).toBe('local');
    expect(desktop.projectModelLabel(LOCAL_MODEL.id)).toBe('Gemma 4');
    expect(desktop.PROJECT_MODELS.default).toBe('claude-sonnet-5-5');
  });
});
