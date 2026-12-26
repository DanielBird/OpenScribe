<script setup lang="ts">
import { computed, useId } from 'vue';
import type { SearchHit } from '../../domain/corpus/search';
import { formatTimestamp } from '../../domain/transcript';
import type { QuoteState } from '../composables/useOpenQuote';
import IconCopied from '../icons/IconCopied.vue';
import IconCopy from '../icons/IconCopy.vue';
import IconOpen from '../icons/IconOpen.vue';

// One hit of SessionSearch: who, when, and the snippet, which opens to its whole turn. It only shows what it is given.
// What only one hit at a time can have (an open quote, "Copied", a text to copy by hand, an error) is SessionSearch's.
const props = defineProps<{
  hit: SearchHit;
  speaker: string;
  /** The quote's element, by which useOpenQuote finds and measures it. */
  quoteId: string;
  quote: QuoteState;
  /** Whether the quote scrolls when open. */
  scrolls: boolean;
  /** Copy just worked. */
  copied: boolean;
  /** The text the clipboard refused, to show for Ctrl+C. SessionSearch selects it. */
  fallback: string | null;
  /** Why the transcript couldn't be opened. */
  openError: string | null;
  canOpenTranscript: boolean;
}>();
const emit = defineEmits<{ toggle: []; copy: []; open: [] }>();

const copyId = useId();
const time = computed(() => formatTimestamp(props.hit.start));

/** A hit opens when its snippet isn't already the whole turn. */
const canOpen = computed(
  () => props.hit.snippetStart > 0 || props.hit.snippetEnd < props.hit.turnText.length,
);

interface Part {
  text: string;
  marked: boolean;
}

/** `text` from `from` to `to`, cut into plain and matched parts, so matches can be marked without HTML. */
function segments(text: string, marks: SearchHit['marks'], from = 0, to = text.length): Part[] {
  const parts: Part[] = [];
  let at = from;
  for (const [markStart, markEnd] of marks) {
    const start = Math.max(markStart, from);
    const end = Math.min(markEnd, to);
    if (end <= start) continue;
    if (start > at) parts.push({ text: text.slice(at, start), marked: false });
    parts.push({ text: text.slice(start, end), marked: true });
    at = end;
  }
  if (at < to) parts.push({ text: text.slice(at, to), marked: false });
  return parts;
}

/**
 * The quote: the snippet's words and, while it shows the whole turn, the turn before them (a block above, so the
 * words keep their lines) and after them, in place of the closing `…`.
 */
const regions = computed((): { kind: 'before' | 'words' | 'after'; parts: Part[] }[] => {
  const { turnText: text, turnMarks: marks, snippetStart: start, snippetEnd: end } = props.hit;
  const words = [
    ...(start > 0 ? [{ text: '…', marked: false }] : []),
    ...segments(text, marks, start, end),
  ];
  if (props.quote === 'shut') {
    if (end < text.length) words.push({ text: '…', marked: false });
    return [{ kind: 'words', parts: words }];
  }
  return [
    { kind: 'before', parts: segments(text, marks, 0, start) },
    { kind: 'words', parts: words },
    { kind: 'after', parts: segments(text, marks, end) },
  ];
});

/**
 * A click anywhere on a hit opens or closes it, except on Copy, Open and what they show, and except a click that ends a
 * selection, so words can still be selected. (The toggle's own click, from the keyboard too, arrives here.)
 */
function onClick(event: MouseEvent): void {
  if (!canOpen.value) return;
  if ((event.target as Element | null)?.closest('.actions, .copy-fallback, .open-error')) return;
  if (event.detail > 0 && window.getSelection()?.isCollapsed === false) return;
  emit('toggle');
}
</script>

<template>
  <li class="hit" :class="{ 'can-open': canOpen }" @click="onClick">
    <div class="hit-head">
      <button
        v-if="canOpen"
        type="button"
        class="hit-toggle"
        :aria-expanded="quote === 'open'"
        :aria-controls="quoteId"
      >
        <span class="speaker">{{ speaker }}</span>
        {{ ' ' }}
        <span class="time">{{ time }}</span>
      </button>
      <template v-else>
        <span class="speaker">{{ speaker }}</span>
        {{ ' ' }}
        <span class="time">{{ time }}</span>
      </template>
      <span class="actions">
        <button
          type="button"
          class="icon-button copy"
          :class="{ copied }"
          :aria-label="`Copy, ${speaker} at ${time}`"
          @click="emit('copy')"
        >
          <IconCopied v-if="copied" class="icon" />
          <IconCopy v-else class="icon" />
          <span class="icon-tip" aria-hidden="true">Copy</span>
        </button>
        <button
          type="button"
          class="icon-button open"
          :aria-label="`Open in transcript, ${speaker} at ${time}`"
          :disabled="!canOpenTranscript"
          @click="emit('open')"
        >
          <IconOpen class="icon" />
          <span class="icon-tip" aria-hidden="true">Open</span>
        </button>
      </span>
    </div>
    <p
      :id="quoteId"
      class="snippet"
      :class="{ open: quote === 'open' }"
      :tabindex="quote === 'open' && scrolls ? 0 : undefined"
    >
      <span class="quote-text"
        ><span v-for="region in regions" :key="region.kind" :class="region.kind"
          ><template v-for="(part, i) in region.parts" :key="i"
            ><mark v-if="part.marked">{{ part.text }}</mark
            ><template v-else>{{ part.text }}</template></template
          ></span
        ></span
      >
    </p>
    <div v-if="fallback !== null" class="copy-fallback">
      <label :for="copyId" class="visually-hidden">Quote with its citation</label>
      <textarea :id="copyId" class="control" rows="3" readonly :value="fallback" />
      <p class="hint">Press Ctrl+C to copy the selected text.</p>
    </div>
    <p v-if="openError !== null" class="open-error" role="alert">
      {{ openError }}
    </p>
  </li>
</template>

<style scoped>
.hit {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  transition: background-color 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

/* A hit with more to its turn opens on a click anywhere on it. */
.hit.can-open {
  cursor: pointer;
}

.hit.can-open:hover {
  background: color-mix(in srgb, var(--color-text) 4%, var(--color-surface));
}

.hit-head {
  display: flex;
  align-items: baseline;
  gap: var(--space-3);
  font-size: var(--font-size-sm);
}

/* The speaker and time, as the keyboard's way to open the hit: drawn as the text they are. */
.hit-toggle {
  display: flex;
  align-items: baseline;
  gap: var(--space-3);
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: none;
  color: inherit;
  text-align: start;
  cursor: pointer;
}

.speaker {
  font-weight: 600;
  overflow-wrap: anywhere;
}

.time {
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

/* Copy and Open, at the end of the hit's first line. */
.actions {
  display: inline-flex;
  align-self: center;
  gap: var(--space-1);
  margin: calc(-1 * var(--space-1));
  margin-left: auto;
  transition: opacity 0.15s;
}

/* As on QuoteCard: with a mouse, only on the hit pointed at or with focus in it, and for "Copied". */
@media (hover: hover) {
  .hit:not(:hover, :focus-within) .actions:not(:has(.copied)) {
    opacity: 0;
  }
}

/* Icon only; its name is the aria-label, and a tip says it on pointing (.icon-tip, base.css). The padding widens the
   target, the margin keeps it in place. */
.icon-button {
  position: relative;
  display: inline-flex;
  padding: var(--space-1);
  border: 0;
  background: none;
  color: var(--color-text-muted);
  cursor: pointer;
  transition: color 0.15s;
}

.icon-button .icon {
  width: 1.25em;
  height: 1.25em;
}

.icon-button:hover:not(:disabled),
.icon-button.copied {
  color: var(--color-accent);
}

.icon-button:disabled {
  opacity: 0.5;
  cursor: default;
}

.open-error {
  color: var(--color-danger);
  font-size: var(--font-size-sm);
}

/*
 * The quote keeps its scrollbar's room even when closed, so opening it doesn't move a word. It reaches into the hit's
 * right padding by about as much, so its words have the width they had before.
 */
.snippet {
  margin-right: calc(-1 * var(--space-3));
  overflow: hidden;
  overflow-wrap: anywhere;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: var(--color-border) transparent;
}

/* Open: the whole turn, scrolled to the snippet's words (useOpenQuote sets its height). */
.snippet.open {
  overflow-y: auto;
}

/* Blocks: the turn before the words ends its own line, and the closing quote's text can glide as one. */
.quote-text,
.before {
  display: block;
}

mark {
  border-radius: 2px;
  background: var(--color-highlight);
  color: inherit;
}

.copy-fallback {
  display: grid;
  gap: var(--space-1);
}

.copy-fallback textarea {
  width: 100%;
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
}

@media (prefers-reduced-motion: reduce) {
  .hit,
  .actions,
  .icon-button {
    transition: none;
  }
}
</style>
