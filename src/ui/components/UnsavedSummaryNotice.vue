<script setup lang="ts">
import { computed } from 'vue';
import { useNavStore } from '../../stores/nav';
import { useProjectStore } from '../../stores/project';
import { useSummaryEditStore } from '../../stores/summaryEdit';
import { useProjectUi } from '../composables/useProjectUi';

// Changes to a summary that couldn't be saved when the user left it (Phase 39, D60), on every page until they are saved
// or discarded. On the summary itself, FolderNotice says why, and offers the way on.
const edit = useSummaryEditStore();
const project = useProjectStore();
const nav = useNavStore();
const ui = useProjectUi();

/** The summary is on screen, with its own notice. */
const onScreen = computed(
  () =>
    nav.mode === 'project' &&
    project.status === 'ready' &&
    !ui.choosing &&
    ui.selected !== null &&
    edit.hasDraft(ui.selected),
);
const notice = computed(() => (onScreen.value ? null : edit.folderNotice));
const title = computed(() => edit.draft?.title.trim() ?? '');
const canOpen = computed(
  () =>
    edit.sessionId !== null && edit.hasDraft(edit.sessionId) && !!project.session(edit.sessionId),
);

function open(): void {
  ui.choosing = false;
  ui.selected = edit.sessionId;
  nav.enter('project');
}
</script>

<template>
  <div v-if="notice" class="unsaved-summary" role="alert">
    <p>
      Your changes to the summary{{ title ? ` “${title}”` : '' }} aren't saved.
      <template v-if="notice.kind === 'otherProject'">
        Open “{{ notice.projectName }}” in Analyse mode to save them.
      </template>
    </p>
    <div class="actions">
      <button v-if="canOpen" type="button" class="button" @click="open">Open summary</button>
      <button type="button" class="button" @click="edit.discard()">Discard changes</button>
    </div>
  </div>
</template>

<style scoped>
.unsaved-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
  margin-bottom: var(--space-4);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--color-warning-bg);
  color: var(--color-warning);
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
