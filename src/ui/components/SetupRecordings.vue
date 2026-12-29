<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef } from 'vue';
import { formatBytes } from '../../domain/filecheck';
import { byName } from '../../domain/sessionSource';
import { newRecording, useRecordingStore, type ChosenRecording } from '../../stores/recording';
import { lengthText, totalLengthText } from '../recordingLength';
import FileDrop from './FileDrop.vue';
import RecordingOrderDialog from './RecordingOrderDialog.vue';

// Setup's recordings (DECISIONS.md D92): where they are chosen, what was chosen, and what is wrong with it. One file goes
// straight to the store. Several go through the order window first, and nothing here changes until its Done.
const recording = useRecordingStore();

const drop = useTemplateRef<InstanceType<typeof FileDrop>>('drop');
const chooseButton = useTemplateRef<HTMLButtonElement>('chooseButton');
const editButton = useTemplateRef<HTMLButtonElement>('editButton');

/** What the order window starts with. Null while it is closed. */
const ordering = shallowRef<{ recordings: readonly ChosenRecording[]; name: string } | null>(null);

const several = computed(() => recording.recordings.length > 1);
const only = computed(() => (several.value ? undefined : recording.recordings[0]));

/** One recording's errors and warnings. Of several, the errors, each with its file: the order window has the rest. */
const issues = computed(() =>
  recording.recordings.flatMap(({ id, file }) => {
    const check = recording.checks.get(id);
    if (!check) return [];
    if (several.value) {
      return check.errors.map((error) => ({ kind: 'Error', text: `${file.name}: ${error}` }));
    }
    return [
      ...check.errors.map((text) => ({ kind: 'Error', text })),
      ...check.warnings.map((text) => ({ kind: 'Warning', text })),
    ];
  }),
);

function onSelect(files: File[]): void {
  if (ordering.value) return; // a choice that took so long that the window was opened meanwhile
  const chosen = byName(files).map(newRecording);
  if (chosen.length > 1) ordering.value = { recordings: chosen, name: '' };
  else recording.setRecordings(chosen, '');
}

function editOrder(): void {
  drop.value?.clearFailure();
  ordering.value = { recordings: recording.recordings, name: recording.sessionName };
}

/** The button that chooses is another one before and after there are recordings. */
async function focusChoose(): Promise<void> {
  await nextTick();
  if (chooseButton.value) chooseButton.value.focus();
  else drop.value?.focus();
}

async function onDone(recordings: readonly ChosenRecording[], name: string): Promise<void> {
  recording.setRecordings(recordings, name);
  ordering.value = null;
  // The button that opened the window can be gone.
  await nextTick();
  if (editButton.value) editButton.value.focus();
  else await focusChoose();
}

async function onCancel(): Promise<void> {
  ordering.value = null;
  await nextTick();
  // The window gave focus back to what had it. After a drop, that is no button of these.
  if (document.activeElement !== editButton.value) await focusChoose();
}

function remove(): void {
  drop.value?.clearFailure();
  recording.clear();
  void focusChoose();
}

/** Enter held down in the window would press this button as soon as it gets focus, and open the window again. */
function ignoreHeldKey(event: KeyboardEvent): void {
  if (event.repeat) event.preventDefault();
}
</script>

<template>
  <div class="setup-recordings">
    <FileDrop
      ref="drop"
      multiple
      prompt="Drag audio or video files here, or"
      choose-label="Choose files…"
      @select="onSelect"
    >
      <template v-if="recording.recordings.length > 0" #default="{ choose }">
        <dl v-if="only" class="details">
          <div>
            <dt>File</dt>
            <dd class="name">{{ only.file.name }}</dd>
          </div>
          <div>
            <dt>Size</dt>
            <dd>{{ formatBytes(only.file.size) }}</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{{ lengthText(only) }}</dd>
          </div>
        </dl>
        <dl v-else class="details several">
          <div>
            <dt>Name</dt>
            <dd class="name">{{ recording.sessionName }}</dd>
          </div>
          <div>
            <dt>Files</dt>
            <dd>
              <ol class="files">
                <li v-for="entry in recording.recordings" :key="entry.id">
                  <span class="file-name">{{ entry.file.name }}</span>
                  <span class="length">{{ lengthText(entry) }}</span>
                </li>
              </ol>
            </dd>
          </div>
          <div>
            <dt>Total</dt>
            <dd>{{ totalLengthText(recording.recordings) }}</dd>
          </div>
        </dl>
        <div class="actions">
          <button
            v-if="several"
            ref="editButton"
            type="button"
            class="button"
            @keydown.enter="ignoreHeldKey"
            @click="editOrder"
          >
            Edit order…
          </button>
          <button ref="chooseButton" type="button" class="button" @click="choose">
            Choose other files…
          </button>
          <button type="button" class="button" @click="remove">Remove</button>
        </div>
      </template>
    </FileDrop>

    <div class="issues" role="status">
      <ul v-if="issues.length > 0">
        <li v-for="(issue, index) in issues" :key="index" :class="issue.kind.toLowerCase()">
          <span class="visually-hidden">{{ issue.kind }}: </span>{{ issue.text }}
        </li>
      </ul>
    </div>

    <RecordingOrderDialog
      v-if="ordering"
      :recordings="ordering.recordings"
      :name="ordering.name"
      @done="onDone"
      @cancel="onCancel"
    />
  </div>
</template>

<style scoped>
.setup-recordings {
  display: grid;
  gap: var(--space-2);
}

.details {
  display: grid;
  gap: var(--space-1);
  max-width: 100%;
  margin: 0;
  font-variant-numeric: tabular-nums;
}

.details > div {
  display: flex;
  gap: var(--space-3);
}

.details dt {
  flex: none;
  min-width: 5rem;
  color: var(--color-text-muted);
}

.details dd {
  min-width: 0;
  margin: 0;
}

.name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.files {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
  counter-reset: file;
}

.files li {
  display: grid;
  grid-template-columns: 1.5rem minmax(0, 1fr) auto;
  column-gap: var(--space-2);
  counter-increment: file;
}

.files li::before {
  color: var(--color-text-muted);
  content: counter(file);
}

.file-name {
  overflow-wrap: anywhere;
}

.length {
  padding-inline-start: var(--space-3);
  color: var(--color-text-muted);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.issues ul {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-left: var(--space-5);
}

.issues li {
  overflow-wrap: anywhere;
}

.error {
  color: var(--color-danger);
}

.warning {
  color: var(--color-warning);
}

/* The files' names need the width. */
@media (max-width: 40rem) {
  .several > div {
    display: grid;
    gap: 0;
  }
}
</style>
