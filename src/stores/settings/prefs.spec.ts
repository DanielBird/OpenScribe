import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import type { LlmProviderId } from '../../domain/transcript';
import { PROJECT_MODELS, TRANSLATION_MODELS } from '../../providers/llm/models';
import {
  addRetiredClaude,
  NEW_CLAUDE,
  OLD_CLAUDE,
  type RetiredAt,
} from '../../testing/retireModel';
import {
  DEFAULT_CLAUDE,
  DEFAULT_FOUNDRY,
  STRONG_CLAUDE,
  STRONG_FOUNDRY,
} from '../../testing/modelRoles';
import { createPrefs, type Prefs } from './prefs';

const KEY = 'describe.v1.prefs';
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown;

/** A value for every preference that isn't its default. A new preference doesn't compile until it has one here. */
const CHANGED: Required<Prefs> = {
  theme: 'dark',
  languageHint: 'de',
  languageAutoReplaced: true,
  zeroRetention: true,
  translationProvider: 'gemini',
  translationModel: DEFAULT_CLAUDE.id,
  hideTranslationNotice: true,
  followPlayback: false,
  projectModel: STRONG_CLAUDE.id,
  agentEffort: 'high',
  agentToolBudget: 'low',
  agentReadingBudget: 'high',
  userName: 'Dana',
  transcriptionEngine: 'local',
  localTextCleanUp: false,
  localDevice: { name: 'Test card', nth: 1 },
  llmDevice: { name: 'Test card', nth: 1 },
  foundry: { resource: 'contoso', deployments: { [STRONG_FOUNDRY.id]: 'my-claude' } },
};
const NAMES = Object.keys(CHANGED) as (keyof Prefs)[];

/** What is stored after only `name` changed: itself, and for the translation's provider or model, the other one too. */
function storedAfter(name: keyof Prefs): Partial<Prefs> {
  const translation = {
    translationProvider: 'claude',
    translationModel: STRONG_CLAUDE.id,
  } as const;
  const isTranslation = name === 'translationProvider' || name === 'translationModel';
  return { ...(isTranslation ? translation : {}), [name]: CHANGED[name] };
}

function open() {
  const prefs = createPrefs();
  prefs.startSaving();
  return prefs;
}
type Opened = ReturnType<typeof open>;
const get = (prefs: Opened, name: keyof Prefs): unknown => prefs.refs[name].value;
function change(prefs: Opened, name: keyof Prefs): void {
  (prefs.refs[name] as { value: unknown }).value = CHANGED[name];
}

describe('preferences', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it('has a changed value here for every preference', () => {
    expect(NAMES.sort()).toEqual(Object.keys(open().refs).sort());
  });

  it.each(NAMES)('%s is saved at once without the others, and loaded again', (name) => {
    const prefs = open();
    expect(get(prefs, name)).not.toEqual(CHANGED[name]);
    change(prefs, name);
    expect(stored()).toEqual(storedAfter(name));
    expect(get(open(), name)).toEqual(CHANGED[name]);
  });

  it.each(NAMES)('%s goes back to its default on reset, and stays there', (name) => {
    const byDefault = get(open(), name);
    const prefs = open();
    change(prefs, name);
    prefs.reset();
    expect(get(prefs, name)).toEqual(byDefault);
    expect(stored()).toBeNull();
    // The old value must not come back with the next change, nor after a restart.
    change(prefs, name === 'userName' ? 'zeroRetention' : 'userName');
    expect(get(open(), name)).toEqual(byDefault);
  });

  // Each provider has its own default model, so one of the two alone loads as another choice.
  it.each([
    ['claude', STRONG_CLAUDE.id],
    ['claude', DEFAULT_CLAUDE.id],
    ['foundry', STRONG_FOUNDRY.id],
    ['foundry', DEFAULT_FOUNDRY.id],
  ] as const)('keeps a first translation with %s and %s', (provider, model) => {
    const { refs } = open();
    refs.translationProvider.value = provider;
    refs.translationModel.value = model;
    const loaded = open().refs;
    expect(loaded.translationProvider.value).toBe(provider);
    expect(loaded.translationModel.value).toBe(model);
  });

  it.each([
    ['the web build reads it as Claude', false, 'claude', STRONG_CLAUDE.id],
    ['the desktop app keeps it', true, 'local', 'gemma-4-26b-a4b'],
  ])('a saved Gemma: %s', (_, desktop, provider, model) => {
    vi.stubGlobal('__DESKTOP__', desktop);
    localStorage.setItem(
      KEY,
      JSON.stringify({ translationProvider: 'local', translationModel: 'gemma-4-26b-a4b' }),
    );
    const { refs } = open();
    expect(refs.translationProvider.value).toBe(provider);
    expect(refs.translationModel.value).toBe(model);
  });

  it('keeps the model when only the provider changes', () => {
    localStorage.setItem(KEY, JSON.stringify({ translationProvider: 'foundry' }));
    const { refs } = open();
    expect(refs.translationModel.value).toBe(DEFAULT_FOUNDRY.id);
    refs.translationProvider.value = 'claude';
    expect(open().refs.translationModel.value).toBe(DEFAULT_CLAUDE.id);
  });

  it('is light by default', () => {
    expect(open().refs.theme.value).toBe('light');
  });

  it.each(['blue', null])('a saved theme of %s is light, and the rest is kept', (theme) => {
    localStorage.setItem(KEY, JSON.stringify({ theme, userName: 'Dana' }));
    const { refs } = open();
    expect(refs.theme.value).toBe('light');
    expect(refs.userName.value).toBe('Dana');
  });

  it('stores nothing when it loads, or before saving starts', async () => {
    const prefs = createPrefs();
    prefs.refs.languageHint.value = 'en';
    await nextTick();
    prefs.startSaving();
    expect(stored()).toBeNull();
  });
});

describe('a saved model that is retired or unknown (Phase 50)', () => {
  const DEFAULT = PROJECT_MODELS.default;
  const FOUNDRY_DEFAULT = TRANSLATION_MODELS.foundry.default;
  const inFoundry = (id: string) => `foundry:${id}`;

  /** The preferences on tables of their own, with `OLD_CLAUDE` retired unless `at` is `null`. */
  async function fresh(at: RetiredAt | null, desktop = false) {
    vi.stubGlobal('__DESKTOP__', desktop);
    vi.resetModules();
    const models = await import('../../providers/llm/models');
    if (at) addRetiredClaude(models, await import('../../providers/llm/modelFacts'), at);
    const prefs = await import('./prefs');
    /** Loads `saved`: the values in use, and what is stored after that. */
    function load(saved: Partial<Prefs>) {
      localStorage.setItem(KEY, JSON.stringify(saved));
      const { refs } = prefs.createPrefs();
      return {
        projectModel: refs.projectModel.value,
        translation: [refs.translationProvider.value, refs.translationModel.value],
        stored: stored(),
      };
    }
    return { models, prefs, load };
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it.each([
    ['everywhere', OLD_CLAUDE.id, NEW_CLAUDE.id],
    ['everywhere', inFoundry(OLD_CLAUDE.id), inFoundry(NEW_CLAUDE.id)],
    ['anthropic', OLD_CLAUDE.id, NEW_CLAUDE.id],
    ['anthropic', inFoundry(OLD_CLAUDE.id), inFoundry(OLD_CLAUDE.id)],
  ] as const)('retired %s: project model %s loads and is saved as %s', async (at, id, expected) => {
    const { load } = await fresh(at);
    const loaded = load({ projectModel: id, userName: 'Dana' });
    expect(loaded.projectModel).toBe(expected);
    expect(loaded.stored).toEqual({ projectModel: expected, userName: 'Dana' });
  });

  it.each([
    ['everywhere', 'claude', NEW_CLAUDE.id],
    ['everywhere', 'foundry', NEW_CLAUDE.id],
    ['anthropic', 'claude', NEW_CLAUDE.id],
    ['anthropic', 'foundry', OLD_CLAUDE.id],
  ] as const)('retired %s: a translation with it from %s is with %s', async (at, provider, id) => {
    const { load } = await fresh(at);
    const loaded = load({ translationProvider: provider, translationModel: OLD_CLAUDE.id });
    expect(loaded.translation).toEqual([provider, id]);
    expect(loaded.stored).toEqual({ translationProvider: provider, translationModel: id });
  });

  it.each([
    [inFoundry('claude-from-a-newer-version'), inFoundry(FOUNDRY_DEFAULT)],
    [inFoundry('gemini-3.8-flash'), inFoundry(FOUNDRY_DEFAULT)],
    [inFoundry(''), inFoundry(FOUNDRY_DEFAULT)],
    ['claude-from-a-newer-version', DEFAULT],
  ])('project model "%s" is unknown: %s is used, and nothing is stored', async (id, expected) => {
    const { load } = await fresh(null);
    const saved = { projectModel: id };
    expect(load(saved)).toMatchObject({ projectModel: expected, stored: saved });
  });

  it('uses the default for an unknown translation model, and stores nothing', async () => {
    const { load } = await fresh(null);
    const saved = { translationProvider: 'foundry', translationModel: 'claude-newer' } as const;
    expect(load(saved)).toMatchObject({ translation: ['foundry', FOUNDRY_DEFAULT], stored: saved });
  });

  // Gemini 4 Argon is retired, and its replacement isn't offered for translation.
  it.each([
    ['foundry', 'claude-newer', 'foundry'],
    ['gemini', 'gemini-4-argon', 'gemini'],
    ['local', 'gemma-4-26b-a4b', 'claude'],
  ] as const)(
    'saves the default once it is chosen in place of %s with %s (audit UPD-1)',
    (translationProvider, translationModel, shown) => {
      vi.stubGlobal('__DESKTOP__', false);
      const saved = { translationProvider, translationModel, userName: 'Dana' };
      localStorage.setItem(KEY, JSON.stringify(saved));
      const { refs, chooseTranslation } = open();
      expect(refs.translationProvider.value).toBe(shown);
      expect(refs.translationModel.value).toBe(TRANSLATION_MODELS[shown].default);
      expect(stored()).toEqual(saved);
      chooseTranslation(refs.translationProvider.value, refs.translationModel.value);
      expect(stored()).toEqual({
        translationProvider: shown,
        translationModel: TRANSLATION_MODELS[shown].default,
        userName: 'Dana',
      });
    },
  );

  it.each([
    ['gemma-4-26b-a4b', TRANSLATION_MODELS.claude.default],
    [OLD_CLAUDE.id, NEW_CLAUDE.id],
  ])(
    'the web build reads a saved This computer with %s as Claude with %s, and stores nothing',
    async (translationModel, expected) => {
      const { load } = await fresh('everywhere');
      const saved = { translationProvider: 'local', translationModel } as const;
      expect(load(saved)).toMatchObject({
        translation: ['claude', expected],
        stored: saved,
      });
    },
  );

  it('keeps the name of a retired model’s deployment, and never gives it to the new model', async () => {
    const { prefs } = await fresh('everywhere');
    const foundry = { resource: 'contoso', deployments: { [OLD_CLAUDE.id]: 'runs-the-old-model' } };
    localStorage.setItem(KEY, JSON.stringify({ foundry }));
    const { refs, startSaving } = prefs.createPrefs();
    startSaving();
    expect(refs.foundry.value).toEqual(foundry);
    const deployments = { ...foundry.deployments, [NEW_CLAUDE.id]: '' };
    refs.foundry.value = { ...foundry, deployments };
    expect(stored()).toEqual({ foundry: { ...foundry, deployments } });
  });

  it.each([null, 'everywhere', 'anthropic'] as const)(
    'never moves to another provider (a Claude model retired: %s)',
    async (at) => {
      const { models, load } = await fresh(at, true);
      const providerOf = (saved: string) =>
        models.projectProviderOf(load({ projectModel: saved }).projectModel);
      const providers = Object.keys(models.TRANSLATION_MODELS) as LlmProviderId[];
      const entries = Object.entries(models.RETIRED_MODELS);
      expect(entries.length).toBeGreaterThan(0);
      for (const [id, { provider }] of entries) {
        expect(providerOf(id), id).toBe(provider);
        expect(providerOf(inFoundry(id)), inFoundry(id)).toBe('foundry');
        for (const p of providers) {
          const [loadedWith, model] = load({
            translationProvider: p,
            translationModel: id,
          }).translation;
          expect(loadedWith).toBe(p);
          expect(models.isKnownModel(p, model!), `${id} at ${p}`).toBe(true);
        }
      }
    },
  );
});
