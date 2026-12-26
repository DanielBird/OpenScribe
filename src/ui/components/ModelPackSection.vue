<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import { formatDownloadSize } from '../../domain/filecheck';
import type { ModelPackStore, PackOutcome } from '../../stores/modelPack';
import { useConfirm } from '../composables/useConfirm';
import AccordionBand from './AccordionBand.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import ErrorDetails from './ErrorDetails.vue';

// Settings' band for one model pack (DECISIONS.md D88), for SpeechPackSection and LocalModelSection. Download, its
// progress and Cancel, Remove; one state at a time (D13). What only one pack has, once it is installed, goes in `ready`.
const props = defineProps<{
  title: string;
  store: ModelPackStore;
  words: {
    installed: string;
    missing: string;
    outdated: string;
    damaged: string;
    /** The processor can't run the engine. */
    cpu: string;
    download: string;
    remove: string;
    removeTitle: string;
    /** What the user gives up, with the size of a new download. */
    removeMessage: (size: string) => string;
    /** For screen readers. */
    announce: { downloading: string; installed: string; removed: string };
  };
  /** Whether the pack can be used here isn't known yet, so a download isn't offered. */
  checking?: boolean;
  /** Why it can't be used here, in place of Download. */
  unavailable?: string | null;
}>();

const id = useId();
const ids = { progress: `${id}-progress`, size: `${id}-size` };
const action = useTemplateRef<HTMLButtonElement>('action');
const cancelButton = useTemplateRef<HTMLButtonElement>('cancelButton');
const { confirm, dialog: confirmDialog } = useConfirm();

type View = 'checking' | 'downloading' | 'missing' | 'outdated' | 'damaged' | 'cpu' | 'ready';

const view = computed<View>(() => {
  const status = props.store.status;
  if (props.store.busy === 'downloading' || status?.state === 'downloading') return 'downloading';
  if (!status) return 'checking';
  if (status.state === 'unusable') return status.reason;
  return status.state;
});

/** A file is in, and Rust is reading it all again to check its hash: a while for Gemma's 14 GB. */
const checkingFile = computed(() => props.store.progress?.checked != null);

/** "340 MB of 0.8 GB" while downloading; then the check's own words, its progress on the bar. */
const progressText = computed(() => {
  const p = props.store.progress;
  if (!p) return '';
  if (checkingFile.value) return 'Checking the download…';
  return `${formatDownloadSize(p.received)} of ${formatDownloadSize(p.total, true)}`;
});

/** Closed each time Settings opens, like the other bands. A failure while Settings is open opens it, to show the error. */
const open = ref(false);
watch(
  () => props.store.error,
  (error) => {
    if (error) open.value = true;
  },
);

/** For screen readers only: the start and the end, not every tick. A failure is announced by its own alert. */
const announcement = ref('');

function announceEnd(outcome: PackOutcome): void {
  const { installed, removed } = props.words.announce;
  const ends: Partial<Record<PackOutcome, string>> = {
    installed,
    removed,
    cancelled: 'Download cancelled.',
  };
  announcement.value = ends[outcome] ?? '';
}

watch(checkingFile, (now) => {
  if (now) announcement.value = 'Checking the download.';
});

onMounted(() => {
  void props.store.refresh();
});

/** Focus stays here when the button pressed goes away: Cancel while downloading, then the state's own button. */
async function focusAction(): Promise<void> {
  await nextTick();
  (action.value ?? cancelButton.value)?.focus();
}

async function download(): Promise<void> {
  announcement.value = props.words.announce.downloading;
  const done = props.store.download();
  await nextTick();
  cancelButton.value?.focus();
  announceEnd(await done);
  await focusAction();
}

async function remove(): Promise<void> {
  announcement.value = '';
  const ok = await confirm({
    title: props.words.removeTitle,
    message: props.words.removeMessage(props.store.size),
    confirmLabel: 'Remove',
    danger: true,
  });
  if (!ok) return;
  announceEnd(await props.store.remove());
  await focusAction();
}
</script>

<template>
  <AccordionBand v-model:open="open" :title="title" :aria-busy="view === 'checking' || checking">
    <div v-if="view === 'downloading'" class="downloading">
      <p :id="ids.progress">{{ progressText }}</p>
      <progress
        class="progress"
        :aria-labelledby="ids.progress"
        :value="store.progress?.checked ?? store.progress?.received ?? 0"
        :max="store.progress?.total || 1"
      />
      <div v-if="store.busy === 'downloading'">
        <button ref="cancelButton" type="button" class="button" @click="store.cancel()">
          Cancel
        </button>
      </div>
    </div>

    <template v-else-if="view === 'ready'">
      <p>{{ words.installed }}</p>
      <slot name="ready" />
      <div>
        <button
          ref="action"
          type="button"
          class="button"
          :disabled="store.busy !== null"
          @click="remove"
        >
          {{ words.remove }}
        </button>
      </div>
    </template>

    <p v-else-if="view === 'cpu'">{{ words.cpu }}</p>

    <template v-else-if="view !== 'checking' && !checking">
      <p>{{ words[view] }}</p>
      <p v-if="unavailable">{{ unavailable }}</p>
      <div v-else class="action">
        <button
          ref="action"
          type="button"
          class="button"
          :aria-describedby="ids.size"
          :disabled="store.busy !== null"
          @click="download"
        >
          {{ view === 'damaged' ? 'Download again' : words.download }}
        </button>
        <span :id="ids.size" class="hint">{{ store.size }} from huggingface.co</span>
      </div>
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
