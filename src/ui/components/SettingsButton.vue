<script setup lang="ts">
import { useNavStore } from '../../stores/nav';

// The bar that opens Settings: under Home's tiles, and `small` in the other pages' footer (DECISIONS.md D91).
defineProps<{ small?: boolean }>();
const nav = useNavStore();
</script>

<template>
  <button type="button" class="settings-button" :class="{ small }" @click="nav.openSettings()">
    <span>Settings</span>
    <svg
      class="arrow"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M7 17 17 7M8 7h9v9" />
    </svg>
  </button>
</template>

<style scoped>
/* A slim bar in the tint of Home's tiles. It ranks below them, so its hover is a pale blue, not the accent fill. */
.settings-button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 3.5rem;
  padding: var(--space-3) var(--space-5);
  border: 0;
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--color-accent) 4%, var(--color-surface));
  color: var(--color-text);
  font-size: var(--font-size-lg);
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: -0.01em;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 200ms cubic-bezier(0.22, 1, 0.36, 1),
    color 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

.arrow {
  width: 1.5rem;
  height: 1.5rem;
  color: var(--color-text-muted);
  transition:
    color 200ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}

.small {
  min-height: 2.25rem;
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface); /* as Setup's file drop and Analyse's sidebar */
  /* The text of SessionList's Summarise all, just above it in Analyse. */
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  letter-spacing: normal;
}

.small .arrow {
  width: 1.125rem;
  height: 1.125rem;
}

.settings-button:is(:hover, :active) {
  background: var(--color-button-hover);
  color: var(--color-accent);
}

.settings-button:is(:hover, :active) .arrow {
  color: var(--color-accent);
  transform: translate(0.125rem, -0.125rem);
}

@media (prefers-reduced-motion: reduce) {
  .settings-button,
  .arrow {
    transition: none;
  }
}
</style>
