<script lang="ts">
/** A speaker a turn can be given to, as the drop-down shows it. */
export interface SpeakerChoice {
  id: string;
  label: string;
  color: string;
}
</script>

<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue';
import { cleanTurnText, formatTimestamp, joinLines, type Turn } from '../../domain/transcript';

// One speaker turn: the speaker in the left column, the timestamp above the text on the right.
// `text` is passed separately so a translation can be shown instead (Phase 6).
// The timestamp is a button only when the recording can be played; until then it's text. Clicking the
// text also plays (a mouse shortcut; the button is the keyboard path), unless the user is selecting text.
// With `editable`, the text is a box instead (DECISIONS.md D19): clicking it places the caret, and the
// timestamp still plays.
// With `reassignable`, the speaker's name is a button that opens a list of the speakers (D69). Clicking it asks for
// `choices` (`choosing`), which puts a see-through select over the name, so a long name still wraps. A select in every
// turn would make each rename twice as slow (D17).
// `outdated` marks a translation made before the turn's text was changed (D39).
// With `selecting`, a checkbox in the empty cell above the name ticks the turn (D77), so turning it on moves nothing.
// `revealed` is the turn a quote's **Open** or a speaker's circle went to: it takes focus, and is tinted for a moment.
const props = defineProps<{
  turn: Turn;
  label: string;
  color: string;
  text: string;
  playable?: boolean;
  /** The turn being played. */
  active?: boolean;
  editable?: boolean;
  reassignable?: boolean;
  /** Every speaker, once this turn has asked for them. */
  choices?: readonly SpeakerChoice[];
  /** `text` is a translation of what the turn said before it was edited. */
  outdated?: boolean;
  /** The turn a quote or a speaker's circle opened at. */
  revealed?: boolean;
  selecting?: boolean;
  /** Ticked, with `selecting`. */
  selected?: boolean;
}>();
const emit = defineEmits<{
  select: [turn: Turn];
  edit: [turnId: string, text: string];
  choosing: [turnId: string];
  reassign: [turnId: string, speakerId: string];
  /** Ticked or unticked; `range` with Shift, for every turn from the last one to this. */
  mark: [turnId: string, on: boolean, range: boolean];
}>();

const speakerSelect = useTemplateRef<HTMLSelectElement>('speakerSelect');

async function openSpeakers(): Promise<void> {
  emit('choosing', props.turn.id);
  await nextTick();
  const select = speakerSelect.value;
  if (!select) return;
  select.focus({ preventScroll: true });
  pageY = window.scrollY;
  try {
    select.showPicker();
  } catch {
    // The browser won't open it from here: the list has focus, so a click or a key does.
  }
}

/** Where the page was when the list was asked to open. The browser may scroll it to the list before that is placed. */
let pageY: number | null = null;

/** A click or a key on the select itself, which is there once the list has been opened. */
function onSelectInput(event: Event): void {
  if (event.target === event.currentTarget) pageY = window.scrollY;
}

/** The open list's border and padding (`--picker-inset`), and how close it may come to the window's edge. */
const PICKER_INSET = 5;
const WINDOW_MARGIN = 8;

/**
 * Puts the open list over the name, with the current speaker's text exactly on it and the others above and below. Where
 * the window has no room for all of them, the list is cut off at the edge and scrolls, and that text stays in place.
 * Runs each time the list opens: it gives its current option the focus, before anything is painted.
 */
function onListFocus(event: FocusEvent): void {
  const { target: option, relatedTarget } = event;
  if (!(option instanceof HTMLOptionElement) || relatedTarget instanceof HTMLOptionElement) return;
  const select = event.currentTarget as HTMLSelectElement;
  const turnEl = select.closest('li');
  const first = select.options[0];
  const last = select.options[select.options.length - 1];
  if (!turnEl || !first || !last) return;

  const stayPut = pageY ?? window.scrollY;
  pageY = null;
  const holdPage = () => window.scrollTo({ top: stayPut, behavior: 'instant' });
  holdPage();

  // The names wrap where the name in the turn does: at the width of its column.
  const column = parseFloat(getComputedStyle(turnEl).gridTemplateColumns);
  if (column > 0) select.style.setProperty('--name-width', `${column}px`);

  const name = select.getBoundingClientRect();
  const top = first.getBoundingClientRect().top;
  const rows = last.getBoundingClientRect().bottom - top;
  const toText =
    PICKER_INSET +
    option.getBoundingClientRect().top -
    top +
    parseFloat(getComputedStyle(option).paddingTop);
  const height = rows + 2 * PICKER_INSET;
  const cutAbove = Math.max(0, Math.ceil(WINDOW_MARGIN - (name.top - toText))); // lists scroll by whole pixels
  const shift = toText - cutAbove;
  const room = window.innerHeight - WINDOW_MARGIN - (name.top - shift);
  const shown = Math.min(height - cutAbove, room);
  select.style.setProperty('--picker-shift', `${shift}px`);
  select.style.setProperty('--picker-height', `${shown}px`);
  if (shown < height) {
    // Scrolls the list to where the text meets the name, and the page with it, so that goes back.
    option.style.scrollMarginTop = `${shift - parseFloat(getComputedStyle(option).paddingTop) - 1}px`;
    option.scrollIntoView({ block: 'start', behavior: 'instant' });
    option.style.scrollMarginTop = '';
    holdPage();
  }
}

const onSpeakerChange = (event: Event) =>
  emit('reassign', props.turn.id, (event.target as HTMLSelectElement).value);

function onTextClick(): void {
  if (!props.playable) return;
  if (window.getSelection()?.isCollapsed === false) return;
  emit('select', props.turn);
}

// --- Selecting -------------------------------------------------------------------------------------

/** `click` and not `change`: it knows about Shift, and Space fires it too. */
function onMark(event: MouseEvent): void {
  emit('mark', props.turn.id, (event.target as HTMLInputElement).checked, event.shiftKey);
}

/** Shift+click would select the page's text up to here. Stopping that stops the focus too, so it is given here. */
function onMarkPointer(event: MouseEvent): void {
  if (!event.shiftKey) return;
  event.preventDefault();
  (event.currentTarget as HTMLElement).querySelector('input')?.focus({ preventScroll: true });
}

// --- Editing --------------------------------------------------------------------------------------
// Like SpeakerPanel's names: while the box has focus it shows exactly what was typed, and every
// keystroke goes to the store, which cleans and saves it. The text never has line breaks.

const editing = ref(false);
const draft = ref('');
/** The text when the box got focus. Escape, or a box left empty, puts it back. */
let before = '';

const hasLineBreak = (text: string) => joinLines(text) !== text;

function onFocus(): void {
  before = props.text;
  draft.value = props.text;
  editing.value = true;
}

function onInput(event: Event): void {
  const box = event.target as HTMLTextAreaElement;
  // A line break can still get in, e.g. by drag and drop. Setting the value clears the box's undo
  // history, so this is only for that rare case; paste is handled below.
  if (hasLineBreak(box.value)) {
    const head = joinLines(box.value.slice(0, box.selectionStart));
    box.value = head + joinLines(box.value.slice(box.selectionStart));
    box.setSelectionRange(head.length, head.length);
  }
  draft.value = box.value;
  emit('edit', props.turn.id, box.value);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return;
  const box = event.target as HTMLTextAreaElement;
  if (event.key === 'Enter') {
    event.preventDefault();
    box.blur(); // Enter finishes editing
  } else if (event.key === 'Escape') {
    event.preventDefault();
    draft.value = before;
    emit('edit', props.turn.id, before);
    box.blur();
  }
}

function onPaste(event: ClipboardEvent): void {
  const pasted = event.clipboardData?.getData('text/plain') ?? '';
  if (!hasLineBreak(pasted)) return;
  event.preventDefault();
  const box = event.target as HTMLTextAreaElement;
  const text = joinLines(pasted);
  // insertText keeps Ctrl+Z working, which setting the value would not. It fires `input` itself.
  const inserted =
    typeof document.execCommand === 'function' && document.execCommand('insertText', false, text);
  if (!inserted) {
    box.setRangeText(text, box.selectionStart, box.selectionEnd, 'end');
    box.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function onBlur(): void {
  if (cleanTurnText(draft.value) === '') emit('edit', props.turn.id, before);
  editing.value = false;
}
</script>

<template>
  <!-- DOM order (timestamp, speaker, text) is the reading order; the grid only places them. -->
  <li
    class="turn"
    :class="{
      'is-active': active,
      'is-playable': playable,
      'is-revealed': revealed,
      'is-selecting': selecting,
      'is-selected': selecting && selected,
    }"
    :style="{ '--turn-color': color }"
    :data-turn-id="turn.id"
    :aria-current="active ? 'true' : undefined"
    :tabindex="revealed ? -1 : undefined"
  >
    <!-- The label only makes the whole cell clickable. -->
    <label v-if="selecting" class="select-cell" @mousedown="onMarkPointer">
      <input
        type="checkbox"
        :aria-label="`Select ${label}, ${formatTimestamp(turn.start)}`"
        :checked="selected"
        @click="onMark"
      />
    </label>
    <span class="time-row">
      <button
        v-if="playable"
        type="button"
        class="timestamp is-button"
        :aria-label="`Play from ${formatTimestamp(turn.start)}`"
        @click="emit('select', turn)"
      >
        {{ formatTimestamp(turn.start) }}
      </button>
      <span v-else class="timestamp">{{ formatTimestamp(turn.start) }}</span>
      <span v-if="outdated" class="outdated">Changed since translation</span>
    </span>
    <span class="speaker-cell" :class="{ 'is-reassignable': reassignable }">
      <template v-if="reassignable && choices">
        <select
          ref="speakerSelect"
          class="list-select speaker-select"
          :aria-label="`Speaker at ${formatTimestamp(turn.start)}`"
          :value="turn.speakerId"
          @pointerdown="onSelectInput"
          @keydown="onSelectInput"
          @focusin="onListFocus"
          @change="onSpeakerChange"
        >
          <option
            v-for="choice in choices"
            :key="choice.id"
            class="choice"
            :value="choice.id"
            :style="{ '--choice-color': choice.color }"
          >
            {{ choice.label }}
          </option>
        </select>
        <!-- The select says the name too. -->
        <span class="speaker" aria-hidden="true">{{ label }}</span>
      </template>
      <button
        v-else-if="reassignable"
        type="button"
        class="speaker is-button"
        aria-haspopup="listbox"
        title="Change speaker"
        @click="openSpeakers"
      >
        {{ label }}
      </button>
      <span v-else class="speaker">{{ label }}</span>
    </span>
    <!-- Screen readers hear "Speaker 1: …". Visually hidden is absolutely positioned: no grid cell. -->
    <span class="visually-hidden">: </span>
    <!-- The name says whose turn it is, so Tab between boxes needs nothing else read out. -->
    <textarea
      v-if="editable"
      class="text text-box"
      rows="1"
      :aria-label="`${label}, ${formatTimestamp(turn.start)}`"
      :value="editing ? draft : text"
      @focus="onFocus"
      @input="onInput"
      @keydown="onKeydown"
      @paste="onPaste"
      @blur="onBlur"
    />
    <p v-else class="text" @click="onTextClick">{{ text }}</p>
  </li>
</template>

<style scoped>
/* The speaker column has a fixed width, the same in every turn, so the text lines up down the list
   and a rename doesn't move it (DECISIONS.md D17). Long names wrap. */
.turn {
  display: grid;
  grid-template-areas:
    'select time'
    'speaker text';
  grid-template-columns: 10rem minmax(0, 1fr);
  position: relative;
  isolation: isolate;
  gap: var(--space-1) var(--space-4);
  align-items: baseline;
  /* Following playback scrolls a turn into view; keep it clear of the sticky AudioBar (OutputView measures a tall one). */
  scroll-margin-block: var(--space-4) max(8rem, var(--player-height, 0px) + var(--space-4));
}

/* The turn being played: a bar in the speaker's colour and a light tint, drawn just outside the
   turn so the columns don't move. */
.turn.is-active::before {
  position: absolute;
  z-index: -1;
  inset: calc(-1 * var(--space-2)) calc(-1 * var(--space-2)) calc(-1 * var(--space-2))
    calc(-1 * var(--space-3));
  border-left: 3px solid var(--turn-color);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--turn-color) 8%, var(--color-bg));
  content: '';
}

/* The turn a quote or a speaker's circle opened at: the same tint, fading once the reader has found it. Playing it shows it as active. */
.turn.is-revealed:not(.is-active)::before {
  position: absolute;
  z-index: -1;
  inset: calc(-1 * var(--space-2)) calc(-1 * var(--space-2)) calc(-1 * var(--space-2))
    calc(-1 * var(--space-3));
  border-left: 3px solid var(--turn-color);
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--turn-color) 8%, var(--color-bg));
  content: '';
  animation: reveal-fade 600ms ease-out 2s forwards;
}

@keyframes reveal-fade {
  to {
    opacity: 0;
  }
}

/* Ticked to be deleted. Playing it shows it as active. */
.turn.is-selected:not(.is-active)::before {
  position: absolute;
  z-index: -1;
  inset: calc(-1 * var(--space-2)) calc(-1 * var(--space-2)) calc(-1 * var(--space-2))
    calc(-1 * var(--space-3));
  border: 0; /* also when it is the revealed turn, which has a bar */
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-danger) 6%, var(--color-bg));
  content: '';
  animation: none;
}

/* Without the fade: the tint goes at once. */
@media (prefers-reduced-motion: reduce) {
  .turn.is-revealed:not(.is-active)::before {
    animation-duration: 1ms;
  }
}

.turn.is-playable p.text {
  cursor: pointer;
}

.select-cell {
  display: flex;
  grid-area: select;
  align-items: center;
  align-self: stretch;
  justify-content: flex-end;
  cursor: pointer;
}

/* Black, as the tint around it is red. */
.select-cell input {
  accent-color: var(--color-text);
  cursor: inherit;
}

.time-row {
  display: flex;
  grid-area: time;
  flex-wrap: wrap;
  align-items: baseline;
  justify-self: start;
  gap: 0 var(--space-3);
}

.timestamp {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-variant-numeric: tabular-nums;
}

/* Quiet until pointed at: the underline appears on hover. */
.timestamp.is-button {
  padding: 0;
  border: 0;
  background: none;
  cursor: pointer;
}

.timestamp.is-button:hover {
  color: var(--color-accent);
  text-decoration: underline;
}

.outdated {
  color: var(--color-warning);
  font-size: var(--font-size-sm);
}

/* As wide as the name, so the drop-down covers the name and nothing else. */
.speaker-cell {
  grid-area: speaker;
  justify-self: start;
  max-width: 100%;
  font-size: var(--font-size-sm);
}

.is-reassignable {
  position: relative;
}

.speaker {
  display: block;
  font-weight: 600;
  overflow-wrap: anywhere;
}

.speaker.is-button {
  max-width: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  line-height: inherit;
  text-align: start;
  cursor: pointer;
}

/* The speaker's colour is a dot, not the text colour: most palette colours are too light for text. */
.speaker::before,
.choice::before {
  display: inline-block;
  width: 0.625rem;
  height: 0.625rem;
  margin-inline-end: var(--space-2);
  border-radius: 50%;
  background: var(--turn-color);
  content: '';
}

.choice::before {
  background: var(--choice-color);
}

/* See-through, over the name. Its open list is drawn by itself, so it isn't see-through. */
.speaker-select {
  position: absolute;
  inset: 0;
  width: 100%;
  min-width: 0;
  height: 100%;
  min-height: 0;
  margin: 0;
  padding: 0;
  border: 0;
  opacity: 0;
  cursor: pointer;
}

.speaker.is-button:hover,
.speaker-select:hover + .speaker {
  color: var(--color-accent);
}

.speaker-select:focus-visible + .speaker {
  border-radius: var(--radius-sm);
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}

/* The open list lies over the name (`onListFocus`): each option is set as the name is, so the current one's text falls
   exactly on it. Only Chromium's customizable select is placed; elsewhere the native list opens below. */
@supports (appearance: base-select) {
  .speaker-select::picker(select) {
    --picker-inset: 5px; /* PICKER_INSET: the 1px border and the padding */

    position-anchor: auto; /* the select; not implied without a position-area */
    position-area: none;
    position-try-fallbacks: none;
    inset: auto;
    top: calc(anchor(top) - var(--picker-shift, 0px));
    left: calc(anchor(left) - var(--picker-inset) - var(--space-2));
    box-sizing: border-box;
    min-width: 0;
    height: var(--picker-height, auto);
    max-height: none;
    margin: 0;
    padding: calc(var(--picker-inset) - 1px);
    overflow: hidden auto;
    scrollbar-width: none;
  }

  .choice {
    display: block;
    box-sizing: content-box;
    min-width: min(10rem, var(--name-width, 10rem));
    max-width: var(--name-width, 10rem);
    padding: var(--space-2);
    overflow-wrap: anywhere;
    white-space: normal;
  }

  /* The current speaker is the one in bold and blue, on the name. A tick would push its text aside. */
  .choice::checkmark {
    display: none;
  }
}

/* The text has the same box in both modes, so turning Edit text on moves nothing (DECISIONS.md D19).
   Its 1px border, always transparent, sits on the line box: line-height 1.6 leaves room above and
   below the letters. The side padding is taken back on the left by a negative margin, so the text
   lines up with the timestamp, and the box ends at the column's right edge. pre-wrap is how a textarea
   wraps. */
.text {
  grid-area: text;
  width: calc(100% + var(--space-2));
  margin: -1px 0 -1px calc(-1 * var(--space-2));
  padding: 0 calc(var(--space-2) - 1px);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  line-height: 1.6;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

/* Editing draws no box, as a summary being edited doesn't (Phase 39): a light grey under the turn that is pointed
   at, and a light blue under the one with the caret. The border stays transparent and there is no outline. The
   height follows the text (field-sizing: Chromium 123+); hiding overflow keeps a rounding error from adding a
   scrollbar, which would narrow the text. */
.text-box {
  display: block;
  background: transparent;
  color: inherit;
  resize: none;
  field-sizing: content;
  transition:
    background-color 0.15s,
    box-shadow 0.15s;
}

@supports (field-sizing: content) {
  .text-box {
    overflow: hidden;
  }
}

@media (hover: hover) {
  .text-box:hover:not(:focus) {
    background: var(--color-surface);
  }
}

/* The tint is the focus indicator; the 1px shadow in the same colour keeps one for tools that look for it. */
.text-box:focus,
.text-box:focus-visible {
  outline: none;
  background: var(--color-button-hover);
  box-shadow: 0 0 0 1px var(--color-button-hover);
}

@media (prefers-reduced-motion: reduce) {
  .text-box {
    transition: none;
  }
}

/* Narrow windows: one column, so the text keeps a readable width. */
@media (max-width: 30rem) {
  .turn {
    grid-template-areas:
      'time'
      'speaker'
      'text';
    grid-template-columns: minmax(0, 1fr);
  }

  /* The checkbox shares the time's row, before it. */
  .select-cell {
    grid-area: time;
    justify-content: flex-start;
    justify-self: start;
    width: 1.75rem;
  }

  .is-selecting .time-row {
    margin-inline-start: 1.75rem;
  }
}
</style>
