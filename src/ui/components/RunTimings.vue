<script setup lang="ts">
// How the last run on this computer went, behind **Timings**, for whoever helps when it's slow.
defineProps<{ items: readonly { label: string; value: string }[] }>();
</script>

<template>
  <details>
    <summary>Timings</summary>
    <dl class="timings">
      <template v-for="item in items" :key="item.label">
        <dt>{{ item.label }}</dt>
        <dd>{{ item.value }}</dd>
      </template>
    </dl>
  </details>
</template>

<style scoped>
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
</style>
