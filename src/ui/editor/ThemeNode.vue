<script setup lang="ts">
import { NodeViewContent, NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3';
import { computed } from 'vue';
import IconRemove from '../icons/IconRemove.vue';
import { removeThemeAt } from './summaryCommands';

// A theme in the document (Phase 46): its name, description and quotes, with **Remove theme** beside the name.
const props = defineProps(nodeViewProps);

const label = computed(() => {
  const name = props.node.firstChild?.textContent.trim() ?? '';
  if (name) return `Remove theme: ${name}`;
  const pos = props.getPos();
  const index = pos === undefined ? 0 : props.editor.state.doc.resolve(pos).index();
  return `Remove theme: theme ${index + 1}`;
});

function remove(): void {
  const pos = props.getPos();
  const { view } = props.editor;
  if (pos === undefined) return;
  removeThemeAt(pos)(view.state, view.dispatch);
  view.focus();
}
</script>

<template>
  <NodeViewWrapper class="theme">
    <NodeViewContent class="theme-body" />
    <button
      type="button"
      class="remove-theme"
      contenteditable="false"
      :aria-label="label"
      @click="remove"
    >
      <IconRemove class="icon" />
      <span class="icon-tip" aria-hidden="true">Remove theme</span>
    </button>
  </NodeViewWrapper>
</template>
