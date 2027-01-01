import { getActivePinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applySavedTheme, applyTheme } from './theme';

const desktop = vi.hoisted(() => ({ setWindowTheme: vi.fn<(theme: string) => void>() }));
vi.mock('../../desktop/windowTheme', () => desktop);

const KEY = 'describe.v1.prefs';
const root = document.documentElement;
const shown = () => root.getAttribute('data-theme');

describe('the theme', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(undefined);
    desktop.setWindowTheme.mockReset();
  });
  afterEach(() => {
    delete root.dataset.theme;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['system', 'dark', 'system'],
    ['dark', 'system', 'dark'],
    ['light', 'dark', null],
  ] as const)('shows %s in place of %s', (theme, before, expected) => {
    applyTheme(before);
    applyTheme(theme);
    expect(shown()).toBe(expected);
  });

  it.each([
    [{ theme: 'system' }, 'system'],
    [{ theme: 'dark' }, 'dark'],
    [{ theme: 'light' }, null],
    [{ theme: 'blue' }, null],
    [{}, null],
  ])('applies the saved %o without a store, and stores nothing', (prefs, expected) => {
    const stored = JSON.stringify(prefs);
    localStorage.setItem(KEY, stored);
    applySavedTheme();
    expect(shown()).toBe(expected);
    expect(localStorage.getItem(KEY)).toBe(stored);
    expect(getActivePinia()).toBeUndefined();
  });

  it('is light when nothing is saved', () => {
    applySavedTheme();
    expect(shown()).toBeNull();
    expect(localStorage).toHaveLength(0);
  });

  it('is light when storage is blocked', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });
    applySavedTheme();
    expect(shown()).toBeNull();
  });

  it('tells the desktop app’s window each theme, and Light at the start too', () => {
    vi.stubGlobal('__DESKTOP__', true);
    applySavedTheme();
    for (const theme of ['dark', 'system', 'light'] as const) applyTheme(theme);
    expect(desktop.setWindowTheme.mock.calls).toEqual([['light'], ['dark'], ['system'], ['light']]);
  });

  it('tells nothing in the HTML file', () => {
    applySavedTheme();
    for (const theme of ['dark', 'system', 'light'] as const) applyTheme(theme);
    expect(desktop.setWindowTheme).not.toHaveBeenCalled();
  });
});
