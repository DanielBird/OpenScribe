<script setup lang="ts">
import { onMounted, useTemplateRef, watch } from 'vue';
import type { MentionRow } from '../../domain/mentions';

// The sessions offered over the question box while a mention is typed (Phase 49). Focus stays in the box, which has the
// keys (`useMentionList`) and points to the active row by its id: the list's id and the session's.
const props = defineProps<{ id: string; rows: readonly MentionRow[]; active: MentionRow | null }>();
const emit = defineEmits<{ choose: [row: MentionRow] }>();

const list = useTemplateRef<HTMLElement>('list');

onMounted(() => {
  // A popover isn't clipped by the scrolling pane. The specs' DOM has none.
  if (list.value && 'showPopover' in list.value) list.value.showPopover();
});

watch(
  () => props.active,
  () => list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }),
  { flush: 'post' },
);
</script>

<template>
  <!-- tabindex: axe wants a list that scrolls to be focusable. Tab never gets here, since it chooses a row. -->
  <ul
    :id="id"
    ref="list"
    class="mentions"
    popover="manual"
    role="listbox"
    aria-label="Sessions to reference"
    tabindex="0"
    @mousedown.prevent
  >
    <li
      v-for="row in rows"
      :id="`${id}-${row.session.id}`"
      :key="row.session.id"
      class="mention"
      role="option"
      :aria-selected="row === active"
      @click="emit('choose', row)"
    >
      {{ row.session.label }}
      <span v-for="text in row.matched" :key="text" class="matched">{{ text }}</span>
    </li>
  </ul>
</template>

<style scoped>
/* Above the box (ChatInput's anchor) and as wide. About 8 rows, or fewer where there is less room: 100% is the space
   above the box. */
.mentions {
  --row-padding: 0.375rem;

  position-anchor: --question-box;
  position-area: top;
  inset: auto;
  box-sizing: border-box;
  width: anchor-size(width);
  max-height: min(
    8 * (1lh + 2 * var(--row-padding)) + 2 * var(--space-1) + 2px,
    100% - var(--space-2)
  );
  margin: 0 0 var(--space-1);
  padding: var(--space-1);
  overflow-y: auto;
  overscroll-behavior: contain;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  list-style: none;
  box-shadow: 0 4px 16px color-mix(in srgb, var(--color-shadow) 14%, transparent);
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;
}

/* The whole title shows: titles are often alike up to the end. */
.mention {
  padding: var(--row-padding) var(--space-2);
  border-radius: var(--radius-sm);
  overflow-wrap: anywhere;
  cursor: pointer;
}

.mention:hover {
  background: var(--color-surface);
}

.mention[aria-selected='true'] {
  background: var(--color-button-hover);
}

.matched {
  display: block;
  color: var(--color-text-muted);
}
</style>
