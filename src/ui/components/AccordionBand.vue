<script setup lang="ts">
import { useId } from 'vue';

// One of Settings' bands that open and close. Each does so on its own: opening one never closes another, which would
// move the page under the pointer. The layout and the toggle are in base.css, shared with Setup's Options.
defineProps<{ title: string }>();
const open = defineModel<boolean>('open', { default: false });
defineSlots<{
  default(): unknown;
  /** What has to work while the band is closed: announcements and dialogs. */
  always?(): unknown;
}>();

const id = useId();
const ids = { heading: `${id}-heading`, panel: `${id}-panel` };
</script>

<template>
  <section class="band" :aria-labelledby="ids.heading">
    <h2 :id="ids.heading">
      <button
        type="button"
        class="band-toggle"
        :aria-expanded="open"
        :aria-controls="ids.panel"
        @click="open = !open"
      >
        {{ title }}
      </button>
    </h2>
    <div v-show="open" :id="ids.panel" class="band-content">
      <slot />
    </div>
    <slot name="always" />
  </section>
</template>

<style scoped>
/* The arrow is at the far right, level with the name's first line, in a gutter of its own: the content's buttons reach
   the right edge otherwise. */
.band {
  --gutter: var(--space-6);
  --arrow: 0.55rem;

  padding-right: var(--gutter);
}

.band-toggle::before {
  position: absolute;
  top: calc(var(--space-6) + (1lh - var(--arrow)) / 2);
  right: 0.6rem;
  width: var(--arrow);
  height: var(--arrow);
}

/* Open, the arrow's corner of the band closes it too: the arrow alone is too small to hit. */
.band-toggle[aria-expanded='true']::after {
  position: absolute;
  top: 0;
  right: 0;
  width: var(--gutter);
  height: calc(2 * var(--space-6) + 1lh);
  content: '';
}

.band > h2 {
  white-space: nowrap;
}

/* Stacked, only the name needs room beside it. */
@media (max-width: 40rem) {
  .band {
    padding-right: 0;
  }

  .band > h2 {
    padding-right: var(--gutter);
  }
}
</style>
