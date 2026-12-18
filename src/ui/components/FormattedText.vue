<script setup lang="ts">
import { computed } from 'vue';
import { parseText } from '../../domain/richText';
import RichTextBlock from './RichTextBlock.vue';

// A piece of a session's summary as it is read (DECISIONS.md D75): its paragraphs and lists. While editing, the summary
// is one document instead (SummaryEditor), drawn the same way. A heading in it is below the section's own.
const props = defineProps<{ text: string }>();
const blocks = computed(() => parseText(props.text));
</script>

<template>
  <div class="formatted-text">
    <RichTextBlock v-for="(block, i) in blocks" :key="i" :block="block" heading-tag="h4" />
  </div>
</template>

<style scoped>
.formatted-text {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}
</style>
