import 'fake-indexeddb/auto';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocalLlmBridgeForTests } from '../providers';
import { SpeechPackError } from '../providers/transcription/local/bridge';
import {
  fakeLlmBridge,
  TEST_LLM_PACK,
  TEST_TIMINGS,
  type FakeLlmBridge,
} from '../testing/localLlmBridge';
import { gemmaWaitOf, gemmaWaitText, useLocalModelStore } from './localModel';
import { useSavedDataStore } from './savedData';

describe('the Gemma store (Phase 40)', () => {
  let bridge: FakeLlmBridge;

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('__DESKTOP__', true);
    setActivePinia(createPinia());
    bridge = fakeLlmBridge();
    bridge.next = { state: 'missing', pack: TEST_LLM_PACK };
    setLocalLlmBridgeForTests(bridge);
  });

  afterEach(() => {
    setLocalLlmBridgeForTests(null);
    vi.unstubAllGlobals();
  });

  it('does nothing in the web build', async () => {
    vi.stubGlobal('__DESKTOP__', false);
    const store = useLocalModelStore();
    await store.refresh();
    expect(await store.download()).toBe('refused');
    expect(await store.remove()).toBe('refused');
    expect(bridge.calls).toEqual([]);
    expect(store.ready).toBe(false);
    expect(store.credits()).toEqual([]);
  });

  it('is ready only once Rust says so', async () => {
    const store = useLocalModelStore();
    expect(store.checked).toBe(false);
    await store.refresh();
    expect(store.checked).toBe(true);
    expect(store.ready).toBe(false);
    expect(store.size).toBe('14.4 GB');
    bridge.next = { state: 'unusable', pack: TEST_LLM_PACK, reason: 'damaged' };
    await store.refresh();
    expect(store.ready).toBe(false);
    bridge.next = { state: 'ready', pack: TEST_LLM_PACK };
    await store.refresh();
    expect(store.ready).toBe(true);
  });

  it('is checked, and not ready, when the status is unreadable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    bridge.status = () => Promise.reject(new Error('no answer'));
    const store = useLocalModelStore();
    await store.refresh();
    expect(store.checked).toBe(true);
    expect(store.ready).toBe(false);
    warn.mockRestore();
  });

  it('downloads with progress, then reads the new status', async () => {
    const store = useLocalModelStore();
    await store.refresh();
    const done = store.download();
    expect(store.busy).toBe('downloading');
    expect(store.progress).toEqual({
      received: 0,
      total: TEST_LLM_PACK.downloadBytes,
      checked: null,
    });
    bridge.progress(3_000_000_000);
    expect(store.progress?.received).toBe(3_000_000_000);
    expect(store.progress?.checked).toBeNull();
    const total = TEST_LLM_PACK.downloadBytes;
    bridge.progress(total, total, 5_000_000_000);
    expect(store.progress).toEqual({ received: total, total, checked: 5_000_000_000 });
    bridge.next = { state: 'ready', pack: TEST_LLM_PACK };
    bridge.finish();
    await expect(done).resolves.toBe('installed');
    expect(store.busy).toBeNull();
    expect(store.ready).toBe(true);
  });

  it('cancels quietly, and refuses a second download while one runs', async () => {
    const store = useLocalModelStore();
    await store.refresh();
    const done = store.download();
    expect(await store.download()).toBe('refused');
    store.cancel();
    await expect(done).resolves.toBe('cancelled');
    expect(store.error).toBeNull();
  });

  it('words a failure for Gemma, with the detail kept', async () => {
    const store = useLocalModelStore();
    await store.refresh();
    const done = store.download();
    bridge.finish(new SpeechPackError('disk', 'bytes needed'));
    await expect(done).resolves.toBe('failed');
    expect(store.error?.userMessage).toBe('Not enough disk space: Gemma needs 14.4 GB.');
    expect(store.error?.opts.detail).toBe('disk: bytes needed');
  });

  it('removes Gemma, and says to wait while a request runs', async () => {
    bridge.next = { state: 'ready', pack: TEST_LLM_PACK };
    const store = useLocalModelStore();
    await store.refresh();
    bridge.next = { state: 'missing', pack: TEST_LLM_PACK };
    await expect(store.remove()).resolves.toBe('removed');
    expect(store.ready).toBe(false);

    bridge.removeFails = new SpeechPackError('in-use', 'a request runs');
    await expect(store.remove()).resolves.toBe('failed');
    expect(store.error?.userMessage).toBe('Wait for Gemma to finish, then try again.');
    bridge.removeFails = new SpeechPackError('other-window', 'held');
    await store.remove();
    expect(store.error?.userMessage).toBe(
      'Another DeScribe window is using Gemma. Close it, then try again.',
    );
    bridge.removeFails = new SpeechPackError('write', 'access denied');
    await store.remove();
    expect(store.error?.userMessage).toContain("couldn't remove Gemma");
  });

  it('reads the last request’s tokens and timings on refresh', async () => {
    const store = useLocalModelStore();
    await store.refresh();
    expect(store.lastRun).toBeNull();
    const run = {
      usage: { promptTokens: 3_202, cachedTokens: 3_174, outputTokens: 40 },
      timings: TEST_TIMINGS,
    };
    bridge.setLastRun(run);
    await store.refresh();
    expect(store.lastRun).toEqual(run);
  });

  it('credits Google’s model from the pack', () => {
    const [credit] = useLocalModelStore().credits();
    expect(credit?.licence.name).toBe('Apache 2.0');
    expect(credit?.copyright).toBe('© Google LLC');
    expect(credit?.card).toMatch(/^https:\/\/huggingface\.co\/google\//);
  });

  it('is left alone by Clear saved data', async () => {
    await useLocalModelStore().refresh();
    await useSavedDataStore().clearSavedData();
    await flushPromises();
    expect(bridge.calls).not.toContain('remove');
  });

  it('says what a request waits for, and nothing while it works', () => {
    expect(gemmaWaitOf({ state: 'loading' })).toBe('loading');
    expect(gemmaWaitOf({ state: 'waiting' })).toBe('waiting');
    expect(gemmaWaitOf({ state: 'reading', done: 1, total: 2 })).toBeNull();
    expect(gemmaWaitOf({ state: 'writing' })).toBeNull();
    expect(gemmaWaitText('loading')).toBe('Loading Gemma…');
    expect(gemmaWaitText('waiting')).toBe('Waiting for Gemma…');
    expect(gemmaWaitText(null)).toBe('');
    vi.stubGlobal('__DESKTOP__', false);
    expect(gemmaWaitText('loading')).toBe('');
  });
});
