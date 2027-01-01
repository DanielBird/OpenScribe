<script setup lang="ts">
import { computed } from 'vue';
import { splitMentions } from '../../domain/mentions';
import type { CorpusReader } from '../../features/agent/corpus';
import type { ChatAssistantMessage, ChatUserMessage } from '../../stores/chat';
import { useProjectUi } from '../composables/useProjectUi';
import AnswerBlocks from './AnswerBlocks.vue';
import ChatActivity from './ChatActivity.vue';
import ErrorDetails from './ErrorDetails.vue';
import OpenSettingsButton from './OpenSettingsButton.vue';

// One message of the project chat: a question as plain text, or an answer with its quotes and what the agent did.
// A compaction is a ChatCompaction. A session named with `@` in a question is a button that shows its summary (Phase 49).
// `note`: what the running answer waits for ("Loading Gemma…", Phase 40), shown beside its spinner.
const props = defineProps<{
  message: ChatUserMessage | ChatAssistantMessage;
  corpus: CorpusReader | null;
  note?: string;
}>();
const emit = defineEmits<{ retry: [] }>();
const ui = useProjectUi();

/** The question in pieces, each with the session it names: `null` for ordinary text, and for a session that is gone. */
const pieces = computed(() => {
  const { message, corpus } = props;
  if (message.role !== 'user') return [];
  return splitMentions(message.text, message.mentions ?? []).map(({ text, item }) => ({
    text,
    sessionId: (item && corpus?.byKey(item.key)?.text.sessionId) ?? null,
  }));
});
</script>

<template>
  <div v-if="message.role === 'user'" class="chat-message question">
    <p>
      <template v-for="(piece, i) in pieces" :key="i">
        <!-- Not a <button>: browsers lay one out as a box, so a long title couldn't wrap with the text around it. -->
        <span
          v-if="piece.sessionId"
          role="button"
          tabindex="0"
          class="link-button"
          @click="ui.selected = piece.sessionId"
          @keydown.enter.prevent="ui.selected = piece.sessionId"
          @keydown.space.prevent="ui.selected = piece.sessionId"
          >{{ piece.text }}</span
        ><template v-else>{{ piece.text }}</template>
      </template>
    </p>
  </div>
  <div v-else class="chat-message answer" :aria-busy="message.status === 'streaming'">
    <AnswerBlocks v-if="message.blocks.length > 0" :blocks="message.blocks" :corpus="corpus" />
    <span v-else-if="message.status === 'streaming'" class="waiting">
      <span class="spinner" role="presentation" aria-hidden="true" />
      <span v-if="note" class="status">{{ note }}</span>
    </span>
    <p v-if="message.status === 'stopped'" class="status">Stopped</p>
    <p v-else-if="message.status === 'limit'" class="status">
      Stopped at a limit. The answer may be incomplete.
    </p>
    <div v-else-if="message.status === 'error' && message.error" class="error">
      <p>{{ message.error.userMessage }}</p>
      <button type="button" class="button" @click="emit('retry')">Try again</button>
      <OpenSettingsButton :error="message.error" />
      <ErrorDetails :error="message.error" />
    </div>
    <ChatActivity :activity="message.activity" :cost-usd="message.costUsd" />
  </div>
</template>

<style scoped>
.chat-message {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.question {
  justify-self: end;
  max-width: min(36rem, 90%);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.waiting {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.status {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  --color-button: var(--color-raised);
}

.error p {
  flex-grow: 1;
  color: var(--color-danger);
}
</style>
