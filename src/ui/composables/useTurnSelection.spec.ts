import { afterEach, describe, expect, it } from 'vitest';
import { effectScope, shallowRef, type EffectScope } from 'vue';
import type { TranscriptDoc } from '../../domain/transcript';
import { makeDoc } from '../../testing/transcriptDoc';
import { useTurnSelection } from './useTurnSelection';

describe('useTurnSelection', () => {
  let scope: EffectScope | null = null;
  afterEach(() => scope?.stop());

  function setup() {
    const doc = shallowRef<TranscriptDoc | null>(makeDoc()); // t1 to t5
    scope = effectScope();
    const selection = scope.run(() => useTurnSelection(() => doc.value))!;
    selection.start();
    return { doc, selection, ids: () => [...selection.selected.value] };
  }

  it('ticks and unticks one turn', () => {
    const { selection, ids } = setup();
    selection.toggle('t2', true, false);
    selection.toggle('t4', true, false);
    expect(ids()).toEqual(['t2', 't4']);
    selection.toggle('t2', false, false);
    expect(ids()).toEqual(['t4']);
  });

  it('ticks a range from the last turn clicked, forwards and backwards', () => {
    const { selection, ids } = setup();
    selection.toggle('t2', true, false);
    selection.toggle('t4', true, true);
    expect(ids()).toEqual(['t2', 't3', 't4']);
    // The next range starts where the last one ended.
    selection.toggle('t1', true, true);
    expect(ids()).toEqual(['t1', 't2', 't3', 't4']);
  });

  it('unticks a range, as the turn clicked', () => {
    const { selection, ids } = setup();
    selection.toggle('t1', true, false);
    selection.toggle('t5', true, true);
    expect(selection.allSelected.value).toBe(true);
    selection.toggle('t3', false, true);
    expect(ids()).toEqual(['t1', 't2']);
    expect(selection.allSelected.value).toBe(false);
  });

  it('ticks one turn when there is no last one, or it has gone', () => {
    const { doc, selection, ids } = setup();
    selection.toggle('t3', true, true);
    expect(ids()).toEqual(['t3']);
    doc.value = { ...doc.value!, turns: doc.value!.turns.filter((t) => t.id !== 't3') };
    selection.toggle('t5', true, true);
    expect(ids()).toEqual(['t5']);
  });

  it('adds turns to those ticked, and a range still starts at the last turn clicked', () => {
    const { selection, ids } = setup();
    selection.toggle('t2', true, false);
    selection.add(['t2', 't5', 't99']);
    expect(ids()).toEqual(['t2', 't5']);
    selection.toggle('t3', true, true);
    expect(ids()).toEqual(['t2', 't3', 't5']);
  });

  it('drops turns that are no longer in the transcript, and ignores unknown ones', () => {
    const { doc, selection, ids } = setup();
    selection.toggle('t2', true, false);
    selection.toggle('t3', true, false);
    selection.toggle('t99', true, true);
    doc.value = { ...doc.value!, turns: doc.value!.turns.filter((t) => t.id !== 't2') };
    expect(ids()).toEqual(['t3']);
    expect(selection.selecting.value).toBe(true);
  });

  it('is off, with nothing ticked, after stop and with another transcript', () => {
    const { doc, selection, ids } = setup();
    for (const end of [
      () => selection.stop(),
      () => (doc.value = makeDoc({ id: 'another' })),
      () => (doc.value = null),
    ]) {
      selection.start();
      selection.toggle('t2', true, false);
      end();
      expect(selection.selecting.value).toBe(false);
      expect(ids()).toEqual([]);
    }
  });
});
