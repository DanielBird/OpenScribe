<script setup lang="ts">
import type { Editor } from '@tiptap/core';
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import IconAddQuote from '../icons/IconAddQuote.vue';
import IconBold from '../icons/IconBold.vue';
import IconBulletList from '../icons/IconBulletList.vue';
import IconItalic from '../icons/IconItalic.vue';
import IconNumberedList from '../icons/IconNumberedList.vue';
import IconRedo from '../icons/IconRedo.vue';
import IconUndo from '../icons/IconUndo.vue';
import { addQuote, canAddQuote } from './quoteDrafts';
import { canFormat, isFormatted, toggleFormat, type Format } from './summaryFormat';

// The summary editor's buttons (Phase 46, decisions 13–15 and 22), in the pinned row after **Done**: the formatting, undo
// and redo, then **Add quote**, for the question or theme the caret is in. They show what the caret is in. The formatting ones are disabled where it can't go: in a one-line field,
// the title included. A click leaves the caret where it was; a button pressed from the keyboard puts it back there.
// One tab stop, with the arrow keys between the buttons (a toolbar). A disabled button can still be reached.
const props = defineProps<{ editor: Editor }>();

interface Tool {
  name: string;
  icon: typeof IconBold;
  keys?: string;
  format?: Format;
  action?: 'undo' | 'redo' | 'addQuote';
  /** The first of a group, set apart from the buttons before it. */
  group?: boolean;
}

const TOOLS: readonly Tool[] = [
  { name: 'Bold', icon: IconBold, keys: 'Control+B', format: 'bold' },
  { name: 'Italic', icon: IconItalic, keys: 'Control+I', format: 'italic' },
  { name: 'Bulleted list', icon: IconBulletList, keys: 'Control+Shift+8', format: 'bulletList' },
  { name: 'Numbered list', icon: IconNumberedList, keys: 'Control+Shift+7', format: 'orderedList' },
  { name: 'Undo', icon: IconUndo, keys: 'Control+Z', action: 'undo', group: true },
  { name: 'Redo', icon: IconRedo, keys: 'Control+Y Control+Shift+Z', action: 'redo' },
  { name: 'Add quote', icon: IconAddQuote, action: 'addQuote', group: true },
];

const bar = useTemplateRef<HTMLElement>('bar');

/** Moved by each change to the editor's state, so what the buttons show is worked out again. */
const changes = shallowRef(0);
/** The caret was last in the document, not in another text (the title). */
const inDocument = ref(false);

watch(
  () => props.editor,
  (editor, _, onCleanup) => {
    const changed = () => changes.value++;
    editor.on('transaction', changed);
    inDocument.value = editor.isFocused;
    changed();
    onCleanup(() => editor.off('transaction', changed));
  },
  { immediate: true },
);

/** Focus going to a text: the document or another. Elsewhere (a button, this bar) the caret stays where it was. */
function onFocusIn(event: FocusEvent): void {
  const target = event.target;
  if (target instanceof HTMLElement && target.isContentEditable) {
    inDocument.value = props.editor.view.dom.contains(target);
  }
}
onMounted(() => document.addEventListener('focusin', onFocusIn));
onBeforeUnmount(() => document.removeEventListener('focusin', onFocusIn));

const tools = computed(() => {
  void changes.value;
  const { editor } = props;
  return TOOLS.map((tool) => {
    if (tool.action === 'addQuote') {
      return {
        ...tool,
        pressed: undefined,
        enabled: inDocument.value && canAddQuote(editor.state),
      };
    }
    if (tool.action) return { ...tool, pressed: undefined, enabled: editor.can()[tool.action]() };
    const format = tool.format!;
    return {
      ...tool,
      pressed: isFormatted(editor.state, format) && inDocument.value,
      enabled: inDocument.value && canFormat(editor, format),
    };
  });
});

/** The button's command, if it can be used now: the page may not show the last change yet. */
function use(i: number): void {
  const { editor } = props;
  const tool = tools.value[i]!;
  if (!tool.enabled) return;
  if (tool.action === 'undo') editor.commands.undo();
  else if (tool.action === 'redo') editor.commands.redo();
  else if (tool.action === 'addQuote') addQuote(editor);
  else toggleFormat(editor, tool.format!);
}

// --- One tab stop, the arrow keys between the buttons ---------------------------------------------

/** The button that is the bar's tab stop. */
const current = ref(0);

function onKeydown(event: KeyboardEvent): void {
  const last = TOOLS.length - 1;
  const next = {
    ArrowRight: current.value === last ? 0 : current.value + 1,
    ArrowLeft: current.value === 0 ? last : current.value - 1,
    Home: 0,
    End: last,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  current.value = next;
  bar.value?.querySelectorAll('button')[next]?.focus();
}
</script>

<template>
  <div ref="bar" role="toolbar" aria-label="Formatting" class="editor-toolbar" @keydown="onKeydown">
    <button
      v-for="(tool, i) in tools"
      :key="tool.name"
      type="button"
      class="button button-icon"
      :class="{ 'starts-group': tool.group }"
      :aria-label="tool.name"
      :aria-pressed="tool.pressed"
      :aria-disabled="tool.enabled ? undefined : 'true'"
      :aria-keyshortcuts="tool.keys"
      :tabindex="i === current ? 0 : -1"
      @mousedown.prevent
      @focus="current = i"
      @click="use(i)"
    >
      <component :is="tool.icon" />
      <span class="icon-tip" aria-hidden="true">{{ tool.name }}</span>
    </button>
  </div>
</template>

<style scoped>
.editor-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

/* Undo and redo apart from the formatting, and Add quote apart from them. */
.starts-group {
  margin-left: var(--space-2);
}

/* In a phone's width the buttons are narrower and closer, so the row stays one line, as when the summary is read:
   nothing moves when Edit is pressed. A narrower window still wraps it. */
@media (max-width: 30rem) {
  .editor-toolbar {
    gap: 0.125rem;
  }

  .button-icon {
    padding-inline: var(--space-1);
  }

  .starts-group {
    margin-left: var(--space-1);
  }
}

/* As base.css's .button:disabled, but still reached by the arrow keys. */
.button[aria-disabled='true'],
.button[aria-disabled='true']:hover {
  border-color: transparent;
  background: var(--color-button);
  color: var(--color-disabled);
  cursor: not-allowed;
}
</style>
