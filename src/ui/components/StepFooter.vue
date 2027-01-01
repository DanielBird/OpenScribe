<script setup lang="ts">
import { computed, useId } from 'vue';
import { useFooterSteps } from '../composables/useFooterSteps';

// The step buttons (Back / Next / Run). They go in the app's footer, beside Settings, which App.vue pins to the bottom of
// the window. Where there is no footer (on Settings), they are a bar of their own: the view fills the height of <main>,
// so the bar sits at the bottom on short pages and stays pinned there while a long page scrolls. `missing` lists why the primary button is disabled; the `primary` slot gets
// the list's id for aria-describedby. `note` is what to know before clicking that button. It takes the list's place when
// nothing is missing.
const props = withDefaults(defineProps<{ missing?: readonly string[]; note?: string }>(), {
  missing: () => [],
  note: undefined,
});
defineSlots<{
  back?: () => unknown;
  primary?: (props: { describedBy: string | undefined }) => unknown;
}>();

const place = useFooterSteps();
const missingId = `${useId()}-missing`;
const noteId = `${useId()}-note`;
const shownNote = computed(() => (props.missing.length > 0 ? '' : props.note));
const describedBy = computed(() => {
  if (props.missing.length > 0) return missingId;
  return shownNote.value ? noteId : undefined;
});
</script>

<template>
  <Teleport :to="place" :disabled="!place">
    <div class="step-footer" :class="{ bar: !place }" data-testid="step-footer">
      <div v-if="$slots.back" class="back">
        <slot name="back" />
      </div>
      <div class="primary">
        <ul v-if="missing.length > 0" :id="missingId" class="missing">
          <li v-for="reason in missing" :key="reason">{{ reason }}</li>
        </ul>
        <!-- There even while empty, so that a screen reader announces what comes. -->
        <p v-if="note !== undefined" :id="noteId" class="note" role="status">{{ shownNote }}</p>
        <slot name="primary" v-bind="{ describedBy }" />
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.step-footer {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-4);
}

.bar {
  position: sticky;
  bottom: 0;
  z-index: 1;
  margin-top: auto;
  padding-block: var(--space-3);
  background: var(--color-bg);
}

/* No rule above the bar, like the step nav. A long page fades out as it scrolls under the bar
   instead; on a short page there is nothing under it, so the fade doesn't show. */
.bar::before {
  position: absolute;
  inset-inline: 0;
  bottom: 100%;
  height: var(--space-5);
  background: linear-gradient(to bottom, transparent, var(--color-bg));
  content: '';
  pointer-events: none;
}

/* Back is the quiet way out: text and an arrow, no box. It keeps the button's padding so it lines
   up with the primary button's height and still has a full-size target. */
:slotted(.button:not(.button-primary)) {
  margin-inline-start: calc(var(--space-3) * -1);
  border-color: transparent;
  background: none;
  color: var(--color-text-muted);
  transition: color 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

:slotted(.button:not(.button-primary):hover:not(:disabled)) {
  border-color: transparent;
  background: none;
  color: var(--color-accent);
}

/* The primary button is a flat block in every state (blue, or grey while disabled), with no outline,
   and its label sits in the middle. The transparent border keeps its height equal to Back's. */
:slotted(.button-primary),
:slotted(.button-primary:hover:not(:disabled)),
:slotted(.button-primary:disabled) {
  justify-content: center;
  min-width: 5.5rem; /* Next and Run are the same width */
  border-color: transparent;
}

:slotted(.step-arrow) {
  flex: none;
  width: 1rem;
  height: 1rem;
  transition: translate 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

/* The arrow leans the way the button goes. */
:slotted(.button:hover:not(:disabled) .step-arrow-back) {
  translate: -2px 0;
}

:slotted(.button:hover:not(:disabled) .step-arrow-next) {
  translate: 2px 0;
}

/* In the app's footer, while Settings covers the column's left edge (App.vue): Back sits beside the primary button, not
   beside Settings, and the reasons come before both. */
@media (min-width: 48.01rem) and (max-width: 119.99rem) {
  .step-footer:not(.bar) {
    justify-content: flex-end;
  }

  .step-footer:not(.bar) .primary {
    display: contents;
  }

  .step-footer:not(.bar) :is(.missing, .note) {
    order: -1;
  }
}

@media (prefers-reduced-motion: reduce) {
  :slotted(.step-arrow) {
    transition: none;
  }
}

.primary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2) var(--space-4);
  margin-left: auto;
}

.missing,
.note {
  margin: -0.125rem 0; /* two lines are no taller than a button, so nothing beside them moves */
  padding: 0;
  list-style: none;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  text-align: right;
}

.note {
  max-width: 28rem; /* two lines */
}

/* Out of the flow, or the gap beside it would show. Not `display: none`: a screen reader announces only what it knows of. */
.note:empty {
  position: absolute;
}
</style>
