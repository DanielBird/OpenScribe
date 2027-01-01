// The order the app starts in (Phase 43, decision 6): in the desktop app, the saved keys are read before any store exists.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const COPY = 'describe.v1.key.foundry';
const shown = () => document.querySelector('#app')?.textContent;
const theme = () => document.documentElement.dataset.theme;
const saveDark = () => localStorage.setItem('describe.v1.prefs', JSON.stringify({ theme: 'dark' }));
/** Rust, which answers nothing but the theme: the speech models' and Gemma's status can't be read. */
const ipc = vi.hoisted(() => ({
  invokeCommand: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
}));
vi.mock('./desktop/ipc', async (original) => ({
  ...(await original<typeof import('./desktop/ipc')>()),
  ...ipc,
}));
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** In place of App.vue: creates the settings store, as the real app does, and shows the key it found. */
async function stubApp() {
  const { defineComponent, h } = await import('vue');
  const { useSettingsStore } = await import('./stores/settings');
  return {
    default: defineComponent(() => {
      const settings = useSettingsStore();
      return () => h('p', `key: ${settings.foundryKey}`);
    }),
  };
}

/** Runs `main.ts` as a new page would, on a fake Credential Manager with these entries. */
async function page(entries: Record<string, string> = {}) {
  vi.resetModules();
  // For each page: a mock outlives `resetModules`, and would keep the last page's store.
  vi.doMock('./App.vue', stubApp);
  const { fakeKeyBridge } = await import('./testing/keyBridge');
  const { resetKeysForTests } = await import('./storage/secrets');
  const bridge = fakeKeyBridge(entries);
  resetKeysForTests(bridge);
  return { bridge, run: () => import('./main') };
}

describe('main.ts', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    delete document.documentElement.dataset.theme;
    document.body.innerHTML = '<div id="app"></div>';
    ipc.invokeCommand
      .mockReset()
      .mockImplementation((command) =>
        command === 'set_window_theme'
          ? Promise.resolve(null)
          : Promise.reject(new Error('no Rust')),
      );
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    delete document.documentElement.dataset.theme;
    vi.doUnmock('./App.vue');
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('in the desktop app', () => {
    beforeEach(() => {
      vi.stubGlobal('__DESKTOP__', true);
    });

    it('creates the app once the saved keys are read', async () => {
      const { bridge, run } = await page({ foundry: 'test-key-f' });
      const release = bridge.hold();
      await run();
      await settle();
      expect(shown()).toBe('');

      release();
      await vi.waitFor(() => expect(shown()).toBe('key: test-key-f'));
      await settle();
      expect(bridge.calls).toEqual(['load']);
      expect(bridge.entries.get('foundry')).toBe('test-key-f');
    });

    it('applies the saved theme before the keys are read, without creating the settings store', async () => {
      saveDark();
      const { bridge, run } = await page({ foundry: 'test-key-f' });
      const release = bridge.hold();
      await run();
      expect(theme()).toBe('dark');
      expect(ipc.invokeCommand.mock.calls).toEqual([['set_window_theme', { theme: 'dark' }]]);
      expect(shown()).toBe('');

      release();
      // A store created before this would have no key.
      await vi.waitFor(() => expect(shown()).toBe('key: test-key-f'));
      expect(theme()).toBe('dark');
    });

    it('moves an old key only after the app is there', async () => {
      localStorage.setItem(COPY, JSON.stringify('test-key-old'));
      const { bridge, run } = await page();
      let atFirstSave: string | null | undefined;
      const save = bridge.save;
      bridge.save = (...args) => {
        atFirstSave ??= shown();
        return save(...args);
      };
      await run();
      await vi.waitFor(() => expect(localStorage.getItem(COPY)).toBeNull());
      expect(atFirstSave).toBe('key: test-key-old');
      expect(bridge.calls).toEqual(['load', 'save foundry test-key-old ticked']);
      expect(bridge.entries.get('foundry')).toBe('test-key-old');
    });

    it('starts without the keys if they can’t be read, and leaves them alone', async () => {
      const { bridge, run } = await page({ foundry: 'test-key-f' });
      bridge.loads = () => Promise.reject(new Error('no answer'));
      await run();
      await vi.waitFor(() => expect(shown()).toBe('key: '));
      await settle();
      expect(bridge.calls).toEqual(['load']);
      expect(bridge.entries.get('foundry')).toBe('test-key-f');
    });
  });

  it('starts at once in the HTML file, with the keys in web storage', async () => {
    localStorage.setItem(COPY, JSON.stringify('test-key-web'));
    const { bridge, run } = await page();
    await run();
    expect(shown()).toBe('key: test-key-web');
    expect(bridge.calls).toEqual([]);
  });

  it('applies the saved theme in the HTML file', async () => {
    saveDark();
    const { run } = await page();
    await run();
    expect(theme()).toBe('dark');
    expect(ipc.invokeCommand).not.toHaveBeenCalled();
  });
});
