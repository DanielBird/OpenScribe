<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useTemplateRef, watch } from 'vue';
import { formatTimestamp } from '../../domain/transcript';
import { usePlaybackStore } from '../../stores/playback';
import { useTranscriptStore } from '../../stores/transcript';
import { useConfirm } from '../composables/useConfirm';
import { isDialogOpen } from '../composables/useModalDialog';
import { colorOfSpeaker } from '../speakerColor';
import ConfirmDialog from './ConfirmDialog.vue';
import FileDrop from './FileDrop.vue';

// The player at the bottom of the Output tab. The audio isn't stored (D10): after a reload it offers
// to attach the recording again. Space or K plays and pauses, except while typing or on a control.
// The player shows one file. For a session of several (D92) a menu says which, and the session's time is beside it.
// The store gives the <audio> its `src`.
const playback = usePlaybackStore();
const transcript = useTranscriptStore();
const { confirm, dialog } = useConfirm();

const audio = useTemplateRef<HTMLAudioElement>('audio');
watch(audio, (el) => playback.registerAudioElement(el ?? null), { flush: 'post' });
onMounted(() => playback.registerAudioElement(audio.value ?? null));
onBeforeUnmount(() => playback.registerAudioElement(null));

const activeSpeaker = computed(() => {
  const doc = transcript.doc;
  const turn = doc?.turns.find((t) => t.id === playback.activeTurnId);
  if (!doc || !turn) return null;
  const index = doc.speakers.findIndex((s) => s.id === turn.speakerId);
  const speaker = doc.speakers[index];
  return {
    label: speaker?.label ?? turn.speakerId,
    color: speaker ? colorOfSpeaker(speaker, index) : 'transparent',
  };
});

const offerReplace = computed(
  () => playback.playbackError !== null || playback.sourceMatch === 'mismatch',
);

/** A session's recordings; empty for a single one. */
const files = computed(() => transcript.doc?.source.files ?? []);
const several = computed(() => files.value.length > 0);
const sessionTime = computed(
  () =>
    `${formatTimestamp(playback.currentTime)} of ${formatTimestamp(transcript.doc?.source.durationSec ?? 0)}`,
);

function openFile(event: Event): void {
  playback.openFile(Number((event.target as HTMLSelectElement).value));
}

/** Attaches the only recording, or replaces the one in the player. */
async function attach([file]: File[]): Promise<void> {
  if (!file) return;
  const source = files.value[playback.fileIndex]?.fileName ?? transcript.doc?.source.fileName ?? '';
  const attached = await playback.attachManual(file, () =>
    confirm({
      title: 'Use this recording?',
      message: `It doesn't match the transcript's recording ("${source}").`,
      confirmLabel: 'Use it',
    }),
  );
  if (attached) clearMessages();
}

const offerSeveral = computed(
  () => several.value && playback.attachedFiles.size < files.value.length,
);
const attachedText = computed(
  () => `${playback.attachedFiles.size} of ${files.value.length} attached`,
);
const attachPrompt = computed(() =>
  playback.attachedFiles.size === 0
    ? 'Attach the recordings to listen along.'
    : `${attachedText.value}.`,
);
/** Why files just chosen for a session weren't attached. */
const notAttached = ref('');
/** For screen readers: how many are attached now. */
const status = ref('');

/** The picker for one file, and the one for a session's files. Each says itself why it took none. */
const onePicker = useTemplateRef<InstanceType<typeof FileDrop>>('onePicker');
const severalPicker = useTemplateRef<InstanceType<typeof FileDrop>>('severalPicker');

/** Once files are attached, why earlier ones weren't no longer matters, whichever picker they came from. */
function clearMessages(): void {
  notAttached.value = '';
  onePicker.value?.clearFailure();
  severalPicker.value?.clearFailure();
}
watch(
  () => transcript.doc?.id,
  () => {
    clearMessages();
    status.value = '';
  },
);
// That picker is about the file in the player. The other isn't, and playback can run on into the next file by itself.
watch(
  () => playback.fileIndex,
  () => onePicker.value?.clearFailure(),
);

const listOfNames = new Intl.ListFormat('en', { type: 'conjunction' });

/** Attaches the recordings of a session, in any order and as many at a time as the user likes. */
async function attachSeveral(chosen: File[]): Promise<void> {
  const { filled, unknown } = playback.attachMatching(chosen);
  if (filled > 0) clearMessages();
  if (unknown.length > 0) {
    const names = listOfNames.format(unknown.map(({ name }) => name));
    notAttached.value = `${names} ${unknown.length === 1 ? "isn't" : "aren't"} part of this transcript.`;
  } else {
    notAttached.value = filled === 0 ? 'Already attached.' : '';
  }
  if (filled > 0) status.value = attachedText.value;
  if (offerSeveral.value) return;
  await nextTick();
  // The button has gone with the last file.
  if (document.activeElement === document.body) audio.value?.focus();
}

// --- Keyboard -------------------------------------------------------------------------------------

/** Where Space and K keep their usual meaning. */
const KEEP_KEYS_IN = 'input, textarea, select, button, summary, a, audio, [contenteditable]';

function onKeydown(event: KeyboardEvent): void {
  if (!playback.playable) return;
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if (event.key !== ' ' && event.key.toLowerCase() !== 'k') return;
  if (event.target instanceof Element && event.target.closest(KEEP_KEYS_IN)) return;
  if (isDialogOpen()) return;
  event.preventDefault(); // Space would scroll the page
  playback.togglePlay();
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <section class="audio-bar" aria-label="Playback" data-testid="audio-bar">
    <template v-if="playback.audioUrl">
      <div class="player">
        <select
          v-if="several"
          class="control list-select files"
          aria-label="Recording"
          :value="playback.fileIndex"
          @change="openFile"
        >
          <option
            v-for="(file, index) in files"
            :key="index"
            :value="index"
            :disabled="!playback.attachedFiles.has(index)"
          >
            {{ index + 1 }} · {{ file.fileName
            }}{{ playback.attachedFiles.has(index) ? '' : ' (not attached)' }}
          </option>
        </select>
        <span v-if="several" class="session-time">
          <span class="visually-hidden">Session time: </span>{{ sessionTime }}
        </span>
        <span
          v-if="activeSpeaker && !playback.playbackError"
          class="speaker"
          :style="{ '--speaker-color': activeSpeaker.color }"
        >
          {{ activeSpeaker.label }}
        </span>
        <audio ref="audio" controls preload="metadata" />
      </div>
      <p v-if="playback.playbackError" class="error" role="alert">{{ playback.playbackError }}</p>
      <p v-else-if="playback.sourceMatch === 'mismatch'" class="hint">
        Not the transcript's recording.
      </p>
    </template>
    <div v-if="playback.audioUrl || offerSeveral" class="options">
      <template v-if="playback.audioUrl">
        <label class="follow">
          <input v-model="playback.followPlayback" type="checkbox" />
          Follow playback
        </label>
        <!-- Always shown, not behind a disclosure (maintainer's call, an exception to D13). -->
        <p class="shortcut"><kbd>Space</kbd>: play or pause</p>
        <FileDrop
          v-if="offerReplace"
          ref="onePicker"
          compact
          prompt=""
          choose-label="Choose another file…"
          @select="attach"
        />
      </template>
      <!-- One picker for all of a session's files, so focus stays on it from the first to the last. -->
      <FileDrop
        v-if="offerSeveral"
        ref="severalPicker"
        class="attach"
        multiple
        compact
        :prompt="attachPrompt"
        choose-label="Choose files…"
        @select="attachSeveral"
      />
    </div>
    <FileDrop
      v-else
      ref="onePicker"
      compact
      prompt="Attach the recording to listen along."
      @select="attach"
    />
    <p v-if="notAttached" class="error" role="alert">{{ notAttached }}</p>
    <span class="visually-hidden" role="status" aria-live="polite">{{ status }}</span>
    <ConfirmDialog v-bind="dialog" />
  </section>
</template>

<style scoped>
/* Pinned to the bottom of the window, so it stays in reach while the list scrolls. In a narrow window it is above the
   footer's Settings (base.css). */
.audio-bar {
  position: sticky;
  bottom: var(--footer-height, 0);
  z-index: 1;
  display: grid;
  gap: var(--space-2);
  margin-top: auto;
  padding-block: var(--space-3);
  border-top: 1px solid var(--color-border);
  background: var(--color-bg);
}

/* In a wider window Settings is on this row, at the window's left edge (App.vue). The bar covers the page's bottom padding
   too, and its content starts clear of Settings where the centred column doesn't. */
@media not (max-width: 48rem) {
  .audio-bar {
    --column-side: max(
      0px,
      (100vw - 2 * var(--page-gutter) - var(--content-width) + 2 * var(--space-4)) / 2
    );
    margin-bottom: calc(-1 * var(--space-5));
    padding-bottom: var(--space-5);
    padding-left: max(0px, var(--sidebar-width) + var(--space-6) - var(--column-side));
  }
}

.player {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}

.speaker {
  max-width: 10rem;
  overflow: hidden;
  font-size: var(--font-size-sm);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* Same dot as TurnItem: the colour marks the speaker, the name stays in the text colour. */
.speaker::before {
  display: inline-block;
  width: 0.625rem;
  height: 0.625rem;
  margin-inline-end: var(--space-2);
  border-radius: 50%;
  background: var(--speaker-color);
  content: '';
}

/* One line: a long name fades out before the arrow here, and is whole in the list. */
.files {
  display: inline-block;
  position: relative;
  max-width: min(14rem, 40vw);
  padding-inline-end: calc(2 * var(--space-4));
  overflow: hidden;
  white-space: nowrap;
}

.files::picker-icon {
  display: block;
  position: absolute;
  inset-block: 0;
  right: 0;
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-5);
  background: linear-gradient(to right, transparent, var(--color-bg) var(--space-4));
}

.files::picker(select) {
  max-width: calc(100vw - 2 * var(--space-4));
}

.files option {
  white-space: normal;
  overflow-wrap: anywhere;
}

.files option:disabled {
  color: var(--color-text-muted);
  cursor: default;
}

.session-time {
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
}

audio {
  flex: 1;
  min-width: min(100%, 16rem);
  height: 2.5rem;
}

.options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
  font-size: var(--font-size-sm);
}

/* Alone in the bar, it is as wide as the bar. */
.attach:only-child {
  flex: 1;
}

.follow {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}

.shortcut {
  color: var(--color-text-muted);
}

/* Like the Ctrl + Enter keys on Glossary. */
kbd {
  padding: 0 var(--space-1);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  font-family: inherit;
}

.error {
  color: var(--color-danger);
  overflow-wrap: anywhere;
}

.hint {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}
</style>
