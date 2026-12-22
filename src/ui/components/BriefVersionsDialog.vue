<script setup lang="ts">
import { computed, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import type { ProjectFile } from '../../domain/project';
import { projectCopyDevice } from '../../domain/sessionFiles';
import { formatDateTime } from '../../domain/transcript';
import type { FileStat } from '../../storage/folder';
import { useProjectStore, type BriefCopy } from '../../stores/project';
import { useModalDialog } from '../composables/useModalDialog';

// The brief in use beside another version of it (DECISIONS.md D78), showing only the parts that differ. The user keeps
// one. What is compared is fixed when the dialog opens, and the choice is refused if the brief has changed since.
const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const project = useProjectStore();
const id = useId();
const dialogEl = useTemplateRef<HTMLDialogElement>('dialog');
const cancelButton = useTemplateRef<HTMLButtonElement>('cancelButton');

const shown = shallowRef<{ current: ProjectFile; base: FileStat; copy: BriefCopy } | null>(null);
const message = ref('');
const conflict = ref(false);
const saving = ref(false);

function fill(): void {
  const [copy] = project.briefCopies;
  const { project: current, projectStat: base } = project;
  shown.value = copy && current && base ? { current, base, copy } : null;
  message.value = '';
  conflict.value = false;
}

// Filled before the dialog shows (useModalDialog opens it after this, with flush: 'post').
watch(
  () => props.open,
  (open) => {
    if (open) fill();
  },
  { immediate: true },
);

const { onCancelEvent, onClose } = useModalDialog(dialogEl, () => props.open, {
  focusOnOpen: () => cancelButton.value,
  onCancel: () => emit('close'),
});

/** The parts of the brief as text, in the Brief dialog's order and words. */
const partsOf = ({ name, brief }: ProjectFile) => [
  { label: 'Project Name', text: name },
  { label: 'Context', text: brief.context },
  { label: 'Research questions', text: brief.researchQuestions.join('\n') },
  { label: 'Respondent details', text: brief.metadataFields.join('\n') },
];

const versions = computed(() => {
  if (!shown.value) return [];
  const { current, copy } = shown.value;
  const mine = partsOf(current);
  const others = partsOf(copy.file);
  const differs = mine.map((part, i) => part.text !== others[i]!.text);
  const device = projectCopyDevice(copy.name);
  return [
    { use: 'current' as const, title: 'In use now', file: current, parts: mine },
    {
      use: 'copy' as const,
      title: device ? `From ${device}` : 'Other version',
      file: copy.file,
      parts: others,
    },
  ].map((v) => ({
    ...v,
    saved: formatDateTime(v.file.updatedAt),
    parts: v.parts.filter((_part, i) => differs[i]),
  }));
});

async function choose(use: 'current' | 'copy'): Promise<void> {
  if (!shown.value || saving.value) return;
  saving.value = true;
  const result = await project.settleBriefCopy(shown.value.copy, use, shown.value.base);
  saving.value = false;
  if (result.ok) {
    emit('close');
    return;
  }
  message.value = result.message;
  conflict.value = result.reason === 'changed';
}

/** Compares again with the brief as it is now. A colleague may have settled it meanwhile. */
async function reload(): Promise<void> {
  if ((await project.reloadProject()) === null) {
    message.value = "DeScribe couldn't read the brief. Try again.";
    return;
  }
  fill();
  if (shown.value) cancelButton.value?.focus();
  else emit('close');
}
</script>

<template>
  <dialog
    ref="dialog"
    class="versions-dialog"
    :aria-labelledby="`${id}-title`"
    @cancel="onCancelEvent"
    @close="onClose"
  >
    <h2 :id="`${id}-title`" class="title">Which brief should the project use?</h2>
    <div class="versions">
      <section
        v-for="v in versions"
        :key="v.use"
        class="version"
        :aria-labelledby="`${id}-${v.use}`"
      >
        <h3 :id="`${id}-${v.use}`" class="version-title">{{ v.title }}</h3>
        <p class="saved">Saved {{ v.saved }}</p>
        <dl>
          <template v-for="part in v.parts" :key="part.label">
            <dt>{{ part.label }}</dt>
            <dd :class="{ empty: !part.text }">{{ part.text || 'Empty' }}</dd>
          </template>
        </dl>
      </section>
    </div>
    <div class="actions">
      <p v-if="message" class="message" role="alert">{{ message }}</p>
      <button v-if="conflict" type="button" class="button" @click="reload">Reload</button>
      <button ref="cancelButton" type="button" class="button quiet" @click="emit('close')">
        Cancel
      </button>
      <button
        type="button"
        class="button"
        :disabled="saving || conflict"
        @click="choose('current')"
      >
        Keep the one in use
      </button>
      <button type="button" class="button" :disabled="saving || conflict" @click="choose('copy')">
        Use the other one
      </button>
    </div>
  </dialog>
</template>

<style scoped>
.versions-dialog {
  width: min(56rem, calc(100vw - 2 * var(--space-4)));
  max-height: calc(100dvh - 2 * var(--space-4));
  padding: var(--space-5);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text);
}

/* The versions scroll, so the buttons stay in view under a long brief. */
.versions-dialog[open] {
  display: flex;
  flex-direction: column;
}

.versions-dialog::backdrop {
  background: var(--color-backdrop);
}

.title {
  margin-bottom: var(--space-4);
  font-size: var(--font-size-lg);
}

.versions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4);
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.version {
  padding: var(--space-4);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.version-title {
  font-size: inherit;
  overflow-wrap: anywhere;
}

.saved,
dt,
.empty {
  color: var(--color-text-muted);
}

.saved,
dt {
  font-size: var(--font-size-sm);
}

dt {
  margin-top: var(--space-3);
}

dd {
  margin: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
  margin-top: var(--space-4);
}

.message {
  flex: 1 1 14rem;
  color: var(--color-danger);
  font-size: var(--font-size-sm);
}

.quiet {
  border-color: transparent;
}

@media (max-width: 40rem) {
  .versions {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
