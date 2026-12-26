import { mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h } from 'vue';
import { COPIED_MS, COPY_MESSAGES, useCopies, useCopy } from './useCopy';

describe('useCopy', () => {
  const writeText = vi.fn(async (_text: string) => undefined);
  let wrapper: VueWrapper | null = null;

  beforeEach(() => {
    vi.useFakeTimers();
    writeText.mockReset();
    writeText.mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** Runs a composable in a component, so it can clean up when that goes. */
  function run<T>(composable: () => T): T {
    let result: T | undefined;
    wrapper = mount(
      defineComponent({
        setup() {
          result = composable();
          return () => h('div');
        },
      }),
    );
    return result as T;
  }

  const refuse = () => writeText.mockRejectedValueOnce(new DOMException('denied'));

  it('shows one item of a list as copied, for its full time after the last copy', async () => {
    const { copied, status, copy } = run(useCopies);
    expect(await copy('a', 'A')).toBe(true);
    expect(copied.value).toBe('a');
    expect(status.value).toBe(COPY_MESSAGES.copied);

    vi.advanceTimersByTime(COPIED_MS - 100);
    await copy('b', 'B');
    expect(copied.value).toBe('b');
    vi.advanceTimersByTime(COPIED_MS - 100);
    expect(copied.value).toBe('b');
    vi.advanceTimersByTime(100);
    expect(copied.value).toBeNull();
  });

  it('keeps the one text the clipboard refused, until a copy works', async () => {
    const { copied, fallback, status, copy } = run(useCopies);
    refuse();
    await copy('a', 'A');
    refuse();
    expect(await copy('b', 'B')).toBe(false);
    expect(fallback.value).toEqual({ key: 'b', text: 'B' });
    expect(copied.value).toBeNull();
    expect(status.value).toBe(COPY_MESSAGES.fallback);

    await copy('a', 'A');
    expect(fallback.value).toBeNull();
  });

  it('is the same without keys for one thing to copy', async () => {
    const { copied, fallback, copy } = run(useCopy);
    refuse();
    expect(await copy('A')).toBe(false);
    expect(copied.value).toBe(false);
    expect(fallback.value).toBe('A');
    await copy('A');
    expect(copied.value).toBe(true);
    expect(fallback.value).toBeNull();
  });

  it('leaves no timer running once its component is gone', async () => {
    const { copy } = run(useCopies);
    await copy('a', 'A');
    expect(vi.getTimerCount()).toBe(1);
    wrapper!.unmount();
    wrapper = null;
    expect(vi.getTimerCount()).toBe(0);
  });
});
