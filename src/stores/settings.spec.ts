import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmProviderId } from '../domain/transcript';
import { setLocalSttBridgeForTests, setTranscriptionProviderForTests } from '../providers/index';
import { createElevenLabsProvider } from '../providers/transcription/elevenlabs/provider';
import type { LocalSttBridge, LocalSttStatus } from '../providers/transcription/local/bridge';
import { createLocalProvider } from '../providers/transcription/local/provider';
import type { KeyCheckResult } from '../providers/transcription/types';
import { FOUNDRY_CLAUDE_MODELS, foundryModelId, LOCAL_MODEL } from '../providers/llm/models';
import { openKeys, resetKeysForTests } from '../storage/secrets';
import { fakeKeyBridge } from '../testing/keyBridge';
import { fakeLocalBridge, TEST_PACK } from '../testing/localBridge';
import { useSettingsStore } from './settings';
import { useSpeechPackStore } from './speechPack';
import { SAVED_MODEL } from '../testing/projectSeed';
import {
  DEFAULT_CLAUDE,
  DEFAULT_FOUNDRY,
  DEFAULT_GEMINI,
  STRONG_CLAUDE,
  STRONG_FOUNDRY,
  STRONG_GEMINI,
} from '../testing/modelRoles';

const mocks = vi.hoisted(() => ({
  verifyKey: vi.fn<(apiKey: string, signal?: AbortSignal) => Promise<KeyCheckResult>>(),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const localKey = (p: string) => localStorage.getItem(`describe.v1.key.${p}`);
const sessionKey = (p: string) => sessionStorage.getItem(`describe.v1.key.${p}`);
const save = (prefs: Record<string, unknown>) =>
  localStorage.setItem('describe.v1.prefs', JSON.stringify(prefs));
const SAVED_FOUNDRY = { resource: 'contoso', deployments: { [STRONG_FOUNDRY.id]: 'my-claude' } };
const storedPrefs = () =>
  JSON.parse(localStorage.getItem('describe.v1.prefs') ?? 'null') as unknown;

describe('settings store', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    mocks.verifyKey.mockReset();
    setTranscriptionProviderForTests({ ...createElevenLabsProvider(), verifyKey: mocks.verifyKey });
    setActivePinia(createPinia());
  });

  afterEach(() => {
    setTranscriptionProviderForTests(null);
    vi.restoreAllMocks();
  });

  describe('API keys', () => {
    it('loads the keys on init; remember is off when no key is in localStorage', () => {
      sessionStorage.setItem('describe.v1.key.claude', '"session-key"');
      const settings = useSettingsStore();
      expect(settings.claudeKey).toBe('session-key');
      expect(settings.elevenLabsKey).toBe('');
      expect(settings.rememberKeys).toBe(false);
      expect(sessionKey('claude')).toBe('"session-key"');
    });

    it('turns remember on when a key is in localStorage and this tab has none', () => {
      localStorage.setItem('describe.v1.key.elevenlabs', '"remembered-key"');
      const settings = useSettingsStore();
      expect(settings.elevenLabsKey).toBe('remembered-key');
      expect(settings.rememberKeys).toBe(true);
      expect(localKey('elevenlabs')).toBe('"remembered-key"');
      expect(sessionKey('elevenlabs')).toBeNull();
    });

    // Another HTML file opened from disk can write to localStorage (audit SEC-1).
    it('a key planted in localStorage isn’t used, and moves none of this tab’s keys there', () => {
      localStorage.setItem('describe.v1.key.elevenlabs', '"planted"');
      sessionStorage.setItem('describe.v1.key.claude', '"session-key"');
      const settings = useSettingsStore();
      expect(settings.elevenLabsKey).toBe('');
      expect(settings.claudeKey).toBe('session-key');
      expect(settings.rememberKeys).toBe(false);
      // Starting changed neither storage.
      expect(localKey('elevenlabs')).toBe('"planted"');
      expect(localKey('claude')).toBeNull();
      expect(sessionKey('claude')).toBe('"session-key"');
      expect(sessionKey('elevenlabs')).toBeNull();

      settings.claudeKey = 'test-key-2';
      expect(localKey('claude')).toBeNull();
      expect(sessionKey('claude')).toBe('"test-key-2"');

      settings.setRememberKeys(true); // only the user's own tick moves it
      expect(localKey('claude')).toBe('"test-key-2"');
    });

    describe('remembered keys that this tab doesn’t show', () => {
      beforeEach(() => {
        localStorage.setItem('describe.v1.key.elevenlabs', '"test-key-e"');
        sessionStorage.setItem('describe.v1.key.claude', '"test-key-c"');
      });

      it('ticking the box keeps them, and shows them', () => {
        const settings = useSettingsStore();
        expect(settings.elevenLabsKey).toBe('');
        settings.setRememberKeys(true);
        expect(localKey('elevenlabs')).toBe('"test-key-e"');
        expect(localKey('claude')).toBe('"test-key-c"');
        expect(settings.elevenLabsKey).toBe('test-key-e');
        expect(settings.claudeKey).toBe('test-key-c');
        expect(sessionStorage).toHaveLength(0);
      });

      it('Forget all keys is offered once this tab’s own are cleared, and deletes them', async () => {
        const settings = useSettingsStore();
        settings.claudeKey = '';
        expect(settings.canForgetKeys).toBe(true);
        expect(await settings.forgetAllKeys()).toBe(true);
        expect(localKey('elevenlabs')).toBeNull();
        expect(settings.canForgetKeys).toBe(false);
      });
    });

    // Another HTML file can put keys in its own sessionStorage, then open DeScribe, which gets a copy (audit SEC-1).
    describe('keys in sessionStorage when the page opens', () => {
      const opened = (type: string) =>
        vi
          .spyOn(performance, 'getEntriesByType')
          .mockReturnValue([{ type } as unknown as PerformanceEntry]);
      beforeEach(() => {
        localStorage.setItem('describe.v1.key.elevenlabs', '"test-key-e"');
        sessionStorage.setItem('describe.v1.key.elevenlabs', '"planted"');
        sessionStorage.setItem('describe.v1.key.claude', '"planted"');
      });

      it.each(['navigate', 'back_forward'])('are deleted, not used, after %s', (type) => {
        opened(type);
        const settings = useSettingsStore();
        expect(settings.elevenLabsKey).toBe('test-key-e');
        expect(settings.claudeKey).toBe('');
        expect(settings.rememberKeys).toBe(true);
        expect(sessionStorage).toHaveLength(0); // so a later reload doesn't bring them back
      });

      it('are kept after a reload', () => {
        opened('reload');
        expect(useSettingsStore().claudeKey).toBe('planted');
      });

      it('are kept when the browser had discarded the tab to save memory', () => {
        opened('navigate');
        vi.stubGlobal('document', Object.create(document, { wasDiscarded: { value: true } }));
        try {
          expect(useSettingsStore().claudeKey).toBe('planted');
        } finally {
          vi.unstubAllGlobals();
        }
      });
    });

    it('saves a typed key to sessionStorage immediately, including plain assignments', () => {
      const settings = useSettingsStore();
      settings.setKey('elevenlabs', 'test-key');
      expect(sessionKey('elevenlabs')).toBe('"test-key"');
      settings.geminiKey = 'test-key-2';
      expect(sessionKey('gemini')).toBe('"test-key-2"');
      expect(settings.keyFor('gemini')).toBe('test-key-2');
    });

    it('moves every key to localStorage when remember is ticked, and back when unticked', () => {
      const settings = useSettingsStore();
      settings.setKey('elevenlabs', 'test-key');
      settings.setKey('gemini', 'test-key-g');
      settings.setRememberKeys(true);
      expect(settings.rememberKeys).toBe(true);
      expect(localKey('elevenlabs')).toBe('"test-key"');
      expect(localKey('gemini')).toBe('"test-key-g"');
      expect(sessionKey('elevenlabs')).toBeNull();
      expect(sessionKey('gemini')).toBeNull();

      settings.setKey('elevenlabs', 'test-key-2'); // edits keep going to the remembered place
      expect(localKey('elevenlabs')).toBe('"test-key-2"');

      settings.setRememberKeys(false);
      expect(localKey('elevenlabs')).toBeNull();
      expect(localKey('gemini')).toBeNull();
      expect(sessionKey('elevenlabs')).toBe('"test-key-2"');
      expect(sessionKey('gemini')).toBe('"test-key-g"');
    });

    it('remembers a key typed after ticking remember', () => {
      const settings = useSettingsStore();
      settings.setRememberKeys(true);
      settings.setKey('claude', 'test-key');
      expect(localKey('claude')).toBe('"test-key"');
    });

    it('deletes a key from both storages when its field is cleared', () => {
      const settings = useSettingsStore();
      settings.setRememberKeys(true);
      settings.setKey('elevenlabs', 'test-key');
      settings.setKey('elevenlabs', '');
      expect(localKey('elevenlabs')).toBeNull();
      expect(sessionKey('elevenlabs')).toBeNull();
      expect(settings.rememberKeys).toBe(true);
    });

    it('has keys to forget while a field has one, and never a notice in the HTML file', () => {
      const settings = useSettingsStore();
      expect(settings.canForgetKeys).toBe(false);
      settings.setKey('claude', '   ');
      expect(settings.canForgetKeys).toBe(false);
      settings.setKey('claude', 'test-key');
      expect(settings.canForgetKeys).toBe(true);
      expect(settings.keyNotice).toBeNull();
    });

    it('forgetAllKeys clears every key from both storages and unticks remember', () => {
      const settings = useSettingsStore();
      settings.setKey('elevenlabs', 'test-key');
      settings.setRememberKeys(true);
      settings.setKey('claude', 'test-key');
      settings.setKey('gemini', 'test-key');
      settings.setKey('foundry', 'test-key');
      settings.forgetAllKeys();
      expect(settings.rememberKeys).toBe(false);
      for (const p of ['elevenlabs', 'claude', 'gemini', 'foundry'] as const) {
        expect(settings.keyFor(p)).toBe('');
        expect(localKey(p)).toBeNull();
        expect(sessionKey(p)).toBeNull();
      }
      expect(settings.canForgetKeys).toBe(false);
    });
  });

  describe('API keys in the desktop app, after a failed read (Phase 43, decision 8)', () => {
    const SAVED = { claude: 'test-key-c', foundry: 'test-key-f' };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    beforeEach(() => {
      vi.stubGlobal('__DESKTOP__', true);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
      resetKeysForTests();
      vi.unstubAllGlobals();
    });

    /** The store of an app that had these keys remembered, and now can't read any of `unread`. */
    async function storeWithUnread(...unread: string[]) {
      localStorage.setItem('describe.v1.rememberKeys', 'true');
      const bridge = fakeKeyBridge(SAVED);
      for (const provider of unread) bridge.fails('read', provider);
      resetKeysForTests(bridge);
      await openKeys();
      const settings = useSettingsStore();
      await settle();
      return { bridge, settings };
    }
    const ALL = ['elevenlabs', 'claude', 'gemini', 'foundry'];

    it.each([[ALL], [['foundry']]])('its start saves and forgets nothing: %j', async (unread) => {
      const { bridge, settings } = await storeWithUnread(...unread);
      expect(settings.foundryKey).toBe('');
      expect(settings.rememberKeys).toBe(true);
      expect(bridge.calls).toEqual(['load']);
    });

    it('ticking and unticking leave the saved keys, and a key entered is remembered', async () => {
      const { bridge, settings } = await storeWithUnread(...ALL);
      settings.setRememberKeys(false);
      settings.setRememberKeys(true);
      await settle();
      expect(bridge.calls).toEqual(['load']);
      settings.setKey('claude', 'test-key-new');
      await settle();
      expect(Object.fromEntries(bridge.entries)).toEqual({ ...SAVED, claude: 'test-key-new' });
    });

    /** F5: a new page on the same Rust side, where every key can now be read. */
    async function reloaded(bridge: ReturnType<typeof fakeKeyBridge>) {
      bridge.works();
      resetKeysForTests(bridge);
      await openKeys();
      setActivePinia(createPinia());
      const settings = useSettingsStore();
      await settle();
      return settings;
    }

    it('unticking still holds after F5, when the unread key can be read again', async () => {
      const { bridge, settings } = await storeWithUnread('foundry');
      settings.setRememberKeys(false);
      await settle();
      expect(Object.fromEntries(bridge.entries)).toEqual({ foundry: 'test-key-f' });

      const after = await reloaded(bridge);
      expect(after.rememberKeys).toBe(false);
      expect([after.claudeKey, after.foundryKey]).toEqual(['test-key-c', 'test-key-f']);
      expect(bridge.entries.size).toBe(0);
      // Both are still there after another F5, and neither after a restart.
      expect((await reloaded(bridge)).foundryKey).toBe('test-key-f');
      bridge.restart();
      const restarted = await reloaded(bridge);
      expect([restarted.claudeKey, restarted.foundryKey]).toEqual(['', '']);
    });

    it('a restart after unticking brings back only the key that couldn’t be read', async () => {
      const { bridge, settings } = await storeWithUnread('foundry');
      settings.setRememberKeys(false);
      await settle();
      bridge.restart();
      const after = await reloaded(bridge);
      expect(after.rememberKeys).toBe(true);
      expect([after.claudeKey, after.foundryKey]).toEqual(['', 'test-key-f']);
      expect(Object.fromEntries(bridge.entries)).toEqual({ foundry: 'test-key-f' });
    });

    it('Forget all keys deletes them, and the next key entered is remembered', async () => {
      const { bridge, settings } = await storeWithUnread(...ALL);
      settings.forgetAllKeys();
      await settle();
      expect(bridge.entries.size).toBe(0);
      expect(settings.rememberKeys).toBe(true);
      bridge.works();
      settings.setKey('foundry', 'test-key-new');
      await settle();
      expect(Object.fromEntries(bridge.entries)).toEqual({ foundry: 'test-key-new' });
    });
  });

  describe('what Settings says about the saved keys (Phase 43, decisions 10 and 15)', () => {
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    beforeEach(() => {
      vi.stubGlobal('__DESKTOP__', true);
      vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
      resetKeysForTests();
      vi.unstubAllGlobals();
    });

    /** The store of an app that starts on `bridge`. */
    async function started(bridge = fakeKeyBridge()) {
      resetKeysForTests(bridge);
      await openKeys();
      setActivePinia(createPinia());
      const settings = useSettingsStore();
      await settle();
      return settings;
    }

    it('nothing when all is well', async () => {
      const settings = await started(fakeKeyBridge({ claude: 'test-key-c' }));
      expect(settings.keyNotice).toBeNull();
      settings.setKey('foundry', 'test-key-f');
      await settle();
      expect(settings.keyNotice).toBeNull();
    });

    it('remembers a key without being asked to, and one that was unticked never', async () => {
      const bridge = fakeKeyBridge();
      const settings = await started(bridge);
      expect(settings.rememberKeys).toBe(true);
      settings.setKey('foundry', 'test-key-f');
      await settle();
      expect(Object.fromEntries(bridge.entries)).toEqual({ foundry: 'test-key-f' });

      settings.setRememberKeys(false);
      await settle();
      expect(bridge.entries.size).toBe(0);
      await settings.forgetAllKeys();
      expect(settings.rememberKeys).toBe(false);
      settings.setKey('claude', 'test-key-c');
      await settle();
      bridge.restart();
      const restarted = await started(bridge);
      expect([restarted.rememberKeys, restarted.claudeKey]).toEqual([false, '']);
      expect(bridge.entries.size).toBe(0);
    });

    it('stores no key unencrypted unless the user ticks the box, also if only a save finds the block', async () => {
      const bridge = fakeKeyBridge();
      bridge.blocked = 'save';
      const settings = await started(bridge);
      expect(settings.rememberKeys).toBe(true);
      settings.setKey('foundry', 'test-key-f');
      settings.setKey('claude', 'test-key-c');
      await settle();
      expect([settings.rememberKeys, settings.keyNotice]).toEqual([false, 'blocked']);
      expect([settings.foundryKey, settings.claudeKey]).toEqual(['test-key-f', 'test-key-c']);
      expect([localKey('foundry'), localKey('claude')]).toEqual([null, null]);
      // They work until the app closes.
      expect(bridge.memory.get('foundry')).toEqual({ key: 'test-key-f', remember: false });
      expect(bridge.memory.get('claude')).toEqual({ key: 'test-key-c', remember: false });

      settings.setRememberKeys(true);
      await settle();
      expect(settings.rememberKeys).toBe(true);
      expect(localKey('foundry')).toBe('"test-key-f"');
      await settings.forgetAllKeys();
      expect(settings.rememberKeys).toBe(false);
    });

    it('keeps the keys of 2.0.0 where they are if it is blocked', async () => {
      localStorage.setItem('describe.v1.key.claude', '"test-key-c"');
      const bridge = fakeKeyBridge();
      bridge.blocked = 'load';
      const settings = await started(bridge);
      expect([settings.rememberKeys, settings.claudeKey]).toEqual([true, 'test-key-c']);
      expect(localKey('claude')).toBe('"test-key-c"');
    });

    it('one failure at a time: save, delete, read, move', async () => {
      const bridge = fakeKeyBridge({ gemini: 'test-key-g', foundry: 'test-key-f' });
      localStorage.setItem('describe.v1.key.claude', '"test-key-old"');
      // Claude's old key can't be moved, and Gemini's can't be read.
      bridge.fails('read', 'claude');
      bridge.fails('read', 'gemini');
      const settings = await started(bridge);
      expect(settings.claudeKey).toBe('test-key-old');
      expect(settings.keyNotice).toBe('read');

      bridge.fails('delete', 'foundry');
      settings.setKey('foundry', '');
      await settle();
      expect(settings.keyNotice).toBe('forget');

      bridge.fails('write', 'elevenlabs');
      settings.setRememberKeys(true);
      settings.setKey('elevenlabs', 'test-key-e');
      await settle();
      expect(settings.keyNotice).toBe('save');

      // Each goes when that key succeeds, and the next one shows.
      bridge.works();
      settings.setKey('elevenlabs', 'test-key-e2');
      await settle();
      expect(settings.keyNotice).toBe('forget');
      settings.setKey('foundry', 'test-key-f2');
      await settle();
      expect(settings.keyNotice).toBe('read');
      settings.setKey('gemini', 'test-key-g2');
      await settle();
      expect(settings.keyNotice).toBe('move');
      settings.setKey('claude', 'test-key-c2');
      await settle();
      expect(settings.keyNotice).toBeNull();
    });

    it('that Credential Manager is blocked, ticked or not, in place of any failure', async () => {
      const bridge = fakeKeyBridge();
      bridge.blocked = 'load';
      bridge.fails('read', 'foundry');
      const settings = await started(bridge);
      expect(settings.rememberKeys).toBe(false);
      expect(settings.keyNotice).toBe('blocked');
      settings.setRememberKeys(true);
      await settle();
      expect(settings.keyNotice).toBe('blocked');
    });

    it('that a save failed, also where it is blocked: then the key is nowhere', async () => {
      const bridge = fakeKeyBridge();
      bridge.blocked = 'load';
      const settings = await started(bridge);
      settings.setRememberKeys(true);
      const real = window.localStorage;
      const spy = vi.spyOn(window, 'localStorage', 'get').mockReturnValue({
        length: real.length,
        clear: () => real.clear(),
        key: (index) => real.key(index),
        getItem: (name) => real.getItem(name),
        removeItem: (name) => real.removeItem(name),
        setItem: () => {
          throw new DOMException('full', 'QuotaExceededError');
        },
      });
      settings.setKey('claude', 'test-key');
      await settle();
      expect(settings.keyNotice).toBe('save');
      spy.mockRestore();
      settings.setKey('claude', 'test-key-2');
      await settle();
      expect(settings.keyNotice).toBe('blocked');
    });

    it('what became of the keys from before the block', async () => {
      const bridge = fakeKeyBridge({ claude: 'test-key' });
      bridge.blocked = 'load';
      expect((await started(bridge)).keyNotice).toBe('blockedKept');
      bridge.fails('read', 'claude', 1312);
      expect((await started(bridge)).keyNotice).toBe('blockedLost');
    });

    it('whose key couldn’t be deleted, and Forget all keys says if one is left', async () => {
      const bridge = fakeKeyBridge({ claude: 'test-key-c', foundry: 'test-key-f' });
      bridge.fails('delete', 'foundry');
      const settings = await started(bridge);
      expect(await settings.forgetAllKeys()).toBe(false);
      expect(settings.undeletedKeys).toEqual(['foundry']);
      bridge.works();
      expect(await settings.forgetAllKeys()).toBe(true);
      expect(settings.undeletedKeys).toEqual([]);
    });

    it('that it is blocked once a save finds it', async () => {
      const bridge = fakeKeyBridge();
      bridge.blocked = 'save';
      const settings = await started(bridge);
      expect(settings.keyNotice).toBeNull();
      settings.setRememberKeys(true);
      settings.setKey('claude', 'test-key');
      await settle();
      expect(settings.keyNotice).toBe('blocked');
    });

    it('a key that can’t be read can be forgotten', async () => {
      const bridge = fakeKeyBridge({ foundry: 'test-key-f' });
      bridge.fails('read', 'foundry');
      const settings = await started(bridge);
      expect(settings.foundryKey).toBe('');
      expect(settings.canForgetKeys).toBe(true);
      settings.forgetAllKeys();
      await settle();
      expect(bridge.entries.size).toBe(0);
      expect([settings.canForgetKeys, settings.keyNotice]).toEqual([false, null]);
    });

    it('so can one that couldn’t be deleted, also after F5', async () => {
      const bridge = fakeKeyBridge({ foundry: 'test-key-f' });
      bridge.fails('delete', 'foundry');
      (await started(bridge)).setKey('foundry', '');
      await settle();
      const reloaded = await started(bridge);
      expect(reloaded.foundryKey).toBe('');
      expect([reloaded.canForgetKeys, reloaded.keyNotice]).toEqual([true, 'forget']);
    });

    it('not where Credential Manager is blocked, since every key may look unread there', async () => {
      const bridge = fakeKeyBridge();
      bridge.blocked = 'load';
      for (const p of ['elevenlabs', 'claude', 'gemini', 'foundry']) bridge.fails('read', p, 1312);
      const settings = await started(bridge);
      expect(settings.canForgetKeys).toBe(false);
      settings.setKey('claude', 'test-key');
      expect(settings.canForgetKeys).toBe(true);
    });
  });

  describe('Test key', () => {
    it('is available for every provider', () => {
      const settings = useSettingsStore();
      expect(settings.canTestKey('elevenlabs')).toBe(true);
      expect(settings.canTestKey('claude')).toBe(true);
      expect(settings.canTestKey('gemini')).toBe(true);
    });

    it('goes from checking to done with the result', async () => {
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      const answer = deferred<KeyCheckResult>();
      mocks.verifyKey.mockReturnValueOnce(answer.promise);

      const running = settings.testKey('elevenlabs');
      expect(settings.keyChecks.elevenlabs).toEqual({ status: 'checking', result: null });
      expect(mocks.verifyKey).toHaveBeenCalledWith('test-key', expect.any(AbortSignal));

      answer.resolve({ ok: true, message: 'The key works.' });
      await running;
      expect(settings.keyChecks.elevenlabs).toEqual({
        status: 'done',
        result: { ok: true, message: 'The key works.' },
      });
    });

    it('aborts the check and drops its result when the key changes', async () => {
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      const answer = deferred<KeyCheckResult>();
      mocks.verifyKey.mockReturnValueOnce(answer.promise);

      const running = settings.testKey('elevenlabs');
      const signal = mocks.verifyKey.mock.calls[0]?.[1];
      settings.elevenLabsKey = 'test-key-2';
      expect(signal?.aborted).toBe(true);
      expect(settings.keyChecks.elevenlabs).toEqual({ status: 'idle', result: null });

      answer.resolve({ ok: true, message: 'stale' });
      await running;
      expect(settings.keyChecks.elevenlabs).toEqual({ status: 'idle', result: null });
    });

    it('clears a finished result when the key changes', async () => {
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      mocks.verifyKey.mockResolvedValueOnce({ ok: false, message: 'Unknown key.' });
      await settings.testKey('elevenlabs');
      expect(settings.keyChecks.elevenlabs.status).toBe('done');
      settings.elevenLabsKey = 'test-key-2';
      expect(settings.keyChecks.elevenlabs).toEqual({ status: 'idle', result: null });
    });

    it('lets a newer check replace a running one', async () => {
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      const first = deferred<KeyCheckResult>();
      mocks.verifyKey.mockReturnValueOnce(first.promise);
      mocks.verifyKey.mockResolvedValueOnce({ ok: true, message: 'second' });

      const running = settings.testKey('elevenlabs');
      await settings.testKey('elevenlabs');
      first.resolve({ ok: false, message: 'first' });
      await running;
      expect(settings.keyChecks.elevenlabs.result).toEqual({ ok: true, message: 'second' });
    });

    it('shows a generic failure if the verifier throws unexpectedly', async () => {
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      mocks.verifyKey.mockRejectedValueOnce(new Error('boom'));
      await settings.testKey('elevenlabs');
      expect(settings.keyChecks.elevenlabs.result).toEqual({
        ok: false,
        message: "The key couldn't be checked. Try again.",
      });
    });

    it('does nothing for a provider without a verifier', async () => {
      const { verifyKey: _none, ...withoutCheck } = createElevenLabsProvider();
      setTranscriptionProviderForTests(withoutCheck);
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      expect(settings.canTestKey('elevenlabs')).toBe(false);
      await settings.testKey('elevenlabs');
      expect(settings.keyChecks.elevenlabs).toEqual({ status: 'idle', result: null });
    });
  });

  describe('prefs', () => {
    it('saves language and zero retention, and loads them in a new store', () => {
      const settings = useSettingsStore();
      expect(settings.languageHint).toBe('auto');
      expect(settings.zeroRetention).toBe(false);
      settings.languageHint = 'de';
      settings.zeroRetention = true;
      expect(storedPrefs()).toEqual({ languageHint: 'de', zeroRetention: true });

      setActivePinia(createPinia());
      const reloaded = useSettingsStore();
      expect(reloaded.languageHint).toBe('de');
      expect(reloaded.zeroRetention).toBe(true);
    });

    it('falls back field by field when stored prefs are invalid', () => {
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({ languageHint: 'xx', zeroRetention: true }),
      );
      const settings = useSettingsStore();
      expect(settings.languageHint).toBe('auto');
      expect(settings.zeroRetention).toBe(true);
    });

    it('keeps a saved language the provider offers, and falls back to Auto for another', () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ languageHint: 'es' }));
      expect(useSettingsStore().languageHint).toBe('es');

      localStorage.setItem('describe.v1.prefs', JSON.stringify({ languageHint: 'yue' }));
      setActivePinia(createPinia());
      expect(useSettingsStore().languageHint).toBe('auto');
    });

    it('lists the languages to choose from, A–Z by name', () => {
      const { languages } = useSettingsStore();
      expect(languages).toHaveLength(36);
      expect(languages).toContainEqual({ code: 'ja', label: 'Japanese' });
      expect(languages.map((l) => l.label).slice(0, 3)).toEqual([
        'Belarusian',
        'Bosnian',
        'Bulgarian',
      ]);
    });

    it('falls back to defaults when stored prefs are not an object', () => {
      localStorage.setItem('describe.v1.prefs', '[1, 2]');
      const settings = useSettingsStore();
      expect(settings.languageHint).toBe('auto');
      expect(settings.zeroRetention).toBe(false);
    });

    it('keeps prefs fields that belong to other features when saving', () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ laterFeature: 1 }));
      const settings = useSettingsStore();
      settings.languageHint = 'fr';
      expect(storedPrefs()).toEqual({
        laterFeature: 1,
        languageHint: 'fr',
      });
    });

    it('defaults the translation choice to Claude with its default model, notice shown', () => {
      const settings = useSettingsStore();
      expect(settings.translationProvider).toBe('claude');
      expect(settings.translationModel).toBe(STRONG_CLAUDE.id);
      expect(settings.hideTranslationNotice).toBe(false);
      expect(storedPrefs()).toBeNull(); // nothing written until something changes
    });

    it('saves the translation choice and the notice flag, and loads them in a new store', () => {
      const settings = useSettingsStore();
      settings.languageHint = 'de';
      settings.translationProvider = 'claude';
      settings.translationModel = DEFAULT_CLAUDE.id;
      settings.hideTranslationNotice = true;
      expect(storedPrefs()).toEqual({
        languageHint: 'de',
        translationProvider: 'claude',
        translationModel: DEFAULT_CLAUDE.id,
        hideTranslationNotice: true,
      });

      setActivePinia(createPinia());
      const reloaded = useSettingsStore();
      expect(reloaded.translationProvider).toBe('claude');
      expect(reloaded.translationModel).toBe(DEFAULT_CLAUDE.id);
      expect(reloaded.hideTranslationNotice).toBe(true);
      expect(reloaded.languageHint).toBe('de');
    });

    it.each([
      ['an unknown model', { translationProvider: 'gemini', translationModel: 'gemini-1.0' }],
      [
        "another provider's model",
        { translationProvider: 'gemini', translationModel: STRONG_CLAUDE.id },
      ],
    ])("falls back to the provider's default model for %s", (_, stored) => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify(stored));
      expect(useSettingsStore().translationModel).toBe(DEFAULT_GEMINI.id);
    });

    it('follows playback by default and saves the choice', () => {
      const settings = useSettingsStore();
      expect(settings.followPlayback).toBe(true);
      settings.followPlayback = false;
      expect(storedPrefs()).toMatchObject({ followPlayback: false });

      setActivePinia(createPinia());
      expect(useSettingsStore().followPlayback).toBe(false);
    });

    it('follows playback when the stored value is invalid', () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ followPlayback: 'no' }));
      expect(useSettingsStore().followPlayback).toBe(true);
    });

    it('has a default project model, and saves and loads another', () => {
      const settings = useSettingsStore();
      expect(settings.projectModel).toBe(DEFAULT_CLAUDE.id);
      settings.projectModel = STRONG_CLAUDE.id;
      expect(storedPrefs()).toMatchObject({ projectModel: STRONG_CLAUDE.id });

      setActivePinia(createPinia());
      expect(useSettingsStore().projectModel).toBe(STRONG_CLAUDE.id);
    });

    it.each([
      ['an unknown model', { projectModel: 'claude-made-up-9' }],
      ['a value that is not a string', { projectModel: 5 }],
    ])('falls back to the default project model for %s', (_, stored) => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify(stored));
      expect(useSettingsStore().projectModel).toBe(DEFAULT_CLAUDE.id);
    });

    it('keeps a Gemini project model, and its provider follows the model', () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ projectModel: STRONG_GEMINI.id }));
      const settings = useSettingsStore();
      expect(settings.projectModel).toBe(STRONG_GEMINI.id);
      expect(settings.projectProvider).toBe('gemini');
      settings.projectModel = STRONG_CLAUDE.id;
      expect(settings.projectProvider).toBe('claude');
    });

    describe('retired models (D65)', () => {
      it.each([
        ['gemini-3.8-flash', DEFAULT_GEMINI.id],
        ['gemini-4-argon', STRONG_GEMINI.id],
      ])('moves a saved %s project model to %s, and saves it at once', (saved, replacement) => {
        localStorage.setItem('describe.v1.prefs', JSON.stringify({ projectModel: saved }));
        const settings = useSettingsStore();
        expect(settings.projectModel).toBe(replacement);
        expect(settings.projectProvider).toBe('gemini');
        expect(storedPrefs()).toEqual({ projectModel: replacement });

        setActivePinia(createPinia());
        expect(useSettingsStore().projectModel).toBe(replacement);
      });

      it.each(['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'])(
        'moves a saved %s translation model to Gemini’s default, and saves it at once',
        (saved) => {
          localStorage.setItem(
            'describe.v1.prefs',
            JSON.stringify({ translationProvider: 'gemini', translationModel: saved }),
          );
          const settings = useSettingsStore();
          expect(settings.translationProvider).toBe('gemini');
          expect(settings.translationModel).toBe(DEFAULT_GEMINI.id);
          expect(storedPrefs()).toEqual({
            translationProvider: 'gemini',
            translationModel: DEFAULT_GEMINI.id,
          });
        },
      );

      it('writes nothing when no retired model is saved', () => {
        const stored = JSON.stringify({ projectModel: 'claude-made-up-9', translationModel: 'x' });
        localStorage.setItem('describe.v1.prefs', stored);
        useSettingsStore();
        expect(localStorage.getItem('describe.v1.prefs')).toBe(stored);
      });
    });

    it('defaults the chat settings to medium, and saves and loads them (D48)', () => {
      const settings = useSettingsStore();
      expect([settings.agentEffort, settings.agentToolBudget, settings.agentReadingBudget]).toEqual(
        ['medium', 'medium', 'medium'],
      );
      expect(settings.agentLimits).toMatchObject({ toolCalls: 30, transcriptTokens: 250_000 });

      settings.agentEffort = 'high';
      settings.agentToolBudget = 'low';
      settings.agentReadingBudget = 'high';
      expect(storedPrefs()).toMatchObject({
        agentEffort: 'high',
        agentToolBudget: 'low',
        agentReadingBudget: 'high',
      });
      expect(settings.agentLimits).toEqual({
        toolCalls: 15,
        transcriptTokens: 500_000,
        summaryTokens: 150_000,
        maxIterations: 20,
      });

      setActivePinia(createPinia());
      const reloaded = useSettingsStore();
      expect(reloaded.agentEffort).toBe('high');
      expect(reloaded.agentToolBudget).toBe('low');
      expect(reloaded.agentReadingBudget).toBe('high');
    });

    it('falls back to medium for a chat setting it does not know', () => {
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({ agentEffort: 'max', agentToolBudget: 5, agentReadingBudget: null }),
      );
      const settings = useSettingsStore();
      expect(settings.agentEffort).toBe('medium');
      expect(settings.agentToolBudget).toBe('medium');
      expect(settings.agentReadingBudget).toBe('medium');
    });

    it('falls back to Claude for an unknown provider', () => {
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({ translationProvider: 'gpt', hideTranslationNotice: 'yes' }),
      );
      const settings = useSettingsStore();
      expect(settings.translationProvider).toBe('claude');
      expect(settings.translationModel).toBe(STRONG_CLAUDE.id);
      expect(settings.hideTranslationNotice).toBe(false);
    });

    it('resetPrefs goes back to the defaults and deletes the stored prefs, keeping keys', () => {
      const settings = useSettingsStore();
      settings.setRememberKeys(true);
      settings.setKey('elevenlabs', 'test-key');
      settings.languageHint = 'de';
      settings.zeroRetention = true;
      settings.translationProvider = 'claude';
      settings.translationModel = DEFAULT_CLAUDE.id;
      settings.hideTranslationNotice = true;
      settings.followPlayback = false;
      settings.projectModel = STRONG_CLAUDE.id;
      settings.agentEffort = 'high';
      settings.agentToolBudget = 'high';
      settings.agentReadingBudget = 'low';

      settings.resetPrefs();
      expect(settings.languageHint).toBe('auto');
      expect(settings.zeroRetention).toBe(false);
      expect(settings.translationProvider).toBe('claude');
      expect(settings.translationModel).toBe(STRONG_CLAUDE.id);
      expect(settings.hideTranslationNotice).toBe(false);
      expect(settings.followPlayback).toBe(true);
      expect(settings.projectModel).toBe(DEFAULT_CLAUDE.id);
      expect(settings.agentEffort).toBe('medium');
      expect(settings.agentToolBudget).toBe('medium');
      expect(settings.agentReadingBudget).toBe('medium');
      expect(storedPrefs()).toBeNull();
      expect(localKey('elevenlabs')).toBe('"test-key"');
    });
  });

  describe('the theme (Phase 52)', () => {
    const { dataset } = document.documentElement;
    afterEach(() => delete dataset.theme);

    it('changes the page at once, and is saved', () => {
      const settings = useSettingsStore();
      settings.theme = 'dark';
      expect(dataset.theme).toBe('dark');
      expect(storedPrefs()).toEqual({ theme: 'dark' });
      settings.theme = 'light';
      expect(dataset.theme).toBeUndefined();
    });

    it('goes back to light with resetPrefs, which leaves nothing stored', () => {
      const settings = useSettingsStore();
      settings.theme = 'dark';
      settings.resetPrefs();
      expect(settings.theme).toBe('light');
      expect(dataset.theme).toBeUndefined();
      expect(storedPrefs()).toBeNull();
    });

    it('isn’t applied when the store is created: main.ts has done that', () => {
      save({ theme: 'dark' });
      expect(useSettingsStore().theme).toBe('dark');
      expect(dataset.theme).toBeUndefined();
    });
  });

  describe('chat author', () => {
    const storedAuthor = () =>
      JSON.parse(localStorage.getItem('describe.v1.chatAuthor') ?? 'null') as {
        id: string;
        generatedName: string;
      } | null;

    it('makes up a name and an id for this browser once, and keeps them', () => {
      const settings = useSettingsStore();
      const author = settings.chatAuthor;
      expect(author.name).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
      expect(author.name).toBe(settings.generatedName);
      expect(storedAuthor()).toEqual({ id: author.id, generatedName: author.name });

      setActivePinia(createPinia());
      expect(useSettingsStore().chatAuthor).toEqual(author);
    });

    it('uses Your name, trimmed, when there is one, and saves it', () => {
      const settings = useSettingsStore();
      const { id } = settings.chatAuthor;
      settings.userName = '  Dana ';
      expect(settings.chatAuthor).toEqual({ id, name: 'Dana' });
      expect(storedPrefs()).toMatchObject({ userName: '  Dana ' });
      settings.userName = ' ';
      expect(settings.chatAuthor.name).toBe(settings.generatedName);
    });

    it('starts afresh after resetPrefs: no name, and a new id', () => {
      const settings = useSettingsStore();
      const before = settings.chatAuthor.id;
      settings.userName = 'Dana';
      settings.resetPrefs();
      expect(settings.userName).toBe('');
      expect(settings.chatAuthor.id).not.toBe(before);
      expect(storedAuthor()?.id).toBe(settings.chatAuthor.id);
    });

    it('replaces a stored identity that is damaged', () => {
      localStorage.setItem('describe.v1.chatAuthor', JSON.stringify({ id: '' }));
      expect(useSettingsStore().chatAuthor.id).not.toBe('');
    });
  });

  describe('the engine (DECISIONS.md D53, Phase 36)', () => {
    const unusedBridge: LocalSttBridge = {
      status: () => Promise.reject(new Error('unused')),
      transcribe: () => Promise.reject(new Error('unused')),
      download: () => Promise.reject(new Error('unused')),
      remove: () => Promise.reject(new Error('unused')),
      devices: () => Promise.reject(new Error('unused')),
    };
    const ready: LocalSttStatus = { state: 'ready', pack: TEST_PACK };

    /** The desktop app, with the speech models in the given state. */
    function desktop(status: LocalSttStatus | null = ready) {
      vi.stubGlobal('__DESKTOP__', true);
      useSpeechPackStore().status = status;
      return useSettingsStore();
    }

    beforeEach(() => setTranscriptionProviderForTests(createLocalProvider(unusedBridge), 'local'));
    afterEach(() => {
      setTranscriptionProviderForTests(null, 'local');
      vi.unstubAllGlobals();
    });

    it('is ElevenLabs in the web build, whatever the saved pref says', () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ transcriptionEngine: 'local' }));
      useSpeechPackStore().status = ready;
      const settings = useSettingsStore();
      expect(settings.localAvailable).toBe(false);
      expect(settings.transcriptionEngine).toBe('elevenlabs');
    });

    it('offers this computer only with the models ready', () => {
      for (const status of [
        null,
        { state: 'missing', pack: TEST_PACK },
        { state: 'unusable', pack: TEST_PACK, reason: 'damaged' },
        { state: 'downloading', pack: TEST_PACK, receivedBytes: 1, totalBytes: 2 },
      ] satisfies (LocalSttStatus | null)[]) {
        setActivePinia(createPinia());
        expect(desktop(status).localAvailable).toBe(false);
      }
      setActivePinia(createPinia());
      expect(desktop().localAvailable).toBe(true);
    });

    it('starts on ElevenLabs, and saves the choice', () => {
      const settings = desktop();
      expect(settings.transcriptionEngine).toBe('elevenlabs');
      settings.setTranscriptionEngine('local');
      expect(settings.transcriptionEngine).toBe('local');
      expect(storedPrefs()).toMatchObject({ transcriptionEngine: 'local' });
      setActivePinia(createPinia());
      expect(desktop().transcriptionEngine).toBe('local');
    });

    it('falls back to ElevenLabs while the models are gone, and keeps the choice for their return', () => {
      const settings = desktop();
      settings.setTranscriptionEngine('local');
      const speechPack = useSpeechPackStore();
      speechPack.status = { state: 'missing', pack: TEST_PACK };
      expect(settings.transcriptionEngine).toBe('elevenlabs');
      expect(storedPrefs()).toMatchObject({ transcriptionEngine: 'local' });
      speechPack.status = ready;
      expect(settings.transcriptionEngine).toBe('local');
    });

    it('reads an unknown saved engine as ElevenLabs', () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ transcriptionEngine: 'mars' }));
      expect(desktop().transcriptionEngine).toBe('elevenlabs');
    });

    it('takes the pack’s languages on this computer', () => {
      const settings = desktop();
      settings.setTranscriptionEngine('local');
      expect(settings.languages).toHaveLength(25);
      expect(settings.languages.map((l) => l.code)).toContain('uk');
    });

    it('asks for a language on this computer: Auto-detect and one it lacks become English', () => {
      const settings = desktop();
      settings.languageHint = 'ja';
      settings.setTranscriptionEngine('local');
      expect(settings.languageHint).toBe('en');
      settings.languageHint = 'de';
      settings.setTranscriptionEngine('elevenlabs');
      expect(settings.languageHint).toBe('de');
      settings.setTranscriptionEngine('local');
      expect(settings.languageHint).toBe('de');
    });

    it('gives Auto-detect back with ElevenLabs, unless the language was changed meanwhile', () => {
      const settings = desktop();
      settings.setTranscriptionEngine('local');
      expect(settings.languageHint).toBe('en');
      settings.setTranscriptionEngine('elevenlabs');
      expect(settings.languageHint).toBe('auto');
      settings.setTranscriptionEngine('local');
      settings.languageHint = 'fr';
      settings.setTranscriptionEngine('elevenlabs');
      expect(settings.languageHint).toBe('fr');
    });

    it('gives Auto-detect back after a restart, while Rust is still checking the models at first', () => {
      desktop().setTranscriptionEngine('local');
      setActivePinia(createPinia());
      const settings = desktop(null); // the real start: no status until Rust answers
      useSpeechPackStore().status = ready;
      expect(settings.transcriptionEngine).toBe('local');
      expect(settings.languageHint).toBe('en');
      settings.setTranscriptionEngine('elevenlabs');
      expect(settings.languageHint).toBe('auto');
    });

    it('gives Auto-detect back after a restart with the models ready at once', () => {
      desktop().setTranscriptionEngine('local');
      setActivePinia(createPinia());
      const settings = desktop();
      expect(settings.languageHint).toBe('en');
      settings.setTranscriptionEngine('elevenlabs');
      expect(settings.languageHint).toBe('auto');
    });

    it('keeps a language chosen on this computer across a restart', () => {
      const before = desktop();
      before.setTranscriptionEngine('local');
      before.languageHint = 'fr';
      expect(storedPrefs()).toMatchObject({ languageHint: 'fr', languageAutoReplaced: false });
      setActivePinia(createPinia());
      const settings = desktop();
      settings.setTranscriptionEngine('elevenlabs');
      expect(settings.languageHint).toBe('fr');
    });

    it('asks for a language when it opens on this computer', () => {
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({ transcriptionEngine: 'local', languageHint: 'auto' }),
      );
      const settings = desktop();
      expect(settings.transcriptionEngine).toBe('local');
      expect(settings.languageHint).toBe('en');
    });

    it('stores what it replaced when it opens on this computer', () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ transcriptionEngine: 'local' }));
      desktop();
      expect(storedPrefs()).toEqual({
        transcriptionEngine: 'local',
        languageHint: 'en',
        languageAutoReplaced: true,
      });
    });

    it('keeps a language chosen after it opened with the models already known to be gone', () => {
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({
          transcriptionEngine: 'local',
          languageHint: 'en',
          languageAutoReplaced: true,
        }),
      );
      const gone: LocalSttStatus = { state: 'missing', pack: TEST_PACK };
      const settings = desktop(gone);
      expect(settings.languageHint).toBe('auto');
      expect(storedPrefs()).toMatchObject({ languageHint: 'auto', languageAutoReplaced: false });
      settings.languageHint = 'fr';
      setActivePinia(createPinia());
      expect(desktop(gone).languageHint).toBe('fr');
    });

    describe('while Rust first checks the models (audit BUG-6)', () => {
      const saved = (prefs: Record<string, unknown>) =>
        localStorage.setItem('describe.v1.prefs', JSON.stringify(prefs));

      it('trusts a saved This computer, and says that it is checking', () => {
        saved({ transcriptionEngine: 'local' });
        const settings = desktop(null);
        expect(settings.localAvailable).toBe(true);
        expect(settings.transcriptionEngine).toBe('local');
        expect(settings.engineChecking).toBe(true);
        useSpeechPackStore().status = ready;
        expect(settings.transcriptionEngine).toBe('local');
        expect(settings.engineChecking).toBe(false);
      });

      it('is ElevenLabs at once when that is the saved choice', () => {
        const settings = desktop(null);
        expect(settings.localAvailable).toBe(false);
        expect(settings.transcriptionEngine).toBe('elevenlabs');
        expect(settings.engineChecking).toBe(false);
      });

      it('keeps a language only this computer offers', () => {
        saved({ transcriptionEngine: 'local', languageHint: 'lt' });
        const settings = desktop(null);
        expect(settings.languageHint).toBe('lt');
        useSpeechPackStore().status = ready;
        expect(settings.languageHint).toBe('lt');
        expect(storedPrefs()).toMatchObject({ languageHint: 'lt' });
      });

      it('falls back to ElevenLabs, and Auto-detect, when the models are gone', () => {
        saved({ transcriptionEngine: 'local', languageHint: 'en', languageAutoReplaced: true });
        const settings = desktop(null);
        expect(settings.languageHint).toBe('en');
        useSpeechPackStore().status = { state: 'missing', pack: TEST_PACK };
        expect(settings.transcriptionEngine).toBe('elevenlabs');
        expect(settings.languageHint).toBe('auto');
        expect(storedPrefs()).toMatchObject({ transcriptionEngine: 'local' });
      });

      it('falls back to ElevenLabs when the status is unreadable', async () => {
        saved({ transcriptionEngine: 'local' });
        const bridge = fakeLocalBridge(ready);
        bridge.hold();
        setLocalSttBridgeForTests(bridge);
        const settings = desktop(null);
        const checking = useSpeechPackStore().refresh();
        expect(settings.transcriptionEngine).toBe('local');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        bridge.release(new Error('no answer'));
        await checking;
        setLocalSttBridgeForTests(null);
        expect(settings.transcriptionEngine).toBe('elevenlabs');
        expect(settings.engineChecking).toBe(false);
      });
    });

    it('goes back to ElevenLabs when the preferences are reset', () => {
      const settings = desktop();
      settings.setTranscriptionEngine('local');
      settings.resetPrefs();
      expect(settings.transcriptionEngine).toBe('elevenlabs');
      expect(storedPrefs()).toBeNull();
    });

    it('forgets the replaced Auto-detect when the preferences are reset', () => {
      const settings = desktop();
      settings.setTranscriptionEngine('local');
      settings.resetPrefs();
      settings.setTranscriptionEngine('local');
      settings.languageHint = 'de';
      settings.setTranscriptionEngine('elevenlabs');
      expect(settings.languageHint).toBe('de');
      setActivePinia(createPinia());
      expect(desktop().languageHint).toBe('de');
    });

    it('cleans up local transcripts unless told not to', () => {
      expect(useSettingsStore().localTextCleanUp).toBe(true);
      setActivePinia(createPinia());
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ localTextCleanUp: false }));
      expect(useSettingsStore().localTextCleanUp).toBe(false);
    });
  });

  describe.each([
    ['in the web build', false],
    ['in the desktop app', true],
  ])('Microsoft Foundry %s (D66, D70)', (_, desktop) => {
    beforeEach(() => vi.stubGlobal('__DESKTOP__', desktop));
    afterEach(() => vi.unstubAllGlobals());

    it('is set up once the endpoint, the key and a deployment are saved (decision 4)', () => {
      const settings = useSettingsStore();
      expect(settings.foundry).toBeNull();
      expect(settings.setFoundryEndpoint('https://Contoso.openai.azure.com/')).toBe(true);
      expect(settings.foundry).toBeNull();
      settings.foundryKey = ' test-key ';
      expect(settings.foundryDeployments).toEqual({}); // the user says what is deployed
      expect(settings.foundry).toBeNull();
      settings.setFoundryDeployed(DEFAULT_FOUNDRY.id, true);
      expect(settings.foundry).toEqual({
        resource: 'contoso',
        auth: { kind: 'key', key: 'test-key' },
        deployments: { [DEFAULT_FOUNDRY.id]: DEFAULT_FOUNDRY.id },
      });
      settings.setFoundryDeployment(DEFAULT_FOUNDRY.id, ' my-claude ');
      expect(settings.foundry?.deployments).toEqual({ [DEFAULT_FOUNDRY.id]: 'my-claude' });
      settings.foundryKey = '  ';
      expect(settings.foundry).toBeNull();
    });

    it('keeps a name for each deployment, but not a key in its place', () => {
      const settings = useSettingsStore();
      settings.foundryKey = 'test-key';
      settings.setFoundryDeployed(DEFAULT_FOUNDRY.id, true);
      expect(settings.setFoundryDeployment(STRONG_FOUNDRY.id, ' my-opus ')).toBe(true);
      for (const key of ['test-key', '0123456789ABCDEF0123456789abcdef', 'aB3'.repeat(28)]) {
        expect(settings.setFoundryDeployment(STRONG_FOUNDRY.id, key)).toBe(false);
      }
      settings.setFoundryEndpoint('contoso');
      expect(settings.foundry?.deployments).toEqual({
        [DEFAULT_FOUNDRY.id]: DEFAULT_FOUNDRY.id,
        [STRONG_FOUNDRY.id]: 'my-opus',
      });
    });

    it('forgets a deployment’s name once it is no longer deployed, and keeps the other', () => {
      const settings = useSettingsStore();
      settings.setFoundryDeployment(DEFAULT_FOUNDRY.id, 'my-sonnet');
      settings.setFoundryDeployment(STRONG_FOUNDRY.id, 'my-opus');
      settings.setFoundryDeployed(STRONG_FOUNDRY.id, true); // it is already: the name stays
      expect(settings.foundryDeployments[STRONG_FOUNDRY.id]).toBe('my-opus');
      settings.setFoundryDeployed(STRONG_FOUNDRY.id, false);
      expect(storedPrefs()).toEqual({
        foundry: { resource: '', deployments: { [DEFAULT_FOUNDRY.id]: 'my-sonnet' } },
      });
      settings.setFoundryDeployed(STRONG_FOUNDRY.id, true);
      expect(settings.foundryDeployments[STRONG_FOUNDRY.id]).toBe('');
    });

    it('saves the resource and the deployments, and never the key with them', () => {
      const settings = useSettingsStore();
      settings.setFoundryEndpoint('contoso');
      settings.setFoundryDeployment(STRONG_FOUNDRY.id, 'my-claude');
      settings.foundryKey = 'test-key';
      expect(storedPrefs()).toEqual({ foundry: SAVED_FOUNDRY });

      setActivePinia(createPinia());
      expect(useSettingsStore().foundry).toEqual({
        resource: 'contoso',
        auth: { kind: 'key', key: 'test-key' },
        deployments: { [STRONG_FOUNDRY.id]: 'my-claude' },
      });
    });

    it('refuses anything that is not an endpoint, keeping the saved one, and clears on empty', () => {
      const settings = useSettingsStore();
      settings.setFoundryEndpoint('contoso');
      expect(settings.setFoundryEndpoint('https://contoso.example.com/')).toBe(false);
      expect(settings.foundryResource).toBe('contoso');
      expect(settings.setFoundryEndpoint(' ')).toBe(true);
      expect(settings.foundryResource).toBe('');
    });

    it('drops a saved resource that is not a name, and keeps the other fields', () => {
      save({ foundry: { ...SAVED_FOUNDRY, resource: 'example.com/' } });
      const settings = useSettingsStore();
      expect(settings.foundryResource).toBe('');
      expect(settings.foundryDeployments).toEqual(SAVED_FOUNDRY.deployments);
    });

    it('ignores a saved deployment of another model, and a name that is not text', () => {
      const deployments = {
        'claude-made-up-9': 'h',
        [DEFAULT_FOUNDRY.id]: 3,
        [STRONG_FOUNDRY.id]: '',
      };
      save({ foundry: { ...SAVED_FOUNDRY, deployments } });
      const settings = useSettingsStore();
      settings.foundryKey = 'test-key';
      expect(settings.foundry?.deployments).toEqual({ [STRONG_FOUNDRY.id]: STRONG_FOUNDRY.id });
      expect(settings.foundryResource).toBe('contoso');
    });

    it('says what each provider still needs', () => {
      const settings = useSettingsStore();
      const missing = (provider: LlmProviderId, model = '') => settings.llmMissing(provider, model);
      expect(missing('claude')).toBe('key');
      settings.claudeKey = 'test-key';
      expect(missing('claude')).toBeNull();
      expect(missing('gemini')).toBe('key');
      expect(missing('local')).toBeNull();
      settings.foundryKey = 'test-key';
      settings.setFoundryEndpoint('contoso');
      expect(missing('foundry', STRONG_FOUNDRY.id)).toBe('setup'); // it has no deployment
      settings.setFoundryDeployed(STRONG_FOUNDRY.id, true);
      expect(missing('foundry', STRONG_FOUNDRY.id)).toBeNull();
      expect(missing('foundry', STRONG_FOUNDRY.projectId)).toBeNull();
      expect(missing('foundry', DEFAULT_FOUNDRY.projectId)).toBe('setup');
      expect(missing('foundry', 'toString')).toBe('setup');
    });

    it('keeps the Translate dialog’s model in Foundry, whatever is deployed now', () => {
      save({ translationProvider: 'foundry', translationModel: STRONG_FOUNDRY.id });
      const settings = useSettingsStore();
      expect(settings.translationProvider).toBe('foundry');
      expect(settings.translationModel).toBe(STRONG_FOUNDRY.id);

      setActivePinia(createPinia());
      save({ translationProvider: 'foundry', translationModel: 'anything' });
      expect(useSettingsStore().translationModel).toBe(DEFAULT_FOUNDRY.id);
    });

    describe('in two open tabs (audit FND-3)', () => {
      const SONNET = DEFAULT_FOUNDRY.id;
      const OPUS = STRONG_FOUNDRY.id;
      const openTab = () => useSettingsStore(createPinia());
      const OLD = { resource: 'old-res', deployments: { [SONNET]: '' } };

      it('a first endpoint survives a deployment ticked in the other tab', () => {
        const [first, second] = [openTab(), openTab()];
        first.setFoundryEndpoint('contoso');
        first.setFoundryDeployed(SONNET, true);
        second.setFoundryDeployed(OPUS, true);
        expect(storedPrefs()).toEqual({
          foundry: { resource: 'contoso', deployments: { [SONNET]: '', [OPUS]: '' } },
        });
      });

      it('an earlier endpoint doesn’t come back with a deployment ticked in the other tab', () => {
        save({ foundry: OLD });
        const [first, second] = [openTab(), openTab()];
        first.setFoundryEndpoint('new-res');
        second.setFoundryDeployed(OPUS, true);
        expect(storedPrefs()).toEqual({
          foundry: { resource: 'new-res', deployments: { [SONNET]: '', [OPUS]: '' } },
        });
        expect(second.foundryResource).toBe('old-res'); // an open tab keeps the resource it shows
        expect(openTab().foundryResource).toBe('new-res');
      });

      it('each tab changes only its own deployment', () => {
        save({ foundry: OLD });
        const [first, second] = [openTab(), openTab()];
        first.setFoundryDeployment(SONNET, 'my-sonnet');
        second.setFoundryDeployment(OPUS, 'my-opus');
        expect(storedPrefs()).toEqual({
          foundry: {
            resource: 'old-res',
            deployments: { [SONNET]: 'my-sonnet', [OPUS]: 'my-opus' },
          },
        });
        first.setFoundryDeployed(SONNET, false);
        expect(storedPrefs()).toEqual({
          foundry: { resource: 'old-res', deployments: { [OPUS]: 'my-opus' } },
        });
      });

      it('a cleared endpoint stays cleared', () => {
        save({ foundry: OLD });
        const [first, second] = [openTab(), openTab()];
        first.setFoundryEndpoint('');
        second.setFoundryDeployed(OPUS, true);
        expect(storedPrefs()).toMatchObject({ foundry: { resource: '' } });
      });

      it('a deployment of an unknown model survives a tab that was open before it was saved', () => {
        save({ foundry: OLD });
        const tab = openTab();
        save({ foundry: { ...OLD, deployments: { ...OLD.deployments, 'claude-newer': '' } } });
        tab.setFoundryDeployment(SONNET, 'my-sonnet');
        tab.setFoundryEndpoint('new-res');
        expect(storedPrefs()).toEqual({
          foundry: {
            resource: 'new-res',
            deployments: { [SONNET]: 'my-sonnet', 'claude-newer': '' },
          },
        });
      });

      it('a deployment of an unknown model doesn’t come back after Clear saved data', () => {
        save({ foundry: { ...OLD, deployments: { 'claude-newer': 'theirs' } } });
        const [first, second] = [openTab(), openTab()];
        first.resetPrefs();
        second.setFoundryDeployed(OPUS, true);
        expect(storedPrefs()).toEqual({
          foundry: { resource: '', deployments: { [OPUS]: '' } },
        });
      });

      it('saving what a tab already has, as Verify does, writes nothing', () => {
        save({ foundry: OLD });
        const [first, second] = [openTab(), openTab()];
        first.setFoundryEndpoint('new-res');
        second.setFoundryEndpoint('old-res');
        second.setFoundryDeployment(SONNET, '');
        expect(storedPrefs()).toEqual({ foundry: { ...OLD, resource: 'new-res' } });
        first.resetPrefs();
        second.setFoundryEndpoint('old-res');
        second.setFoundryDeployment(SONNET, '');
        expect(storedPrefs()).toBeNull();
      });

      it('Clear saved data isn’t undone by a deployment ticked in the other tab', () => {
        save({ foundry: OLD });
        const [first, second] = [openTab(), openTab()];
        first.resetPrefs();
        expect(storedPrefs()).toBeNull();
        second.setFoundryDeployed(OPUS, true);
        expect(storedPrefs()).toEqual({
          foundry: { resource: '', deployments: { [OPUS]: '' } },
        });
      });

      it.each([
        ['deployments', { resource: 'old-res', deployments: 'x' }, { [OPUS]: '' }, 'old-res'],
        ['a resource', { ...OLD, resource: 'example.com/' }, { [SONNET]: '', [OPUS]: '' }, ''],
        ['a record', 'x', { [OPUS]: '' }, ''],
      ])('a change repairs %s stored in a wrong form', (_what, foundry, deployments, resource) => {
        const settings = openTab();
        save({ foundry });
        settings.setFoundryDeployed(OPUS, true);
        expect(storedPrefs()).toEqual({ foundry: { resource, deployments } });
      });
    });

    // A retired model's, or a newer DeScribe's.
    describe('with a deployment of a model this version doesn’t know (Phase 50)', () => {
      const UNKNOWN = 'claude-from-a-newer-version';
      const KNOWN = FOUNDRY_CLAUDE_MODELS[0]!;
      function openWith(deployments: Record<string, unknown>) {
        save({ foundry: { resource: 'contoso', deployments } });
        const settings = useSettingsStore();
        settings.foundryKey = 'test-key';
        return settings;
      }
      type Settings = ReturnType<typeof useSettingsStore>;

      it.each<[string, (settings: Settings) => unknown, object]>([
        [
          'the endpoint changes',
          (s) => s.setFoundryEndpoint('fabrikam'),
          { resource: 'fabrikam', deployments: { [KNOWN]: 'mine', [UNKNOWN]: 'theirs' } },
        ],
        [
          'another deployment gets a new name',
          (s) => s.setFoundryDeployment(KNOWN, 'new'),
          { resource: 'contoso', deployments: { [KNOWN]: 'new', [UNKNOWN]: 'theirs' } },
        ],
        [
          'the only known one is unticked',
          (s) => s.setFoundryDeployed(KNOWN, false),
          { resource: 'contoso', deployments: { [UNKNOWN]: 'theirs' } },
        ],
      ])('keeps it when %s, in this tab and after a restart', (_what, change, expected) => {
        const settings = openWith({ [KNOWN]: 'mine', [UNKNOWN]: 'theirs' });
        change(settings);
        expect(storedPrefs()).toEqual({ foundry: expected });
        for (const s of [settings, useSettingsStore(createPinia())]) {
          expect(s.foundry).not.toBeNull();
          expect(Object.keys(s.foundry!.deployments)).not.toContain(UNKNOWN);
          expect(Object.keys(s.foundryDeployments)).not.toContain(UNKNOWN);
        }
      });

      it('keeps the other deployments beside one that isn’t text, whatever the ids are', () => {
        const ids = `"__proto__":"p","bad":{"name":"x"},"toString":"t","${UNKNOWN}":"theirs","${KNOWN}":"mine"`;
        const settings = openWith(JSON.parse(`{${ids}}`) as Record<string, unknown>);
        settings.setFoundryEndpoint('fabrikam');
        expect(storedPrefs()).toEqual({
          foundry: {
            resource: 'fabrikam',
            deployments: { toString: 't', [UNKNOWN]: 'theirs', [KNOWN]: 'mine' },
          },
        });
        expect(settings.foundry!.deployments).toEqual({ [KNOWN]: 'mine' });
      });

      it('isn’t set up by one that isn’t text', () => {
        const settings = openWith({ [UNKNOWN]: 7 });
        expect(settings.hasFoundryDeployment).toBe(false);
        expect(settings.foundry).toBeNull();
      });

      it.each(['theirs', ''])(
        'transcribes with only that one, named "%s", without Claude',
        (name) => {
          const settings = openWith({ [UNKNOWN]: name });
          expect(settings.transcriptionMissing('foundry')).toBeNull();
          expect(settings.foundry).toEqual({
            resource: 'contoso',
            auth: { kind: 'key', key: 'test-key' },
            deployments: {},
          });
          for (const model of [...FOUNDRY_CLAUDE_MODELS, UNKNOWN]) {
            expect(settings.llmMissing('foundry', model)).toBe('setup');
            expect(settings.llmMissing('foundry', `foundry:${model}`)).toBe('setup');
          }
          // This tab goes on after a new endpoint, without a restart.
          settings.setFoundryEndpoint('fabrikam');
          expect(settings.transcriptionMissing('foundry')).toBeNull();
          // Claude works once a model has a deployment of its own.
          settings.setFoundryDeployed(KNOWN, true);
          expect(settings.llmMissing('foundry', foundryModelId(KNOWN))).toBeNull();
        },
      );
    });

    it('refuses a key pasted as the endpoint, and saves nothing', () => {
      const settings = useSettingsStore();
      expect(settings.setFoundryEndpoint('0123456789abcdef0123456789abcdef')).toBe(false);
      expect(localStorage.getItem('describe.v1.prefs')).toBeNull();
    });

    it('keeps a saved provider and project model that aren’t set up, and says so', () => {
      save({
        translationProvider: 'foundry',
        translationModel: STRONG_FOUNDRY.id,
        projectModel: STRONG_FOUNDRY.projectId,
      });
      const settings = useSettingsStore();
      settings.claudeKey = 'test-key';
      expect(settings.translationProvider).toBe('foundry');
      expect(settings.projectModel).toBe(STRONG_FOUNDRY.projectId);
      expect(settings.llmMissing('foundry', settings.projectModel)).toBe('setup');
    });

    it('stays the engine without its key: a recording never goes to ElevenLabs instead', () => {
      const saved = {
        transcriptionEngine: 'foundry',
        translationProvider: 'foundry',
        projectModel: STRONG_FOUNDRY.projectId,
        foundry: SAVED_FOUNDRY,
        languageHint: 'no',
      };
      save(saved);
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      expect(settings.foundry).toBeNull();
      expect(settings.transcriptionEngine).toBe('foundry');
      expect(settings.transcription.id).toBe('foundry');
      expect(settings.languageHint).toBe('no'); // chosen for ElevenLabs, and kept
      expect(settings.transcriptionMissing('foundry')).toBe('setup');
      settings.zeroRetention = true;
      expect(storedPrefs()).toMatchObject(saved);
    });

    it.each([
      ['nothing of the resource', undefined, ''],
      ['a resource that isn’t valid', { ...SAVED_FOUNDRY, resource: 'example.com/' }, ''],
      [
        'one deployment for all, as an older build saved it',
        { resource: 'contoso', deployment: '', model: SAVED_MODEL.id },
        'contoso',
      ],
    ])('stays the engine with %s saved', (_what, foundry, resource) => {
      save({ transcriptionEngine: 'foundry', foundry });
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      settings.foundryKey = 'test-key';
      expect(settings.foundryResource).toBe(resource);
      expect(settings.foundry).toBeNull();
      expect(settings.transcription.id).toBe('foundry');
      expect(settings.transcriptionMissing('foundry')).toBe('setup');
    });
  });

  describe('Microsoft Foundry in the web build', () => {
    it('leaves This computer to the desktop app: a saved one reads as ElevenLabs', () => {
      save({ transcriptionEngine: 'local' });
      expect(useSettingsStore().transcriptionEngine).toBe('elevenlabs');
    });

    it.each([
      ['this tab only', false],
      ['localStorage while keys are remembered', true],
    ])('keeps its key in %s', (_place, remember) => {
      const settings = useSettingsStore();
      settings.rememberKeys = remember;
      settings.foundryKey = 'test-key';
      expect(localKey('foundry')).toBe(remember ? '"test-key"' : null);
      expect(sessionKey('foundry')).toBe(remember ? null : '"test-key"');
    });
  });

  describe('Gemma (Phase 40)', () => {
    const RTX = { name: 'NVIDIA GeForce RTX 2070 SUPER', kind: 'gpu', memoryBytes: 8e9 } as const;
    const UHD = {
      name: 'Intel(R) UHD Graphics 770',
      kind: 'integrated-gpu',
      memoryBytes: 0,
    } as const;

    afterEach(() => {
      setLocalSttBridgeForTests(null);
      vi.unstubAllGlobals();
    });

    it('keeps This computer for the Translate dialog in the desktop app, with Gemma as its model', () => {
      vi.stubGlobal('__DESKTOP__', true);
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({ translationProvider: 'local', translationModel: 'anything' }),
      );
      const settings = useSettingsStore();
      expect(settings.translationProvider).toBe('local');
      expect(settings.translationModel).toBe(LOCAL_MODEL.id);
    });

    it('reads a saved This computer as Claude in the web build', () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ translationProvider: 'local' }));
      const settings = useSettingsStore();
      expect(settings.translationProvider).toBe('claude');
      expect(settings.translationModel).toBe(STRONG_CLAUDE.id);
    });

    it('offers the cards with no processor, a dedicated card first by default', async () => {
      vi.stubGlobal('__DESKTOP__', true);
      const bridge = fakeLocalBridge();
      bridge.nextDevices = [UHD, RTX];
      setLocalSttBridgeForTests(bridge);
      const settings = useSettingsStore();
      expect(settings.llmDeviceOptions).toEqual([]);
      expect(settings.checkedLlmDevice).toBeNull();
      await settings.refreshDevices();
      expect(settings.llmDeviceOptions.map((o) => o.label)).toEqual([UHD.name, RTX.name]);
      expect(settings.checkedLlmDevice?.label).toBe(RTX.name);
      bridge.nextDevices = [UHD];
      await settings.refreshDevices();
      expect(settings.checkedLlmDevice?.label).toBe(UHD.name);
    });

    it('saves the card chosen, keeps it while it is gone, and forgets it on reset', async () => {
      vi.stubGlobal('__DESKTOP__', true);
      const bridge = fakeLocalBridge();
      bridge.nextDevices = [RTX, UHD];
      setLocalSttBridgeForTests(bridge);
      const settings = useSettingsStore();
      expect(settings.llmDevice).toBeUndefined();
      settings.setLlmDevice({ name: UHD.name, nth: 0 });
      expect(storedPrefs()).toMatchObject({ llmDevice: { name: UHD.name, nth: 0 } });

      setActivePinia(createPinia());
      bridge.nextDevices = [RTX];
      const again = useSettingsStore();
      await again.refreshDevices();
      expect(again.llmDevice).toEqual({ name: UHD.name, nth: 0 });
      expect(again.checkedLlmDevice?.label).toBe(RTX.name);
      again.resetPrefs();
      expect(again.llmDevice).toBeUndefined();
    });

    it('reads a malformed saved card as none', () => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify({ llmDevice: { name: '' } }));
      expect(useSettingsStore().llmDevice).toBeUndefined();
    });

    it('gives the cloud models their reading levels', () => {
      const limits = useSettingsStore().agentLimitsFor(DEFAULT_CLAUDE.id);
      expect(limits).toEqual(useSettingsStore().agentLimits);
      expect(limits.transcriptTokens + limits.summaryTokens).toBe(325_000);
    });
  });

  describe('where the models run (Phase 37)', () => {
    const RTX = { name: 'NVIDIA GeForce RTX 2070 SUPER', kind: 'gpu', memoryBytes: 8e9 } as const;
    const UHD = {
      name: 'Intel(R) UHD Graphics 770',
      kind: 'integrated-gpu',
      memoryBytes: 0,
    } as const;

    afterEach(() => {
      setLocalSttBridgeForTests(null);
      vi.unstubAllGlobals();
    });

    /** The desktop app's settings, with Rust listing `devices`. */
    async function withDevices(devices: (typeof RTX | typeof UHD)[]) {
      vi.stubGlobal('__DESKTOP__', true);
      const bridge = fakeLocalBridge();
      bridge.nextDevices = devices;
      setLocalSttBridgeForTests(bridge);
      const settings = useSettingsStore();
      await settings.refreshDevices();
      return { settings, bridge };
    }

    it('is the processor by default, and for an unreadable pref', () => {
      expect(useSettingsStore().localDevice).toBe('cpu');
      for (const bad of [{ name: 3 }, { name: '', nth: 0 }, { name: 'x', nth: -1 }, 'gpu']) {
        setActivePinia(createPinia());
        localStorage.setItem('describe.v1.prefs', JSON.stringify({ localDevice: bad }));
        expect(useSettingsStore().localDevice).toBe('cpu');
      }
    });

    it('lists nothing in the web build, and asks Rust nothing', async () => {
      const bridge = fakeLocalBridge();
      bridge.nextDevices = [RTX];
      setLocalSttBridgeForTests(bridge);
      const settings = useSettingsStore();
      await settings.refreshDevices();
      expect(settings.gpuDevices).toEqual([]);
      expect(bridge.calls).not.toContain('devices');
    });

    it('offers the processor, then each card, with the processor checked', async () => {
      const { settings } = await withDevices([RTX, UHD]);
      expect(settings.deviceOptions.map((o) => o.label)).toEqual(['Processor', RTX.name, UHD.name]);
      expect(settings.checkedDevice.id).toBe('cpu');
    });

    it('saves a card, which survives a restart, and resetPrefs forgets it', async () => {
      const { settings } = await withDevices([RTX, UHD]);
      settings.setLocalDevice({ name: UHD.name, nth: 0 });
      expect(storedPrefs()).toMatchObject({ localDevice: { name: UHD.name, nth: 0 } });
      setActivePinia(createPinia());
      const again = (await withDevices([RTX, UHD])).settings;
      expect(again.localDevice).toEqual({ name: UHD.name, nth: 0 });
      expect(again.checkedDevice.label).toBe(UHD.name);
      again.resetPrefs();
      expect(again.localDevice).toBe('cpu');
    });

    it('checks the processor while the saved card is gone, and keeps it for when it is back', async () => {
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({ localDevice: { name: UHD.name, nth: 0 } }),
      );
      const { settings, bridge } = await withDevices([RTX]);
      expect(settings.checkedDevice.id).toBe('cpu');
      expect(settings.localDevice).toEqual({ name: UHD.name, nth: 0 });
      bridge.nextDevices = [RTX, UHD];
      await settings.refreshDevices();
      expect(settings.checkedDevice.label).toBe(UHD.name);
    });

    it('saves the processor chosen while the saved card is gone, and writes nothing for the same choice again', async () => {
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({ localDevice: { name: UHD.name, nth: 0 } }),
      );
      const { settings, bridge } = await withDevices([RTX]);
      settings.setLocalDevice('cpu');
      expect(storedPrefs()).toMatchObject({ localDevice: 'cpu' });
      // A stand-in written behind the store's back shows whether the same choice again writes.
      const marker = JSON.stringify({ localDevice: { name: 'marker', nth: 0 } });
      localStorage.setItem('describe.v1.prefs', marker);
      settings.setLocalDevice('cpu');
      expect(localStorage.getItem('describe.v1.prefs')).toBe(marker);
      settings.setLocalDevice({ name: RTX.name, nth: 0 });
      localStorage.setItem('describe.v1.prefs', marker);
      settings.setLocalDevice({ name: RTX.name, nth: 0 });
      expect(localStorage.getItem('describe.v1.prefs')).toBe(marker);
      settings.setLocalDevice('cpu');
      bridge.nextDevices = [RTX, UHD];
      await settings.refreshDevices();
      expect(settings.checkedDevice.id).toBe('cpu');
    });

    it('tells two identical cards apart', async () => {
      const { settings } = await withDevices([RTX, RTX]);
      expect(settings.deviceOptions.slice(1)).toMatchObject([
        { label: RTX.name, choice: { name: RTX.name, nth: 0 } },
        { label: `${RTX.name} (2)`, choice: { name: RTX.name, nth: 1 } },
      ]);
      settings.setLocalDevice({ name: RTX.name, nth: 1 });
      expect(settings.checkedDevice.label).toBe(`${RTX.name} (2)`);
    });

    it('lists none when Rust can’t', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const { settings, bridge } = await withDevices([RTX]);
      bridge.nextDevices = new Error('no answer');
      await settings.refreshDevices();
      expect(settings.gpuDevices).toEqual([]);
    });
  });
});
