import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { computed, effectScope, ref } from 'vue';
import { useSessionWorkStore } from './sessionWork';

beforeEach(() => setActivePinia(createPinia()));

describe('sessionWork', () => {
  it('says no while nobody who could work on a session is there', () => {
    const work = useSessionWorkStore();
    expect(work.isInPipeline('s1')).toBe(false);
    expect(work.needsUser('s1')).toBe(false);
  });

  it('asks each store about its own work, and follows it', () => {
    const work = useSessionWorkStore();
    const inPipeline = computed(() => work.isInPipeline('s1'));
    const needsUser = computed(() => work.needsUser('s1'));
    expect([inPipeline.value, needsUser.value]).toEqual([false, false]);

    const job = ref<string | null>(null);
    effectScope().run(() => work.register('pipeline', (id) => job.value === id));
    expect(inPipeline.value).toBe(false);
    job.value = 's1';
    expect([inPipeline.value, needsUser.value]).toEqual([true, false]);
    expect(work.isInPipeline('s2')).toBe(false);

    effectScope().run(() => work.register('editor', (id) => id === 's1'));
    expect(needsUser.value).toBe(true);
    job.value = null;
    expect([inPipeline.value, needsUser.value]).toEqual([false, true]);
  });

  it('stops asking a store that is gone, but not the one that took its place', () => {
    const work = useSessionWorkStore();
    const first = effectScope();
    first.run(() => work.register('editor', () => true));
    const second = effectScope();
    second.run(() => work.register('editor', (id) => id === 's2'));
    first.stop();
    expect(work.needsUser('s2')).toBe(true);
    second.stop();
    expect(work.needsUser('s2')).toBe(false);
  });
});
