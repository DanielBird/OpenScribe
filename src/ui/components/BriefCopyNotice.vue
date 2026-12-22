<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { useProjectStore } from '../../stores/project';
import BriefVersionsDialog from './BriefVersionsDialog.vue';

// Two people changed the brief before OneDrive synced, so the project has two versions of it (DECISIONS.md D78): this
// says so until someone has compared them and chosen one.
const project = useProjectStore();
const copy = computed(() => project.briefCopies[0] ?? null);
const comparing = ref(false);

async function close(): Promise<void> {
  comparing.value = false;
  await nextTick();
  // Once the choice is made the notice, and the button focus would return to, are gone.
  if (!copy.value) document.getElementById('project-title')?.focus();
}
</script>

<template>
  <div v-if="copy" class="brief-copy" role="alert">
    <p>This project has two versions of its brief.</p>
    <button type="button" class="button" @click="comparing = true">Compare…</button>
  </div>
  <BriefVersionsDialog :open="comparing" @close="close" />
</template>

<style scoped>
.brief-copy {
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
</style>
