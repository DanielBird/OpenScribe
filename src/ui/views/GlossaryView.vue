<script setup lang="ts">
import { computed, nextTick, onMounted } from 'vue';
import { useGlossaryStore } from '../../stores/glossary';
import { useJobStore } from '../../stores/job';
import { useNavStore } from '../../stores/nav';
import { useProjectStore } from '../../stores/project';
import { useProjectChoiceStore } from '../../stores/projectChoice';
import { useRecordingStore } from '../../stores/recording';
import { useSettingsStore } from '../../stores/settings';
import { useTranscriptStore } from '../../stores/transcript';
import { useConfirm } from '../composables/useConfirm';
import { useProjectLock } from '../composables/useProjectLock';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import GlossaryEditor from '../components/GlossaryEditor.vue';
import StepFooter from '../components/StepFooter.vue';

const settings = useSettingsStore();
const recording = useRecordingStore();
const nav = useNavStore();
const job = useJobStore();
const transcript = useTranscriptStore();
const glossary = useGlossaryStore();
const project = useProjectStore();
const chosen = useProjectChoiceStore();
const locked = useProjectLock();
const { confirm, dialog } = useConfirm();
const local = computed(() => settings.transcriptionEngine === 'local');

const missing = computed(() => [
  ...recording.missingRequirements,
  ...glossary.missingRequirements,
  ...(job.isActive ? ['A transcription is already running.'] : []),
]);
const canRun = computed(() => missing.value.length === 0);

/** What Run costs a second time, perhaps because of a colleague's change to the list (D97). */
const resendNote = computed(() => {
  const count = job.resendCount;
  if (count === 0) return '';
  const files = count === 1 ? '1 finished recording' : `${count} finished recordings`;
  return local.value
    ? `${files} will be transcribed again: an option has changed.`
    : `${files} will be transcribed again, and billed: the glossary or an option has changed.`;
});

// Coming to this step doesn't fire `focus`, so look for colleagues' terms now (as ProjectView does for sessions).
onMounted(() => {
  project.notice = null;
  if (glossary.isShared && project.status === 'ready') project.scheduleRefresh();
});

/** The button that was clicked goes away: focus moves to the top of the step, not of the page. */
async function keepFocus(): Promise<void> {
  await nextTick();
  if (!document.activeElement || document.activeElement === document.body) focusTitle();
}

function focusTitle(): void {
  document.getElementById('glossary-title')?.focus();
}

/** Opens the chosen project: access ended, or another one was opened in Analyse meanwhile. */
async function openProject(): Promise<void> {
  await chosen.open();
  await keepFocus();
}

async function readAgain(): Promise<void> {
  await glossary.retryRead();
  await keepFocus();
}

async function run(): Promise<void> {
  const last = transcript.autosaveInfo;
  // Changes the project's file doesn't have yet would be lost, as on Open transcript.
  const unsaved = transcript.unsavedInProject;
  const resent = job.resendCount;
  if (
    last &&
    !(await confirm({
      title: 'Start a new transcription?',
      message:
        `This replaces your last transcript ("${last.fileName}").` +
        (unsaved ? " Its latest changes aren't saved in its project." : ''),
      confirmLabel: 'Run',
      danger: unsaved,
    }))
  ) {
    return;
  }
  // Something can have changed while the question was open: access to the project's folder ended, say, or a colleague's term
  // has finished files sent again. Beside Run it says so by now. Run may not be able to take the focus back, and the closed
  // question's button still has it, so keepFocus() would do nothing.
  if (!canRun.value || job.resendCount > resent) {
    await nextTick();
    focusTitle();
    return;
  }
  // start() first: it leaves `idle` synchronously, which is what lets the nav guard open Output.
  void job.start();
  nav.goTo('output');
}
</script>

<template>
  <section class="view" aria-labelledby="glossary-title">
    <!-- The step nav shows the title; this heading names the view and takes focus on step change. -->
    <h1 id="glossary-title" class="visually-hidden" tabindex="-1">Glossary</h1>

    <!-- Transcribing on this computer takes no terms, but translation still uses them (Phase 36). -->
    <p v-if="local" class="hint">
      Used when you translate. Transcribing on this computer doesn't use terms.
    </p>
    <div v-if="glossary.state === 'closed'" class="state">
      <div>
        <button type="button" class="button" :disabled="locked" @click="openProject">
          Open “{{ chosen.projectName }}”
        </button>
      </div>
      <p v-if="locked" class="hint">
        You can open it once the work in “{{ project.projectName }}” has finished.
      </p>
    </div>
    <p v-else-if="glossary.state === 'loading'" role="status">Reading the glossary…</p>
    <div v-else-if="glossary.state === 'error'" class="state">
      <p class="notice" role="alert">{{ project.glossaryError }}</p>
      <div>
        <button type="button" class="button" @click="readAgain">Try again</button>
      </div>
    </div>
    <template v-else-if="glossary.state === 'ready'">
      <p v-if="!glossary.isShared && glossary.count > 0" class="hint">
        These terms aren't saved. They last until you close DeScribe.
      </p>
      <GlossaryEditor :empty-hint="!local" />
      <p v-if="glossary.isShared" class="hint">
        Shared with everyone in “{{ chosen.projectName }}”.
      </p>
    </template>
    <!-- In every state: a project whose folder is gone is no longer chosen, so the button above is gone too. -->
    <p v-if="project.notice" class="notice" role="alert">{{ project.notice }}</p>

    <StepFooter :missing="missing" :note="resendNote">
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
          Back
        </button>
      </template>
      <template #primary="{ describedBy }">
        <button
          type="button"
          class="button button-primary"
          :disabled="!canRun"
          :aria-describedby="describedBy"
          @click="run"
        >
          Run
          <svg
            class="step-arrow step-arrow-next"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M3 8h10M9 4l4 4-4 4" />
          </svg>
        </button>
      </template>
    </StepFooter>

    <ConfirmDialog v-bind="dialog" />
  </section>
</template>

<style scoped>
/* Fills <main>, so the StepFooter can sit at the bottom of the window. */
.view {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-6);
}

.state {
  display: grid;
  gap: var(--space-3);
}

.notice {
  color: var(--color-danger);
}
</style>
