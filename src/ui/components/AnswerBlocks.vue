<script setup lang="ts">
import { formatCitation } from '../../domain/corpus/citation';
import type { AnswerBlock } from '../../features/agent/answer';
import type { CorpusReader } from '../../features/agent/corpus';
import QuoteCard from './QuoteCard.vue';
import RichTextBlock from './RichTextBlock.vue';

// An answer from the project agent (PROJECTS.md §5.5): its text, and its quotes as cards.
defineProps<{
  blocks: readonly AnswerBlock[];
  /** The chat's corpus, for the session title of a quote that wasn't verified. */
  corpus: CorpusReader | null;
}>();

type QuoteBlock = Extract<AnswerBlock, { kind: 'quote' }>;

/** Where **Open** goes: the quote's turn, flagged or not, when the ref names one. */
const at = (block: QuoteBlock) =>
  block.sessionId !== null && block.turnId !== null
    ? { sessionId: block.sessionId, turnId: block.turnId }
    : null;
</script>

<template>
  <div class="answer-blocks">
    <template v-for="(block, i) in blocks" :key="i">
      <RichTextBlock v-if="block.kind !== 'quote'" :block="block" />
      <QuoteCard
        v-else-if="block.citation"
        :text="block.citation.text"
        check="verified"
        :speaker="block.citation.speakerLabel"
        :start="block.citation.start"
        :translated-from="block.citation.translatedFrom"
        :session-title="block.citation.sessionTitle"
        :citation="formatCitation(block.citation)"
        :at="at(block)"
      />
      <QuoteCard
        v-else
        :text="block.modelText"
        :check="block.check.status"
        :speaker="null"
        :start="null"
        :session-title="block.sessionId ? (corpus?.byId(block.sessionId)?.title ?? null) : null"
        :citation="null"
        :at="at(block)"
      />
    </template>
  </div>
</template>

<style scoped>
.answer-blocks {
  display: grid;
  gap: var(--space-3);
  line-height: var(--line-height);
}
</style>
