import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LlmProviderId } from '../domain/transcript';
import { setLocalSttBridgeForTests, setTranscriptionProviderForTests } from '../providers/index';
import { createElevenLabsProvider } from '../providers/transcription/elevenlabs/provider';
import type { LocalSttBridge, LocalSttStatus } from '../providers/transcription/local/bridge';
import { createLocalProvider } from '../providers/transcription/local/provider';
import type { KeyCheckResult } from '../providers/transcription/types';
import { LOCAL_MODEL } from '../providers/llm/models';
import { openKeys, resetKeysForTests } from '../storage/secrets';
import { fakeKeyBridge } from '../testing/keyBridge';
import { setUpFoundry } from '../testing/foundry';
import { fakeLocalBridge, TEST_PACK } from '../testing/localBridge';
import { useSettingsStore } from './settings';
import { useSpeechPackStore } from './speechPack';

const mocks = vi.hoisted(() => ({
  probeDuration:
    vi.fn<(file: File, timeoutMs?: number, signal?: AbortSignal) => Promise<number | null>>(),
  verifyKey: vi.fn<(apiKey: string, signal?: AbortSignal) => Promise<KeyCheckResult>>(),
}));

vi.mock('../media/probeDuration', () => ({ probeDuration: mocks.probeDuration }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const wav = (name = 'interview.wav', size?: number) => {
  const file = new File(['RIFF'], name, { type: 'audio/wav' });
  if (size !== undefined) Object.defineProperty(file, 'size', { value: size });
  return file;
};

const localKey = (p: string) => localStorage.getItem(`describe.v1.key.${p}`);
const sessionKey = (p: string) => sessionStorage.getItem(`describe.v1.key.${p}`);
const storedPrefs = () =>
  JSON.parse(localStorage.getItem('describe.v1.prefs') ?? 'null') as unknown;

/** A store with a valid key and a probed 5 s file: ready unless a test breaks one piece. */
async function readyStore() {
  const settings = useSettingsStore();
  settings.elevenLabsKey = 'test-key';
  mocks.probeDuration.mockResolvedValueOnce(5);
  await settings.setFile(wav());
  return settings;
}

describe('settings store', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetKeysForTests();
    mocks.probeDuration.mockReset();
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
      settings.numSpeakers = 2;
      expect(storedPrefs()).toEqual({ languageHint: 'de', zeroRetention: true });

      setActivePinia(createPinia());
      const reloaded = useSettingsStore();
      expect(reloaded.languageHint).toBe('de');
      expect(reloaded.zeroRetention).toBe(true);
      expect(reloaded.numSpeakers).toBeNull(); // per run
      expect(reloaded.file).toBeNull();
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
        zeroRetention: false,
      });
    });

    it('defaults the translation choice to Claude with its default model, notice shown', () => {
      const settings = useSettingsStore();
      expect(settings.translationProvider).toBe('claude');
      expect(settings.translationModel).toBe('claude-opus-5-5');
      expect(settings.hideTranslationNotice).toBe(false);
      expect(storedPrefs()).toBeNull(); // nothing written until something changes
    });

    it('saves the translation choice and the notice flag, and loads them in a new store', () => {
      const settings = useSettingsStore();
      settings.languageHint = 'de';
      settings.translationProvider = 'claude';
      settings.translationModel = 'claude-sonnet-5-5';
      settings.hideTranslationNotice = true;
      expect(storedPrefs()).toEqual({
        languageHint: 'de',
        zeroRetention: false,
        translationProvider: 'claude',
        translationModel: 'claude-sonnet-5-5',
        hideTranslationNotice: true,
      });

      setActivePinia(createPinia());
      const reloaded = useSettingsStore();
      expect(reloaded.translationProvider).toBe('claude');
      expect(reloaded.translationModel).toBe('claude-sonnet-5-5');
      expect(reloaded.hideTranslationNotice).toBe(true);
      expect(reloaded.languageHint).toBe('de');
    });

    it.each([
      ['an unknown model', { translationProvider: 'gemini', translationModel: 'gemini-1.0' }],
      [
        "another provider's model",
        { translationProvider: 'gemini', translationModel: 'claude-opus-5-5' },
      ],
    ])("falls back to the provider's default model for %s", (_, stored) => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify(stored));
      expect(useSettingsStore().translationModel).toBe('gemini-4-hydrogen');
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

    it('defaults the project model to Sonnet 5.5, and saves and loads Opus 5.5', () => {
      const settings = useSettingsStore();
      expect(settings.projectModel).toBe('claude-sonnet-5-5');
      settings.projectModel = 'claude-opus-5-5';
      expect(storedPrefs()).toMatchObject({ projectModel: 'claude-opus-5-5' });

      setActivePinia(createPinia());
      expect(useSettingsStore().projectModel).toBe('claude-opus-5-5');
    });

    it.each([
      ['an unknown model', { projectModel: 'claude-haiku-5-5' }],
      ['a value that is not a string', { projectModel: 5 }],
    ])('falls back to the default project model for %s', (_, stored) => {
      localStorage.setItem('describe.v1.prefs', JSON.stringify(stored));
      expect(useSettingsStore().projectModel).toBe('claude-sonnet-5-5');
    });

    it('keeps a Gemini project model, and its provider follows the model', () => {
      localStorage.setItem(
        'describe.v1.prefs',
        JSON.stringify({ projectModel: 'gemini-4-carbon' }),
      );
      const settings = useSettingsStore();
      expect(settings.projectModel).toBe('gemini-4-carbon');
      expect(settings.projectProvider).toBe('gemini');
      settings.projectModel = 'claude-opus-5-5';
      expect(settings.projectProvider).toBe('claude');
    });

    describe('retired models (D65)', () => {
      it.each([
        ['gemini-3.8-flash', 'gemini-4-hydrogen'],
        ['gemini-4-argon', 'gemini-4-carbon'],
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
        'moves a saved %s translation model to Hydrogen, and saves it at once',
        (saved) => {
          localStorage.setItem(
            'describe.v1.prefs',
            JSON.stringify({ translationProvider: 'gemini', translationModel: saved }),
          );
          const settings = useSettingsStore();
          expect(settings.translationProvider).toBe('gemini');
          expect(settings.translationModel).toBe('gemini-4-hydrogen');
          expect(storedPrefs()).toEqual({
            translationProvider: 'gemini',
            translationModel: 'gemini-4-hydrogen',
          });
        },
      );

      it('writes nothing when no retired model is saved', () => {
        const stored = JSON.stringify({ projectModel: 'claude-haiku-5-5', translationModel: 'x' });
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
      expect(settings.translationModel).toBe('claude-opus-5-5');
      expect(settings.hideTranslationNotice).toBe(false);
    });

    it('resetPrefs goes back to the defaults and deletes the stored prefs, keeping keys', () => {
      const settings = useSettingsStore();
      settings.setRememberKeys(true);
      settings.setKey('elevenlabs', 'test-key');
      settings.languageHint = 'de';
      settings.zeroRetention = true;
      settings.translationProvider = 'claude';
      settings.translationModel = 'claude-sonnet-5-5';
      settings.hideTranslationNotice = true;
      settings.followPlayback = false;
      settings.projectModel = 'claude-opus-5-5';
      settings.agentEffort = 'high';
      settings.agentToolBudget = 'high';
      settings.agentReadingBudget = 'low';

      settings.resetPrefs();
      expect(settings.languageHint).toBe('auto');
      expect(settings.zeroRetention).toBe(false);
      expect(settings.translationProvider).toBe('claude');
      expect(settings.translationModel).toBe('claude-opus-5-5');
      expect(settings.hideTranslationNotice).toBe(false);
      expect(settings.followPlayback).toBe(true);
      expect(settings.projectModel).toBe('claude-sonnet-5-5');
      expect(settings.agentEffort).toBe('medium');
      expect(settings.agentToolBudget).toBe('medium');
      expect(settings.agentReadingBudget).toBe('medium');
      expect(storedPrefs()).toBeNull();
      expect(localKey('elevenlabs')).toBe('"test-key"');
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

  describe('file', () => {
    it('probes the duration and checks the file', async () => {
      const settings = useSettingsStore();
      const probe = deferred<number | null>();
      mocks.probeDuration.mockReturnValueOnce(probe.promise);
      const file = wav();

      const selecting = settings.setFile(file);
      expect(settings.file).toBe(file);
      expect(settings.fileProbing).toBe(true);
      expect(settings.fileCheck).toBeNull();
      expect(mocks.probeDuration).toHaveBeenCalledWith(file, undefined, expect.any(AbortSignal));

      probe.resolve(65);
      await selecting;
      expect(settings.fileProbing).toBe(false);
      expect(settings.fileDurationSec).toBe(65);
      expect(settings.fileCheck).toEqual({ ok: true, errors: [], warnings: [] });
    });

    it('lets a newer selection win over a slower, older probe', async () => {
      const settings = useSettingsStore();
      const first = deferred<number | null>();
      const second = deferred<number | null>();
      mocks.probeDuration.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      const older = wav('older.wav');
      const newer = wav('newer.wav');

      const selectingOlder = settings.setFile(older);
      const olderSignal = mocks.probeDuration.mock.calls[0]?.[2];
      const selectingNewer = settings.setFile(newer);
      expect(olderSignal?.aborted).toBe(true);

      second.resolve(12);
      await selectingNewer;
      first.resolve(99_999); // too long, but stale: must be ignored
      await selectingOlder;

      expect(settings.file).toBe(newer);
      expect(settings.fileDurationSec).toBe(12);
      expect(settings.fileProbing).toBe(false);
      expect(settings.fileCheck?.ok).toBe(true);
    });

    it('clearFile cancels a running probe and resets the selection', async () => {
      const settings = useSettingsStore();
      const probe = deferred<number | null>();
      mocks.probeDuration.mockReturnValueOnce(probe.promise);

      const selecting = settings.setFile(wav());
      const signal = mocks.probeDuration.mock.calls[0]?.[2];
      settings.clearFile();
      expect(signal?.aborted).toBe(true);
      probe.resolve(5);
      await selecting;

      expect(settings.file).toBeNull();
      expect(settings.fileDurationSec).toBeNull();
      expect(settings.fileProbing).toBe(false);
      expect(settings.fileCheck).toBeNull();
    });

    it('accepts a file whose duration could not be read, with a warning', async () => {
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      mocks.probeDuration.mockResolvedValueOnce(null);
      await settings.setFile(wav());
      expect(settings.fileCheck?.ok).toBe(true);
      expect(settings.fileCheck?.warnings).toHaveLength(1);
      expect(settings.isReady).toBe(true);
    });
  });

  describe('isReady and missingRequirements', () => {
    it('lists every missing piece for an empty form', () => {
      const settings = useSettingsStore();
      expect(settings.isReady).toBe(false);
      expect(settings.missingRequirements).toEqual([
        'Choose a recording.',
        'Add your ElevenLabs API key in Settings.',
      ]);
    });

    it('is ready with a key and a valid file', async () => {
      const settings = await readyStore();
      expect(settings.missingRequirements).toEqual([]);
      expect(settings.isReady).toBe(true);
    });

    it('needs a non-blank ElevenLabs key', async () => {
      const settings = await readyStore();
      settings.elevenLabsKey = '   ';
      expect(settings.isReady).toBe(false);
      expect(settings.missingRequirements).toEqual(['Add your ElevenLabs API key in Settings.']);
    });

    it('does not need the translation keys', async () => {
      const settings = await readyStore();
      expect(settings.claudeKey).toBe('');
      expect(settings.geminiKey).toBe('');
      expect(settings.isReady).toBe(true);
    });

    it('waits while the file is being checked', () => {
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      mocks.probeDuration.mockReturnValueOnce(new Promise(() => {}));
      void settings.setFile(wav());
      expect(settings.isReady).toBe(false);
      expect(settings.missingRequirements).toEqual(['Wait while the recording is checked.']);
    });

    it('rejects a 4 GB file', async () => {
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      mocks.probeDuration.mockResolvedValueOnce(600);
      await settings.setFile(wav('huge.wav', 4 * 1024 ** 3));
      expect(settings.fileCheck?.ok).toBe(false);
      expect(settings.fileCheck?.errors[0]).toMatch(/too large \(4\.0 GB\)/);
      expect(settings.isReady).toBe(false);
      expect(settings.missingRequirements).toEqual([
        'Choose a recording that meets the limits shown above.',
      ]);
    });

    it('rejects a recording longer than 10 hours', async () => {
      const settings = useSettingsStore();
      settings.elevenLabsKey = 'test-key';
      mocks.probeDuration.mockResolvedValueOnce(10 * 3600 + 1);
      await settings.setFile(wav());
      expect(settings.isReady).toBe(false);
    });

    it.each([0, 33, 2.5, -1, Number.NaN])('rejects %s speakers', async (n) => {
      const settings = await readyStore();
      settings.numSpeakers = n;
      expect(settings.isReady).toBe(false);
      expect(settings.missingRequirements).toEqual([
        'Number of speakers must be a whole number from 1 to 32.',
      ]);
    });

    it.each([null, 1, 2, 32])('accepts %s speakers', async (n) => {
      const settings = await readyStore();
      settings.numSpeakers = n;
      expect(settings.isReady).toBe(true);
    });
  });

  describe('the engine (DECISIONS.md D53, Phase 36)', () => {
    const unusedBridge: LocalSttBridge = {
      status: () => Promise.reject(new Error('unused')),
      transcribe: () => Promise.reject(new Error('unused')),
      download: () => Promise.reject(new Error('unused')),
      removeModels: () => Promise.reject(new Error('unused')),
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

    it('needs no ElevenLabs key on this computer', async () => {
      desktop();
      const settings = await readyStore();
      settings.elevenLabsKey = '';
      settings.setTranscriptionEngine('local');
      expect(settings.missingRequirements).toEqual([]);
      settings.setTranscriptionEngine('elevenlabs');
      expect(settings.missingRequirements).toEqual(['Add your ElevenLabs API key in Settings.']);
    });

    it('ignores the number of speakers on this computer', async () => {
      desktop();
      const settings = await readyStore();
      settings.numSpeakers = 40;
      expect(settings.isReady).toBe(false);
      settings.setTranscriptionEngine('local');
      expect(settings.isReady).toBe(true);
    });

    it('takes the pack’s languages and limits on this computer', () => {
      const settings = desktop();
      settings.setTranscriptionEngine('local');
      expect(settings.languages).toHaveLength(25);
      expect(settings.languages.map((l) => l.code)).toContain('uk');
      settings.file = new File(['x'], 'long.m4a', { type: 'audio/mp4' });
      settings.fileDurationSec = 11 * 3600; // past ElevenLabs' 10 hours
      expect(settings.fileCheck?.ok).toBe(true);
      settings.setTranscriptionEngine('elevenlabs');
      expect(settings.fileCheck?.ok).toBe(false);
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

    describe('while Rust first checks the models (audit BUG-6)', () => {
      const saved = (prefs: Record<string, unknown>) =>
        localStorage.setItem('describe.v1.prefs', JSON.stringify(prefs));

      it('trusts a saved This computer, and waits before Next', async () => {
        saved({ transcriptionEngine: 'local' });
        desktop(null);
        const settings = await readyStore();
        settings.elevenLabsKey = '';
        expect(settings.localAvailable).toBe(true);
        expect(settings.transcriptionEngine).toBe('local');
        expect(settings.missingRequirements).toEqual(['Wait while the speech models are checked.']);
        expect(settings.isReady).toBe(false);
        useSpeechPackStore().status = ready;
        expect(settings.transcriptionEngine).toBe('local');
        expect(settings.missingRequirements).toEqual([]);
      });

      it('is ElevenLabs at once when that is the saved choice', async () => {
        desktop(null);
        const settings = await readyStore();
        expect(settings.localAvailable).toBe(false);
        expect(settings.transcriptionEngine).toBe('elevenlabs');
        expect(settings.missingRequirements).toEqual([]);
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
        expect(settings.missingRequirements).not.toContain(
          'Wait while the speech models are checked.',
        );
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

  describe('Microsoft Foundry (D66, Phase 42)', () => {
    const SAVED = { resource: 'contoso', deployments: { 'claude-opus-5-5': 'my-claude' } };
    const save = (prefs: Record<string, unknown>) =>
      localStorage.setItem('describe.v1.prefs', JSON.stringify(prefs));

    beforeEach(() => vi.stubGlobal('__DESKTOP__', true));
    afterEach(() => vi.unstubAllGlobals());

    it('is set up once the endpoint, the key and a deployment are saved (decision 4)', () => {
      const settings = useSettingsStore();
      expect(settings.foundry).toBeNull();
      expect(settings.setFoundryEndpoint('https://Contoso.openai.azure.com/')).toBe(true);
      expect(settings.foundry).toBeNull();
      settings.foundryKey = ' test-key ';
      expect(settings.foundryDeployments).toEqual({}); // the user says what is deployed
      expect(settings.foundry).toBeNull();
      settings.setFoundryDeployed('claude-sonnet-5-5', true);
      expect(settings.foundry).toEqual({
        resource: 'contoso',
        auth: { kind: 'key', key: 'test-key' },
        deployments: { 'claude-sonnet-5-5': 'claude-sonnet-5-5' },
      });
      settings.setFoundryDeployment('claude-sonnet-5-5', ' my-claude ');
      expect(settings.foundry?.deployments).toEqual({ 'claude-sonnet-5-5': 'my-claude' });
      settings.foundryKey = '  ';
      expect(settings.foundry).toBeNull();
    });

    it('keeps a name for each deployment, but not a key in its place', () => {
      const settings = useSettingsStore();
      settings.foundryKey = 'test-key';
      settings.setFoundryDeployed('claude-sonnet-5-5', true);
      expect(settings.setFoundryDeployment('claude-opus-5-5', ' my-opus ')).toBe(true);
      for (const key of ['test-key', '0123456789ABCDEF0123456789abcdef', 'aB3'.repeat(28)]) {
        expect(settings.setFoundryDeployment('claude-opus-5-5', key)).toBe(false);
      }
      settings.setFoundryEndpoint('contoso');
      expect(settings.foundry?.deployments).toEqual({
        'claude-sonnet-5-5': 'claude-sonnet-5-5',
        'claude-opus-5-5': 'my-opus',
      });
    });

    it('forgets a deployment’s name once it is no longer deployed, and keeps the other', () => {
      const settings = useSettingsStore();
      settings.setFoundryDeployment('claude-sonnet-5-5', 'my-sonnet');
      settings.setFoundryDeployment('claude-opus-5-5', 'my-opus');
      settings.setFoundryDeployed('claude-opus-5-5', true); // it is already: the name stays
      expect(settings.foundryDeployments['claude-opus-5-5']).toBe('my-opus');
      settings.setFoundryDeployed('claude-opus-5-5', false);
      expect(storedPrefs()).toEqual({
        foundry: { resource: '', deployments: { 'claude-sonnet-5-5': 'my-sonnet' } },
      });
      settings.setFoundryDeployed('claude-opus-5-5', true);
      expect(settings.foundryDeployments['claude-opus-5-5']).toBe('');
    });

    it('saves the resource and the deployments, and never the key with them', () => {
      const settings = useSettingsStore();
      settings.setFoundryEndpoint('contoso');
      settings.setFoundryDeployment('claude-opus-5-5', 'my-claude');
      settings.foundryKey = 'test-key';
      expect(storedPrefs()).toEqual({ foundry: SAVED });

      setActivePinia(createPinia());
      expect(useSettingsStore().foundry).toEqual({
        resource: 'contoso',
        auth: { kind: 'key', key: 'test-key' },
        deployments: { 'claude-opus-5-5': 'my-claude' },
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
      save({ foundry: { ...SAVED, resource: 'example.com/' } });
      const settings = useSettingsStore();
      expect(settings.foundryResource).toBe('');
      expect(settings.foundryDeployments).toEqual(SAVED.deployments);
    });

    it('ignores a saved deployment of another model, and a name that is not text', () => {
      const deployments = {
        'claude-haiku-5-5': 'h',
        'claude-sonnet-5-5': 3,
        'claude-opus-5-5': '',
      };
      save({ foundry: { ...SAVED, deployments } });
      const settings = useSettingsStore();
      settings.foundryKey = 'test-key';
      expect(settings.foundry?.deployments).toEqual({ 'claude-opus-5-5': 'claude-opus-5-5' });
      expect(settings.foundryResource).toBe('contoso');
    });

    it('stays the engine without its key: a recording never goes to ElevenLabs instead', () => {
      save({ transcriptionEngine: 'foundry', foundry: SAVED, languageHint: 'no' });
      const settings = useSettingsStore();
      expect(settings.foundry).toBeNull();
      expect(settings.transcriptionEngine).toBe('foundry');
      expect(settings.transcription.id).toBe('foundry');
      expect(settings.languageHint).toBe('no'); // chosen for ElevenLabs, and kept
      expect(settings.missingRequirements).toContain('Set up Microsoft Foundry in Settings.');
      expect(settings.missingRequirements).not.toContain(
        'Add your ElevenLabs API key in Settings.',
      );
    });

    it('is ready to transcribe once it is set up, without an ElevenLabs key', async () => {
      const settings = await readyStore();
      settings.elevenLabsKey = '';
      settings.setTranscriptionEngine('foundry');
      expect(settings.missingRequirements).toEqual(['Set up Microsoft Foundry in Settings.']);
      setUpFoundry(settings);
      expect(settings.missingRequirements).toEqual([]);
      settings.numSpeakers = 40; // not asked for: MAI takes no number
      expect(settings.missingRequirements).toEqual([]);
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
      expect(missing('foundry', 'claude-opus-5-5')).toBe('setup'); // it has no deployment
      settings.setFoundryDeployed('claude-opus-5-5', true);
      expect(missing('foundry', 'claude-opus-5-5')).toBeNull();
      expect(missing('foundry', 'foundry:claude-opus-5-5')).toBeNull();
      expect(missing('foundry', 'foundry:claude-sonnet-5-5')).toBe('setup');
      expect(missing('foundry', 'toString')).toBe('setup');
      vi.stubGlobal('__DESKTOP__', false);
      settings.setFoundryDeployment('claude-opus-5-5', 'my-claude');
      expect(missing('foundry', 'claude-opus-5-5')).toBe('setup'); // never in the web build
    });

    it('keeps the Translate dialog’s model in Foundry, whatever is deployed now', () => {
      save({ translationProvider: 'foundry', translationModel: 'claude-opus-5-5' });
      const settings = useSettingsStore();
      expect(settings.translationProvider).toBe('foundry');
      expect(settings.translationModel).toBe('claude-opus-5-5');

      setActivePinia(createPinia());
      save({ translationProvider: 'foundry', translationModel: 'anything' });
      expect(useSettingsStore().translationModel).toBe('claude-sonnet-5-5');
    });

    it('refuses a key pasted as the endpoint, and saves nothing', () => {
      const settings = useSettingsStore();
      expect(settings.setFoundryEndpoint('0123456789abcdef0123456789abcdef')).toBe(false);
      expect(localStorage.getItem('describe.v1.prefs')).toBeNull();
    });

    it('is nowhere in the web build, which leaves the saved values alone', () => {
      vi.stubGlobal('__DESKTOP__', false);
      const saved = {
        transcriptionEngine: 'foundry',
        translationProvider: 'foundry',
        projectModel: 'foundry:claude-opus-5-5',
        foundry: SAVED,
      };
      save(saved);
      sessionStorage.setItem('describe.v1.key.foundry', '"test-key"');
      const settings = useSettingsStore();
      expect(settings.foundry).toBeNull();
      expect(settings.setFoundryEndpoint('fabrikam')).toBe(false);
      expect(settings.transcriptionEngine).toBe('elevenlabs');
      expect(settings.translationProvider).toBe('claude');
      expect(settings.translationModel).toBe('claude-opus-5-5');
      expect(settings.projectModel).toBe('claude-sonnet-5-5');
      settings.zeroRetention = true;
      expect(storedPrefs()).toMatchObject(saved);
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
      expect(settings.translationModel).toBe('claude-opus-5-5');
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
      const limits = useSettingsStore().agentLimitsFor('claude-sonnet-5-5');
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
