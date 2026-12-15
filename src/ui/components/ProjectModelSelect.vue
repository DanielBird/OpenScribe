<script setup lang="ts">
import { computed, useId } from 'vue';
import type { LlmProviderId } from '../../domain/transcript';
import { BUDGET_LEVELS, readingHours, TOOL_CALL_LEVELS } from '../../features/agent/limits';
import {
  AGENT_EFFORTS,
  PROJECT_MODELS,
  projectProviderOf,
  type ProjectModel,
} from '../../providers/llm/models';
import type { AgentEffort } from '../../providers/llm/types';
import { useLocalModelStore } from '../../stores/localModel';
import { readingLevelsFor, useSettingsStore } from '../../stores/settings';

// The project model (saved on this computer, DECISIONS.md D23, D26): one flat list, in the order of PROJECT_MODELS.
// Used by the Analyse header and the Add to project dialog; the parent supplies the label (via `id`) and the styling
// (via `class`), which go on the select. `chatSettings` adds the chat's effort and budgets per question (D48), for the
// header, where the chat is. In the desktop app Claude's models in Foundry and Gemma come last, each disabled until it has
// a deployment (Phase 42, decision 4) or is downloaded (Phase 40, decision 11). A saved one stays chosen while it isn't ready, and is
// never swapped for another provider's model: what needs it says so.
/** Desktop only, so the web build has none of these words. */
const NOT_READY_LABELS: Partial<Record<LlmProviderId, string>> = __DESKTOP__
  ? { local: 'Gemma 4 (download in Settings)' }
  : {};
/** Gemma costs nothing, so its budgets cost time instead. */
const LOCAL_HINT = __DESKTOP__ ? 'Per question. Higher takes longer.' : '';
defineOptions({ inheritAttrs: false });
defineProps<{ chatSettings?: boolean }>();

const settings = useSettingsStore();
const localModel = useLocalModelStore();
const id = useId();

/** Claude and Gemini ask for a missing key where the work starts, so they can always be chosen. */
function isReady({ id: model, provider }: ProjectModel): boolean {
  if (provider === 'foundry') return settings.foundryRuns(model);
  return provider !== 'local' || localModel.ready;
}
const options = computed(() =>
  PROJECT_MODELS.options.map((m) => {
    const ready = isReady(m);
    const label = ready ? m.label : (NOT_READY_LABELS[m.provider] ?? m.label);
    return { id: m.id, label, disabled: !ready };
  }),
);
/** Gemma's reading levels are its own, and it costs nothing. */
const local = computed(() => projectProviderOf(settings.projectModel) === 'local');

const EFFORT_LABELS: Record<AgentEffort, string> = { low: 'Low', medium: 'Medium', high: 'High' };

const groups = computed(
  () =>
    [
      {
        key: 'agentEffort',
        legend: 'Effort',
        tip: 'How hard the model thinks at each step.',
        options: AGENT_EFFORTS.map((value) => ({ value, label: EFFORT_LABELS[value], hidden: '' })),
      },
      {
        key: 'agentToolBudget',
        legend: 'Tool calls',
        tip: 'How many searches and reads the model can make.',
        options: BUDGET_LEVELS.map((value) => ({
          value,
          label: String(TOOL_CALL_LEVELS[value]),
          hidden: '',
        })),
      },
      {
        key: 'agentReadingBudget',
        legend: 'Reading',
        tip: 'How many hours of transcript the model can read.',
        options: BUDGET_LEVELS.map((value) => ({
          value,
          label: `${readingHours(value, readingLevelsFor(settings.projectModel))} h`,
          hidden: ' of transcript',
        })),
      },
    ] as const,
);
</script>

<template>
  <span class="project-model">
    <select v-bind="$attrs" v-model="settings.projectModel" class="list-select">
      <option v-for="m in options" :key="m.id" :value="m.id" :disabled="m.disabled">
        {{ m.label }}
      </option>
    </select>
    <template v-if="chatSettings">
      <button
        type="button"
        class="settings-button"
        :popovertarget="`${id}-settings`"
        aria-label="Chat settings"
        title="Chat settings"
      >
        <svg
          class="icon"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.5"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M2 4.5h6M12 4.5h2M2 11.5h2M8 11.5h6" />
          <circle cx="10" cy="4.5" r="2" />
          <circle cx="6" cy="11.5" r="2" />
        </svg>
      </button>
      <div
        :id="`${id}-settings`"
        popover="auto"
        class="settings"
        role="group"
        aria-label="Chat settings"
      >
        <fieldset
          v-for="group in groups"
          :key="group.key"
          class="group"
          :aria-describedby="`${id}-${group.key}-tip`"
        >
          <legend class="legend">{{ group.legend }}</legend>
          <span :id="`${id}-${group.key}-tip`" role="tooltip" class="tip">{{ group.tip }}</span>
          <div class="levels">
            <label v-for="option in group.options" :key="option.value" class="level">
              <input
                v-model="settings[group.key]"
                type="radio"
                class="visually-hidden"
                :name="`${id}-${group.key}`"
                :value="option.value"
              />
              <span class="level-face">
                {{ option.label
                }}<span v-if="option.hidden" class="visually-hidden">{{ option.hidden }}</span>
              </span>
            </label>
          </div>
        </fieldset>
        <p class="hint">{{ local ? LOCAL_HINT : 'Per question. Higher costs more.' }}</p>
      </div>
    </template>
  </span>
</template>

<style scoped>
.project-model {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
}

.project-model > select {
  flex: 1 1 auto;
  min-width: 0;
}

.settings-button {
  display: inline-flex;
  anchor-name: --chat-settings;
}

.icon {
  display: block;
  width: 1rem;
  height: 1rem;
}

/* Below the button, its right edge on the button's, or the other way round where that doesn't fit. */
.settings {
  position-anchor: --chat-settings;
  inset: auto;
  top: anchor(bottom);
  right: anchor(right);
  position-try-fallbacks: flip-inline, flip-block;
  box-sizing: border-box;
  width: 20rem;
  max-width: calc(100vw - 2 * var(--space-3));
  margin: var(--space-2) 0;
  padding: var(--space-3);
  overflow: visible;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  box-shadow: 0 4px 16px color-mix(in srgb, var(--color-text) 14%, transparent);
  opacity: 0;
  translate: 0 -4px;
  transition:
    opacity 160ms cubic-bezier(0.22, 1, 0.36, 1),
    translate 160ms cubic-bezier(0.22, 1, 0.36, 1),
    display 160ms allow-discrete,
    overlay 160ms allow-discrete;
}

.settings:popover-open {
  opacity: 1;
  translate: 0;
}

@starting-style {
  .settings:popover-open {
    opacity: 0;
    translate: 0 -4px;
  }
}

.group {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.group + .group {
  margin-top: var(--space-1);
}

/* Floated, so the levels sit beside it and the three settings share their columns. */
.legend {
  float: left;
  width: 5.5rem;
  padding: var(--space-1) 0;
  color: var(--color-text-muted);
  cursor: default;
}

.levels {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-1);
}

.level {
  cursor: pointer;
}

.level-face {
  display: block;
  padding: var(--space-1) 0;
  border-radius: var(--radius-sm);
  color: var(--color-text-muted);
  text-align: center;
  transition:
    background-color 160ms cubic-bezier(0.22, 1, 0.36, 1),
    color 160ms cubic-bezier(0.22, 1, 0.36, 1);
}

.level:hover .level-face {
  background: var(--color-surface);
  color: var(--color-text);
}

.level input:checked + .level-face {
  background: color-mix(in srgb, var(--color-accent) 10%, var(--color-bg));
  color: var(--color-accent-hover);
  font-weight: 600;
}

.level input:focus-visible + .level-face {
  outline: 2px solid var(--color-focus);
  outline-offset: 1px;
}

/* Two lines tall, the most an explanation needs, so the panel doesn't change size when one replaces it. */
.hint {
  min-height: 2lh;
  margin: var(--space-3) 0 0;
  color: var(--color-text-muted);
}

/* What a setting does: in the hint's place, measured from the panel. The pointer wins over the keyboard focus. */
.tip {
  position: absolute;
  inset-inline: var(--space-3);
  bottom: var(--space-3);
  color: var(--color-text-muted);
  visibility: hidden;
}

.group:hover .tip,
.settings:not(:has(.group:hover)) .group:has(input:focus-visible) .tip {
  visibility: visible;
}

.settings:has(.group:hover) .hint,
.settings:has(input:focus-visible) .hint {
  visibility: hidden;
}

@media (prefers-reduced-motion: reduce) {
  .settings,
  .level-face {
    transition: none;
  }
}
</style>
