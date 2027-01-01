<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useTemplateRef } from 'vue';
import { MAX_SESSION_FILES } from '../../domain/sessionSource';
import { useDesktopRecordingStore } from '../../stores/desktopRecording';
import { ACCEPTED_FILES, useFileChooser } from '../composables/useFileChooser';
import { isDialogOpen } from '../composables/useModalDialog';
import ErrorDetails from './ErrorDetails.vue';

// Where recordings are chosen or dropped: one, or with `multiple` up to a session's 20. It passes them on together, or
// says why it took none. The parent owns them, and can show them in the zone through the slot, which replaces the prompt
// and the button and gets `choose`.
// `compact` is a one-line picker: AudioBar's Attach.
// In the desktop app the files come from Rust (DECISIONS.md D53): files dropped on the window arrive with where they
// landed, so they count only on the zone, as a browser drop would.
const props = withDefaults(
  defineProps<{
    multiple?: boolean;
    compact?: boolean;
    prompt?: string;
    chooseLabel?: string;
  }>(),
  {
    multiple: false,
    compact: false,
    prompt: 'Drag an audio or video file here, or',
    chooseLabel: 'Choose file…',
  },
);
const emit = defineEmits<{ select: [files: File[]] }>();
defineSlots<{ default?: (props: { choose: () => Promise<void> }) => unknown }>();

const chooseButton = useTemplateRef<HTMLButtonElement>('chooseButton');
const zone = useTemplateRef<HTMLDivElement>('zone');
const { failure, take, choose, onChange } = useFileChooser({
  input: useTemplateRef<HTMLInputElement>('input'),
  multiple: () => props.multiple,
  room: () => (props.multiple ? MAX_SESSION_FILES : 1),
  onFiles: (files) => emit('select', files),
});
defineExpose({
  focus: () => chooseButton.value?.focus(),
  /** For when the parent's recordings change another way, and why the last choice was refused no longer matters. */
  clearFailure: () => {
    failure.value = null;
  },
});

const desktop = __DESKTOP__ ? useDesktopRecordingStore() : null;
const htmlDragging = ref(false);
/** Not behind an open dialog, where a drop is ignored. */
const dragging = computed(
  () => htmlDragging.value || ((desktop?.dragging ?? false) && !isDialogOpen()),
);
let dragDepth = 0;
let stopDesktopDrops: (() => void) | null = null;

const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;

function onDragEnter(event: DragEvent): void {
  if (!carriesFiles(event)) return;
  dragDepth++;
  htmlDragging.value = true;
}

function onDragLeave(): void {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) htmlDragging.value = false;
}

function onDragOver(event: DragEvent): void {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
}

function onDrop(event: DragEvent): void {
  event.preventDefault();
  dragDepth = 0;
  htmlDragging.value = false;
  const dropped = Array.from(event.dataTransfer?.files ?? []);
  if (dropped.length > 0 && !isDialogOpen()) take({ files: dropped });
}

// A file dropped next to the zone would make the browser open it and leave the app.
function blockStrayDrop(event: DragEvent): void {
  if (event.defaultPrevented) return; // handled by the zone
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'none';
}

onMounted(() => {
  window.addEventListener('dragover', blockStrayDrop);
  window.addEventListener('drop', blockStrayDrop);
  stopDesktopDrops =
    desktop?.onDrop((drop) => {
      if (isDialogOpen()) return; // the zone is behind it
      const rect = zone.value?.getBoundingClientRect();
      const { x, y } = drop;
      if (!rect || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return;
      take(drop);
    }) ?? null;
});

onBeforeUnmount(() => {
  window.removeEventListener('dragover', blockStrayDrop);
  window.removeEventListener('drop', blockStrayDrop);
  stopDesktopDrops?.();
});
</script>

<template>
  <div class="file-drop">
    <input
      ref="input"
      type="file"
      :accept="ACCEPTED_FILES"
      :multiple="multiple"
      hidden
      @change="onChange"
    />

    <div
      ref="zone"
      class="zone"
      :class="{ 'is-dragging': dragging, 'is-compact': compact }"
      data-testid="drop-zone"
      @dragenter="onDragEnter"
      @dragover="onDragOver"
      @dragleave="onDragLeave"
      @drop="onDrop"
    >
      <slot :choose="choose">
        <p v-if="prompt" class="prompt">{{ prompt }}</p>
        <button ref="chooseButton" type="button" class="button" @click="choose">
          {{ chooseLabel }}
        </button>
      </slot>
    </div>

    <template v-if="failure">
      <p class="error" role="alert">{{ failure.userMessage }}</p>
      <ErrorDetails :error="failure" />
    </template>
  </div>
</template>

<style scoped>
.file-drop {
  display: grid;
  gap: var(--space-2);
}

/* A filled well; a dragged file rings it in the accent colour. */
.zone {
  display: grid;
  justify-items: start;
  gap: var(--space-3);
  padding: var(--space-5);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  box-shadow: inset 0 0 0 2px transparent;
  transition:
    box-shadow 0.2s ease-out,
    background-color 0.2s ease-out;
  --color-button: var(--color-raised);
}

.zone.is-dragging {
  background: var(--color-bg);
  --color-button: var(--color-surface);
  box-shadow: inset 0 0 0 2px var(--color-accent);
}

.zone.is-compact {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: var(--space-2) var(--space-3);
}

@media (prefers-reduced-motion: reduce) {
  .zone {
    transition: none;
  }
}

.prompt {
  color: var(--color-text-muted);
}

.error {
  color: var(--color-danger);
}
</style>
