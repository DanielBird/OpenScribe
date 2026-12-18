<script setup lang="ts">
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3';
import { computed, inject } from 'vue';
import type { SummaryQuote } from '../../domain/summary';
import QuoteCard from '../components/QuoteCard.vue';
import { QUOTE_CARD } from '../composables/useQuoteCards';
import { removeQuoteAt } from './summaryCommands';

// A quote in the document (Phase 46): its card, checked against the transcript as when read (T13). Its words can't be
// typed in; **Remove quote** takes it out, and so does Backspace once it is selected.
const props = defineProps(nodeViewProps);
const cardOf = inject(QUOTE_CARD, null);
const card = computed(() => cardOf?.(props.node.attrs.entry as SummaryQuote) ?? null);

function remove(): void {
  const pos = props.getPos();
  const { view } = props.editor;
  if (pos === undefined) return;
  removeQuoteAt(pos)(view.state, view.dispatch);
  view.focus();
}
</script>

<template>
  <NodeViewWrapper class="quote-node">
    <QuoteCard
      v-if="card"
      :text="card.text"
      :check="card.check"
      :speaker="card.speaker"
      :start="card.start"
      :translated-from="card.translatedFrom"
      :citation="card.citation"
      :at="card.at"
      removable
      @remove="remove"
    />
  </NodeViewWrapper>
</template>
