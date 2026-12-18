<script setup lang="ts">
import { h, type FunctionalComponent } from 'vue';
import type { Inline, TextBlock } from '../../domain/richText';

// One block of a model's text (domain/richText.ts): a paragraph, a heading, or a list with the lists inside it. The
// text never becomes HTML (no v-html: the CSP allows inline script), so anything that looks like a tag shows as text.
withDefaults(defineProps<{ block: TextBlock; headingTag?: 'h3' | 'h4' }>(), { headingTag: 'h3' });

const Inlines: FunctionalComponent<{ inlines: readonly Inline[] }> = ({ inlines }) =>
  inlines.map(({ kind, text }) => {
    switch (kind) {
      case 'bold':
        return h('strong', text);
      case 'italic':
        return h('em', text);
      case 'boldItalic':
        return h('strong', [h('em', text)]);
      case 'text':
        return text;
    }
  });
Inlines.props = ['inlines'];
</script>

<template>
  <p v-if="block.kind === 'paragraph'"><Inlines :inlines="block.inlines" /></p>
  <component :is="headingTag" v-else-if="block.kind === 'heading'" class="heading">
    <Inlines :inlines="block.inlines" />
  </component>
  <component
    :is="block.ordered ? 'ol' : 'ul'"
    v-else
    class="list"
    :start="block.ordered && block.start !== 1 ? block.start : undefined"
  >
    <li v-for="(item, i) in block.items" :key="i">
      <Inlines :inlines="item.inlines" />
      <RichTextBlock v-for="(list, j) in item.lists" :key="j" :block="list" />
    </li>
  </component>
</template>

<style scoped>
.heading {
  margin-top: var(--space-2);
  font-size: var(--font-size-md);
  font-weight: 600;
}

.list {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-left: var(--space-5);
}

/* A list inside an item. */
.list .list {
  margin-top: var(--space-1);
}

/* pre-line: a line break is a newline in the text. */
p,
li {
  white-space: pre-line;
  overflow-wrap: anywhere;
}
</style>
