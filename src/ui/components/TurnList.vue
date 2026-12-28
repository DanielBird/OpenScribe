<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import { fileIndexAt, withFileBreaks, type TranscriptRow } from '../../domain/sessionSource';
import type { SourceFile, Speaker, Turn } from '../../domain/transcript';
import { colorOfSpeaker } from '../speakerColor';
import TurnItem, { type SpeakerChoice } from './TurnItem.vue';

// The transcript, one item per speaker turn. A 3-hour recording has about 2000 turns: v-memo
// re-renders only the turns whose label or text changed (e.g. one speaker's turns on rename).
// `files`, for a session of several recordings (D92), puts a line with the file's name above the first turn of each. It is
// a list item, but not a turn: it has no `data-turn-id`, and nothing plays, ticks or edits it.
// `playableFiles` has the places of the recordings that can be played; a single one is 0.
// `texts` (turn id → text) shows a translation instead of the original; speakers and times stay.
// `activeId` is the turn being played; with `follow`, the list scrolls to it when it changes.
// `editable` turns each text into a box (D19); `edit` passes on what was typed, for the store.
// `reassignable` makes each speaker name a drop-down of the transcript's speakers (D69), if there are several;
// `reassign` passes on the one chosen.
// `selecting` puts a checkbox beside each turn (D77), ticked for those in `selectedIds`; `mark` passes on each click.
// `outdated` lists the turns whose shown translation is out of date (D39).
// `revealId` is a turn to show, as a quote's **Open** or a speaker's circle (D71) asks: the list scrolls to it, marks it
// and focuses it, then emits `revealed`.
const props = withDefaults(
  defineProps<{
    turns: readonly Turn[];
    speakers: readonly Speaker[];
    files?: readonly SourceFile[];
    playableFiles?: ReadonlySet<number>;
    texts?: Readonly<Record<string, string>>;
    /** The language of the text shown, e.g. 'de' or 'en', for screen readers and hyphenation. */
    lang?: string;
    activeId?: string | null;
    follow?: boolean;
    editable?: boolean;
    reassignable?: boolean;
    selecting?: boolean;
    selectedIds?: ReadonlySet<string>;
    outdated?: ReadonlySet<string>;
    revealId?: string | null;
  }>(),
  {
    files: undefined,
    playableFiles: undefined,
    texts: undefined,
    lang: undefined,
    activeId: null,
    follow: false,
    editable: false,
    reassignable: false,
    selecting: false,
    selectedIds: undefined,
    outdated: undefined,
    revealId: null,
  },
);
const emit = defineEmits<{
  select: [turn: Turn];
  edit: [turnId: string, text: string];
  reassign: [turnId: string, speakerId: string];
  mark: [turnId: string, on: boolean, range: boolean];
  revealed: [];
}>();

const speakerInfo = computed(() => {
  const info = new Map<string, SpeakerChoice>();
  props.speakers.forEach((s, i) =>
    info.set(s.id, { id: s.id, label: s.label, color: colorOfSpeaker(s, i) }),
  );
  return info;
});

// A speaker id that isn't in the list can't happen with docs we build; show the raw id anyway.
const infoFor = (turn: Turn): SpeakerChoice =>
  speakerInfo.value.get(turn.speakerId) ?? {
    id: turn.speakerId,
    label: turn.speakerId,
    color: 'inherit',
  };

const canReassign = computed(() => props.reassignable && props.speakers.length > 1);
const allChoices = computed(() => [...speakerInfo.value.values()]);
/** The turn whose speaker drop-down was opened last: the only one that has the list, so a rename stays quick (D17). */
const choosingId = ref<string | null>(null);
const choicesFor = (turn: Turn) => (turn.id === choosingId.value ? allChoices.value : undefined);

const canPlay = (turn: Turn) =>
  props.playableFiles?.has(fileIndexAt(props.files ?? [], turn.start)) ?? false;

const textFor = (turn: Turn) => props.texts?.[turn.id] ?? turn.text;

const rows = computed(() => withFileBreaks(props.turns, props.files));

/** What a row shows. While nothing in it changes, the row isn't rendered again. */
// @ts-expect-error -- vue-tsc doesn't look at v-memo on a <template>, the only place this is used, so it finds it unused.
function memoOf({ turn, fileBreak }: TranscriptRow): unknown[] {
  if (!turn) return [fileBreak.number, fileBreak.of, fileBreak.file.fileName, fileBreak.empty];
  const { label, color } = infoFor(turn);
  return [
    turn,
    label,
    color,
    textFor(turn),
    canPlay(turn),
    turn.id === props.activeId,
    props.editable,
    canReassign.value,
    choicesFor(turn),
    props.outdated?.has(turn.id) ?? false,
    turn.id === marked.value,
    props.selecting,
    props.selectedIds?.has(turn.id) ?? false,
  ];
}

const list = useTemplateRef<HTMLOListElement>('list');

const reducedMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

// Also when Follow is switched on, so the list catches up with the recording. Not while the user is
// typing in one of the turns, or has a list of speakers open (its option has focus): the highlight still
// moves, but the list stays put.
const busyHere = () => {
  const focused = document.activeElement;
  return (
    (focused instanceof HTMLTextAreaElement || focused instanceof HTMLOptionElement) &&
    list.value?.contains(focused) === true
  );
};

watch(
  () => [props.activeId, props.follow] as const,
  async ([id, follow]) => {
    if (!id || !follow) return;
    await nextTick();
    if (busyHere()) return;
    list.value
      ?.querySelector(`[data-turn-id="${id}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  },
);

/** The turn last revealed, marked until another is. */
const marked = ref<string | null>(null);

watch(
  () => props.revealId,
  async (id) => {
    if (!id) return;
    await nextTick();
    const el = list.value?.querySelector<HTMLElement>(`[data-turn-id="${id}"]`);
    if (el) {
      if (marked.value === id) {
        // The same turn again: its tint has faded, and plays again only if the page is laid out without it.
        marked.value = null;
        await nextTick();
        void el.offsetWidth;
      }
      marked.value = id;
      await nextTick();
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
    // Asked once: a turn that has gone (the transcript changed since) just leaves the list at the top.
    emit('revealed');
  },
  { immediate: true },
);
</script>

<template>
  <ol ref="list" class="turn-list" :lang="lang">
    <!-- One flat loop: in a loop per file, the files would share one v-memo cache. The compiler does use v-memo here. -->
    <!-- eslint-disable-next-line vue/no-useless-template-attributes -->
    <template v-for="row in rows" :key="row.key" v-memo="memoOf(row)">
      <li v-if="row.fileBreak" class="file-break" lang="en">
        <h3 class="file-title">
          File {{ row.fileBreak.number }} of {{ row.fileBreak.of }}
          <span class="file-name">{{ row.fileBreak.file.fileName }}</span>
        </h3>
        <p v-if="row.fileBreak.empty" class="no-turns">No turns</p>
      </li>
      <TurnItem
        v-else
        :turn="row.turn"
        :label="infoFor(row.turn).label"
        :color="infoFor(row.turn).color"
        :text="textFor(row.turn)"
        :playable="canPlay(row.turn)"
        :active="row.turn.id === activeId"
        :editable="editable"
        :reassignable="canReassign"
        :choices="choicesFor(row.turn)"
        :outdated="outdated?.has(row.turn.id) ?? false"
        :revealed="row.turn.id === marked"
        :selecting="selecting"
        :selected="selectedIds?.has(row.turn.id) ?? false"
        @select="emit('select', $event)"
        @edit="(turnId, text) => emit('edit', turnId, text)"
        @choosing="choosingId = $event"
        @reassign="(turnId, speakerId) => emit('reassign', turnId, speakerId)"
        @mark="(turnId, on, range) => emit('mark', turnId, on, range)"
      />
    </template>
  </ol>
</template>

<style scoped>
/* A plain column of turns. Each turn lays out its own fixed-width columns (TurnItem), so renaming a
   speaker re-lays out only that speaker's turns, not all 2000 of a long recording (DECISIONS.md D17). */
.turn-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  margin: 0;
  padding: 0;
  list-style: none;
}

.file-break {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-4);
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-border);
  font-size: var(--font-size-sm);
}

.file-title {
  min-width: 0;
  font-size: inherit;
  font-weight: 600;
  overflow-wrap: anywhere;
}

/* The dot is kept out of the accessible text, as in the details under the title. */
.file-name::before {
  content: '· ' / '';
}

.no-turns {
  color: var(--color-text-muted);
}
</style>
