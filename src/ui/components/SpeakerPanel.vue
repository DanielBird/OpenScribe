<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, useTemplateRef, watch } from 'vue';
import { canMatchSpeakers } from '../../domain/speakerMatching';
import { defaultNameOf, sharedNames } from '../../domain/speakers';
import type { Speaker } from '../../domain/transcript';
import { usePlaybackStore } from '../../stores/playback';
import { useTranscriptStore } from '../../stores/transcript';
import IconMerge from '../icons/IconMerge.vue';
import IconUndo from '../icons/IconUndo.vue';
import { colorOfSpeaker } from '../speakerColor';

// Speaker names (DECISIONS.md D8). Each rename applies on every keystroke, so the turns update as
// the user types. A field showing the default name is left empty, with the default as placeholder.
// A speaker's circle goes to their first turn (D71).
// Speakers with the same name can be merged, with an icon beside the last of them, and that undone (D72).
// In a session of several recordings the user can say who is who (D92): `match` asks Output for the dialog.
const emit = defineEmits<{ match: [] }>();
const transcript = useTranscriptStore();
const playback = usePlaybackStore();
const id = useId();

const speakers = computed(() => transcript.doc?.speakers ?? []);

// Collapsed when the user has already named a speaker, unless there are some to merge. Read once, so renaming doesn't
// close it.
const startOpen =
  speakers.value.every((s, i) => s.label === defaultNameOf(s, i)) ||
  sharedNames(speakers.value).length > 0;
// A rename replaces the doc but keeps its turns array, so the counts aren't recomputed per keystroke.
const turns = computed(() => transcript.doc?.turns ?? []);
const turnCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const turn of turns.value) counts.set(turn.speakerId, (counts.get(turn.speakerId) ?? 0) + 1);
  return counts;
});

// While a field has focus it shows exactly what was typed: the store trims, and an empty name
// becomes the default, which must not jump into the field mid-edit.
const editingId = ref<string | null>(null);
const draft = ref('');

function shownName(speaker: Speaker, index: number): string {
  return speaker.label === defaultNameOf(speaker, index) ? '' : speaker.label;
}

function onFocus(speaker: Speaker, index: number): void {
  editingId.value = speaker.id;
  draft.value = shownName(speaker, index);
}

function onInput(speaker: Speaker, event: Event): void {
  draft.value = (event.target as HTMLInputElement).value;
  transcript.renameSpeaker(speaker.id, draft.value);
}

function onBlur(): void {
  editingId.value = null;
}

/** Shows the speaker's first turn, in the version on screen. Following playback would scroll away from it. */
function goToFirstTurn(speaker: Speaker): void {
  const first = turns.value.find((turn) => turn.speakerId === speaker.id);
  if (!first) return;
  playback.pauseFollowing();
  transcript.showTurn(first.id, transcript.view === 'en');
}

// --- Merging --------------------------------------------------------------------------------------

/** The speakers of each shared name, by the id of the last of them: the row with the icon. */
const merges = computed(
  () => new Map(sharedNames(speakers.value).map((group) => [group.at(-1)!.id, group])),
);
/** The speakers who got others' turns in a merge that can be undone. Matching has a button of its own. */
const mergedInto = computed(
  () => new Set(transcript.mergeUndo?.by === 'name' ? transcript.mergeUndo.into.values() : []),
);
const canUndo = (speaker: Speaker) =>
  mergedInto.value.has(speaker.id) && !merges.value.has(speaker.id);

/** For screen readers: the icon may be in another row than the name being typed. */
const status = ref('');
const namesText = computed(() =>
  [...merges.value.values()].map(
    (group) => `${group.length} speakers are named ${group[0]!.label}`,
  ),
);
watch(namesText, (now, before) => {
  status.value = now.filter((text) => !before.includes(text)).join('. ');
});

const rows = useTemplateRef<HTMLUListElement>('rows');

/** The icon clicked is gone: goes to the name of the speaker it was about, and says what happened. */
async function afterMerge(speakerId: string, message: string): Promise<void> {
  await nextTick();
  const index = speakers.value.findIndex((s) => s.id === speakerId);
  rows.value?.children[index]?.querySelector('input')?.focus();
  status.value = message;
}

function merge(group: Speaker[]): void {
  const kept = group[0]!.id;
  transcript.mergeSpeakers(kept);
  void afterMerge(kept, 'Merged');
}

function undoMerge(speaker: Speaker): void {
  transcript.undoMergeSpeakers();
  void afterMerge(speaker.id, 'Merge undone');
}

// --- Matching across recordings -------------------------------------------------------------------

const canMatch = computed(() => transcript.doc !== null && canMatchSpeakers(transcript.doc));
const canUndoMatching = computed(() => transcript.mergeUndo?.by === 'match');
const undoButton = useTemplateRef<HTMLButtonElement>('undoButton');

/** Output has matched speakers. The button that opened the dialog may be gone, so this goes to the one that undoes it. */
async function afterMatching(): Promise<void> {
  await nextTick();
  undoButton.value?.focus();
  status.value = 'Matched';
}
defineExpose({ afterMatching });

function undoMatching(): void {
  const [first] = transcript.mergeUndo?.into.values() ?? [];
  transcript.undoMergeSpeakers();
  if (first !== undefined) void afterMerge(first, 'Matching undone');
}

onBeforeUnmount(() => transcript.forgetMerge());

const turnsText = (n: number) => `${n} ${n === 1 ? 'turn' : 'turns'}`;
</script>

<template>
  <details class="speaker-panel" :open="startOpen">
    <summary>Speakers</summary>
    <ul ref="rows" class="rows">
      <li v-for="(speaker, i) in speakers" :key="speaker.id" class="row">
        <button
          v-if="turnCounts.has(speaker.id)"
          type="button"
          class="swatch is-button"
          :style="{ '--swatch-color': colorOfSpeaker(speaker, i) }"
          :aria-label="`Go to first turn of ${speaker.label}`"
          @click="goToFirstTurn(speaker)"
        >
          <span class="icon-tip" aria-hidden="true">First turn</span>
        </button>
        <span
          v-else
          class="swatch"
          :style="{ '--swatch-color': colorOfSpeaker(speaker, i) }"
          aria-hidden="true"
        />
        <label :for="`${id}-${i}`" class="visually-hidden">
          Name for {{ defaultNameOf(speaker, i) }}
        </label>
        <input
          :id="`${id}-${i}`"
          class="control"
          type="text"
          autocomplete="off"
          spellcheck="false"
          :placeholder="defaultNameOf(speaker, i)"
          :value="editingId === speaker.id ? draft : shownName(speaker, i)"
          @focus="onFocus(speaker, i)"
          @input="onInput(speaker, $event)"
          @blur="onBlur"
        />
        <span class="count">{{ turnsText(turnCounts.get(speaker.id) ?? 0) }}</span>
        <button
          v-if="merges.has(speaker.id)"
          type="button"
          class="merge"
          :aria-label="`Merge ${merges.get(speaker.id)!.length} speakers named ${merges.get(speaker.id)![0]!.label}`"
          @click="merge(merges.get(speaker.id)!)"
        >
          <IconMerge />
          <span class="icon-tip" aria-hidden="true">Merge</span>
        </button>
        <button
          v-else-if="canUndo(speaker)"
          type="button"
          class="merge"
          :aria-label="`Undo merging ${speaker.label}`"
          @click="undoMerge(speaker)"
        >
          <IconUndo />
          <span class="icon-tip" aria-hidden="true">Undo merge</span>
        </button>
      </li>
    </ul>
    <div v-if="canMatch || canUndoMatching" class="matching">
      <button v-if="canMatch" type="button" class="link-button" @click="emit('match')">
        Match speakers…
      </button>
      <button
        v-if="canUndoMatching"
        ref="undoButton"
        type="button"
        class="link-button"
        @click="undoMatching"
      >
        Undo matching
      </button>
    </div>
    <span class="visually-hidden" role="status" aria-live="polite">{{ status }}</span>
  </details>
</template>

<style scoped>
/* A quiet label with Setup's chevron: down when closed, up when open. */
summary {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
  cursor: pointer;
}

summary:hover {
  color: var(--color-accent);
}

summary::after {
  flex: none;
  width: 0.4rem;
  height: 0.4rem;
  border-right: 1.5px solid;
  border-bottom: 1.5px solid;
  content: '';
  transform: translateY(-25%) rotate(45deg);
  transition: transform 0.2s ease-out;
}

.speaker-panel[open] summary::after {
  transform: translateY(25%) rotate(-135deg);
}

/* A legend: the speakers side by side, each name typed straight into its field. */
.rows {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-6);
  margin: var(--space-2) 0 0;
  padding: 0 var(--space-4) 0 0; /* with the page's margin, room for the icon of a row that ends there */
  list-style: none;
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.swatch {
  flex: none;
  width: 0.875rem;
  height: 0.875rem;
  border-radius: 50%;
  background: var(--swatch-color);
}

.swatch.is-button {
  position: relative;
  padding: 0;
  border: 0;
  cursor: pointer;
}

/* Easier to hit than it looks: 24px, inside the row's gaps. */
.swatch.is-button::before {
  position: absolute;
  inset: calc((0.875rem - 24px) / 2);
  border-radius: 50%;
  content: '';
}

/* From the circle's left edge: centred, the first speaker's would be cut off by the window's. */
.swatch .icon-tip {
  bottom: calc(100% + var(--space-2));
  left: 0;
  transform: none;
}

.swatch.is-button:hover {
  box-shadow:
    0 0 0 2px var(--color-bg),
    0 0 0 4px var(--swatch-color);
}

/* Filled like Glossary's chips; the page's colour while typing. */
.control {
  width: min(100%, 11rem);
  border-color: var(--color-border);
  background: var(--color-surface);
  transition:
    border-color 0.15s,
    background-color 0.15s;
}

.control:hover {
  border-color: var(--color-border-strong);
}

.control:focus {
  background: var(--color-bg);
}

.count {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

/* Merge, or its undo. It takes no room in the row but hangs in the gap to the next (24px + the row's gap), so the field
   being typed in stays where it is when the icon appears. 5px to the left, clear of the next circle's target. */
.merge {
  position: relative;
  flex: none;
  width: 24px;
  height: 24px;
  margin-inline: -5px calc(5px - 24px - var(--space-2));
  padding: 3px;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--color-accent);
  cursor: pointer;
}

.merge:hover {
  background: var(--color-surface);
}

.merge svg {
  display: block;
  width: 100%;
  height: 100%;
}

.matching {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  margin-top: var(--space-3);
  font-size: var(--font-size-sm);
}

@media (prefers-reduced-motion: reduce) {
  summary::after,
  .control {
    transition: none;
  }
}
</style>
