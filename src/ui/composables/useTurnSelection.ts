// Ticking turns on Output, to delete them (DECISIONS.md D77). Never saved: the ticks go with the mode.
import { computed, ref, shallowRef, watch } from 'vue';
import type { TranscriptDoc } from '../../domain/transcript';

const NONE: ReadonlySet<string> = new Set();

export function useTurnSelection(doc: () => TranscriptDoc | null) {
  const selecting = ref(false);
  const ticked = shallowRef(NONE);
  /** The turn ticked or unticked last: where a range starts. */
  let lastId: string | null = null;

  const turns = computed(() => doc()?.turns ?? []);
  /** The turns ticked. One that is no longer in the transcript (**Reload** replaced it) doesn't count. */
  const selected = computed<ReadonlySet<string>>(() =>
    ticked.value.size === 0
      ? NONE
      : new Set(turns.value.map((turn) => turn.id).filter((id) => ticked.value.has(id))),
  );
  const allSelected = computed(
    () => selected.value.size > 0 && selected.value.size === turns.value.length,
  );

  function reset(on: boolean): void {
    selecting.value = on;
    ticked.value = NONE;
    lastId = null;
  }

  /** Ticks or unticks a turn; with `range`, also every turn between it and the last one, in either direction. */
  function toggle(turnId: string, on: boolean, range: boolean): void {
    const ids = turns.value.map((turn) => turn.id);
    const to = ids.indexOf(turnId);
    if (to < 0) return;
    const last = range && lastId !== null ? ids.indexOf(lastId) : -1;
    const from = last < 0 ? to : last;
    const next = new Set(selected.value);
    for (const id of ids.slice(Math.min(from, to), Math.max(from, to) + 1)) {
      if (on) next.add(id);
      else next.delete(id);
    }
    ticked.value = next;
    lastId = turnId;
  }

  /** Ticks these turns too. The next range still starts at the last turn clicked. */
  function add(turnIds: readonly string[]): void {
    ticked.value = new Set([...selected.value, ...turnIds]);
  }

  // Another transcript has other turns, some with the same ids.
  watch(
    () => doc()?.id,
    () => reset(false),
    { flush: 'sync' },
  );

  return {
    selecting,
    selected,
    allSelected,
    start: () => reset(true),
    stop: () => reset(false),
    toggle,
    add,
  };
}
