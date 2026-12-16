<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import { formatDownloadSize } from '../../domain/filecheck';
import { cardLabel } from '../../domain/gpuCard';
import { useLocalModelStore, type LocalModelOutcome } from '../../stores/localModel';
import { useSettingsStore } from '../../stores/settings';
import { useConfirm } from '../composables/useConfirm';
import AccordionBand from './AccordionBand.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import ErrorDetails from './ErrorDetails.vue';

// Settings' band for Gemma on this computer (Phase 40, decision 12), desktop only: SettingsView renders it only when
// `__DESKTOP__` is true. Download, its progress and Cancel, Remove; one state at a time (D13). Gemma runs only on a
// graphics card, so Download is offered only when one is listed, and **Run on** only when there are two.
const store = useLocalModelStore();
const settings = useSettingsStore();
const { confirm, dialog: confirmDialog } = useConfirm();

const id = useId();
const ids = {
  progress: `${id}-progress`,
  size: `${id}-size`,
  device: `${id}-device`,
};
const action = useTemplateRef<HTMLButtonElement>('action');
const cancelButton = useTemplateRef<HTMLButtonElement>('cancelButton');

type View = 'checking' | 'downloading' | 'missing' | 'outdated' | 'damaged' | 'cpu' | 'ready';

const view = computed<View>(() => {
  const status = store.status;
  if (store.busy === 'downloading' || status?.state === 'downloading') return 'downloading';
  if (!status) return 'checking';
  if (status.state === 'unusable') return status.reason;
  return status.state;
});

/** Whether the card list has been asked for: until then, no card isn't known to mean none. */
const listed = ref(false);
const hasCard = computed(() => settings.llmDeviceOptions.length > 0);
const showDevices = computed(() => settings.llmDeviceOptions.length > 1);

/** The file is in, and Rust is reading it all again to check its hash: a while for 14 GB. */
const checkingFile = computed(() => store.progress?.checked != null);

/** "3.1 GB of 14.4 GB" while downloading; then the check's own words, its progress on the bar. */
const progressText = computed(() => {
  const p = store.progress;
  if (!p) return '';
  if (checkingFile.value) return 'Checking the download…';
  return `${formatDownloadSize(p.received)} of ${formatDownloadSize(p.total, true)}`;
});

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

/** Closed each time Settings opens, like the other bands. A failure while Settings is open opens it, to show the error. */
const open = ref(false);
watch(
  () => store.error,
  (error) => {
    if (error) open.value = true;
  },
);

/** For screen readers only: the start and the end, not every tick. A failure is announced by its own alert. */
const announcement = ref('');
const DONE: Partial<Record<LocalModelOutcome, string>> = {
  installed: 'Gemma installed.',
  cancelled: 'Download cancelled.',
  removed: 'Gemma removed.',
};

watch(checkingFile, (now) => {
  if (now) announcement.value = 'Checking the download.';
});

onMounted(() => {
  void store.refresh();
  // Gemma needs a card, so the band asks for them whenever Settings opens (decision 12).
  void settings.refreshDevices().finally(() => {
    listed.value = true;
  });
});

/** Focus stays here when the button pressed goes away: Cancel while downloading, then the state's own button. */
async function focusAction(): Promise<void> {
  await nextTick();
  (action.value ?? cancelButton.value)?.focus();
}

async function download(): Promise<void> {
  announcement.value = 'Downloading Gemma.';
  const done = store.download();
  await nextTick();
  cancelButton.value?.focus();
  const outcome = await done;
  announcement.value = DONE[outcome] ?? '';
  await focusAction();
}

async function remove(): Promise<void> {
  announcement.value = '';
  const ok = await confirm({
    title: 'Remove Gemma?',
    message: `To use it again, you'll need to download it again (${store.size}).`,
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!ok) return;
  const outcome = await store.remove();
  announcement.value = DONE[outcome] ?? '';
  await focusAction();
}
</script>

<template>
  <AccordionBand
    v-model:open="open"
    title="Analyse on this computer"
    :aria-busy="view === 'checking' || !listed"
  >
    <div v-if="view === 'downloading'" class="downloading">
      <p :id="ids.progress">{{ progressText }}</p>
      <progress
        class="progress"
        :aria-labelledby="ids.progress"
        :value="store.progress?.checked ?? store.progress?.received ?? 0"
        :max="store.progress?.total || 1"
      />
      <div v-if="store.busy === 'downloading'">
        <button ref="cancelButton" type="button" class="button" @click="store.cancel">
          Cancel
        </button>
      </div>
    </div>

    <template v-else-if="view === 'ready'">
      <p>Gemma is installed.</p>
      <fieldset v-if="showDevices" class="run-on">
        <legend class="legend">Run on</legend>
        <div class="choices">
          <label v-for="option in settings.llmDeviceOptions" :key="option.id" class="choice">
            <input
              type="radio"
              :name="ids.device"
              :value="option.id"
              :checked="option.id === settings.checkedLlmDevice?.id"
              @change="settings.setLlmDevice(option.choice)"
              @click="settings.setLlmDevice(option.choice)"
            />
            {{ option.label }}
          </label>
        </div>
      </fieldset>
      <details v-if="timings">
        <summary>Timings</summary>
        <dl class="timings">
          <template v-for="item in timings" :key="item.label">
            <dt>{{ item.label }}</dt>
            <dd>{{ item.value }}</dd>
          </template>
        </dl>
      </details>
      <div>
        <button
          ref="action"
          type="button"
          class="button"
          :disabled="store.busy !== null"
          @click="remove"
        >
          Remove Gemma
        </button>
      </div>
    </template>

    <template v-else-if="view === 'cpu'">
      <p>This computer can't run Gemma.</p>
    </template>

    <template v-else-if="view !== 'checking' && listed">
      <p v-if="view === 'missing'">
        Translates, summarises and answers questions without sending anything, using Google's Gemma
        4.
      </p>
      <p v-else-if="view === 'outdated'">This version of DeScribe needs a newer Gemma.</p>
      <p v-else>Gemma's file is damaged.</p>
      <div v-if="hasCard" class="action">
        <button
          ref="action"
          type="button"
          class="button"
          :aria-describedby="ids.size"
          :disabled="store.busy !== null"
          @click="download"
        >
          {{ view === 'damaged' ? 'Download again' : 'Download Gemma' }}
        </button>
        <span :id="ids.size" class="hint">{{ store.size }} from huggingface.co</span>
      </div>
      <p v-else>Gemma needs a graphics card, and DeScribe didn't find one.</p>
    </template>

    <template v-if="store.error && view !== 'downloading'">
      <p class="error" role="alert">{{ store.error.userMessage }}</p>
      <ErrorDetails :error="store.error" />
    </template>
    <template #always>
      <span class="visually-hidden" role="status" aria-live="polite">{{ announcement }}</span>
      <ConfirmDialog v-bind="confirmDialog" />
    </template>
  </AccordionBand>
</template>

<style scoped>
.run-on {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
}

.legend {
  padding: 0;
  font-weight: 600;
}

.choices {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-5);
}

.choice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  cursor: pointer;
}

.choice input {
  margin: 0;
  accent-color: var(--color-accent);
}

.timings {
  display: grid;
  grid-template-columns: max-content auto;
  gap: var(--space-1) var(--space-4);
  margin: var(--space-2) 0 0;
  font-variant-numeric: tabular-nums;
}

.timings dt {
  color: var(--color-text-muted);
}

.timings dd {
  margin: 0;
}

.downloading {
  display: grid;
  gap: var(--space-2);
}

.progress {
  width: min(100%, 30rem);
  height: 0.75rem;
  accent-color: var(--color-accent);
}

.action {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-3);
}

.error {
  color: var(--color-danger);
}
</style>
