<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { cardLabel } from '../../domain/gpuCard';
import { useLocalModelStore } from '../../stores/localModel';
import { useSettingsStore } from '../../stores/settings';
import ModelPackSection from './ModelPackSection.vue';
import RunOnChoice from './RunOnChoice.vue';
import RunTimings from './RunTimings.vue';

// Settings' band for Gemma on this computer (Phase 40, decision 12), desktop only: SettingsView renders it only when
// `__DESKTOP__` is true. The download and removal are ModelPackSection's. Gemma runs only on a graphics card, so Download
// is offered only when one is listed, and **Run on** only when there are two.
const store = useLocalModelStore();
const settings = useSettingsStore();

const WORDS = {
  installed: 'Gemma is installed.',
  missing:
    "Translates, summarises and answers questions without sending anything, using Google's Gemma 4.",
  outdated: 'This version of DeScribe needs a newer Gemma.',
  damaged: "Gemma's file is damaged.",
  cpu: "This computer can't run Gemma.",
  download: 'Download Gemma',
  remove: 'Remove Gemma',
  removeTitle: 'Remove Gemma?',
  removeMessage: (size: string) => `To use it again, you'll need to download it again (${size}).`,
  announce: {
    downloading: 'Downloading Gemma.',
    installed: 'Gemma installed.',
    removed: 'Gemma removed.',
  },
};
const NO_CARD = "Gemma needs a graphics card, and DeScribe didn't find one.";

/** Whether the card list has been asked for: until then, no card isn't known to mean none. */
const listed = ref(false);
const hasCard = computed(() => settings.llmDeviceOptions.length > 0);
const showDevices = computed(() => settings.llmDeviceOptions.length > 1);

const PLACEMENT = { card: 'On the card', 'experts-on-processor': 'Experts on the processor' };

/** The last request's Timings, for whoever helps when Gemma is slow (decision 12). */
const timings = computed(() => {
  const run = store.lastRun;
  if (!run) return null;
  const t = run.timings;
  const u = run.usage;
  const rate = (perSec: number) => `${perSec.toFixed(1)} tokens/s`;
  return [
    { label: 'Ran on', value: cardLabel(t.card) },
    {
      label: 'Placement',
      value: t.cardExpertLayers
        ? `${PLACEMENT[t.placement]}, except the last ${t.cardExpertLayers} layers'`
        : PLACEMENT[t.placement],
    },
    { label: 'Loading', value: t.loadedNow ? `${t.loadSec.toFixed(1)} s` : 'Already loaded' },
    {
      label: 'Read',
      value: `${u.promptTokens.toLocaleString('en')} tokens (${u.cachedTokens.toLocaleString('en')} reused), ${rate(t.promptPerSec)}`,
    },
    {
      label: 'Written',
      value: `${u.outputTokens.toLocaleString('en')} tokens, ${rate(t.outputPerSec)}`,
    },
    // Only when it happened: each refusal draws the token again over the whole vocabulary.
    ...(t.grammarRefusals
      ? [
          {
            label: 'Redrawn',
            value: `${t.grammarRefusals.toLocaleString('en')} tokens the format refused`,
          },
        ]
      : []),
  ];
});

onMounted(() => {
  // Gemma needs a card, so the band asks for them whenever Settings opens (decision 12).
  void settings.refreshDevices().finally(() => {
    listed.value = true;
  });
});
</script>

<template>
  <ModelPackSection
    title="Analyse on this computer"
    :store="store"
    :words="WORDS"
    :checking="!listed"
    :unavailable="hasCard ? null : NO_CARD"
  >
    <template #ready>
      <RunOnChoice
        v-if="showDevices"
        :options="settings.llmDeviceOptions"
        :checked="settings.checkedLlmDevice?.id"
        @choose="settings.setLlmDevice"
      />
      <RunTimings v-if="timings" :items="timings" />
    </template>
  </ModelPackSection>
</template>
