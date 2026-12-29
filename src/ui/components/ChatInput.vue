<script setup lang="ts">
import { useId, useTemplateRef } from 'vue';
import type { NameableSession } from '../../domain/mentions';
import { useMentionList } from '../composables/useMentionList';
import MentionList from './MentionList.vue';

// The question box (Phase 17). Enter sends and Shift+Enter starts a new line. While an answer is written the box
// stays usable, but nothing is sent until it finishes: **Send** is **Stop** then. Typing `@` offers `sessions` to name.
const props = defineProps<{ running: boolean; sessions: readonly NameableSession[] }>();
const emit = defineEmits<{ send: [question: string]; stop: [] }>();

const id = useId();
const draft = defineModel<string>({ default: '' });
const box = useTemplateRef<HTMLTextAreaElement>('box');
const mentions = useMentionList({ box, draft: () => draft.value, sessions: () => props.sessions });
const { rows, active, announcement } = mentions;

function send(): void {
  if (props.running || draft.value.trim() === '') return;
  emit('send', draft.value.trim());
  draft.value = '';
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  const enter = event.key === 'Enter' && !event.shiftKey;
  // Enter held down does its work once: it doesn't choose a session and then send.
  if (enter && event.repeat) return event.preventDefault();
  if (mentions.onKeydown(event) || !enter) return;
  event.preventDefault();
  send();
}

/** **Stop** while an answer runs; otherwise the button submits the form (**Send**). */
function onButton(event: MouseEvent): void {
  if (!props.running) return;
  event.preventDefault();
  emit('stop');
}

function focus(): void {
  box.value?.focus();
}

defineExpose({ focus });
</script>

<template>
  <form class="chat-input" @submit.prevent="send">
    <label :for="`${id}-question`" class="visually-hidden">Question</label>
    <textarea
      :id="`${id}-question`"
      ref="box"
      v-model="draft"
      class="control box"
      rows="1"
      placeholder="Ask about the project. Use @ to reference a session."
      aria-autocomplete="list"
      :aria-controls="active ? `${id}-mentions` : undefined"
      :aria-activedescendant="active ? `${id}-mentions-${active.session.id}` : undefined"
      @keydown="onKeydown"
      @input="mentions.onInput"
      @compositionend="mentions.onCompositionEnd"
      @selectionchange="mentions.read"
      @focus="mentions.read"
      @blur="mentions.read"
    />
    <MentionList
      v-if="active"
      :id="`${id}-mentions`"
      :rows="rows"
      :active="active"
      @choose="mentions.choose"
    />
    <p class="visually-hidden" aria-live="polite">{{ announcement }}</p>
    <!-- One button, so focus stays on it when Send turns into Stop and back. -->
    <button
      :type="running ? 'button' : 'submit'"
      class="button"
      :class="{ 'button-primary': !running }"
      :aria-label="running ? 'Stop' : 'Send'"
      @click="onButton"
    >
      <svg
        class="icon"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <rect v-if="running" x="4" y="4" width="8" height="8" rx="1" fill="currentColor" />
        <path v-else d="M8 13V3M4 7l4-4 4 4" />
      </svg>
    </button>
  </form>
</template>

<style scoped>
.chat-input {
  display: flex;
  gap: var(--space-2);
  align-items: flex-end;
}

.box {
  flex: 1;
  min-width: 0;
  max-height: calc(8lh + 2 * var(--space-2));
  resize: none;
  field-sizing: content; /* also fits the placeholder, on two lines in a narrow window */
  anchor-name: --question-box; /* MentionList's place */
}

/* A square as tall as the box's first line (line, padding and border), so Send and Stop share one size. */
.button {
  flex: none;
  justify-content: center;
  width: calc(var(--line-height) * 1em + 2 * var(--space-2) + 2px);
  height: calc(var(--line-height) * 1em + 2 * var(--space-2) + 2px);
  padding: 0;
}

.icon {
  width: 1.25rem;
  height: 1.25rem;
}
</style>
