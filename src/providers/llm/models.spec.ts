import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import llmPack from '../../../src-tauri/llm-pack/pack.json';
import { MODELS, OPUS } from './modelFacts';
import {
  chatLimitsOf,
  estimateCostUsd,
  FOUNDRY_CLAUDE_MODELS,
  foundryModelId,
  isCatalogProvider,
  isKnownModel,
  isProjectModel,
  LOCAL_MODEL,
  LOCAL_THINKING_FOR,
  PROJECT_MODELS,
  projectModelLabel,
  projectProviderOf,
  recordedModel,
  replacementOf,
  RETIRED_MODELS,
  TRANSLATION_MODELS,
} from './models';

const usage = {
  inputTokens: 100_000,
  outputTokens: 10_000,
  cacheReadTokens: 1_000_000,
  cacheWriteTokens: 50_000,
};

describe('estimateCostUsd', () => {
  it('prices Sonnet 5.5 and Opus 5.5 usage', () => {
    // 0.1 × $2 + 0.01 × $10 + 1 × $0.10 + 0.05 × $2.50
    expect(estimateCostUsd('claude-sonnet-5-5', usage)).toBeCloseTo(0.525, 10);
    // 0.1 × $4 + 0.01 × $20 + 1 × $0.20 + 0.05 × $5
    expect(estimateCostUsd('claude-opus-5-5', usage)).toBeCloseTo(1.05, 10);
  });

  it('prices Gemini 4 Hydrogen and Gemini 4 Carbon usage, with no cache writes', () => {
    const gemini = { ...usage, cacheWriteTokens: 0 };
    // 0.1 × $1.50 + 0.01 × $7.50 + 1 × $0.075
    expect(estimateCostUsd('gemini-4-hydrogen', gemini)).toBeCloseTo(0.3, 10);
    // 0.1 × $4 + 0.01 × $20 + 1 × $0.20
    expect(estimateCostUsd('gemini-4-carbon', gemini)).toBeCloseTo(0.8, 10);
  });

  it('has no price for a retired model (D65)', () => {
    expect(estimateCostUsd('gemini-3.8-flash', usage)).toBeNull();
    expect(estimateCostUsd('gemini-4-argon', usage)).toBeNull();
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
    ['gemini-4-hydrogen', 'gemini', 'Gemini 4 Hydrogen'],
    ['gemini-4-carbon', 'gemini', 'Gemini 4 Carbon'],
  ] as const)('%s is a %s model labelled "%s"', (id, provider, label) => {
    expect(isProjectModel(id)).toBe(true);
    expect(projectProviderOf(id)).toBe(provider);
    expect(projectModelLabel(id)).toBe(label);
  });

  it('lists exactly those, with Sonnet 5.5 the default', () => {
    expect(PROJECT_MODELS.options.map((o) => o.id)).toEqual([
      'claude-sonnet-5-5',
      'claude-opus-5-5',
      'gemini-4-hydrogen',
      'gemini-4-carbon',
      'foundry:claude-sonnet-5-5',
      'foundry:claude-opus-5-5',
    ]);
    expect(PROJECT_MODELS.default).toBe('claude-sonnet-5-5');
  });

  it('reads an unknown id as Claude, labelled with the id itself', () => {
    expect(isProjectModel('gemini-9-ultra')).toBe(false);
    expect(projectProviderOf('gemini-9-ultra')).toBe('claude');
    expect(projectModelLabel('gemini-9-ultra')).toBe('gemini-9-ultra');
    expect(projectModelLabel('foundry:claude-made-up-9')).toBe('claude-made-up-9');
  });
});

describe('Claude in Foundry (Phase 42)', () => {
  const CHAT_MODEL = foundryModelId('claude-opus-5-5');

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('names a chat by where it runs, and prices it as the Claude model it started on', () => {
    expect(CHAT_MODEL).toBe('foundry:claude-opus-5-5');
    expect(projectProviderOf(CHAT_MODEL)).toBe('foundry');
    expect(projectModelLabel(CHAT_MODEL)).toBe('Opus 5.5 in Foundry');
    expect(projectModelLabel('claude-opus-5-5')).toBe('Opus 5.5');
    expect(estimateCostUsd(CHAT_MODEL, usage)).toBe(estimateCostUsd('claude-opus-5-5', usage));
    expect(isProjectModel(CHAT_MODEL)).toBe(true);
  });

  it.each([
    ['the web build, after Gemini', false, []],
    [
      'the desktop app, between Gemini and Gemma',
      true,
      [{ id: LOCAL_MODEL.id, provider: 'local', label: 'Gemma 4 (this computer)' }],
    ],
  ])('is offered in %s', async (_, desktop, after) => {
    vi.stubGlobal('__DESKTOP__', desktop);
    vi.resetModules();
    const { PROJECT_MODELS: project } = await import('./models');
    expect(project.options.slice(4)).toEqual([
      { id: 'foundry:claude-sonnet-5-5', provider: 'foundry', label: 'Sonnet 5.5 in Foundry' },
      { id: 'foundry:claude-opus-5-5', provider: 'foundry', label: 'Opus 5.5 in Foundry' },
      ...after,
    ]);
    const ids = project.options.map((o) => o.id);
    expect(ids).toEqual(expect.arrayContaining(FOUNDRY_CLAUDE_MODELS.map(foundryModelId)));
  });

  it('is recorded as the Claude model', () => {
    expect(recordedModel(CHAT_MODEL)).toBe('claude-opus-5-5');
    expect(recordedModel('gemini-4-carbon')).toBe('gemini-4-carbon');
  });
});

describe('translation models', () => {
  it('offers Gemini 4 Hydrogen as the only Gemini model', () => {
    expect(TRANSLATION_MODELS.gemini.default).toBe('gemini-4-hydrogen');
    expect(TRANSLATION_MODELS.gemini.options.map((o) => o.id)).toEqual(['gemini-4-hydrogen']);
    expect(TRANSLATION_MODELS.gemini.options[0]?.label).toBe('Gemini 4 Hydrogen');
  });
});

describe('the facts behind every list (D83)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const CLOUD = {
    readingTokens: { low: 162_500, medium: 325_000, high: 650_000 },
    longChatTokens: 600_000,
  };

  it.each([false, true])('offers what it always did (desktop: %s)', async (desktop) => {
    vi.stubGlobal('__DESKTOP__', desktop);
    vi.resetModules();
    const { TRANSLATION_MODELS: lists, PROJECT_MODELS: project } = await import('./models');
    expect(lists).toEqual({
      claude: {
        default: 'claude-opus-5-5',
        options: [
          { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best quality)' },
          { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, cheaper)' },
        ],
      },
      gemini: {
        default: 'gemini-4-hydrogen',
        options: [{ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' }],
      },
      foundry: {
        default: 'claude-sonnet-5-5',
        options: [
          { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5 in Foundry' },
          { id: 'claude-opus-5-5', label: 'Opus 5.5 in Foundry' },
        ],
      },
      local: {
        default: 'gemma-4-26b-a4b',
        options: [{ id: 'gemma-4-26b-a4b', label: 'Gemma 4' }],
      },
    });
    for (const { default: id, options } of [...Object.values(lists), project]) {
      expect(options.map((o) => o.id)).toContain(id);
    }
  });

  it.each([false, true])('names each by its record (desktop: %s)', async (desktop) => {
    vi.stubGlobal('__DESKTOP__', desktop);
    vi.resetModules();
    const { TRANSLATION_MODELS: lists, PROJECT_MODELS: project } = await import('./models');
    for (const { id, label } of [...Object.values(lists), project].flatMap((l) => l.options)) {
      const record = MODELS.find((m) => m.id === recordedModel(id));
      expect(record, id).toBeDefined();
      expect(label).toContain(record?.label);
    }
  });

  it('gives each model the chat limits that fit it', () => {
    expect(chatLimitsOf('claude-sonnet-5-5')).toEqual(CLOUD);
    expect(chatLimitsOf('gemini-4-carbon')).toEqual(CLOUD);
    expect(chatLimitsOf('foundry:claude-opus-5-5')).toEqual(CLOUD);
    expect(chatLimitsOf('gemma-4-26b-a4b')).toEqual({
      readingTokens: { low: 12_000, medium: 24_000, high: 36_000 },
      longChatTokens: 24_000,
    });
    expect(chatLimitsOf('gemini-9-ultra')).toEqual(CLOUD);
  });

  it('asks only Claude and Gemini for a key where the work starts', () => {
    const providers = ['claude', 'gemini', 'foundry', 'local'] as const;
    expect(providers.filter(isCatalogProvider)).toEqual(['claude', 'gemini']);
  });
});

describe('a model that the lists for the project leave out', () => {
  const EXTRA = { ...OPUS, id: 'claude-made-up-9', label: 'Made-up 9' };

  beforeEach(() => {
    vi.resetModules();
    vi.doMock('./modelFacts', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./modelFacts')>();
      return { ...actual, MODELS: [...actual.MODELS, EXTRA] };
    });
  });
  afterEach(() => {
    vi.doUnmock('./modelFacts');
    vi.resetModules();
  });

  it('is still named by its record, in Foundry too', async () => {
    const models = await import('./models');
    expect(models.isProjectModel(EXTRA.id)).toBe(false);
    expect(models.projectModelLabel(EXTRA.id)).toBe('Made-up 9');
    expect(models.projectModelLabel(`foundry:${EXTRA.id}`)).toBe('Made-up 9 in Foundry');
    expect(models.projectModelLabel(OPUS.id)).toBe(OPUS.label);
  });
});

describe('retired models (D65)', () => {
  it('moves a retired id to its replacement', () => {
    expect(replacementOf('gemini-3.8-flash')).toBe('gemini-4-hydrogen');
    expect(replacementOf('gemini-4-argon')).toBe('gemini-4-carbon');
    expect(replacementOf('gemini-3.6-flash')).toBe('gemini-4-hydrogen');
    expect(replacementOf('gemini-3.5-flash-lite')).toBe('gemini-4-hydrogen');
  });

  it('leaves an offered or unknown id as it is', () => {
    expect(replacementOf('claude-sonnet-5-5')).toBe('claude-sonnet-5-5');
    expect(replacementOf('gemini-9-ultra')).toBe('gemini-9-ultra');
    expect(replacementOf('toString')).toBe('toString');
  });

  it('still names a retired model, and any other unknown id by the id', () => {
    expect(projectModelLabel('gemini-3.8-flash')).toBe('Gemini 3.8 Flash');
    expect(projectModelLabel('gemini-4-argon')).toBe('Gemini 4 Argon');
    expect(projectModelLabel('gemini-3.6-flash')).toBe('Gemini 3.6 Flash');
    expect(projectModelLabel('gemini-3.5-flash-lite')).toBe('Gemini 3.5 Flash-Lite');
    expect(projectModelLabel('constructor')).toBe('constructor');
  });

  it('replaces each with an offered model, and offers none of them', () => {
    for (const [id, { replacedBy }] of Object.entries(RETIRED_MODELS)) {
      expect(isProjectModel(replacedBy) || isKnownModel('gemini', replacedBy)).toBe(true);
      expect(isProjectModel(id)).toBe(false);
      expect(isKnownModel('gemini', id)).toBe(false);
      expect(isKnownModel('claude', id)).toBe(false);
    }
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
    const { low, medium, high } = LOCAL_MODEL.chat.readingTokens;
    expect([low, medium, high]).toEqual([12_000, 24_000, 36_000]);
    expect(LOCAL_MODEL.chat.longChatTokens + medium + LOCAL_MODEL.replyTokens.chat).toBeLessThan(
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
