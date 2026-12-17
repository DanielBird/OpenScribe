<script setup lang="ts">
import { ref } from 'vue';
import type { ReplaceSource } from '../composables/replaceSource';
import IconSearch from '../icons/IconSearch.vue';
import ReplaceDialog from './ReplaceDialog.vue';

// **Find and replace…** in a row of actions, with its dialog: for the transcript on Output (D59) and a session's
// summary in Analyse (D74). Text selected on the page fills Find.
const props = defineProps<{
  source: ReplaceSource;
  /** A selector for the elements that each hold one text. Only a selection inside one of them fills Find. */
  selectable: string;
}>();

const open = ref(false);
const initialFind = ref('');

/** The longest selection that fills Find: a name, not a passage. */
const MAX_SELECTED_FIND = 100;

/** The text selected inside one text, on one line and short enough to be a name; otherwise ''. */
function selectedFind(): string {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return '';
  const range = selection.getRangeAt(0);
  const textOf = (node: Node) =>
    (node instanceof Element ? node : node.parentElement)?.closest(props.selectable);
  const start = textOf(range.startContainer);
  if (!start || start !== textOf(range.endContainer)) return '';
  const text = selection.toString().trim();
  return text.length <= MAX_SELECTED_FIND && !/[\r\n]/.test(text) ? text : '';
}

function openDialog(): void {
  initialFind.value = selectedFind();
  open.value = true;
}
</script>

<template>
  <button
    type="button"
    class="button button-icon"
    aria-label="Find and replace…"
    @click="openDialog"
  >
    <IconSearch />
    <span class="icon-tip" aria-hidden="true">Find and replace</span>
  </button>
  <ReplaceDialog :open="open" :source="source" :initial-find="initialFind" @close="open = false" />
</template>
