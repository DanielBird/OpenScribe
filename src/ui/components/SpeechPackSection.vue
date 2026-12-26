<script setup lang="ts">
import { computed, watch } from 'vue';
import { cardLabel } from '../../domain/gpuCard';
import { formatTimestamp } from '../../domain/transcript';
import { useJobStore, type LocalRunRecord } from '../../stores/job';
import { useSettingsStore } from '../../stores/settings';
import { useSpeechPackStore } from '../../stores/speechPack';
import ModelPackSection from './ModelPackSection.vue';
import RunOnChoice from './RunOnChoice.vue';
import RunTimings from './RunTimings.vue';

// Settings' band for the speech models (DECISIONS.md D50, D54), desktop only: SettingsView renders it only when
// `__DESKTOP__` is true. The download and removal are ModelPackSection's. With the models ready and a graphics card found,
// where they run (Phase 37).
const store = useSpeechPackStore();
const job = useJobStore();
const settings = useSettingsStore();

const WORDS = {
  installed: 'Speech models are installed.',
  missing: 'Transcribes without ElevenLabs, using speech models from NVIDIA.',
  outdated: 'This version of DeScribe needs newer speech models.',
  damaged: 'The speech models are damaged.',
  cpu: "This computer can't run the speech models.",
  download: 'Download speech models',
  remove: 'Remove models',
  removeTitle: 'Remove the speech models?',
  removeMessage: (size: string) =>
    `To transcribe on this computer again, you'll need to download them again (${size}).`,
  announce: {
    downloading: 'Downloading the speech models.',
    installed: 'Speech models installed.',
    removed: 'Speech models removed.',
  },
};

const seconds = (sec: number) => `${sec.toFixed(1)} s`;

/** Settings asks for the graphics cards when the models are ready, never at launch (Phase 37, decision 2). */
watch(
  () => store.status?.state === 'ready',
  (ready) => {
    if (ready) void settings.refreshDevices();
  },
  { immediate: true },
);

/** The choice is offered only when it is one: a card was found (decision 4). */
const showDevices = computed(() => settings.gpuDevices.length > 0);

/**
 * Where a run went: the card, labelled as in **Run on** (audit GPU-6), or the processor with its threads. A record
 * without either was the processor. A run that fell back names the card it didn't use (audit GPU-3).
 */
function ranOn(t: LocalRunRecord['timings']): string {
  if (t.device !== null) return cardLabel(t.device);
  const processor = t.threads === null ? 'Processor' : `Processor (${t.threads} threads)`;
  return t.fellBack ? `${processor}, not ${cardLabel(t.fellBack.device)}` : processor;
}

/** The last run on this computer: what a colleague can expect, and how the work laptop is measured (Phase 36). */
const lastRun = computed(() => {
  const run = job.lastLocalRun;
  if (!run || run.audioSec === null || run.audioSec <= 0) return null;
  const t = run.timings;
  return {
    line: `Last recording: ${formatTimestamp(run.audioSec)} of audio in ${formatTimestamp(t.totalSec)}.`,
    timings: [
      {
        label: 'Speed',
        value: t.totalSec > 0 ? `${(run.audioSec / t.totalSec).toFixed(1)}× real time` : '–',
      },
      { label: 'Reading the audio', value: seconds(t.decodeSec) },
      { label: 'Words', value: seconds(t.wordsSec) },
      { label: 'Speakers', value: seconds(t.speakersSec) },
      { label: 'Total', value: seconds(t.totalSec) },
      { label: 'Ran on', value: ranOn(t) },
      // Why the card wasn't used, for whoever helps (audit GPU-3). Decision 5: no message, only this.
      ...(t.fellBack ? [{ label: 'Why', value: t.fellBack.reason }] : []),
      {
        label: 'Peak memory',
        value:
          t.peakMemoryBytes === null
            ? 'Not measured'
            : `${(t.peakMemoryBytes / 1e9).toFixed(2)} GB`,
      },
    ],
  };
});
</script>

<template>
  <ModelPackSection title="Transcribe on this computer" :store="store" :words="WORDS">
    <template #ready>
      <RunOnChoice
        v-if="showDevices"
        :options="settings.deviceOptions"
        :checked="settings.checkedDevice.id"
        @choose="settings.setLocalDevice"
      />
      <div v-if="lastRun" class="last-run">
        <p>{{ lastRun.line }}</p>
        <RunTimings :items="lastRun.timings" />
      </div>
    </template>
  </ModelPackSection>
</template>

<style scoped>
.last-run {
  display: grid;
  gap: var(--space-2);
}
</style>
