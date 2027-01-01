<script setup lang="ts">
import { useProjectStore } from '../../stores/project';

// Changes to the glossary of a project that was closed before they could be saved (D97), on every page until they are
// saved or discarded. Opening the project again saves them too. The open project's own are on the Glossary step.
const project = useProjectStore();
</script>

<template>
  <div
    v-for="{ key, projectName, reason } in project.unsavedGlossaries"
    :key="key"
    class="unsaved-glossary"
    role="alert"
  >
    <p>
      Your changes to the glossary of “{{ projectName }}” aren't saved.
      <template v-if="reason">{{ reason }}</template>
    </p>
    <div class="actions">
      <button type="button" class="button" @click="project.retryUnsavedGlossary(key)">
        Try again
      </button>
      <button type="button" class="button" @click="project.discardUnsavedGlossary(key)">
        Discard changes
      </button>
    </div>
  </div>
</template>

<style scoped>
.unsaved-glossary {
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
