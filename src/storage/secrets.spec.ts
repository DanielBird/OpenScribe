import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { KeyBridgeError, type LoadedKey, type LoadedKeys } from '../desktop/keys';
import { fakeKeyBridge, type FakeKeyBridge } from '../testing/keyBridge';
import {
  chooseToRemember,
  choseToRemember,
  forgetKey,
  isRemembered,
  KEY_PROVIDERS,
  keysSettled,
  loadKey,
  onKeyStatus,
  openKeys,
  remembersKeys,
  resetKeysForTests,
  retryKeyDeletes,
  saveKey,
  type KeyFault,
  type KeyStatus,
} from './secrets';

const local = (p: string) => localStorage.getItem(`describe.v1.key.${p}`);
const session = (p: string) => sessionStorage.getItem(`describe.v1.key.${p}`);

describe('storage/secrets', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns an empty string when no key is stored', () => {
    for (const p of KEY_PROVIDERS) {
      expect(loadKey(p)).toBe('');
      expect(isRemembered(p)).toBe(false);
    }
  });

  it('stores an unremembered key in sessionStorage only, under describe.v1.key.<provider>', () => {
    saveKey('elevenlabs', 'test-key', false);
    expect(session('elevenlabs')).toBe('"test-key"');
    expect(local('elevenlabs')).toBeNull();
    expect(loadKey('elevenlabs')).toBe('test-key');
    expect(isRemembered('elevenlabs')).toBe(false);
  });

  it('stores a remembered key in localStorage only', () => {
    saveKey('claude', 'test-key', true);
    expect(local('claude')).toBe('"test-key"');
    expect(session('claude')).toBeNull();
    expect(loadKey('claude')).toBe('test-key');
    expect(isRemembered('claude')).toBe(true);
  });

  it('moves the key from session to local when remember is ticked', () => {
    saveKey('gemini', 'test-key', false);
    saveKey('gemini', 'test-key', true);
    expect(local('gemini')).toBe('"test-key"');
    expect(session('gemini')).toBeNull();
  });

  it('moves the key from local to session when remember is unticked', () => {
    saveKey('gemini', 'test-key', true);
    saveKey('gemini', 'test-key', false);
    expect(local('gemini')).toBeNull();
    expect(session('gemini')).toBe('"test-key"');
    expect(isRemembered('gemini')).toBe(false);
  });

  describe('when localStorage is full', () => {
    const fill = () => {
      const real = window.localStorage;
      vi.spyOn(window, 'localStorage', 'get').mockReturnValue({
        length: real.length,
        clear: () => real.clear(),
        key: (index) => real.key(index),
        getItem: (name) => real.getItem(name),
        removeItem: (name) => real.removeItem(name),
        setItem: () => {
          throw new DOMException('full', 'QuotaExceededError');
        },
      });
    };

    it('ticking the box keeps the key for this tab', () => {
      saveKey('claude', 'test-key', false);
      fill();
      saveKey('claude', 'test-key', true);
      expect(loadKey('claude')).toBe('test-key');
      expect(isRemembered('claude')).toBe(false);
    });

    it('a key kept for this tab hides the remembered ones until a new tab', () => {
      saveKey('gemini', 'test-key-g', true);
      fill();
      saveKey('claude', 'test-key', true);
      expect(loadKey('gemini')).toBe('');
      expect(remembersKeys()).toBe(false);
      sessionStorage.clear(); // a new tab
      expect(loadKey('gemini')).toBe('test-key-g');
    });

    it('an edited key doesn’t leave the old one to come back', () => {
      saveKey('claude', 'test-key-old', true);
      fill();
      saveKey('claude', 'test-key-new', true);
      expect(loadKey('claude')).toBe('test-key-new');
      expect(local('claude')).toBeNull();
    });

    it('a remembered key stays remembered when it is saved again', () => {
      saveKey('claude', 'test-key', true);
      fill();
      saveKey('claude', 'test-key', true);
      expect(isRemembered('claude')).toBe(true);
      expect(session('claude')).toBeNull();
    });
  });

  it.each([true, false])(
    'deletes the key from both stores for an empty value (remember %s)',
    (remember) => {
      saveKey('elevenlabs', 'a', true);
      sessionStorage.setItem('describe.v1.key.elevenlabs', '"b"');
      saveKey('elevenlabs', '   ', remember);
      expect(local('elevenlabs')).toBeNull();
      expect(session('elevenlabs')).toBeNull();
      expect(loadKey('elevenlabs')).toBe('');
    },
  );

  it('trims the key before storing it', () => {
    saveKey('elevenlabs', '  test-key\n', false);
    expect(loadKey('elevenlabs')).toBe('test-key');
  });

  // Another HTML file opened from disk can write to localStorage, but not to this tab's sessionStorage (audit SEC-1).
  it('a tab with a key of its own reads none from localStorage, for any provider', () => {
    saveKey('claude', 'test-key', false);
    localStorage.setItem('describe.v1.key.claude', '"planted"');
    localStorage.setItem('describe.v1.key.elevenlabs', '"planted"');
    expect(loadKey('claude')).toBe('test-key');
    expect(loadKey('elevenlabs')).toBe('');
    expect(remembersKeys()).toBe(false);
  });

  it('a tab without one, such as a new tab, reads the remembered keys', () => {
    localStorage.setItem('describe.v1.key.claude', '"test-key"');
    expect(loadKey('claude')).toBe('test-key');
    expect(remembersKeys()).toBe(true);
  });

  it('ignores stored values that are not strings', () => {
    localStorage.setItem('describe.v1.key.elevenlabs', '42');
    sessionStorage.setItem('describe.v1.key.elevenlabs', '"from-session"');
    expect(loadKey('elevenlabs')).toBe('from-session');
    expect(isRemembered('elevenlabs')).toBe(false);
  });

  it('forgetKey deletes the key from both stores', () => {
    localStorage.setItem('describe.v1.key.claude', '"a"');
    sessionStorage.setItem('describe.v1.key.claude', '"b"');
    forgetKey('claude');
    expect(local('claude')).toBeNull();
    expect(session('claude')).toBeNull();
  });

  it.each([true, false])('keeps providers separate (remember %s)', (remember) => {
    saveKey('elevenlabs', 'eleven', remember);
    saveKey('claude', 'claude', remember);
    forgetKey('gemini');
    expect(loadKey('elevenlabs')).toBe('eleven');
    expect(loadKey('claude')).toBe('claude');
    expect(loadKey('gemini')).toBe('');
  });

  it('keeps the Microsoft Foundry key as it keeps the others (D66)', () => {
    expect(KEY_PROVIDERS).toContain('foundry');
    saveKey('foundry', 'test-key', true);
    expect(local('foundry')).toBe('"test-key"');
    expect(loadKey('foundry')).toBe('test-key');
  });

  it('does not throw when storage is unavailable', () => {
    const denied = () => {
      throw new DOMException('Access denied', 'SecurityError');
    };
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(denied);
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(denied);
    expect(() => saveKey('elevenlabs', 'test-key', true)).not.toThrow();
    expect(() => saveKey('elevenlabs', 'test-key', false)).not.toThrow();
    expect(() => forgetKey('elevenlabs')).not.toThrow();
    expect(loadKey('elevenlabs')).toBe('');
    expect(isRemembered('elevenlabs')).toBe(false);
  });
});

// Phase 43. The fake follows the rules of src-tauri/src/keys/vault.rs.
describe('storage/secrets, in the desktop app', () => {
  let bridge: FakeKeyBridge;
  let warned: MockInstance<typeof console.warn>;

  const copy = (p: string, key: string) => localStorage.setItem(`describe.v1.key.${p}`, `"${key}"`);
  const mark = () => localStorage.getItem('describe.v1.keysUnencrypted');
  const choice = () => localStorage.getItem('describe.v1.rememberKeys');
  const entries = () => Object.fromEntries(bridge.entries);
  /** Every command but the loads. */
  const writes = () => bridge.calls.filter((call) => call !== 'load');
  /** Lets the moves start and the writes finish: the fake has no timers of its own. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  /** A new page: the app's start, or F5. */
  const open = async () => {
    resetKeysForTests(bridge);
    await openKeys();
    await settle();
  };
  const restart = async () => {
    bridge.restart();
    await open();
  };
  const status = () => {
    let seen: { blocked: boolean; faults: Record<string, KeyFault> } | null = null;
    onKeyStatus(
      (now) => (seen = { blocked: now.blocked, faults: Object.fromEntries(now.faults) }),
    )();
    return seen as unknown as { blocked: boolean; faults: Record<string, KeyFault> };
  };
  const faults = () => status().faults;
  /** What the settings store does when it is created, or its box is changed. */
  const saveAll = (remember = remembersKeys()) => {
    for (const p of KEY_PROVIDERS) saveKey(p, loadKey(p), remember);
  };
  /** What it does when the user ticks or unticks the box. */
  const tick = (on: boolean) => {
    chooseToRemember(on);
    saveAll(on);
  };
  const forgetAll = () => {
    for (const p of KEY_PROVIDERS) forgetKey(p);
  };
  /** Puts `setItem` in front of localStorage's. happy-dom's own can't be spied on. */
  const interceptWrites = (setItem: (name: string, value: string) => void) => {
    const real = window.localStorage;
    vi.spyOn(window, 'localStorage', 'get').mockReturnValue({
      length: real.length,
      clear: () => real.clear(),
      key: (index) => real.key(index),
      getItem: (name) => real.getItem(name),
      removeItem: (name) => real.removeItem(name),
      setItem,
    });
  };
  /** No key is in web storage, under any name. */
  const expectNoKeyInWebStorage = () => {
    for (const storage of [localStorage, sessionStorage]) {
      const values = Array.from({ length: storage.length }, (_, i) =>
        storage.getItem(storage.key(i) ?? ''),
      );
      expect(values.join()).not.toContain('test-key');
    }
  };

  beforeEach(() => {
    vi.stubGlobal('__DESKTOP__', true);
    localStorage.clear();
    sessionStorage.clear();
    bridge = fakeKeyBridge();
    warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    // Whatever went wrong, no key is in the console.
    const logged = JSON.stringify(warned.mock.calls);
    resetKeysForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    expect(logged).not.toContain('test-key');
  });

  it('keeps keys in memory only until they are opened', async () => {
    copy('claude', 'test-key-old');
    resetKeysForTests(bridge);
    expect(loadKey('claude')).toBe('');
    saveAll();
    saveKey('foundry', ' test-key ', true);
    expect(loadKey('foundry')).toBe('test-key');
    expect(isRemembered('foundry')).toBe(true);
    saveKey('gemini', 'test-key-g', false);
    expect(isRemembered('gemini')).toBe(false);
    forgetAll();
    expect(loadKey('foundry')).toBe('');
    await settle();
    expect(bridge.calls).toEqual([]);
    expect(local('claude')).toBe('"test-key-old"');
    expect(localStorage.length).toBe(1);
    expect(sessionStorage.length).toBe(0);
    expect(status()).toEqual({ blocked: false, faults: {} });
  });

  describe('saving', () => {
    it('loads the keys first, and then writes nothing that didn’t change', async () => {
      bridge = fakeKeyBridge({ claude: 'test-key-c', foundry: 'test-key-f' });
      resetKeysForTests(bridge);
      await openKeys();
      expect(KEY_PROVIDERS.map(loadKey)).toEqual(['', 'test-key-c', '', 'test-key-f']);
      expect(isRemembered('claude')).toBe(true);
      expect(isRemembered('gemini')).toBe(false);
      saveAll();
      saveKey('claude', ' test-key-c\n', true);
      await settle();
      expect(bridge.calls).toEqual(['load']);
    });

    it('sends an edit to Rust at once, trimmed, and keeps it over a restart', async () => {
      await open();
      saveKey('foundry', ' test-key ', true);
      expect(writes()).toEqual(['save foundry test-key ticked']);
      expect(loadKey('foundry')).toBe('test-key');
      await settle();
      expectNoKeyInWebStorage();
      await restart();
      expect(loadKey('foundry')).toBe('test-key');
      expect(isRemembered('foundry')).toBe(true);
    });

    it('keeps an unticked key over F5 but not a restart, and never as an entry', async () => {
      await open();
      saveKey('foundry', 'test-key', false);
      await settle();
      expect(entries()).toEqual({});
      expectNoKeyInWebStorage();
      await open();
      expect(loadKey('foundry')).toBe('test-key');
      expect(isRemembered('foundry')).toBe(false);
      await restart();
      expect(loadKey('foundry')).toBe('');
    });

    it('moves every key when the box is ticked and unticked', async () => {
      await open();
      saveKey('claude', 'test-key-c', false);
      saveKey('foundry', 'test-key-f', false);
      tick(true);
      await settle();
      expect(entries()).toEqual({ claude: 'test-key-c', foundry: 'test-key-f' });
      expect(choice()).toBe('true');
      tick(false);
      await settle();
      expect(entries()).toEqual({});
      expect(choice()).toBe('false');
      expect(loadKey('claude')).toBe('test-key-c');
      expectNoKeyInWebStorage();
    });

    it.each([
      ['clearing the field', () => saveKey('foundry', '  ', true)],
      ['forgetting', () => forgetKey('foundry')],
    ])('%s deletes the key', async (_name, remove) => {
      bridge = fakeKeyBridge({ foundry: 'test-key', claude: 'test-key-c' });
      await open();
      remove();
      expect(loadKey('foundry')).toBe('');
      expect(isRemembered('foundry')).toBe(false);
      expect(writes()).toEqual(['forget foundry']);
      await settle();
      expect(entries()).toEqual({ claude: 'test-key-c' });
      await restart();
      expect(loadKey('foundry')).toBe('');
    });

    it('forgetting asks Rust even without a key here: another window may have saved one', async () => {
      await open();
      bridge.entries.set('foundry', 'test-key');
      forgetKey('foundry');
      await settle();
      expect(entries()).toEqual({});
    });

    it('ends with the last of several fast edits, one write at a time', async () => {
      await open();
      const release = bridge.hold();
      for (const key of ['t', 'te', 'tes', 'test-key']) saveKey('foundry', key, true);
      saveKey('claude', 'test-key-c', true);
      await settle();
      release();
      await settle();
      expect(writes()).toEqual([
        'save foundry t ticked',
        'save claude test-key-c ticked',
        'save foundry test-key ticked',
      ]);
      expect(bridge.mostAtOnce).toBe(1);
      expect(entries()).toEqual({ foundry: 'test-key', claude: 'test-key-c' });
    });

    it('writes the first value again if the user goes back to it', async () => {
      bridge = fakeKeyBridge({ foundry: 'test-key-1' });
      await open();
      const release = bridge.hold();
      saveKey('foundry', 'test-key-2', true);
      saveKey('foundry', 'test-key-1', true);
      release();
      await settle();
      expect(entries()).toEqual({ foundry: 'test-key-1' });
    });

    it('stops telling a listener that has left', async () => {
      await open();
      const listener = vi.fn();
      const stop = onKeyStatus(listener);
      expect(listener).toHaveBeenCalledTimes(1);
      stop();
      bridge.fails('write', 'foundry');
      saveKey('foundry', 'test-key', true);
      await settle();
      expect(listener).toHaveBeenCalledTimes(1);
      expect(faults()).toEqual({ foundry: 'save' });
    });
  });

  describe('a key that couldn’t be read', () => {
    const saved = { claude: 'test-key-c', foundry: 'test-key-f' };
    const ALL_UNREAD = { elevenlabs: 'read', claude: 'read', gemini: 'read', foundry: 'read' };

    it('is neither saved nor deleted by the store’s start, ticking or unticking', async () => {
      bridge = fakeKeyBridge(saved);
      bridge.fails('read', 'foundry');
      await open();
      expect(faults()).toEqual({ foundry: 'read' });
      expect(loadKey('foundry')).toBe('');
      expect(loadKey('claude')).toBe('test-key-c');
      saveAll();
      saveAll(false);
      saveAll(true);
      await settle();
      expect(writes().filter((call) => call.includes('foundry'))).toEqual([]);
      expect(entries()).toEqual(saved);
      expect(faults()).toEqual({ foundry: 'read' });
      bridge.works();
      await restart();
      expect(loadKey('foundry')).toBe('test-key-f');
    });

    it('is replaced by a key the user enters, which clearing then deletes', async () => {
      bridge = fakeKeyBridge(saved);
      bridge.fails('read', 'foundry');
      await open();
      saveKey('foundry', 'test-key-new', true);
      await settle();
      expect(entries()).toEqual({ ...saved, foundry: 'test-key-new' });
      expect(faults()).toEqual({});
      saveKey('foundry', '', true);
      await settle();
      expect(entries()).toEqual({ claude: 'test-key-c' });
    });

    it('is deleted by Forget all keys, and the box is then as it comes', async () => {
      bridge = fakeKeyBridge(saved);
      for (const p of KEY_PROVIDERS) bridge.fails('read', p);
      localStorage.setItem('describe.v1.rememberKeys', 'true');
      await open();
      expect(isRemembered('claude')).toBe(true);
      forgetAll();
      await settle();
      expect(entries()).toEqual({});
      expect(faults()).toEqual({});
      expect(choice()).toBeNull();
      expect(remembersKeys()).toBe(true);
    });

    it.each([
      ['true', true],
      ['false', false],
      [null, true], // as the box comes
    ])('has the box’s last choice: %s', async (last, expected) => {
      bridge = fakeKeyBridge(saved);
      bridge.fails('read', 'foundry');
      bridge.fails('read', 'claude');
      if (last) localStorage.setItem('describe.v1.rememberKeys', last);
      await open();
      expect(isRemembered('foundry')).toBe(expected);
      expect(isRemembered('gemini')).toBe(false);
      saveAll();
      saveKey('claude', 'test-key-new', remembersKeys());
      await settle();
      expect(entries()).toEqual({
        foundry: 'test-key-f',
        ...(expected ? { claude: 'test-key-new' } : {}),
      });
    });

    it('keeps its entry after F5 unless the box was unticked, also beside an unticked key', async () => {
      bridge = fakeKeyBridge({ foundry: 'test-key-f' });
      await bridge.save('claude', 'test-key-c', false);
      localStorage.setItem('describe.v1.rememberKeys', 'true');
      await open();
      saveAll();
      await settle();
      expect(entries()).toEqual({ claude: 'test-key-c', foundry: 'test-key-f' });
    });

    it('is every key when the command fails', async () => {
      bridge = fakeKeyBridge(saved);
      bridge.loads = () => Promise.reject(new KeyBridgeError('load', 31));
      await open();
      expect(faults()).toEqual(ALL_UNREAD);
      saveAll();
      saveAll(true);
      await settle();
      expect(writes()).toEqual([]);
      saveKey('foundry', 'test-key-new', true);
      await settle();
      expect(entries()).toEqual({ claude: 'test-key-c', foundry: 'test-key-new' });
      expect(faults()).toEqual({ elevenlabs: 'read', claude: 'read', gemini: 'read' });
    });

    it('is every key after 3 seconds, and a later reply only says which there are none of', async () => {
      vi.useFakeTimers();
      bridge = fakeKeyBridge(saved);
      const release = bridge.hold();
      resetKeysForTests(bridge);
      let opened = false;
      const opening = openKeys().then(() => (opened = true));
      await vi.advanceTimersByTimeAsync(2999);
      expect(opened).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await opening;
      expect(faults()).toEqual(ALL_UNREAD);
      release();
      await vi.advanceTimersByTimeAsync(5000);
      expect(loadKey('foundry')).toBe('');
      expect(faults()).toEqual({ claude: 'read', foundry: 'read' });
      expect(writes()).toEqual([]);
      // So entering the keys there were is enough.
      saveKey('claude', 'test-key-c2', true);
      saveKey('foundry', 'test-key-f2', true);
      await vi.advanceTimersByTimeAsync(0);
      expect(faults()).toEqual({});
    });

    it('a later reply leaves a key entered meanwhile alone, and one that fails changes nothing', async () => {
      vi.useFakeTimers();
      for (const fails of [false, true]) {
        bridge = fakeKeyBridge();
        let answer = () => {};
        const none = new Map(KEY_PROVIDERS.map((p) => [p, { state: 'none' } as const]));
        bridge.loads = () =>
          new Promise((resolve, reject) => {
            answer = () =>
              fails
                ? reject(new KeyBridgeError('load', 31))
                : resolve({ blocked: false, keys: none });
          });
        resetKeysForTests(bridge);
        const opening = openKeys();
        await vi.advanceTimersByTimeAsync(3000);
        await opening;
        saveKey('claude', 'test-key-c', true);
        answer();
        await vi.advanceTimersByTimeAsync(0);
        expect(loadKey('claude')).toBe('test-key-c');
        expect(entries()).toEqual({ claude: 'test-key-c' });
        expect(faults()).toEqual(
          fails ? { elevenlabs: 'read', gemini: 'read', foundry: 'read' } : {},
        );
      }
    });

    it('is one that Rust’s reply leaves out, and a name it doesn’t know is ignored', async () => {
      const keys: LoadedKeys['keys'] = new Map<string, LoadedKey>([
        ['elevenlabs', { state: 'none' }],
        ['claude', { state: 'none' }],
        ['gemini', { state: 'none' }],
        ['another', { state: 'known', key: 'test-key', remember: true, saved: true }],
      ]);
      bridge.loads = () => Promise.resolve({ blocked: false, keys });
      await open();
      expect(faults()).toEqual({ foundry: 'read' });
      expect(KEY_PROVIDERS.map(loadKey)).toEqual(['', '', '', '']);
    });
  });

  describe('a write that fails', () => {
    it('keeps each key’s failure until that key is saved', async () => {
      await open();
      bridge.fails('write', 'claude');
      bridge.fails('write', 'foundry');
      saveKey('claude', 'test-key-c', true);
      saveKey('foundry', 'test-key-f', true);
      await settle();
      expect(faults()).toEqual({ claude: 'save', foundry: 'save' });
      expect(loadKey('foundry')).toBe('test-key-f');
      expectNoKeyInWebStorage();
      bridge.works();
      saveKey('foundry', 'test-key-f', true); // the same key again
      await settle();
      expect(faults()).toEqual({ claude: 'save' });
      expect(entries()).toEqual({ foundry: 'test-key-f' });
    });

    it('doesn’t count as saved, so going back to the key before it is asked for too', async () => {
      bridge = fakeKeyBridge({ foundry: 'test-key-1' });
      await open();
      bridge.fails('write', 'foundry');
      saveKey('foundry', 'test-key-2', true);
      await settle();
      bridge.works();
      saveKey('foundry', 'test-key-1', true);
      await settle();
      expect(faults()).toEqual({});
      expect(bridge.memory.size).toBe(0); // or F5 would bring the second key back
    });

    it('is tried again by the store’s start after F5', async () => {
      await open();
      bridge.fails('write', 'foundry');
      saveKey('foundry', 'test-key', true);
      await settle();
      bridge.works();
      await open();
      expect(loadKey('foundry')).toBe('test-key');
      expect(isRemembered('foundry')).toBe(true);
      saveAll();
      await settle();
      expect(entries()).toEqual({ foundry: 'test-key' });
    });

    it('says when an unticked key’s entry couldn’t be deleted', async () => {
      bridge = fakeKeyBridge({ foundry: 'test-key' });
      await open();
      bridge.fails('delete', 'foundry');
      saveKey('foundry', 'test-key', false);
      await settle();
      expect(faults()).toEqual({ foundry: 'forget' });
      expect(loadKey('foundry')).toBe('test-key');
      bridge.works();
      saveAll(false);
      await settle();
      expect(faults()).toEqual({});
      expect(entries()).toEqual({});
    });

    it('has no key for one that couldn’t be forgotten, and asks again after F5', async () => {
      bridge = fakeKeyBridge({ foundry: 'test-key' });
      await open();
      bridge.fails('delete', 'foundry');
      forgetKey('foundry');
      await settle();
      expect(faults()).toEqual({ foundry: 'forget' });
      await open();
      expect(loadKey('foundry')).toBe('');
      expect(isRemembered('foundry')).toBe(false);
      expect(faults()).toEqual({ foundry: 'forget' });
      bridge.works();
      saveAll();
      await settle();
      expect(entries()).toEqual({});
      expect(faults()).toEqual({});
    });

    it('tries the deletes that failed again when asked, and only those', async () => {
      bridge = fakeKeyBridge({ claude: 'test-key-c', foundry: 'test-key-f', gemini: 'test-key-g' });
      await open();
      bridge.fails('delete', 'foundry');
      bridge.fails('delete', 'gemini');
      saveKey('foundry', '', true);
      saveKey('gemini', 'test-key-g', false);
      await settle();
      bridge.calls.length = 0;
      retryKeyDeletes();
      await settle();
      expect(bridge.calls).toEqual(['save gemini test-key-g unticked', 'forget foundry']);
      expect(faults()).toEqual({ foundry: 'forget', gemini: 'forget' });

      // The user deletes the entries in Windows.
      bridge.entries.delete('foundry');
      bridge.entries.delete('gemini');
      bridge.works();
      retryKeyDeletes();
      await settle();
      expect(faults()).toEqual({});
      expect(loadKey('gemini')).toBe('test-key-g');
      expect(entries()).toEqual({ claude: 'test-key-c' });
      bridge.calls.length = 0;
      retryKeyDeletes();
      expect(bridge.calls).toEqual([]);
    });

    it('settles once every write has finished, also one that waited', async () => {
      await open();
      const release = bridge.hold();
      saveKey('foundry', 'test-key-1', true);
      saveKey('foundry', 'test-key-2', true);
      let settled = false;
      const settling = keysSettled().then(() => (settled = true));
      await settle();
      expect(settled).toBe(false);
      release();
      await settling;
      expect(entries()).toEqual({ foundry: 'test-key-2' });
    });

    it('shows nothing if a newer one has replaced it', async () => {
      await open();
      const seen: KeyFault[] = [];
      onKeyStatus((now) => seen.push(...now.faults.values()));
      bridge.fails('write', 'foundry');
      const release = bridge.hold();
      saveKey('foundry', 'test-key', true);
      saveKey('foundry', 'test-key', false);
      release();
      await settle();
      expect(warned).toHaveBeenCalledTimes(1);
      expect(seen).toEqual([]);
    });
  });

  describe('keys that 2.0.0 saved', () => {
    it('are used at once, and moved after the app has started', async () => {
      const all = Object.fromEntries(KEY_PROVIDERS.map((p) => [p, `test-key-${p}`]));
      for (const p of KEY_PROVIDERS) copy(p, all[p]);
      resetKeysForTests(bridge);
      await openKeys();
      expect(KEY_PROVIDERS.map(loadKey)).toEqual(Object.values(all));
      expect(KEY_PROVIDERS.every(isRemembered)).toBe(true);
      saveAll();
      expect(writes()).toEqual([]);
      await settle();
      expect(entries()).toEqual(all);
      expectNoKeyInWebStorage();
      expect(writes()).toHaveLength(4);
      await open(); // run twice
      expect(writes()).toHaveLength(4);
      expect(loadKey('foundry')).toBe('test-key-foundry');
    });

    it('move one by one, leaving providers without one alone', async () => {
      copy('claude', 'test-key-c');
      await open();
      expect(writes()).toEqual(['save claude test-key-c ticked']);
      expect(entries()).toEqual({ claude: 'test-key-c' });
    });

    it('give way to a key that is in Credential Manager already', async () => {
      bridge = fakeKeyBridge({ claude: 'test-key-new' });
      copy('claude', 'test-key-old');
      await open();
      expect(loadKey('claude')).toBe('test-key-new');
      expect(local('claude')).toBeNull();
      expect(writes()).toEqual([]);
    });

    it('win over an unticked key in Rust’s memory, since unticking deletes them first', async () => {
      await bridge.save('claude', 'test-key-unticked', false);
      copy('claude', 'test-key-newer');
      await open();
      expect(loadKey('claude')).toBe('test-key-newer');
      expect(entries()).toEqual({ claude: 'test-key-newer' });
    });

    it('give way to a newer key that couldn’t be saved before F5, and stay until it is', async () => {
      copy('claude', 'test-key-old');
      bridge.fails('write', 'claude');
      await open();
      saveKey('claude', 'test-key-new', true);
      await settle();
      await open();
      expect(loadKey('claude')).toBe('test-key-new');
      expect(local('claude')).toBe('"test-key-old"');
      bridge.works();
      saveAll();
      await settle();
      expect(entries()).toEqual({ claude: 'test-key-new' });
      expectNoKeyInWebStorage();
    });

    it('stay and work if they can’t be moved, also after F5, and move at a later start', async () => {
      copy('claude', 'test-key');
      bridge.fails('write', 'claude');
      await open();
      saveAll(); // it counts as saved, so nothing more is written
      await settle();
      expect(writes()).toHaveLength(1);
      for (let i = 0; i < 2; i++) {
        expect(loadKey('claude')).toBe('test-key');
        expect(local('claude')).toBe('"test-key"');
        expect(faults()).toEqual({ claude: 'move' });
        await open(); // F5: Rust has it in memory, as a key that isn't saved
      }
      bridge.works();
      await restart();
      expect(faults()).toEqual({});
      expect(entries()).toEqual({ claude: 'test-key' });
      expectNoKeyInWebStorage();
    });

    it('are used but not moved if Credential Manager couldn’t be read', async () => {
      bridge = fakeKeyBridge({ claude: 'test-key-new' });
      copy('claude', 'test-key-old');
      bridge.fails('read', 'claude');
      await open();
      saveAll();
      await settle();
      expect(loadKey('claude')).toBe('test-key-old');
      expect(isRemembered('claude')).toBe(true);
      expect(faults()).toEqual({ claude: 'move' });
      expect(writes()).toEqual([]);
      expect(entries()).toEqual({ claude: 'test-key-new' });
      expect(local('claude')).toBe('"test-key-old"');
    });

    it('give way to an edit while they move', async () => {
      copy('claude', 'test-key-old');
      resetKeysForTests(bridge);
      await openKeys();
      const release = bridge.hold();
      await settle();
      expect(writes()).toHaveLength(1);
      saveKey('claude', 'test-key-new', true);
      release();
      await settle();
      expect(entries()).toEqual({ claude: 'test-key-new' });
      expectNoKeyInWebStorage();
    });

    it('aren’t moved if the user forgot them first', async () => {
      copy('claude', 'test-key-old');
      resetKeysForTests(bridge);
      await openKeys();
      forgetKey('claude');
      await settle();
      expect(writes()).toEqual(['forget claude']);
      expect(entries()).toEqual({});
    });

    it.each([
      ['forgetting', () => forgetKey('claude')],
      ['clearing the field', () => saveKey('claude', '', true)],
      ['unticking', () => saveKey('claude', 'test-key', false)],
    ])('are deleted at once by %s, also if Rust fails', async (_name, change) => {
      copy('claude', 'test-key');
      bridge.fails('write', 'claude');
      bridge.fails('delete', 'claude');
      await open();
      expect(faults()).toEqual({ claude: 'move' });
      change();
      expect(local('claude')).toBeNull();
      await settle();
      expect(faults()).toEqual({ claude: 'forget' });
      await restart();
      expect(loadKey('claude')).toBe('');
      expect(entries()).toEqual({});
    });
  });

  describe('whether the box is ticked', () => {
    it('it is on a new computer, and that isn’t recorded as the user’s choice', async () => {
      await open();
      expect(remembersKeys()).toBe(true);
      expect(choseToRemember()).toBe(false);
      saveAll();
      await settle();
      expect(choice()).toBeNull();
      expect(writes()).toEqual([]);
    });

    it('it is the user’s from the first key that is saved', async () => {
      await open();
      saveKey('foundry', 'test-key', true);
      expect(choice()).toBeNull();
      await settle();
      expect(choice()).toBe('true');
      expect(choseToRemember()).toBe(true);
    });

    it('a save that ends after the user unticked the box doesn’t tick it', async () => {
      await open();
      const release = bridge.hold();
      saveKey('foundry', 'test-key', true);
      tick(false);
      release();
      await settle();
      expect(choice()).toBe('false');
      expect(entries()).toEqual({});
    });

    it('it stays as the user left it, over F5 and a restart', async () => {
      await open();
      saveKey('foundry', 'test-key', true);
      tick(false);
      await settle();
      await open();
      expect(loadKey('foundry')).toBe('test-key');
      expect(remembersKeys()).toBe(false);
      await restart();
      expect(remembersKeys()).toBe(false);
      tick(true);
      await restart();
      expect(remembersKeys()).toBe(true);
    });

    it('Forget all keys keeps an untick, and forgets a tick', async () => {
      for (const [on, left] of [
        [false, 'false'],
        [true, null],
      ] as const) {
        await open();
        tick(on);
        saveKey('foundry', 'test-key', on);
        await settle();
        forgetAll();
        await settle();
        expect(choice()).toBe(left);
        expect(remembersKeys()).toBe(on);
      }
    });

    it('it isn’t where Credential Manager is blocked, until the user ticks it', async () => {
      bridge.blocked = 'load';
      await open();
      expect(remembersKeys()).toBe(false);
      tick(true);
      await restart();
      expect(remembersKeys()).toBe(true);
    });

    it('it isn’t over F5 when a block that a save found had unticked it', async () => {
      bridge.blocked = 'save';
      await open();
      saveKey('foundry', 'test-key', false); // the settings store's answer, which isn't the user's choice
      await settle();
      await open();
      expect(loadKey('foundry')).toBe('test-key');
      expect(remembersKeys()).toBe(false);
      expect(choice()).toBeNull();
    });

    it('it is for the keys of 2.0.0, which only a tick left there, also where it is blocked', async () => {
      bridge.blocked = 'load';
      copy('claude', 'test-key-c');
      await open();
      expect(remembersKeys()).toBe(true);
      expect(choseToRemember()).toBe(true);
    });

    it('it is while a key is saved, also if the user unticked it when that key couldn’t be read', async () => {
      bridge = fakeKeyBridge({ foundry: 'test-key' });
      localStorage.setItem('describe.v1.rememberKeys', 'false');
      await open();
      expect(remembersKeys()).toBe(true);
      expect(choice()).toBe('true');
    });
  });

  describe('where an organisation blocks Credential Manager', () => {
    it('keeps a remembered key in localStorage, and drops it from Rust’s memory', async () => {
      bridge.blocked = 'load';
      await open();
      expect(status()).toEqual({ blocked: true, faults: {} });
      chooseToRemember(true);
      saveKey('foundry', 'test-key', true);
      // At once, so closing the window now loses nothing.
      expect(local('foundry')).toBe('"test-key"');
      expect(mark()).toBe('true');
      await settle();
      expect(writes()).toEqual(['forget foundry']);
      await restart();
      expect(loadKey('foundry')).toBe('test-key');
      expect(isRemembered('foundry')).toBe(true);
      saveAll();
      await settle();
      expect(writes()).toEqual(['forget foundry']);
    });

    it('writes an edit there at once, also while Rust is busy with the one before', async () => {
      bridge.blocked = 'load';
      await open();
      chooseToRemember(true);
      const release = bridge.hold();
      saveKey('foundry', 'test-key-1', true);
      saveKey('foundry', 'test-key-2', true);
      expect(local('foundry')).toBe('"test-key-2"');
      release();
      await settle();
      expect(local('foundry')).toBe('"test-key-2"');
    });

    it('does so too when only a save finds out', async () => {
      bridge.blocked = 'save';
      await open();
      expect(status().blocked).toBe(false);
      chooseToRemember(true);
      saveKey('foundry', 'test-key', true);
      await settle();
      expect(status()).toEqual({ blocked: true, faults: {} });
      expect(local('foundry')).toBe('"test-key"');
      expect(bridge.memory.size).toBe(0);
      saveKey('claude', 'test-key-c', true);
      await settle();
      expect(writes()).toEqual(['save foundry test-key ticked', 'forget foundry', 'forget claude']);
    });

    // Decision 15. No listener answers here, as the settings store does: the rule can't depend on one.
    it.each(['load', 'save'] as const)(
      'never stores a key unencrypted without the user’s own tick, when a %s finds the block',
      async (found) => {
        bridge.blocked = found;
        await open();
        const written: string[] = [];
        interceptWrites((_name, value) => written.push(value));
        saveKey('foundry', 'test-key', true);
        await settle();
        expect(status()).toEqual({ blocked: true, faults: {} });
        expect(written.join()).not.toContain('test-key');
        expectNoKeyInWebStorage();
        expect(loadKey('foundry')).toBe('test-key');
        expect(isRemembered('foundry')).toBe(false);
        expect(bridge.memory.get('foundry')).toEqual({ key: 'test-key', remember: false });
      },
    );

    it('nor after F5, when Rust still has it as a ticked key', async () => {
      bridge.blocked = 'save';
      await bridge.save('foundry', 'test-key', true).catch(() => {});
      bridge.blocked = 'load';
      await open();
      saveAll();
      await settle();
      expectNoKeyInWebStorage();
      expect(loadKey('foundry')).toBe('test-key');
      expect(remembersKeys()).toBe(false);
      expect(choice()).toBeNull();
    });

    it('stores it once the user ticks the box', async () => {
      bridge.blocked = 'save';
      await open();
      saveKey('foundry', 'test-key', true);
      await settle();
      tick(true);
      await settle();
      expect(local('foundry')).toBe('"test-key"');
      expect(bridge.memory.size).toBe(0);
    });

    it('keeps an unticked key in Rust’s memory only', async () => {
      bridge.blocked = 'load';
      await open();
      saveKey('foundry', 'test-key', false);
      await settle();
      expectNoKeyInWebStorage();
      expect(bridge.memory.get('foundry')).toEqual({ key: 'test-key', remember: false });
      expect(faults()).toEqual({});
    });

    it.each([
      ['unticking', () => saveKey('foundry', 'test-key', false)],
      ['clearing the field', () => saveKey('foundry', '', true)],
      ['forgetting', () => forgetKey('foundry')],
    ])(
      '%s deletes the copy at once, and the mark goes with the last one',
      async (_name, change) => {
        bridge.blocked = 'load';
        await open();
        chooseToRemember(true);
        saveKey('foundry', 'test-key', true);
        saveKey('claude', 'test-key-c', true);
        await settle();
        change();
        expect(local('foundry')).toBeNull();
        expect(mark()).toBe('true');
        forgetKey('claude');
        expect(mark()).toBeNull();
        await settle();
        expectNoKeyInWebStorage();
      },
    );

    it.each([
      ['unticked', () => saveKey('foundry', 'test-key', false)],
      ['forgotten', () => forgetKey('foundry')],
    ])('a key %s while its save finds out never reaches localStorage', async (_name, change) => {
      bridge.blocked = 'save';
      await open();
      chooseToRemember(true);
      const written = new Map<string, string>();
      interceptWrites((name, value) => written.set(name, value));
      const release = bridge.hold();
      saveKey('foundry', 'test-key', true);
      change();
      release();
      await settle();
      expect(status().blocked).toBe(true);
      chooseToRemember(true); // forgetting the last key forgot the tick
      saveKey('claude', 'test-key-c', true);
      expect([...written].filter(([, value]) => value.includes('test-key'))).toEqual([
        ['describe.v1.key.claude', '"test-key-c"'], // and one that is ticked does
      ]);
    });

    it('a save that still works doesn’t delete a newer copy', async () => {
      await open();
      chooseToRemember(true);
      const release = bridge.hold();
      saveKey('foundry', 'test-key-1', true);
      // Another key finds the block while this one is being saved.
      vi.spyOn(bridge, 'save').mockRejectedValueOnce(new KeyBridgeError('blocked', 1312));
      saveKey('claude', 'test-key-c', true);
      await settle();
      expect(status().blocked).toBe(true);
      saveKey('foundry', 'test-key-2', true);
      release();
      await settle();
      expect(local('foundry')).toBe('"test-key-2"');
      expect(entries()).toEqual({});
    });

    it('prefers a ticked key still in Rust’s memory to the copy, and stores it', async () => {
      bridge.blocked = 'load';
      copy('foundry', 'test-key-old');
      await bridge.save('foundry', 'test-key-new', true).catch(() => {});
      await open();
      expect(loadKey('foundry')).toBe('test-key-new');
      saveAll();
      await settle();
      expect(local('foundry')).toBe('"test-key-new"');
      expect(bridge.memory.size).toBe(0);
    });

    it('leaves the keys of 2.0.0 where they are', async () => {
      bridge.blocked = 'load';
      for (const p of KEY_PROVIDERS) bridge.fails('read', p, 1312);
      copy('claude', 'test-key-c');
      await open();
      saveAll();
      await settle();
      expect(loadKey('claude')).toBe('test-key-c');
      expect(writes()).toEqual([]);
      expect(local('claude')).toBe('"test-key-c"');
      expect(faults()).toEqual({ elevenlabs: 'read', gemini: 'read', foundry: 'read' });
    });

    it('moves the copy over an older entry once the block is lifted', async () => {
      bridge = fakeKeyBridge({ foundry: 'test-key-older' });
      bridge.blocked = 'load';
      bridge.fails('read', 'foundry', 1312);
      bridge.fails('delete', 'foundry', 1312);
      await open();
      chooseToRemember(true);
      saveKey('foundry', 'test-key-newer', true);
      await settle();
      expect(entries()).toEqual({ foundry: 'test-key-older' });
      bridge.blocked = false;
      bridge.works();
      await restart();
      expect(loadKey('foundry')).toBe('test-key-newer');
      expect(entries()).toEqual({ foundry: 'test-key-newer' });
      expect(local('foundry')).toBeNull();
      expect(mark()).toBeNull();
    });

    it('moves the copy over an older entry that can’t be read, once the block is lifted', async () => {
      bridge = fakeKeyBridge({ foundry: 'test-key-older' });
      copy('foundry', 'test-key-newer');
      localStorage.setItem('describe.v1.keysUnencrypted', 'true');
      bridge.fails('read', 'foundry', 13); // such as one that isn't text
      await open();
      expect(loadKey('foundry')).toBe('test-key-newer');
      expect(entries()).toEqual({ foundry: 'test-key-newer' });
      expect(faults()).toEqual({});
      expect(local('foundry')).toBeNull();
      expect(mark()).toBeNull();
    });

    it('says that a save failed if localStorage refuses the key too', async () => {
      bridge.blocked = 'load';
      await open();
      chooseToRemember(true);
      interceptWrites(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
      saveKey('foundry', 'test-key', true);
      await settle();
      expect(faults()).toEqual({ foundry: 'save' });
      expect(loadKey('foundry')).toBe('test-key');
      // Rust has it, so F5 doesn't lose it.
      await open();
      expect(loadKey('foundry')).toBe('test-key');
      expect(isRemembered('foundry')).toBe(true);
    });

    it('says what became of the keys saved before that', async () => {
      const beforeBlock = () => {
        let seen: KeyStatus['beforeBlock'];
        onKeyStatus((now) => (seen = now.beforeBlock))();
        return seen;
      };
      // Entries that can still be read, until they are replaced.
      bridge = fakeKeyBridge({ foundry: 'test-key' });
      bridge.blocked = 'load';
      await open();
      expect(beforeBlock()).toBe('kept');
      saveKey('foundry', 'test-key-2', true);
      await settle();
      expect(beforeBlock()).toBeUndefined();

      // Entries that can't, and then a restart with a key stored unencrypted.
      localStorage.clear();
      localStorage.setItem('describe.v1.rememberKeys', 'true');
      bridge = fakeKeyBridge();
      bridge.blocked = 'load';
      for (const p of KEY_PROVIDERS) bridge.fails('read', p, 1312);
      await open();
      expect(beforeBlock()).toBe('lost');
      saveKey('claude', 'test-key-c', true);
      await settle();
      expect(beforeBlock()).toBe('lost');
      await restart();
      expect(beforeBlock()).toBeUndefined();

      // Someone who never ticked the box has lost nothing.
      localStorage.clear();
      await restart();
      expect(beforeBlock()).toBeUndefined();
    });
  });
});

describe('storage/secrets, openKeys in the HTML file', () => {
  it('does nothing, and has nothing to report', async () => {
    const bridge = fakeKeyBridge({ claude: 'test-key' });
    resetKeysForTests(bridge);
    await openKeys();
    const listener = vi.fn();
    onKeyStatus(listener)();
    expect(listener.mock.calls).toEqual([[{ blocked: false, faults: new Map() }]]);
    expect(bridge.calls).toEqual([]);
    resetKeysForTests();
  });
});
