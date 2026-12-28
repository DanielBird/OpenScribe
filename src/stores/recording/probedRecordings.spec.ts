import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, type EffectScope } from 'vue';
import { useRecordingStore } from '../recording';
import { createProbedRecordings, newRecording } from './probedRecordings';

interface Probe {
  file: File;
  signal: AbortSignal;
  resolve: (durationSec: number | null) => void;
  reject: (cause: Error) => void;
}

const mocks = vi.hoisted(() => ({
  probeDuration:
    vi.fn<(file: File, timeoutMs?: number, signal?: AbortSignal) => Promise<number | null>>(),
}));
vi.mock('../../media/probeDuration', () => ({ probeDuration: mocks.probeDuration }));

const entry = (name: string) =>
  newRecording(new File(['RIFF'], `${name}.wav`, { type: 'audio/wav' }));

describe('createProbedRecordings', () => {
  let probes: Probe[] = [];
  let scope: EffectScope;

  const makeList = () => scope.run(createProbedRecordings)!;
  /** The names of the files whose length was asked for, in order. */
  const probed = () => probes.map((probe) => probe.file.name);
  const finish = async (index: number, durationSec: number | null) => {
    probes[index]!.resolve(durationSec);
    await flushPromises();
  };

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    setActivePinia(createPinia());
    scope = effectScope();
    probes = [];
    mocks.probeDuration.mockReset().mockImplementation(
      (file, _timeoutMs, signal) =>
        new Promise((resolve, reject) => {
          probes.push({ file, signal: signal!, resolve, reject });
        }),
    );
  });

  afterEach(() => scope.stop());

  it('reads one length at a time, in order, and checks each file when its length is known', async () => {
    const list = makeList();
    const [a, b] = [entry('a'), entry('b')];
    list.set([a, b]);
    expect(probed()).toEqual(['a.wav']);
    expect(list.recordings.value.map((r) => r.probing)).toEqual([true, true]);
    expect(list.checks.value.size).toBe(0);

    await finish(0, 60);
    expect(probed()).toEqual(['a.wav', 'b.wav']);
    expect(list.recordings.value).toEqual([{ ...a, durationSec: 60, probing: false }, b]);
    expect([...list.checks.value.keys()]).toEqual([a.id]);

    await finish(1, 11 * 3600); // past ElevenLabs' 10 hours
    expect(list.checks.value.get(a.id)?.ok).toBe(true);
    expect(list.checks.value.get(b.id)?.ok).toBe(false);
    expect(probes).toHaveLength(2);
  });

  it('goes on with the running probe when the order changes', async () => {
    const list = makeList();
    const [a, b] = [entry('a'), entry('b')];
    list.set([a, b]);
    list.set([b, a]);
    expect(probed()).toEqual(['a.wav']);
    expect(probes[0]?.signal.aborted).toBe(false);
    await finish(0, 60);
    expect(list.recordings.value.map((r) => r.durationSec)).toEqual([null, 60]);
    expect(probed()).toEqual(['a.wav', 'b.wav']);
  });

  it('stops the probe of a removed file, ignores its result, and starts the next', async () => {
    const list = makeList();
    const [a, b] = [entry('a'), entry('b')];
    list.set([a, b]);
    list.set([b]);
    expect(probes[0]?.signal.aborted).toBe(true);
    expect(probed()).toEqual(['a.wav', 'b.wav']);
    await finish(0, 99);
    expect(list.recordings.value).toEqual([b]);
    await finish(1, 5);
    expect(list.recordings.value[0]?.durationSec).toBe(5);
  });

  it('never reads a file that is removed while it waits', async () => {
    const list = makeList();
    const [a, b, c] = [entry('a'), entry('b'), entry('c')];
    list.set([a, b, c]);
    list.set([a, c]);
    await finish(0, 60);
    expect(probed()).toEqual(['a.wav', 'c.wav']);
  });

  it('goes on after a probe that fails or throws, with the length unknown', async () => {
    const list = makeList();
    const [a, b, c] = [entry('a'), entry('b'), entry('c')];
    list.set([a, b, c]);
    mocks.probeDuration.mockImplementationOnce(() => {
      throw new Error('no audio');
    });
    probes[0]!.reject(new Error('broken'));
    await flushPromises();
    expect(probed()).toEqual(['a.wav', 'c.wav']);
    await finish(1, 5);
    expect(list.recordings.value.map((r) => [r.durationSec, r.probing])).toEqual([
      [null, false],
      [null, false],
      [5, false],
    ]);
    expect(list.checks.value.get(a.id)).toMatchObject({ ok: true, warnings: [expect.any(String)] });
  });

  it('keeps a length it knows, also for an entry handed back without it', async () => {
    const list = makeList();
    const [a, b] = [entry('a'), entry('b')];
    list.set([a]);
    await finish(0, 60);
    list.set([b, a]); // `a` as it was before its length was read
    expect(probed()).toEqual(['a.wav', 'b.wav']);
    expect(list.recordings.value.map((r) => r.durationSec)).toEqual([null, 60]);
  });

  it('reads the same file once when it is in the list twice, and can lose one of them', async () => {
    const list = makeList();
    const first = entry('a');
    const second = newRecording(first.file);
    expect(second.id).not.toBe(first.id);
    list.set([first, second]);
    list.set([second]);
    expect(probes[0]?.signal.aborted).toBe(false);
    list.set([first, second]);
    await finish(0, 60);
    expect(probes).toHaveLength(1);
    expect(list.recordings.value.map((r) => r.durationSec)).toEqual([60, 60]);
  });

  it('stops when its scope ends', async () => {
    const list = makeList();
    list.set([entry('a'), entry('b')]);
    scope.stop();
    expect(probes[0]?.signal.aborted).toBe(true);
    await finish(0, 60);
    expect(probes).toHaveLength(1);
  });

  it('leaves the store alone when it is a draft of the store’s recordings, until they are handed back', async () => {
    const recording = useRecordingStore();
    const [a, b] = [entry('a'), entry('b')];
    recording.setRecordings([a, b], 'Anna');
    const before = recording.recordings;

    const draft = makeList();
    draft.set(before);
    await finish(1, 60); // the draft's own probe of `a`
    draft.set([...draft.recordings.value].reverse());
    expect(draft.recordings.value.map((r) => r.durationSec)).toEqual([null, 60]);
    expect(recording.recordings).toBe(before);
    expect(before).toEqual([a, b]);
    expect(a).toMatchObject({ durationSec: null, probing: true });

    recording.setRecordings(draft.recordings.value, 'Anna');
    expect(recording.recordings.map((r) => [r.id, r.durationSec])).toEqual([
      [b.id, null],
      [a.id, 60],
    ]);
  });
});
