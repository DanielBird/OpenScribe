<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useProjectStore } from '../../stores/project';
import { NO_PROJECT, useProjectChoiceStore } from '../../stores/projectChoice';
import { useProjectLock } from '../composables/useProjectLock';
import { useProjectUi } from '../composables/useProjectUi';
import BriefDialog from './BriefDialog.vue';

// Which project the recording is for (DECISIONS.md D97): its glossary is used on the next step. Choosing here opens
// nothing. **Next** does, as the browser needs a click to ask for access, and a dropdown's `change` isn't one (D49).
defineProps<{ labelledby: string }>();

const project = useProjectStore();
const chosen = useProjectChoiceStore();
const ui = useProjectUi();
const locked = useProjectLock();

/** The open project is always offered, also if the recent list couldn't be saved. */
const projects = computed(() => {
  const open = project.project;
  const recent = project.recentProjects;
  return open && !recent.some((p) => p.id === open.id)
    ? [{ id: open.id, name: open.name }, ...recent]
    : recent;
});
const openId = computed(() => project.project?.id ?? null);

// A message from another page isn't about this one.
onMounted(() => (project.notice = null));

function onChange(event: Event): void {
  project.notice = null;
  chosen.choose((event.target as HTMLSelectElement).value);
}

function chooseOpen(): void {
  if (openId.value !== null) chosen.choose(openId.value);
}

async function open(): Promise<void> {
  if (await project.openProject({ wait: false })) chooseOpen();
}

async function create(): Promise<void> {
  const result = await project.newProject({ wait: false });
  if (!result) return;
  chooseOpen();
  if (result.created) ui.briefOpen = true;
}
</script>

<template>
  <div class="project-field">
    <div class="row">
      <select
        class="control list-select"
        :aria-labelledby="labelledby"
        :value="chosen.choice ?? ''"
        @change="onChange"
      >
        <option value="" disabled hidden>Choose a project</option>
        <option
          v-for="p in projects"
          :key="p.id"
          :value="p.id"
          :disabled="locked && p.id !== openId"
        >
          {{ p.name }}
        </option>
        <option :value="NO_PROJECT">No project</option>
      </select>
      <button type="button" class="button" :disabled="locked" @click="open">Open project…</button>
      <button type="button" class="button" :disabled="locked" @click="create">New project…</button>
    </div>
    <p v-if="locked" class="hint">
      You can open another project once the work in this one has finished.
    </p>
    <p v-if="project.notice" class="notice" role="alert">{{ project.notice }}</p>
    <BriefDialog :open="ui.briefOpen" @close="ui.briefOpen = false" />
  </div>
</template>

<style scoped>
.project-field {
  display: grid;
  gap: var(--space-2);
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
}

/* Shares the row with the buttons, and takes one of its own when there is little room. */
.row select {
  flex: 1 1 14rem;
  min-width: 0;
}

.notice {
  color: var(--color-danger);
}
</style>
