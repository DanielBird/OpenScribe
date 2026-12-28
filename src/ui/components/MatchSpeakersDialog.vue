<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, useTemplateRef } from 'vue';
import {
  answersFrom,
  distinctNames,
  matchQuestions,
  speakersByFile,
} from '../../domain/speakerMatching';
import { sampleLines, type SampleLine } from '../../domain/speakerSamples';
import { fileIndexAt } from '../../domain/sessionSource';
import { normalizeLanguage, type TranscriptDoc } from '../../domain/transcript';
import { usePlaybackStore } from '../../stores/playback';
import { useModalDialog } from '../composables/useModalDialog';
import IconPlay from '../icons/IconPlay.vue';
import IconStop from '../icons/IconStop.vue';
import { colorOfSpeaker } from '../speakerColor';

// Who is who in a session made from several recordings (DECISIONS.md D92): each speaker with a few lines, and a menu that
// asks who they are. It is open for as long as it is mounted, and works on the transcript as it was then. Only Done hands
// anything over.
const props = defineProps<{
  doc: TranscriptDoc;
  /** The English texts, if that is the version on screen. */
  english?: Readonly<Record<string, string>>;
}>();
const emit = defineEmits<{
  opened: [];
  done: [matches: ReadonlyMap<string, string>];
  skip: [];
}>();

const id = useId();
const playback = usePlaybackStore();
const dialogEl = useTemplateRef<HTMLDialogElement>('dialog');
const titleEl = useTemplateRef<HTMLElement>('title');

const { onCancelEvent, onClose } = useModalDialog(dialogEl, () => true, {
  // Not on a menu: the dialog can open by itself, while the user is typing something.
  focusOnOpen: () => titleEl.value,
  onCancel: () => emit('skip'),
});
onMounted(() => emit('opened'));

const { doc, english } = props;
const groups = speakersByFile(doc);
const questions = matchQuestions(groups);
const names = distinctNames(doc.speakers);
const language = normalizeLanguage(doc.result.languageCode) || undefined;

/** The recordings that could be played when the dialog opened. One that turns out not to keeps its buttons, and the focus. */
const { playableFiles } = playback;
const canPlay = (line: SampleLine | undefined): line is SampleLine =>
  line !== undefined && playableFiles.has(fileIndexAt(doc.source.files ?? [], line.start));

const sections = groups.map(({ file, speakers }, place) => ({
  file,
  titleId: `${id}-file-${place}`,
  speakers: speakers.map(({ speaker, index }) => {
    const lines = sampleLines(doc.turns, speaker.id, english);
    return {
      id: speaker.id,
      name: names.get(speaker.id) ?? speaker.label,
      color: colorOfSpeaker(speaker, index),
      lines,
      sample: canPlay(lines[0]) ? lines[0] : null,
      lineId: `${id}-line-${index}`,
    };
  }),
}));

// --- Who they are -----------------------------------------------------------------------------------

/** What was clicked. What it comes to is in `answers`. */
const chosen = shallowRef<ReadonlyMap<string, string>>(new Map());
const answers = computed(() => answersFrom(questions, chosen.value));
/** For screen readers: the answers that changed with another one. */
const status = ref('');

function choose(speakerId: string, event: Event): void {
  const before = answers.value.matches;
  const next = new Map(chosen.value);
  const match = (event.target as HTMLSelectElement).value;
  if (match) next.set(speakerId, match);
  else next.delete(speakerId);
  chosen.value = next;

  const after = answers.value.matches;
  status.value = [...questions.keys()]
    .filter((other) => other !== speakerId && before.get(other) !== after.get(other))
    .map((other) => `${names.get(other)}: ${names.get(after.get(other) ?? '') ?? 'Someone new'}`)
    .join('. ');
}

// --- Hearing them -----------------------------------------------------------------------------------

playback.pause(); // the player is behind the dialog
onBeforeUnmount(() => playback.pause());

/** Whose line was played last. */
const heardId = ref<string | null>(null);
const isPlaying = (speakerId: string) => playback.playing && heardId.value === speakerId;

function hear(speakerId: string, { start, end }: SampleLine): void {
  if (isPlaying(speakerId)) {
    playback.pause();
    return;
  }
  heardId.value = speakerId;
  playback.playStretch(start, end);
}
</script>

<template>
  <dialog
    ref="dialog"
    class="match-dialog"
    :aria-labelledby="`${id}-title`"
    @cancel="onCancelEvent"
    @close="onClose"
  >
    <form class="form" @submit.prevent="emit('done', answers.matches)">
      <h2 :id="`${id}-title`" ref="title" class="title" tabindex="-1">Who is who?</h2>

      <div class="files">
        <section
          v-for="section in sections"
          :key="section.titleId"
          :aria-labelledby="section.titleId"
        >
          <h3 :id="section.titleId" class="file-name">{{ section.file.fileName }}</h3>
          <ul class="speakers">
            <li v-for="speaker in section.speakers" :key="speaker.id" class="speaker">
              <div class="who">
                <span class="name" :style="{ '--speaker-color': speaker.color }">
                  {{ speaker.name }}
                </span>
                <button
                  v-if="speaker.sample"
                  type="button"
                  class="hear"
                  :aria-label="`${isPlaying(speaker.id) ? 'Stop' : 'Play'} ${speaker.name}`"
                  @click="hear(speaker.id, speaker.sample)"
                >
                  <component :is="isPlaying(speaker.id) ? IconStop : IconPlay" />
                </button>
              </div>
              <select
                v-if="questions.has(speaker.id)"
                class="control list-select match"
                :aria-label="`Who is ${speaker.name}?`"
                :aria-describedby="speaker.lineId"
                :value="answers.matches.get(speaker.id) ?? ''"
                @change="choose(speaker.id, $event)"
              >
                <option value="">Someone new</option>
                <option
                  v-for="option in answers.options.get(speaker.id)"
                  :key="option.speaker.id"
                  :value="option.speaker.id"
                >
                  {{ names.get(option.speaker.id) }}
                </option>
              </select>
              <div class="lines">
                <p
                  v-for="(line, n) in speaker.lines"
                  :id="n === 0 ? speaker.lineId : undefined"
                  :key="n"
                  :lang="line.english ? 'en' : language"
                  dir="auto"
                >
                  {{ line.text }}
                </p>
              </div>
            </li>
          </ul>
        </section>
      </div>

      <p v-if="heardId && playback.playbackError" class="error" role="alert">
        {{ playback.playbackError }}
      </p>

      <div class="actions">
        <button type="button" class="button quiet" @click="emit('skip')">Skip</button>
        <button type="submit" class="button button-primary">Done</button>
      </div>

      <p class="visually-hidden" role="status">{{ status }}</p>
    </form>
  </dialog>
</template>

<style scoped>
/* Like the order window (RecordingOrderDialog). */
.match-dialog {
  --ease: cubic-bezier(0.22, 1, 0.36, 1);

  width: min(40rem, calc(100vw - 2 * var(--space-4)));
  max-height: calc(100dvh - 2 * var(--space-4));
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text);
  transition:
    opacity 160ms var(--ease),
    translate 240ms var(--ease);
}

.match-dialog[open] {
  display: flex;
}

.match-dialog::backdrop {
  background: var(--color-backdrop);
  transition: background-color 160ms var(--ease);
}

@starting-style {
  .match-dialog[open] {
    opacity: 0;
    translate: 0 0.5rem;
  }

  .match-dialog[open]::backdrop {
    background: transparent;
  }
}

/* The speakers scroll, and the title and the buttons stay. In a very low window the whole form scrolls. */
.form {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
  padding: var(--space-5);
  overflow-y: auto;
}

.title {
  font-size: var(--font-size-lg);
  line-height: 1.25;
}

/* It only takes the focus to start there: nothing to do on it. */
.title:focus {
  outline: none;
}

.files {
  display: grid;
  flex: 0 1 auto;
  gap: var(--space-5);
  min-height: 8rem;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;
}

.file-name {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.speakers {
  margin: 0;
  padding: 0;
  list-style: none;
}

.speaker {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 14rem;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  padding-block: var(--space-3);
}

.speaker + .speaker {
  border-top: 1px solid var(--color-border);
}

.who {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-height: 2rem;
}

/* Same dot as TurnItem: the colour marks the speaker, the name stays in the text colour. */
.name {
  position: relative;
  min-width: 0;
  padding-inline-start: calc(0.625rem + var(--space-2));
  font-weight: 600;
  overflow-wrap: anywhere;
}

.name::before {
  position: absolute;
  inset-inline-start: 0;
  top: calc((1lh - 0.625rem) / 2);
  width: 0.625rem;
  height: 0.625rem;
  border-radius: 50%;
  background: var(--speaker-color);
  content: '';
}

.hear {
  display: grid;
  flex: none;
  place-items: center;
  width: 2rem;
  height: 2rem;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--color-accent);
  cursor: pointer;
}

.hear:hover {
  background: var(--color-button-hover);
}

/* Inside, or the list's edge would cut it off. */
.hear:focus-visible {
  outline-offset: -2px;
}

.hear svg {
  width: 1.25rem;
  height: 1.25rem;
}

/* One line: a long name fades out before the arrow here, and is whole in the list (as AudioBar's menu). */
.match {
  display: inline-block;
  position: relative;
  width: 100%;
  padding-inline-end: calc(2 * var(--space-4));
  overflow: hidden;
  text-align: start;
  white-space: nowrap;
}

.match::picker-icon {
  display: block;
  position: absolute;
  inset-block: 0;
  right: 0;
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-5);
  background: linear-gradient(to right, transparent, var(--color-bg) var(--space-4));
}

.match::picker(select) {
  max-width: calc(100vw - 2 * var(--space-4));
}

.match option {
  white-space: normal;
  overflow-wrap: anywhere;
}

.lines {
  display: grid;
  grid-column: 1 / -1;
  gap: var(--space-1);
  font-size: var(--font-size-sm);
  overflow-wrap: anywhere;
}

.error {
  color: var(--color-danger);
  font-size: var(--font-size-sm);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}

.quiet {
  border-color: transparent;
}

@media (prefers-reduced-motion: reduce) {
  .match-dialog,
  .match-dialog::backdrop {
    transition: none;
  }
}

@media (max-width: 40rem) {
  .form {
    padding: var(--space-4);
  }

  /* The menu goes under the name. */
  .speaker {
    grid-template-columns: minmax(0, 1fr);
  }

  /* As wide as the menu, or a long name would take the list to the window's edge. */
  .match::picker(select) {
    max-width: anchor-size(width);
  }
}
</style>
