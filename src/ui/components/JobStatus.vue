<script setup lang="ts">
import { computed } from 'vue';
import { formatBytes } from '../../domain/filecheck';
import { formatTimestamp } from '../../domain/transcript';
import { useJobStore } from '../../stores/job';
import { useNavStore } from '../../stores/nav';
import { useSettingsStore } from '../../stores/settings';
import ErrorDetails from './ErrorDetails.vue';

// Progress, error and cancelled states of a transcription run. Only the phase and part are announced (the
// status line); the changing percentage and the timer are not, so screen readers aren't flooded.
const job = useJobStore();
const nav = useNavStore();
const settings = useSettingsStore();
const desktop = __DESKTOP__;

/** Errors that a retry of the same request can't fix: the key or the request must change first. */
const NEEDS_SETUP_CHANGE = new Set(['auth', 'validation']);

/** A run on this computer: nothing is uploaded, and the engine reports the seconds of audio done (Phase 36). */
const local = computed(() => job.runEngine === 'local');

/** " part 2 of 4" for a recording that goes in parts (Phase 42, decision 15). */
const partText = computed(() => (job.part ? ` part ${job.part.index} of ${job.part.of}` : ''));

const phaseText = computed(() => {
  switch (job.status) {
    case 'converting':
      return 'Preparing the recording…';
    case 'uploading':
      return `Uploading${partText.value}`;
    case 'processing':
      return local.value && !job.audioProgress ? 'Preparing…' : `Transcribing${partText.value}…`;
    case 'error':
      return job.error?.userMessage ?? 'The transcription failed.';
    case 'cancelled':
      return 'Transcription cancelled.';
    default:
      return '';
  }
});

const upload = computed(() => {
  const p = job.progress;
  if (!p || p.total <= 0) return null;
  const loaded = Math.min(p.loaded, p.total);
  const percent = Math.floor((loaded / p.total) * 100);
  return {
    loaded,
    total: p.total,
    // "Uploading 44% (…)", but "Uploading part 2 of 4: 44% (…)".
    text: `${job.part ? ':' : ''} ${percent}% (${formatBytes(loaded)} of ${formatBytes(p.total)})`,
  };
});

/** Transcribed on this computer, or converted for Foundry: the seconds of audio done, out of the total when it's known. */
const audio = computed(() => {
  const p = job.audioProgress;
  if (!p || (job.status !== 'processing' && job.status !== 'converting')) return null;
  const total = p.totalSec !== null && p.totalSec > 0 ? p.totalSec : null;
  const done = total === null ? p.doneSec : Math.min(p.doneSec, total);
  return {
    done,
    total,
    text:
      total === null
        ? formatTimestamp(done)
        : `${formatTimestamp(done)} of ${formatTimestamp(total)}`,
  };
});

/** A failure fixed in Settings (the speech models, Phase 36) offers it. */
const fixInSettings = computed(
  () => job.status === 'error' && job.error?.opts.fixIn === 'settings',
);

/**
 * A run on a graphics card that failed can run again on the processor (Phase 37, decision 6). Desktop only: the label
 * is a literal `''` in the web build, so its text isn't there.
 */
const processorLabel = __DESKTOP__ ? 'Try on the processor' : '';
const retryOnProcessor = computed(
  () => desktop && job.status === 'error' && job.error?.opts.retryOn === 'processor',
);

/**
 * Microsoft Foundry's refusals can end without a new request (Phase 42): a 403 once the user is on a network the resource
 * accepts, and one fixed in Settings once it is set up, since Try again signs in as Settings is now.
 */
const foundryCanRetry = computed(
  () =>
    job.runEngine === 'foundry' &&
    settings.foundry !== null &&
    (fixInSettings.value || job.error?.opts.status === 403),
);

const canRetry = computed(
  () =>
    job.status === 'error' &&
    (!NEEDS_SETUP_CHANGE.has(job.error?.kind ?? '') || foundryCanRetry.value),
);
</script>

<template>
  <div class="job-status" :class="`is-${job.status}`" data-testid="job-status">
    <div class="line">
      <span v-if="job.isActive" class="spinner" aria-hidden="true" />
      <svg
        v-else-if="job.status === 'error'"
        class="icon"
        viewBox="0 0 16 16"
        width="20"
        height="20"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="7" fill="currentColor" />
        <rect x="7.1" y="3.5" width="1.8" height="6" rx="0.9" fill="var(--color-bg)" />
        <circle cx="8" cy="11.9" r="1.1" fill="var(--color-bg)" />
      </svg>
      <p class="text">
        <span role="status" aria-live="polite">{{ phaseText }}</span>
        <!-- Explicit spaces: the template compiler drops leading whitespace here. -->
        <template v-if="job.status === 'uploading' && upload">{{ upload.text }}</template>
        <span v-if="job.status === 'processing'" role="timer">{{
          ` ${formatTimestamp(job.elapsedSec)}`
        }}</span>
      </p>
    </div>
    <ErrorDetails v-if="job.status === 'error'" :error="job.error" />

    <progress
      v-if="job.status === 'uploading'"
      class="progress"
      aria-label="Upload progress"
      :value="upload?.loaded ?? 0"
      :max="upload?.total ?? 1"
    />
    <div v-if="audio" class="audio">
      <progress
        class="progress"
        :aria-label="
          job.status === 'converting' ? 'Preparation progress' : 'Transcription progress'
        "
        :value="audio.total === null ? undefined : audio.done"
        :max="audio.total ?? undefined"
      />
      <span>{{ audio.text }}</span>
    </div>
    <p v-if="job.status === 'processing' && local" class="hint">
      Keep DeScribe open. You can use other apps.
    </p>
    <p v-else-if="job.status === 'processing'" class="hint">
      Long recordings take several minutes. Keep {{ desktop ? 'DeScribe' : 'this tab' }} open.
    </p>

    <div
      v-if="
        job.isActive || canRetry || retryOnProcessor || fixInSettings || job.status === 'cancelled'
      "
      class="actions"
    >
      <button
        v-if="fixInSettings"
        type="button"
        class="button button-primary"
        @click="nav.openSettings()"
      >
        Open Settings
      </button>
      <button v-if="job.isActive" type="button" class="button" @click="job.cancel()">Cancel</button>
      <button
        v-if="canRetry"
        type="button"
        class="button"
        :class="{ 'button-primary': !fixInSettings }"
        @click="job.retry()"
      >
        Try again
      </button>
      <button v-if="retryOnProcessor" type="button" class="button" @click="job.retryOnProcessor()">
        {{ processorLabel }}
      </button>
      <button
        v-if="job.status === 'cancelled'"
        type="button"
        class="button button-primary"
        @click="job.retry()"
      >
        Start again
      </button>
    </div>
  </div>
</template>

<style scoped>
.job-status {
  display: grid;
  justify-items: start;
  gap: var(--space-3);
  padding: var(--space-4);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  --color-button: var(--color-bg);
}

.job-status.is-error {
  border-color: var(--color-danger);
}

.line {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.text {
  font-weight: 600;
}

.is-error .text {
  font-weight: normal;
}

.icon {
  flex: none;
  color: var(--color-danger);
}

.progress {
  width: min(100%, 30rem);
  height: 0.75rem;
  accent-color: var(--color-accent);
}

.audio {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  font-variant-numeric: tabular-nums;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
