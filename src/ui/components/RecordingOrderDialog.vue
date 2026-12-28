<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch, type Ref } from 'vue';
import { formatBytes } from '../../domain/filecheck';
import {
  byName,
  MAX_SESSION_FILES,
  MAX_SESSION_NAME_LENGTH,
  sessionNameFor,
} from '../../domain/sessionSource';
import { newRecording, type ChosenRecording } from '../../stores/recording';
import { createProbedRecordings } from '../../stores/recording/probedRecordings';
import { ACCEPTED_FILES, useFileChooser } from '../composables/useFileChooser';
import { useModalDialog } from '../composables/useModalDialog';
import { useReorder } from '../composables/useReorder';
import IconGrip from '../icons/IconGrip.vue';
import IconMoveDown from '../icons/IconMoveDown.vue';
import IconMoveUp from '../icons/IconMoveUp.vue';
import IconRemove from '../icons/IconRemove.vue';
import { lengthText } from '../recordingLength';
import ErrorDetails from './ErrorDetails.vue';

// The order window (DECISIONS.md D92): the order and the name of a session made from several recordings. It edits a draft
// of its own and is open for as long as it is mounted. Only Done hands anything over.
// Rows are moved by dragging their handle, or with their buttons: those are the way for a keyboard and a screen reader,
// so the handle is hidden from both.
const props = defineProps<{ recordings: readonly ChosenRecording[]; name: string }>();
const emit = defineEmits<{
  done: [recordings: readonly ChosenRecording[], name: string];
  cancel: [];
}>();

const id = useId();
const ids = { title: `${id}-title`, name: `${id}-name` };
const dialogEl = useTemplateRef<HTMLDialogElement>('dialog');
const nameInput = useTemplateRef<HTMLInputElement>('nameInput');
const listEl = useTemplateRef<HTMLElement>('list');
const addButton = useTemplateRef<HTMLButtonElement>('addButton');

const { recordings: draft, checks, set } = createProbedRecordings();
set(props.recordings);

const { onCancelEvent, onClose } = useModalDialog(dialogEl, () => true, {
  focusOnOpen: () => nameInput.value ?? addButton.value,
  onCancel: () => emit('cancel'),
});

// --- Name -------------------------------------------------------------------------------------------

const firstName = computed(() =>
  sessionNameFor(
    '',
    draft.value.map((entry) => entry.file),
  ),
);
/** Null while the name follows the first file. */
const typed = ref(props.name === firstName.value ? null : props.name || null);
const shownName = computed(() => typed.value ?? firstName.value);

function onNameInput(event: Event): void {
  typed.value = (event.target as HTMLInputElement).value;
}

/** Left empty, it is the first file's name again. */
function onNameBlur(): void {
  if (typed.value?.trim() === '') typed.value = null;
}

/** Enter in the name is Done, but not the Enter that is still held down from opening the window. */
function onNameEnter(event: KeyboardEvent): void {
  if (event.repeat) event.preventDefault();
}

// --- What a screen reader hears ---------------------------------------------------------------------

const announcement = ref('');
const problem = ref('');

/** Cleared first, so the same text is read again. */
async function announce(text: string, region: Ref<string> = announcement): Promise<void> {
  region.value = '';
  await nextTick();
  region.value = text;
}

const errorsOf = (entryId: string) => checks.value.get(entryId)?.errors ?? [];
/** Files whose errors were known when the window opened, or have been read out. */
const told = new Set([...checks.value.keys()]);
watch(checks, (now) => {
  const news = draft.value.filter((entry) => now.has(entry.id) && !told.has(entry.id));
  for (const entry of news) told.add(entry.id);
  const errors = news.flatMap((entry) =>
    errorsOf(entry.id).map((error) => `${entry.file.name}: ${error}`),
  );
  if (errors.length > 0) void announce(errors.join(' '), problem);
});

// --- The list ---------------------------------------------------------------------------------------

function move(entryId: string, to: number): void {
  const entry = draft.value.find((r) => r.id === entryId);
  if (!entry || to < 0 || to >= draft.value.length) return;
  const next = draft.value.filter((r) => r !== entry);
  next.splice(to, 0, entry);
  set(next);
  void announce(`${entry.file.name}, ${to + 1} of ${next.length}`);
}

/** Moves with a row's button. The row can lose focus as it moves in the page, so the button gets it back. */
async function moveWithButton(event: Event, entryId: string, to: number): Promise<void> {
  const button = event.currentTarget as HTMLElement;
  move(entryId, to);
  await nextTick();
  button.focus();
}

async function remove(entry: ChosenRecording, index: number): Promise<void> {
  failure.value = null;
  const next = draft.value.filter((r) => r.id !== entry.id);
  set(next);
  void announce(`${entry.file.name} removed, ${next.length} left`);
  await nextTick();
  const row = listEl.value?.children[Math.min(index, next.length - 1)];
  (row?.querySelector<HTMLElement>('.remove') ?? addButton.value)?.focus();
}

const { failure, choose, onChange } = useFileChooser({
  input: useTemplateRef<HTMLInputElement>('input'),
  multiple: () => true,
  room: () => MAX_SESSION_FILES - draft.value.length,
  onFiles: (files) => void add(files),
});

async function add(files: File[]): Promise<void> {
  set([...draft.value, ...byName(files).map(newRecording)]);
  void announce(files.length === 1 ? '1 file added' : `${files.length} files added`);
  await nextTick();
  if (listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight;
}

const { draggingId, landing, onPointerDown } = useReorder({
  list: listEl,
  ids: () => draft.value.map((entry) => entry.id),
  onMove: move,
});

function done(): void {
  if (draft.value.length > 0) emit('done', draft.value, typed.value ?? '');
}
</script>

<template>
  <dialog
    ref="dialog"
    class="order-dialog"
    :aria-labelledby="ids.title"
    @cancel="onCancelEvent"
    @close="onClose"
  >
    <form class="form" @submit.prevent="done">
      <h2 :id="ids.title" class="title">Order the recordings</h2>

      <!-- One recording has no name of its own. -->
      <div v-if="draft.length > 1" class="name-row">
        <label :for="ids.name">Name</label>
        <input
          :id="ids.name"
          ref="nameInput"
          class="control"
          autocomplete="off"
          :maxlength="MAX_SESSION_NAME_LENGTH"
          :placeholder="firstName"
          :value="shownName"
          @input="onNameInput"
          @blur="onNameBlur"
          @keydown.enter="onNameEnter"
        />
      </div>

      <ol v-if="draft.length > 0" ref="list" class="list">
        <li
          v-for="(entry, index) in draft"
          :key="entry.id"
          class="row"
          :class="{
            dragging: draggingId === entry.id,
            'line-above': landing === index,
            'line-below': landing === draft.length && index === draft.length - 1,
          }"
        >
          <!-- `mousedown`: pressing the handle leaves the focus where it is. -->
          <span
            class="handle"
            aria-hidden="true"
            @pointerdown="onPointerDown($event, entry.id)"
            @mousedown.prevent
          >
            <IconGrip />
          </span>
          <span class="number" aria-hidden="true">{{ index + 1 }}</span>
          <div class="what">
            <p class="file-name">{{ entry.file.name }}</p>
            <p class="meta">{{ lengthText(entry) }} · {{ formatBytes(entry.file.size) }}</p>
            <p v-for="error in errorsOf(entry.id)" :key="error" class="error">
              <span class="visually-hidden">Error: </span>{{ error }}
            </p>
            <p v-for="warning in checks.get(entry.id)?.warnings" :key="warning" class="warning">
              <span class="visually-hidden">Warning: </span>{{ warning }}
            </p>
          </div>
          <div class="row-actions">
            <!-- Not `disabled` at the ends: that would take the focus from someone moving a file step by step. -->
            <button
              type="button"
              class="row-button"
              :aria-label="`Move ${entry.file.name} up`"
              :aria-disabled="index === 0"
              @click="moveWithButton($event, entry.id, index - 1)"
            >
              <IconMoveUp />
              <span class="icon-tip" aria-hidden="true">Move up</span>
            </button>
            <button
              type="button"
              class="row-button"
              :aria-label="`Move ${entry.file.name} down`"
              :aria-disabled="index === draft.length - 1"
              @click="moveWithButton($event, entry.id, index + 1)"
            >
              <IconMoveDown />
              <span class="icon-tip" aria-hidden="true">Move down</span>
            </button>
            <button
              type="button"
              class="row-button remove"
              :aria-label="`Remove ${entry.file.name}`"
              @click="remove(entry, index)"
            >
              <IconRemove />
              <span class="icon-tip" aria-hidden="true">Remove</span>
            </button>
          </div>
        </li>
      </ol>

      <div v-if="failure" class="failure">
        <p class="error" role="alert">{{ failure.userMessage }}</p>
        <ErrorDetails :error="failure" />
      </div>

      <div class="actions">
        <input
          ref="input"
          type="file"
          :accept="ACCEPTED_FILES"
          multiple
          hidden
          @change="onChange"
        />
        <button ref="addButton" type="button" class="button add" @click="choose">Add files…</button>
        <button type="button" class="button quiet" @click="emit('cancel')">Cancel</button>
        <button type="submit" class="button button-primary" :disabled="draft.length === 0">
          Done
        </button>
      </div>

      <!-- In the dialog: a screen reader doesn't read what is behind it. -->
      <p class="visually-hidden" role="status">{{ announcement }}</p>
      <p class="visually-hidden" role="status">{{ problem }}</p>
    </form>
  </dialog>
</template>

<style scoped>
.order-dialog {
  --ease: cubic-bezier(0.22, 1, 0.36, 1);

  width: min(40rem, calc(100vw - 2 * var(--space-4)));
  max-height: calc(100dvh - 2 * var(--space-4));
  padding: 0;
  overflow: hidden;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text);
  transition:
    opacity 160ms var(--ease),
    translate 240ms var(--ease);
}

.order-dialog[open] {
  display: flex;
}

.order-dialog::backdrop {
  background: var(--color-backdrop);
  transition: background-color 160ms var(--ease);
}

@starting-style {
  .order-dialog[open] {
    opacity: 0;
    translate: 0 0.5rem;
  }

  .order-dialog[open]::backdrop {
    background: transparent;
  }
}

/* The list scrolls, and the name and the buttons stay. In a very low window the whole form scrolls. */
.form {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
  padding: var(--space-5);
  overflow-y: auto;
}

.title {
  font-size: var(--font-size-lg);
  line-height: 1.25;
}

.name-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-3);
  align-items: center;
}

.name-row .control {
  width: 100%;
  font-weight: 600;
}

.list {
  flex: 0 1 auto;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;
}

.list:has(.row + .row) {
  min-height: 8rem;
}

.row {
  position: relative;
  display: grid;
  grid-template-columns: auto 1.5rem minmax(0, 1fr) auto;
  gap: var(--space-2);
  align-items: start;
  padding-block: var(--space-2);
}

.row + .row {
  border-top: 1px solid var(--color-border);
}

.row.dragging {
  background: var(--color-surface);
}

.row.dragging > :not(.handle) {
  opacity: 0.5;
}

/* Where the dragged file will land. */
.row.line-above::before,
.row.line-below::after {
  position: absolute;
  z-index: 1;
  inset-inline: 0;
  height: 3px;
  border-radius: var(--radius-pill);
  background: var(--color-accent);
  content: '';
  pointer-events: none;
}

.row.line-above::before {
  top: -2px;
}

.row.line-above:first-child::before {
  top: 0;
}

.row.line-below::after {
  bottom: 0;
}

.handle {
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  margin-inline-end: calc(-1 * var(--space-3));
  color: var(--color-text-muted);
  cursor: grab;
  touch-action: none;
  user-select: none;
}

.handle:hover {
  color: var(--color-text);
}

.dragging .handle {
  color: var(--color-accent);
  cursor: grabbing;
}

.handle svg,
.row-button svg {
  width: 1.25rem;
  height: 1.25rem;
}

.number {
  line-height: 2rem;
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
  text-align: end;
}

.what {
  padding-top: calc((2rem - 1lh) / 2);
  overflow-wrap: anywhere;
}

.file-name {
  font-weight: 600;
}

.meta {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
}

.error,
.warning {
  font-size: var(--font-size-sm);
}

.error {
  color: var(--color-danger);
}

.warning {
  color: var(--color-warning);
}

.row-actions {
  display: flex;
}

.row-button {
  position: relative;
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: var(--color-text-muted);
  cursor: pointer;
}

.row-button:hover {
  background: var(--color-button-hover);
  color: var(--color-accent);
}

/* Inside the row, or the list's edge would cut it off. */
.row-button:focus-visible {
  outline-offset: -2px;
}

.row-button[aria-disabled='true'] {
  background: none;
  color: var(--color-border);
  cursor: default;
}

/* Beside the button: above it, the list's edge would cut the first row's. */
.row-button .icon-tip {
  top: 50%;
  right: calc(100% + var(--space-1));
  bottom: auto;
  left: auto;
  transform: translateY(-50%);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
}

.add {
  margin-inline-end: auto;
}

.quiet {
  border-color: transparent;
}

@media (prefers-reduced-motion: reduce) {
  .order-dialog,
  .order-dialog::backdrop {
    transition: none;
  }
}

@media (max-width: 40rem) {
  .form {
    padding: var(--space-4);
  }

  /* The buttons go under the file, so its name keeps the width. */
  .row {
    grid-template-columns: auto 1.5rem minmax(0, 1fr);
  }

  .row-actions {
    grid-column: 3;
    margin-inline-start: calc(-1 * var(--space-2));
  }

  .row-button .icon-tip {
    display: none;
  }
}
</style>
