import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { createPrefs, type Prefs } from './prefs';

const KEY = 'describe.v1.prefs';
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown;

/** A value for every preference that isn't its default. A new preference doesn't compile until it has one here. */
const CHANGED: Required<Prefs> = {
  languageHint: 'de',
  languageAutoReplaced: true,
  zeroRetention: true,
  translationProvider: 'gemini',
  translationModel: 'claude-sonnet-5-5',
  hideTranslationNotice: true,
  followPlayback: false,
  projectModel: 'claude-opus-5-5',
  agentEffort: 'high',
  agentToolBudget: 'low',
  agentReadingBudget: 'high',
  userName: 'Dana',
  transcriptionEngine: 'local',
  localTextCleanUp: false,
  localDevice: { name: 'Test card', nth: 1 },
  llmDevice: { name: 'Test card', nth: 1 },
  foundry: { resource: 'contoso', deployments: { 'claude-opus-5-5': 'my-claude' } },
};
const NAMES = Object.keys(CHANGED) as (keyof Prefs)[];

/** What is stored after only `name` changed: itself, and for the translation's provider or model, the other one too. */
function storedAfter(name: keyof Prefs): Partial<Prefs> {
  const translation = {
    translationProvider: 'claude',
    translationModel: 'claude-opus-5-5',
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
    ['claude', 'claude-opus-5-5'],
    ['claude', 'claude-sonnet-5-5'],
    ['foundry', 'claude-opus-5-5'],
    ['foundry', 'claude-sonnet-5-5'],
  ] as const)('keeps a first translation with %s and %s', (provider, model) => {
    const { refs } = open();
    refs.translationProvider.value = provider;
    refs.translationModel.value = model;
    const loaded = open().refs;
    expect(loaded.translationProvider.value).toBe(provider);
    expect(loaded.translationModel.value).toBe(model);
  });

  it.each([
    ['the web build reads it as Claude', false, 'claude', 'claude-opus-5-5'],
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
    expect(refs.translationModel.value).toBe('claude-sonnet-5-5');
    refs.translationProvider.value = 'claude';
    expect(open().refs.translationModel.value).toBe('claude-sonnet-5-5');
  });

  it('stores nothing when it loads, or before saving starts', async () => {
    const prefs = createPrefs();
    prefs.refs.languageHint.value = 'en';
    await nextTick();
    prefs.startSaving();
    expect(stored()).toBeNull();
  });
});
