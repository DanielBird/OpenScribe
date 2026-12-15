<script setup lang="ts">
import { computed, reactive, ref, useId, useTemplateRef, watch } from 'vue';
import { FOUNDRY_CLAUDE_MODELS } from '../../providers/foundry/types';
import { projectModelLabel } from '../../providers/llm/models';
import { useFoundryCheckStore } from '../../stores/foundryCheck';
import { useSettingsStore } from '../../stores/settings';
import ApiKeyField from './ApiKeyField.vue';

// Settings' band for the user's Microsoft Foundry resource (Phase 42, decisions 2–4), desktop only: SettingsView
// renders it only when `__DESKTOP__` is true. **Remember keys** and **Forget all keys**, in the band above, cover its
// key too.
const settings = useSettingsStore();
const checker = useFoundryCheckStore();

const id = useId();
const ids = {
  heading: `${id}-heading`,
  endpoint: `${id}-endpoint`,
  endpointError: `${id}-endpoint-error`,
  model: `${id}-model`,
  deployment: `${id}-deployment`,
  deploymentError: `${id}-deployment-error`,
};
const endpointInput = useTemplateRef<HTMLInputElement>('endpointInput');
const deploymentInput = useTemplateRef<HTMLInputElement>('deploymentInput');

// --- The endpoint and the deployment's name ---------------------------------------------------------------------

/**
 * The text in a box. It is saved when the user leaves the box, not on each keystroke: every few characters of an
 * address, or of a key typed there by mistake, would pass for a name. `save` refuses text with `false`.
 */
function useSavedText(saved: () => string, save: (text: string) => boolean) {
  const text = ref(saved());
  const refused = ref(false);
  function showSaved(): void {
    text.value = saved();
    refused.value = false;
  }
  watch(saved, showSaved); // Clear saved data, or another model
  function onInput(): void {
    refused.value = false;
    checker.reset();
  }
  /** Shows what was kept in place of what was typed. Refused text stays, with the error. */
  function commit(): boolean {
    if (save(text.value)) showSaved();
    else refused.value = true;
    return !refused.value;
  }
  return reactive({ text, refused, onInput, commit });
}
const endpoint = useSavedText(
  () => settings.foundryResource,
  (text) => settings.setFoundryEndpoint(text),
);
const deployment = useSavedText(
  () => settings.foundryDeployment,
  (text) => settings.setFoundryDeployment(text),
);

// --- Verify ---------------------------------------------------------------------------------------------------

/** From the text in the box, which may not be saved yet. */
const canVerify = computed(
  () =>
    endpoint.text.trim() !== '' &&
    settings.foundryKey.trim() !== '' &&
    settings.foundryModel !== undefined,
);
const checking = computed(() => checker.status === 'checking');

/** One line for each half. */
const checks = computed(() => {
  if (!checker.results) return [];
  const { speech, claude } = checker.results;
  return [
    { half: 'Transcription', ...speech },
    { half: 'Claude', ...claude },
  ];
});

function verify(): void {
  if (checking.value) return;
  if (!endpoint.commit()) endpointInput.value?.focus();
  else if (!deployment.commit()) deploymentInput.value?.focus();
  else void checker.check();
}
</script>

<template>
  <section class="band" :aria-labelledby="ids.heading">
    <h2 :id="ids.heading">Microsoft Foundry</h2>
    <div class="band-content">
      <div class="field">
        <!-- The error is beside the label: below the box it would move what the user is clicking as they leave the box. -->
        <div class="field-head">
          <label :for="ids.endpoint" class="label">Endpoint</label>
          <p v-if="endpoint.refused" :id="ids.endpointError" class="bad" role="alert">
            Paste the endpoint from your resource's Keys and Endpoint page.
          </p>
        </div>
        <input
          :id="ids.endpoint"
          ref="endpointInput"
          v-model="endpoint.text"
          type="text"
          class="control"
          :aria-invalid="endpoint.refused"
          :aria-describedby="endpoint.refused ? ids.endpointError : undefined"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          @input="endpoint.onInput"
          @change="endpoint.commit"
        />
      </div>

      <ApiKeyField provider="foundry" label="API key" />

      <fieldset class="models">
        <legend class="label">Claude model</legend>
        <div class="choices">
          <label v-for="model in FOUNDRY_CLAUDE_MODELS" :key="model" class="choice">
            <input
              type="radio"
              :name="ids.model"
              :value="model"
              :checked="settings.foundryModel === model"
              @change="settings.chooseFoundryModel(model)"
            />
            {{ projectModelLabel(model) }}
          </label>
        </div>
      </fieldset>

      <div class="field">
        <div class="field-head">
          <label :for="ids.deployment" class="label">Deployment name</label>
          <p v-if="deployment.refused" :id="ids.deploymentError" class="bad" role="alert">
            This looks like an API key. Enter the deployment's name.
          </p>
        </div>
        <!-- Empty means the name Foundry gives a deployment by default, which the placeholder shows. -->
        <input
          :id="ids.deployment"
          ref="deploymentInput"
          v-model="deployment.text"
          type="text"
          class="control"
          :placeholder="settings.foundryModel"
          :aria-invalid="deployment.refused"
          :aria-describedby="deployment.refused ? ids.deploymentError : undefined"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          @input="deployment.onInput"
          @change="deployment.commit"
        />
      </div>

      <div class="verify">
        <!-- aria-disabled rather than disabled while it checks, so it keeps keyboard focus. -->
        <button
          type="button"
          class="button"
          :disabled="!canVerify"
          :aria-disabled="checking || undefined"
          @click="verify"
        >
          Verify
        </button>
        <div role="status">
          <p v-if="checking">Checking…</p>
          <p
            v-for="check in checks"
            :key="check.half"
            :class="check.ok ? 'ok' : 'bad'"
            data-testid="foundry-check"
          >
            <span aria-hidden="true">{{ check.ok ? '✓' : '✗' }}</span>
            {{ check.half }}: {{ check.message }}
          </p>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.field {
  display: grid;
  gap: var(--space-2);
}

.field .control {
  width: 100%;
  max-width: 30rem;
}

.field-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 var(--space-3);
}

.label {
  padding: 0;
  font-weight: 600;
}

.models {
  margin: 0;
  padding: 0;
  border: 0;
}

/* A legend takes no part in its fieldset's grid, so a gap wouldn't reach it. */
.models .label {
  margin-bottom: var(--space-2);
}

.choices {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-5);
}

.choice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  cursor: pointer;
}

.choice input {
  margin: 0;
  accent-color: var(--color-accent);
}

.verify {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2) var(--space-3);
}

.ok {
  color: var(--color-success);
}

.bad {
  color: var(--color-danger);
}
</style>
