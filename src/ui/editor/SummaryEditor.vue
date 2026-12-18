<script setup lang="ts">
import { EditorContent } from '@tiptap/vue-3';
import { provide, ref } from 'vue';
import type { SummaryQuote } from '../../domain/summary';
import { useSummaryEditStore } from '../../stores/summaryEdit';
import type { QuoteCardData } from '../composables/useQuoteCards';
import { QUOTE_CARD } from '../composables/useQuoteCards';
import IconAdd from '../icons/IconAdd.vue';
import type { FindQuote } from './quoteDrafts';
import { useSummaryEditor } from './useSummaryEditor';

// A session's summary while it is edited (Phase 46, DECISIONS.md D76): one document, from the synopsis to the themes,
// in the reading view's place and layout. The title is a field of its own above it (SessionSummary). Each change goes to
// the edit store, which saves it. The document is one text box, so the name of the field the caret enters is said
// through a live region of its own (decision 23).
const props = defineProps<{
  /** The card for each of the summary's quotes. */
  cardOf: (quote: SummaryQuote) => QuoteCardData | null;
  /** The transcript's turn and words for words typed as a quote (**Add quote**). */
  findQuote: FindQuote;
}>();
const emit = defineEmits<{ escape: []; leaveTop: [] }>();

const edit = useSummaryEditStore();
provide(QUOTE_CARD, (quote) => props.cardOf(quote));

const announcement = ref('');
/** A name said again (a different field with the same name) changes the region's text, so it is read again. */
function announce(text: string): void {
  announcement.value = announcement.value === text ? `${text}\u00a0` : text;
}

const { editor, focusStart, addTheme } = useSummaryEditor({
  // SessionSummary shows this only while there is a draft.
  summary: edit.draft!,
  current: () => edit.draft,
  isKnownTheme: (name) => edit.isKnownTheme(name),
  onChange: (next) => edit.change(next),
  onEscape: () => emit('escape'),
  onLeaveTop: () => emit('leaveTop'),
  findQuote: (words) => props.findQuote(words),
  onAnnounce: announce,
});

defineExpose({ editor, focusStart });
</script>

<template>
  <div class="summary-editor">
    <EditorContent :editor="editor" class="summary-editor-content" />
    <p class="visually-hidden" aria-live="polite">{{ announcement }}</p>
    <button type="button" class="button add-theme" @click="addTheme">
      <IconAdd class="icon" />
      Add theme
    </button>
  </div>
</template>

<style scoped>
/* The editor's boxes don't count in the layout: its sections sit in the summary's grid, as when it is read. */
.summary-editor,
.summary-editor-content {
  display: contents;
}

.summary-editor :deep(.summary-document) {
  display: grid;
  gap: var(--space-5);
  min-width: 0;
  outline: none;
  /* ProseMirror's own rules (injectCSS: false). */
  white-space: pre-wrap;
  word-wrap: break-word;
  font-variant-ligatures: none;
  font-feature-settings: 'liga' 0;
}

.summary-editor :deep([contenteditable='false']) {
  white-space: normal;
}

.summary-editor :deep(.ProseMirror-hideselection *::selection) {
  background: transparent;
}

.summary-editor :deep(.ProseMirror-hideselection) {
  caret-color: transparent;
}

.summary-editor :deep(li) {
  position: relative;
}

.summary-editor :deep(.ProseMirror-separator) {
  display: inline !important;
  border: none !important;
  margin: 0 !important;
}

/* A field's text (summaryView.ts) is tinted while pointed at, as a light grey shows where a click goes, and while the
   caret is in it (summaryCaret.ts): no boxes around the others (D60). The overview's mark is on its section. */
.summary-editor :deep(.field) {
  border-radius: var(--radius-sm);
  box-shadow: 0 0 0 var(--space-1) transparent;
  transition:
    background-color 0.15s,
    box-shadow 0.15s;
}

@media (hover: hover) {
  .summary-editor :deep(.field:hover) {
    background: var(--color-surface);
    box-shadow: 0 0 0 var(--space-1) var(--color-surface);
  }
}

.summary-editor :deep(.summary-document:focus :is(.field.has-caret, .has-caret > .field)) {
  background: var(--color-button-hover);
  box-shadow: 0 0 0 var(--space-1) var(--color-button-hover);
}

@media (prefers-reduced-motion: reduce) {
  .summary-editor :deep(.field) {
    transition: none;
  }
}

/* A box that only holds others. */
.summary-editor :deep(.contents) {
  display: contents;
}

.summary-editor :deep(.is-hidden) {
  display: none;
}

/* The text, as FormattedText and RichTextBlock show it. */
.summary-editor :deep(.formatted-text) {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  min-height: 1lh;
}

.summary-editor :deep(.formatted-text .heading) {
  margin-top: var(--space-2);
  font-size: var(--font-size-md);
  font-weight: 600;
}

.summary-editor :deep(.list) {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-left: var(--space-5);
}

.summary-editor :deep(.list .list) {
  margin-top: var(--space-1);
}

.summary-editor :deep(:is(p, li)) {
  overflow-wrap: anywhere;
}

/* An empty line's hint (summaryHints.ts): drawn before the caret, and taking no room of its own. */
.summary-editor :deep(.is-empty[data-placeholder]::before) {
  float: left;
  height: 0;
  color: var(--color-text-muted);
  content: attr(data-placeholder);
  pointer-events: none;
}

/* A respondent's detail: an emptied field or value keeps a place to click. */
.summary-editor :deep(:is(.attribute-field, .attribute-value)) {
  display: inline-block;
  min-width: 2ch;
}

/* A theme: its name with Remove theme beside it, then its description and quotes. */
.summary-editor :deep(.theme) {
  position: relative;
}

.summary-editor :deep(.theme-body) {
  display: grid;
  gap: 0.125rem;
}

.summary-editor :deep(.theme-name) {
  padding-right: calc(1.25em + 2 * var(--space-1));
  font-weight: 600;
}

.summary-editor :deep(.remove-theme) {
  position: absolute;
  top: calc(-1 * var(--space-1));
  right: 0;
}

/* A quote under its text, the line a new one is typed in (Add quote, styled as the card it becomes), and the quote the
   arrow keys stopped on. */
.summary-editor :deep(.quote-node) {
  margin-top: var(--space-2);
  border-radius: var(--radius-sm);
}

/* A theme's gap is between its name and description, as when read: not again above a quote. */
.summary-editor :deep(.theme-body > .quote-node) {
  margin-top: calc(var(--space-2) - 0.125rem);
}

.summary-editor :deep(.quote-draft) {
  margin: var(--space-2) 0 0;
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
}

.summary-editor :deep(.theme-body > .quote-draft) {
  margin-top: calc(var(--space-2) - 0.125rem);
}

.summary-editor :deep(.quote-node.ProseMirror-selectednode) {
  outline: 2px solid var(--color-accent);
  outline-offset: 2px;
}

.add-theme {
  justify-self: start;
  /* Under the themes, as close as inside their section. */
  margin-top: calc(var(--space-4) - var(--space-5));
}

.add-theme .icon {
  flex: none;
  width: 1.25em;
  height: 1.25em;
}
</style>
