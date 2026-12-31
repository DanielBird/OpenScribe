import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmProviderId } from '../domain/transcript';
import { ProviderError } from '../providers/errors';
import { setLlmProviderFactoryForTests } from '../providers/index';
import { LOCAL_LLM_MESSAGES } from '../providers/llm/local/errors';
import type { FoundryClaudeSetup } from '../providers/foundry/types';
import type { LocalLlmSetup } from '../providers/llm/local/provider';
import type { LlmProvider, StructuredRequest } from '../providers/llm/types';
import { saveLastTranscript } from '../storage/idb';
import { staleTurnIds, turnSourceHashes } from '../domain/translation';
import { resetKeysForTests } from '../storage/secrets';
import { setUpFoundry, TEST_DEPLOYMENT } from '../testing/foundry';
import { askedFor } from '../testing/llmSetup';
import { makeDoc, makeLargeDoc, withSourceHashes, withTranslation } from '../testing/transcriptDoc';
import {
  DEFAULT_CLAUDE,
  DEFAULT_FOUNDRY,
  DEFAULT_GEMINI,
  STRONG_CLAUDE,
  STRONG_FOUNDRY,
} from '../testing/modelRoles';
import { NO_FOUNDRY_DEPLOYMENT } from './llmRequest';
import { useSettingsStore } from './settings';
import { useTranscriptStore } from './transcript';
import { useTranslationStore } from './translation';

vi.mock('../storage/idb', () => ({
  saveLastTranscript: vi.fn(() => Promise.resolve(true)),
  loadLastTranscript: vi.fn(() => Promise.resolve(null)),
}));
const save = vi.mocked(saveLastTranscript);

interface Call {
  segments: string[];
  signal: AbortSignal | undefined;
  answer: (reply?: unknown) => void;
  fail: (err: unknown) => void;
}

/**
 * Providers whose requests wait until the test answers them (`calls[n].answer()` translates every
 * segment as "EN <id>"). `created` records the arguments each provider was made with.
 */
function fakeProviders() {
  const calls: Call[] = [];
  const created: { id: LlmProviderId; apiKey: string; model: string }[] = [];
  /** Each provider's Gemma options: the card and the activity callback. */
  const locals: (LocalLlmSetup | undefined)[] = [];
  const setups: (FoundryClaudeSetup | undefined)[] = [];
  setLlmProviderFactoryForTests((llm): LlmProvider => {
    const asked = askedFor(llm);
    const { id, model } = asked;
    created.push(asked);
    locals.push(llm.id === 'local' ? llm.setup : undefined);
    setups.push(llm.id === 'foundry' ? llm.setup : undefined);
    return {
      id,
      model,
      generateStructured<T>(req: StructuredRequest<T>): Promise<T> {
        const segments = (JSON.parse(req.input) as { segments: { id: string }[] }).segments.map(
          (s) => s.id,
        );
        return new Promise<T>((resolve, reject) => {
          calls.push({
            segments,
            signal: req.signal,
            answer: (reply) =>
              resolve(
                (reply ?? {
                  translations: segments.map((id) => ({ id, text: `EN ${id}` })),
                }) as T,
              ),
            fail: reject,
          });
        });
      },
    };
  });
  return { calls, created, locals, setups };
}

/** Answers every request as it arrives until the run ends. */
async function answerAll(calls: Call[], from = 0) {
  for (let i = from; i < 20; i++) {
    await flushPromises();
    if (!calls[i]) return;
    calls[i]!.answer();
  }
}

async function withDoc(doc = makeDoc()) {
  await useTranscriptStore().setDoc(doc);
  save.mockClear();
  return doc;
}

const beforeUnloadPrevented = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('translation store', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    setActivePinia(createPinia());
    useSettingsStore().claudeKey = ' test-key ';
  });

  afterEach(() => {
    useTranslationStore().$dispose();
    useTranscriptStore().$dispose();
    setLlmProviderFactoryForTests(null);
    vi.restoreAllMocks();
  });

  it('translates, saves the English version and shows it', async () => {
    const { calls, created } = fakeProviders();
    const doc = await withDoc();
    const store = useTranslationStore();

    const running = store.start('claude', DEFAULT_CLAUDE.id);
    expect(store.status).toBe('running'); // synchronously
    expect(store.isRunning).toBe(true);
    await answerAll(calls);
    await running;

    expect(created).toEqual([{ id: 'claude', apiKey: 'test-key', model: DEFAULT_CLAUDE.id }]);
    const transcript = useTranscriptStore();
    const en = transcript.doc?.translations.en;
    expect(en).toMatchObject({ provider: 'claude', model: DEFAULT_CLAUDE.id });
    expect(en?.texts).toEqual(Object.fromEntries(doc.turns.map((t) => [t.id, `EN ${t.id}`])));
    expect(new Date(en!.createdAt).toISOString()).toBe(en!.createdAt);
    expect(transcript.view).toBe('en');
    expect(save).toHaveBeenCalledOnce();
    expect(store.status).toBe('idle');
    expect(store.progress).toBeNull();
    expect(store.error).toBeNull();
  });

  it('saves a turn that comes back empty twice with its original text, as up to date (D42)', async () => {
    const { calls } = fakeProviders();
    const doc = await withDoc();
    const store = useTranslationStore();
    const emptyT2 = {
      translations: doc.turns.map((t) => ({ id: t.id, text: t.id === 't2' ? '' : `EN ${t.id}` })),
    };

    const running = store.start('claude', STRONG_CLAUDE.id);
    for (let i = 0; i < 2; i++) {
      await flushPromises();
      calls[i]!.answer(emptyT2);
    }
    await running;

    const saved = useTranscriptStore().doc!;
    expect(calls).toHaveLength(2);
    expect(store.status).toBe('idle');
    expect(store.error).toBeNull();
    expect(saved.translations.en?.texts).toMatchObject({ t1: 'EN t1', t2: doc.turns[1]!.text });
    expect(staleTurnIds(saved)).toEqual([]);
  });

  it('remembers the provider and model for next time', async () => {
    const { calls } = fakeProviders();
    useSettingsStore().claudeKey = 'test-key';
    await withDoc();
    const store = useTranslationStore();
    const running = store.start('claude', DEFAULT_CLAUDE.id);
    const settings = useSettingsStore();
    expect(settings.translationProvider).toBe('claude');
    expect(settings.translationModel).toBe(DEFAULT_CLAUDE.id);
    await answerAll(calls);
    await running;
  });

  it('saves the default it translates with in place of an unknown model (audit UPD-1)', async () => {
    const KEY = 'describe.v1.prefs';
    const saved = { translationProvider: 'claude', translationModel: 'claude-newer' };
    localStorage.setItem(KEY, JSON.stringify(saved));
    setActivePinia(createPinia());
    const settings = useSettingsStore();
    settings.claudeKey = 'test-key';
    const { calls } = fakeProviders();
    await withDoc();
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual(saved);

    const running = useTranslationStore().start('claude', settings.translationModel);
    await answerAll(calls);
    await running;
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({
      translationProvider: 'claude',
      translationModel: STRONG_CLAUDE.id,
    });
  });

  it('reports progress batch by batch', async () => {
    const { calls } = fakeProviders();
    await withDoc(makeLargeDoc(130));
    const store = useTranslationStore();
    const running = store.start('claude', STRONG_CLAUDE.id);

    await flushPromises();
    expect(store.progress).toEqual({ batch: 1, totalBatches: 3 });
    calls[0]!.answer();
    await flushPromises();
    expect(store.progress).toEqual({ batch: 2, totalBatches: 3 });
    await answerAll(calls, 1);
    await running;
    expect(store.progress).toBeNull();
  });

  it('asks for the key when it is missing, without calling the provider', async () => {
    const { created } = fakeProviders();
    useSettingsStore().claudeKey = '';
    await withDoc();
    const store = useTranslationStore();
    await store.start('claude', STRONG_CLAUDE.id);

    expect(store.status).toBe('error');
    expect(store.error?.kind).toBe('validation');
    expect(store.error?.userMessage).toBe('Enter your Claude API key first.');
    expect(created).toEqual([]);
  });

  describe('with Gemma on this computer (Phase 40)', () => {
    it('needs no key, runs on the saved card, says while Gemma loads, and saves it as local', async () => {
      const { calls, created, locals } = fakeProviders();
      const settings = useSettingsStore();
      settings.claudeKey = '';
      settings.setLlmDevice({ name: 'Intel(R) UHD Graphics 770', nth: 0 });
      await withDoc();
      const store = useTranslationStore();
      const running = store.start('local', 'gemma-4-26b-a4b');
      await flushPromises();
      expect(created).toEqual([{ id: 'local', apiKey: '', model: 'gemma-4-26b-a4b' }]);
      expect(locals[0]?.device).toEqual({ name: 'Intel(R) UHD Graphics 770', nth: 0 });
      locals[0]?.onActivity?.({ state: 'loading' });
      expect(store.gemma).toBe('loading');
      locals[0]?.onActivity?.({ state: 'writing' });
      expect(store.gemma).toBeNull();
      locals[0]?.onActivity?.({ state: 'waiting' });
      await answerAll(calls);
      await running;
      expect(store.gemma).toBeNull();
      expect(settings.translationProvider).toBe('local');
      expect(useTranscriptStore().doc?.translations.en).toMatchObject({
        provider: 'local',
        model: 'gemma-4-26b-a4b',
      });
    });

    it('says Gemma isn’t ready rather than translating with Claude', async () => {
      const { calls, created } = fakeProviders();
      await withDoc();
      const store = useTranslationStore();
      const running = store.start('local', 'gemma-4-26b-a4b');
      await flushPromises();
      calls[0]!.fail(
        new ProviderError('validation', LOCAL_LLM_MESSAGES.notReady, {
          local: 'not-ready',
          fixIn: 'settings',
        }),
      );
      await running;
      expect(store.status).toBe('error');
      expect(store.error?.opts.fixIn).toBe('settings');
      expect(created.map((c) => c.id)).toEqual(['local']);
    });
  });

  describe('with Claude in Foundry (Phase 42)', () => {
    beforeEach(() => {
      useSettingsStore().claudeKey = '';
    });

    it('sends the setup and records the Claude model, never the deployment', async () => {
      const { calls, created, setups } = fakeProviders();
      const settings = useSettingsStore();
      setUpFoundry(settings, STRONG_FOUNDRY.id);
      await withDoc();
      const store = useTranslationStore();
      const running = store.start('foundry', STRONG_FOUNDRY.id);
      await answerAll(calls);
      await running;

      expect(created).toEqual([{ id: 'foundry', apiKey: '', model: STRONG_FOUNDRY.id }]);
      expect(setups).toEqual([
        {
          resource: 'contoso',
          auth: { kind: 'key', key: 'test-key-foundry' },
          deployment: { name: TEST_DEPLOYMENT, model: STRONG_FOUNDRY.id },
        },
      ]);
      const doc = useTranscriptStore().doc!;
      expect(doc.translations.en).toMatchObject({ provider: 'foundry', model: STRONG_FOUNDRY.id });
      expect(JSON.stringify(doc)).not.toContain(TEST_DEPLOYMENT);
    });

    it('offers Settings while Foundry isn’t set up, and Resume goes on once it is', async () => {
      const { calls, created } = fakeProviders();
      await withDoc();
      const store = useTranslationStore();
      await store.start('foundry', DEFAULT_FOUNDRY.id);
      expect(created).toEqual([]);
      expect(store.error?.userMessage).toBe('Set up Microsoft Foundry in Settings first.');
      expect(store.error?.opts.fixIn).toBe('settings');

      setUpFoundry(useSettingsStore());
      const resumed = store.resume();
      await answerAll(calls);
      await resumed;
      expect(useTranscriptStore().doc?.translations.en?.model).toBe(DEFAULT_FOUNDRY.id);
    });

    it('Resume goes on with the model it started on, once that has a deployment again', async () => {
      const { calls, created } = fakeProviders();
      const settings = useSettingsStore();
      setUpFoundry(settings, DEFAULT_FOUNDRY.id);
      await withDoc(makeLargeDoc(130));
      const store = useTranslationStore();
      const running = store.start('foundry', DEFAULT_FOUNDRY.id);
      await flushPromises();
      calls[0]!.answer();
      await flushPromises();
      calls[1]!.fail(new ProviderError('server', 'Busy.'));
      await running;

      setUpFoundry(settings, STRONG_FOUNDRY.id);
      await store.resume();
      expect(store.error?.userMessage).toBe(NO_FOUNDRY_DEPLOYMENT);
      expect(store.error?.opts.fixIn).toBe('settings');
      expect(created).toHaveLength(1);

      settings.setFoundryDeployed(DEFAULT_FOUNDRY.id, true);
      const resumed = store.resume();
      await answerAll(calls, 2);
      await resumed;
      expect(calls.map((c) => c.segments[0])).toEqual(['t1', 't61', 't61', 't121']);
      const en = useTranscriptStore().doc?.translations.en;
      expect(en).toMatchObject({ provider: 'foundry', model: DEFAULT_FOUNDRY.id });
      expect(Object.keys(en?.texts ?? {})).toHaveLength(130);
    });
  });

  it('keeps the finished turns after an error and resumes from the failed batch', async () => {
    const { calls, created } = fakeProviders();
    await withDoc(makeLargeDoc(130));
    const store = useTranslationStore();
    const running = store.start('claude', STRONG_CLAUDE.id);

    await flushPromises();
    calls[0]!.answer();
    await flushPromises();
    calls[1]!.fail(new ProviderError('auth', 'Bad key.'));
    await running;

    expect(store.status).toBe('error');
    expect(store.error?.kind).toBe('auth');
    expect(Object.keys(store.partial?.texts ?? {})).toHaveLength(60);
    expect(useTranscriptStore().doc?.translations.en).toBeUndefined();
    expect(save).not.toHaveBeenCalled();

    // The key is fixed on Setup, then Resume.
    useSettingsStore().claudeKey = 'new-key';
    const resumed = store.resume();
    expect(store.status).toBe('running');
    await answerAll(calls, 2);
    await resumed;

    expect(created.at(-1)).toEqual({ id: 'claude', apiKey: 'new-key', model: STRONG_CLAUDE.id });
    expect(calls.map((c) => c.segments[0])).toEqual(['t1', 't61', 't61', 't121']);
    expect(Object.keys(useTranscriptStore().doc?.translations.en?.texts ?? {})).toHaveLength(130);
    expect(store.status).toBe('idle');
    expect(store.partial).toBeNull();
  });

  describe('with turns changed since the translation (D39)', () => {
    const english = (count: number) =>
      Object.fromEntries(Array.from({ length: count }, (_, i) => [`t${i + 1}`, `Old t${i + 1}`]));

    it('updates the English: only the batch with a changed turn is sent', async () => {
      const { calls } = fakeProviders();
      await withDoc(withSourceHashes(withTranslation(makeLargeDoc(130), english(130))));
      const transcript = useTranscriptStore();
      transcript.editTurnText('t70', 'Turn number seventy.');
      expect(transcript.staleTurnIds).toEqual(['t70']);

      const store = useTranslationStore();
      const running = store.start('claude', DEFAULT_CLAUDE.id);
      await answerAll(calls);
      await running;

      expect(calls.map((c) => c.segments[0])).toEqual(['t61']);
      const en = transcript.doc?.translations.en;
      expect(en?.texts.t1).toBe('Old t1');
      expect(en?.texts.t70).toBe('EN t70');
      expect(en?.texts.t121).toBe('Old t121');
      expect(en?.sourceHashes).toEqual(turnSourceHashes(transcript.doc!.turns));
      expect(en?.model).toBe(DEFAULT_CLAUDE.id);
      expect(transcript.staleTurnIds).toEqual([]);
    });

    it('translates everything again when no turn changed (Re-translate)', async () => {
      const { calls } = fakeProviders();
      await withDoc(withSourceHashes(withTranslation(makeLargeDoc(130), english(130))));
      const store = useTranslationStore();
      const running = store.start('claude', STRONG_CLAUDE.id);
      await answerAll(calls);
      await running;
      expect(calls.map((c) => c.segments[0])).toEqual(['t1', 't61', 't121']);
    });

    it('Resume sends again a finished batch whose turn was edited after the error', async () => {
      const { calls } = fakeProviders();
      await withDoc(makeLargeDoc(130));
      const store = useTranslationStore();
      const running = store.start('claude', STRONG_CLAUDE.id);
      await flushPromises();
      calls[0]!.answer();
      await flushPromises();
      calls[1]!.fail(new ProviderError('rate_limit', 'Busy.'));
      await running;

      useTranscriptStore().editTurnText('t5', 'Turn number five, corrected.');
      const resumed = store.resume();
      await answerAll(calls, 2);
      await resumed;

      expect(calls.map((c) => c.segments[0])).toEqual(['t1', 't61', 't1', 't61', 't121']);
      expect(useTranscriptStore().staleTurnIds).toEqual([]);
    });

    it('Resume after a missing key still updates only the changed turns', async () => {
      const { calls } = fakeProviders();
      await withDoc(withSourceHashes(withTranslation(makeLargeDoc(130), english(130))));
      useTranscriptStore().editTurnText('t130', 'The last turn.');
      const settings = useSettingsStore();
      settings.claudeKey = '';
      const store = useTranslationStore();
      await store.start('claude', STRONG_CLAUDE.id);
      expect(store.status).toBe('error');

      settings.claudeKey = 'test-key';
      const resumed = store.resume();
      await answerAll(calls);
      await resumed;
      expect(calls.map((c) => c.segments[0])).toEqual(['t121']);
    });
  });

  it('cancel aborts the request, saves nothing and ignores a late reply', async () => {
    const { calls } = fakeProviders();
    await withDoc();
    const store = useTranslationStore();
    const running = store.start('claude', STRONG_CLAUDE.id);
    await flushPromises();

    store.cancel();
    expect(calls[0]!.signal?.aborted).toBe(true);
    expect(store.status).toBe('cancelled');
    calls[0]!.answer();
    await running;

    expect(store.status).toBe('cancelled');
    expect(store.partial).toBeNull();
    expect(useTranscriptStore().doc?.translations.en).toBeUndefined();
    expect(save).not.toHaveBeenCalled();

    store.dismiss();
    expect(store.status).toBe('idle');
  });

  it('stops when another transcript replaces the doc', async () => {
    const { calls } = fakeProviders();
    await withDoc();
    const store = useTranslationStore();
    const running = store.start('claude', STRONG_CLAUDE.id);
    await flushPromises();

    await useTranscriptStore().setDoc(makeDoc({ id: 'next' }));
    await flushPromises();
    expect(calls[0]!.signal?.aborted).toBe(true);
    expect(store.status).toBe('idle');
    calls[0]!.answer();
    await running;
    expect(useTranscriptStore().doc?.translations.en).toBeUndefined();
  });

  it('clears an error that belongs to a replaced doc', async () => {
    const { calls } = fakeProviders();
    await withDoc();
    const store = useTranslationStore();
    const running = store.start('claude', STRONG_CLAUDE.id);
    await flushPromises();
    calls[0]!.fail(new ProviderError('server', 'Down.'));
    await running;
    expect(store.status).toBe('error');

    await useTranscriptStore().setDoc(makeDoc({ id: 'next' }));
    await flushPromises();
    expect(store.status).toBe('idle');
    expect(store.error).toBeNull();
    expect(store.partial).toBeNull();
  });

  it('ignores start while running, and resume unless there was an error', async () => {
    const { calls, created } = fakeProviders();
    await withDoc();
    const store = useTranslationStore();
    await store.resume();
    expect(created).toHaveLength(0);

    const running = store.start('claude', STRONG_CLAUDE.id);
    await store.start('gemini', DEFAULT_GEMINI.id);
    expect(created).toHaveLength(1);
    await answerAll(calls);
    await running;
  });

  it('does nothing without a doc', async () => {
    const { created } = fakeProviders();
    const store = useTranslationStore();
    await store.start('claude', STRONG_CLAUDE.id);
    expect(store.status).toBe('idle');
    expect(created).toHaveLength(0);
  });

  it('turns an unexpected failure into an error', async () => {
    setLlmProviderFactoryForTests(() => {
      throw new Error('boom');
    });
    await withDoc();
    const store = useTranslationStore();
    await store.start('claude', STRONG_CLAUDE.id);
    expect(store.status).toBe('error');
    expect(store.error?.kind).toBe('unknown');
  });

  it("keeps the browser's leave-page warning up only while running", async () => {
    const { calls } = fakeProviders();
    await withDoc();
    const store = useTranslationStore();
    expect(beforeUnloadPrevented()).toBe(false);
    const running = store.start('claude', STRONG_CLAUDE.id);
    expect(beforeUnloadPrevented()).toBe(true);
    await answerAll(calls);
    await running;
    expect(beforeUnloadPrevented()).toBe(false);

    const again = store.start('claude', STRONG_CLAUDE.id);
    await flushPromises();
    store.cancel();
    expect(beforeUnloadPrevented()).toBe(false);
    calls.at(-1)!.answer();
    await again;
  });
});
