<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue';
import { fillerTurnIds } from '../../domain/fillerTurns';
import { normalizeLanguage } from '../../domain/transcript';
import { useJobStore } from '../../stores/job';
import { useNavStore } from '../../stores/nav';
import { usePipelineStore } from '../../stores/pipeline';
import { usePlaybackStore } from '../../stores/playback';
import { useTranscriptStore } from '../../stores/transcript';
import { useTranslationStore } from '../../stores/translation';
import AddToProjectButton from '../components/AddToProjectButton.vue';
import AudioBar from '../components/AudioBar.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import ExportButton from '../components/ExportButton.vue';
import FindReplace from '../components/FindReplace.vue';
import FolderNotice from '../components/FolderNotice.vue';
import IconDelete from '../icons/IconDelete.vue';
import IconEdit from '../icons/IconEdit.vue';
import JobStatus from '../components/JobStatus.vue';
import MatchSpeakersDialog from '../components/MatchSpeakersDialog.vue';
import SpeakerPanel from '../components/SpeakerPanel.vue';
import StepFooter from '../components/StepFooter.vue';
import TranscriptHeader from '../components/TranscriptHeader.vue';
import TranslateButton from '../components/TranslateButton.vue';
import TurnList from '../components/TurnList.vue';
import VersionToggle from '../components/VersionToggle.vue';
import { transcriptReplaceSource } from '../composables/replaceSource';
import { useConfirm } from '../composables/useConfirm';
import { useTurnSelection } from '../composables/useTurnSelection';

const job = useJobStore();
const transcript = useTranscriptStore();
const nav = useNavStore();
const playback = usePlaybackStore();
const translation = useTranslationStore();
const pipeline = usePipelineStore();

// A run that is active, failed or was cancelled takes the whole view. An earlier transcript stays
// saved and comes back when the run is dismissed (Setup's "Open").
const showJob = computed(
  () => job.isActive || job.status === 'error' || job.status === 'cancelled',
);
const failed = computed(() => job.status === 'error' || job.status === 'cancelled');
const hasTurns = computed(() => (transcript.doc?.turns.length ?? 0) > 0);

// The English texts when the view shows the translation; the original otherwise.
const english = computed(() =>
  transcript.view === 'en' ? transcript.doc?.translations.en?.texts : undefined,
);
const shownLanguage = computed(() =>
  english.value ? 'en' : normalizeLanguage(transcript.doc?.result.languageCode ?? ''),
);
// In the English view, the turns changed since they were translated (DECISIONS.md D39).
const outdated = computed(() =>
  english.value && transcript.staleTurnIds.length > 0
    ? new Set(transcript.staleTurnIds)
    : undefined,
);

// The pipeline (Add to project, a summary) is working on this transcript: as during a translation, the text
// isn't edited and Translate isn't offered.
const pipelineWorking = computed(() =>
  transcript.doc ? pipeline.jobFor(transcript.doc.id) !== null : false,
);

// Edit text (DECISIONS.md D19) changes the original only, so it shows the Original and hides the
// version switch and Translate. Not offered while a translation runs, which would switch the view.
// Local state: editing is off whenever the Output tab opens again.
const editing = ref(false);
watch(pipelineWorking, (working) => {
  if (!working) return;
  editing.value = false;
  selection.stop();
});
const editLabel = computed(() => (editing.value ? 'Done' : 'Edit text'));
const announcement = ref('');

function toggleEditing(): void {
  editing.value = !editing.value;
  if (editing.value) transcript.view = 'original';
  announcement.value = editing.value ? 'Editing' : 'Editing finished';
}

// Delete turns (DECISIONS.md D77): a checkbox beside each turn, in either version, then a confirmation. There is no undo.
// Offered when Edit text is, and not while editing. Like editing, it is off whenever the Output tab opens again.
const selection = useTurnSelection(() => transcript.doc);
const { selecting, selected, allSelected } = selection;
const { confirm, dialog: deleteDialog } = useConfirm();
const deleteButton = useTemplateRef<HTMLButtonElement>('deleteButton');
const cancelButton = useTemplateRef<HTMLButtonElement>('cancelButton');

const turnsText = (n: number) => `${n} ${n === 1 ? 'turn' : 'turns'}`;

// Select Fillers ticks the turns that only say "Yeah." or the like, in the version on screen. The user checks them and deletes.
const noFillers = ref(false);
watch([selecting, selected, () => transcript.view], () => (noFillers.value = false));
const selectHint = computed(() => {
  if (allSelected.value) return 'Keep at least one turn';
  return noFillers.value ? 'No fillers found' : 'Shift+click for a range';
});

function selectFillers(): void {
  const found = fillerTurnIds(transcript.doc?.turns ?? [], english.value);
  noFillers.value = found.length === 0;
  if (found.length === 0) return; // the hint says so
  selection.add(found);
  announcement.value = `${turnsText(found.length)} selected`;
}

/** The button clicked is gone: goes to the one in its place, without scrolling to it where it isn't pinned. */
async function focusNext(button: typeof deleteButton): Promise<void> {
  await nextTick();
  button.value?.focus({ preventScroll: true });
}

function startSelecting(): void {
  selection.start();
  announcement.value = 'Selecting turns to delete';
  void focusNext(cancelButton);
}

function stopSelecting(message: string): void {
  selection.stop();
  announcement.value = message;
  void focusNext(deleteButton);
}

async function deleteSelected(): Promise<void> {
  const { doc, projectLink } = transcript;
  const turnIds = selected.value;
  if (!doc || turnIds.size === 0 || allSelected.value) return;
  const message = ["This can't be undone."];
  if (doc.translations.en) message.push('The English is deleted too.');
  if (projectLink)
    message.push(`The transcript in the project ${projectLink.projectName} changes too.`);
  const ok = await confirm({
    title: `Delete ${turnsText(turnIds.size)}?`,
    message: message.join(' '),
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok || transcript.doc?.id !== doc.id) return;
  void transcript.deleteTurns(turnIds);
  stopSelecting(`${turnsText(turnIds.size)} deleted`);
}

// Who is who, in a session of several recordings (D92). The dialog opens once by itself after the run, when Output shows the
// transcript, and from the Speakers panel. It is about one transcript, so another one closes it.
const matching = ref(false);
const speakerPanel = useTemplateRef<InstanceType<typeof SpeakerPanel>>('speakerPanel');
watch(
  () => transcript.doc?.id,
  () => (matching.value = false),
  { flush: 'sync' },
);
watch(
  () => !showJob.value && job.askToMatch !== null && job.askToMatch === transcript.doc?.id,
  (ask) => {
    if (ask) matching.value = true;
  },
  { immediate: true },
);

async function closeMatching(matches?: ReadonlyMap<string, string>): Promise<void> {
  matching.value = false;
  // The focus goes to Undo matching, or back to the panel's button. If the dialog opened by itself, there is none.
  if (matches && transcript.matchSpeakers(matches)) await speakerPanel.value?.afterMatching();
  else await nextTick();
  if (document.activeElement === document.body) heading.value?.focus();
}

// Find and replace (DECISIONS.md D59) works on the version on screen. Offered when Edit text is, and not while editing.
const replaceSource = transcriptReplaceSource(() => transcript.view);

// The name and the actions stay at the top while the transcript scrolls; the details go (see the CSS, which needs the
// heights of the name and the details, as both can wrap). A name of more than two lines would take too much of the
// window, so it goes too, and only the actions stay.
const titleBlock = useTemplateRef<HTMLElement>('titleBlock');
const nameHeight = ref(0);
const detailsHeight = ref(0);
const LINE = 28 * 1.1; // .file-name's font size and line height
const nameLines = computed(() => Math.round(nameHeight.value / LINE));
let titleObserver: ResizeObserver | undefined;
watch(
  titleBlock,
  (block) => {
    titleObserver?.disconnect();
    const name = block?.querySelector<HTMLElement>('.file-name');
    const details = block?.querySelector<HTMLElement>('.meta');
    if (!name || !details || typeof ResizeObserver === 'undefined') return;
    titleObserver = new ResizeObserver(() => {
      nameHeight.value = name.offsetHeight;
      detailsHeight.value = details.offsetHeight;
    });
    titleObserver.observe(name);
    titleObserver.observe(details);
  },
  { immediate: true, flush: 'post' },
);
onBeforeUnmount(() => titleObserver?.disconnect());

// Following playback keeps the turn clear of the player (TurnItem). With several recordings the player's bar can be
// taller than the room a turn keeps by itself, so that takes its height.
const audioBar = useTemplateRef<InstanceType<typeof AudioBar>>('audioBar');
const barHeight = ref(0);
let barObserver: ResizeObserver | undefined;
watch(
  () => (transcript.doc?.source.files?.length ? audioBar.value?.$el : null) as HTMLElement | null,
  (bar) => {
    barObserver?.disconnect();
    barHeight.value = 0;
    if (!bar || typeof ResizeObserver === 'undefined') return;
    barObserver = new ResizeObserver(() => (barHeight.value = bar.offsetHeight));
    barObserver.observe(bar);
  },
  { flush: 'post' },
);
onBeforeUnmount(() => barObserver?.disconnect());

// The focused button (Cancel, Try again) can disappear with a status change. Keep keyboard and
// screen-reader users in the view instead of at the top of the page.
const heading = useTemplateRef<HTMLElement>('heading');
watch(
  () => job.status,
  async () => {
    await nextTick();
    const active = document.activeElement;
    if (!active || active === document.body) heading.value?.focus();
  },
);
</script>

<template>
  <section class="view" aria-labelledby="output-title">
    <!-- The step nav shows the title; this heading names the view and takes focus on step change. -->
    <h1 id="output-title" ref="heading" class="visually-hidden" tabindex="-1">Output</h1>

    <JobStatus v-if="showJob" />

    <template v-else-if="transcript.doc">
      <!-- The recording's name leads; Add to project comes last in the actions, as the main one. -->
      <div
        ref="titleBlock"
        class="title-block"
        :class="{ 'two-line-name': nameLines === 2, 'long-name': nameLines > 2 }"
        :style="{ '--name-height': `${nameHeight}px`, '--details-height': `${detailsHeight}px` }"
      >
        <TranscriptHeader :doc="transcript.doc" :project="transcript.projectLink?.projectName" />
        <div v-if="hasTurns" class="actions">
          <button
            v-if="!selecting && !translation.isRunning && !pipelineWorking"
            type="button"
            class="button button-icon"
            :class="{ editing }"
            :aria-label="editLabel"
            @click="toggleEditing"
          >
            <IconEdit />
            <span class="icon-tip" aria-hidden="true">{{ editLabel }}</span>
          </button>
          <template v-if="!editing && !selecting && !translation.isRunning && !pipelineWorking">
            <FindReplace :source="replaceSource" selectable="[data-turn-id] .text" />
            <button
              ref="deleteButton"
              type="button"
              class="button button-icon"
              aria-label="Delete turns…"
              @click="startSelecting"
            >
              <IconDelete />
              <span class="icon-tip" aria-hidden="true">Delete turns</span>
            </button>
          </template>
          <template v-if="!editing">
            <TranslateButton v-if="!selecting && !pipelineWorking" />
            <VersionToggle />
          </template>
          <template v-if="selecting">
            <span class="hint" role="status">{{ selectHint }}</span>
            <button type="button" class="button" @click="selectFillers">Select Fillers</button>
            <button
              ref="cancelButton"
              type="button"
              class="button"
              @click="stopSelecting('Nothing deleted')"
            >
              Cancel
            </button>
            <button
              type="button"
              class="button button-danger"
              :disabled="selected.size === 0 || allSelected"
              @click="deleteSelected"
            >
              Delete {{ selected.size > 0 ? turnsText(selected.size) : 'turns' }}
            </button>
          </template>
          <template v-else>
            <ExportButton />
            <AddToProjectButton />
          </template>
          <span class="visually-hidden" role="status" aria-live="polite">{{ announcement }}</span>
        </div>
      </div>
      <FolderNotice />
      <p v-if="transcript.saveFailed" class="notice" role="status">
        This browser isn't saving transcripts, so this one will be lost when you close the tab.
      </p>
      <template v-if="hasTurns">
        <SpeakerPanel ref="speakerPanel" @match="matching = true" />
        <TurnList
          :style="{ '--player-height': `${barHeight}px` }"
          :turns="transcript.doc.turns"
          :speakers="transcript.doc.speakers"
          :files="transcript.doc.source.files"
          :texts="english"
          :lang="shownLanguage || undefined"
          :playable-files="playback.playableFiles"
          :active-id="playback.activeTurnId"
          :follow="playback.followPlayback && !playback.followPaused"
          :editable="editing"
          reassignable
          :selecting="selecting"
          :selected-ids="selected"
          :outdated="outdated"
          :reveal-id="transcript.revealTurnId"
          @revealed="transcript.revealTurnId = null"
          @select="playback.seekTo($event.start)"
          @edit="(turnId, text) => transcript.editTurnText(turnId, text)"
          @reassign="(turnId, speakerId) => transcript.setTurnSpeaker(turnId, speakerId)"
          @mark="selection.toggle"
        />
        <ConfirmDialog v-bind="deleteDialog" />
        <MatchSpeakersDialog
          v-if="matching"
          :doc="transcript.doc"
          :english="english"
          @opened="job.matchAsked"
          @done="closeMatching"
          @skip="closeMatching()"
        />
        <AudioBar ref="audioBar" />
      </template>
      <p v-else class="empty">
        No speech was detected in
        {{ transcript.doc.source.files?.length ? 'these recordings' : 'this recording' }}.
      </p>
    </template>

    <p v-else class="empty">No transcript yet. Start on the Setup tab.</p>

    <StepFooter v-if="failed">
      <template #back>
        <button type="button" class="button" @click="nav.goTo('setup')">
          <svg
            class="step-arrow step-arrow-back"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M13 8H3M7 4 3 8l4 4" />
          </svg>
          Back to setup
        </button>
      </template>
    </StepFooter>
  </section>
</template>

<style scoped>
/* Fills <main>, so the StepFooter can sit at the bottom of the window. */
.view {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-5);
}

/* The name on its own line; its details and the actions share the row beneath it, or stack on a narrow window.
   The header's grid is dissolved so its name and details take this grid's rows. The name keeps to its column, so a long
   one never meets the actions when they are pinned beside it (below). */
.title-block {
  --action-height: 2.375rem; /* a .button-icon */
  --row-gap: var(--space-2);

  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--row-gap) var(--space-6);
  padding-bottom: var(--space-4);
  border-bottom: 1px solid var(--color-border);
}

.title-block :deep(.transcript-header) {
  display: contents;
}

/* As tall as a button, with its line in the middle, so the two line up when they share a row. */
.title-block :deep(.file-name) {
  grid-column: 1;
  align-content: center;
  min-height: var(--action-height);
  font-weight: 600;
  line-height: 1.1;
  letter-spacing: -0.025em;
}

.title-block :deep(.meta) {
  grid-column: 1;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  grid-column: 2;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
}

@media (max-width: 40rem) {
  .title-block {
    grid-template-columns: 1fr;
  }

  .actions {
    grid-column: 1;
    justify-content: flex-start;
  }
}

/* The tips go below the buttons: above them, the top row would cover them once the actions are pinned. */
.actions :deep(.button > .icon-tip:not(dialog *)) {
  top: calc(100% + var(--space-1));
  bottom: auto;
}

/* The last one ends at the page's edge instead of reaching past it. */
@media not (max-width: 40rem) {
  .actions :deep(.add-to-project > .button > .icon-tip) {
    right: 0;
    left: auto;
    transform: none;
  }
}

/*
 * Pinned under the top row while the transcript scrolls, without changing any size, so nothing below jumps. The block
 * goes on rising by --rise after its name has reached the top row, and the name, pinned inside it, stays there. The
 * details scroll away behind the name, fading, and the actions arrive beside the name, or under it on a narrow window.
 * Not in a low window, where it would take too much of the transcript's room.
 */
@media (min-height: 30rem) {
  .title-block {
    --rise: calc(var(--action-height) + var(--row-gap));

    position: sticky;
    z-index: 1;
    top: calc(var(--top-row-bottom) - var(--rise));
    background: var(--color-bg);
    /* Covers the playing turn's tint too, which is wider than the column (TurnItem). */
    box-shadow:
      calc(-1 * var(--space-3)) 0 var(--color-bg),
      var(--space-3) 0 var(--color-bg);
  }

  .title-block.long-name {
    --rise: calc(var(--name-height) + var(--row-gap));
  }

  .title-block:not(.long-name) :deep(.file-name) {
    position: sticky;
    z-index: 1;
    top: var(--top-row-bottom);
    background: var(--color-bg);
  }

  /* Gone by the time the name is over them: the page's first 3.25rem of scrolling. */
  .title-block :deep(.meta) {
    animation: details-fade linear both;
    animation-timeline: scroll(root);
    animation-range: 0 3.25rem;
  }
}

@media (min-height: 30rem) and (max-width: 40rem) {
  .title-block {
    --rise: calc(var(--details-height) + var(--row-gap));
  }

  .title-block.long-name {
    --rise: calc(var(--name-height) + var(--details-height) + 2 * var(--row-gap));
  }
}

@keyframes details-fade {
  to {
    opacity: 0;
  }
}

/* While editing, Edit text (named Done) shows it is on. */
.editing {
  border-color: var(--color-accent);
  color: var(--color-accent);
}

.notice {
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--color-warning-bg);
  color: var(--color-warning);
}

.empty {
  color: var(--color-text-muted);
}
</style>
