<script setup lang="ts">
import { computed, reactive, ref, useId, useTemplateRef, watch } from 'vue';
import { FOUNDRY_CLAUDE_MODELS, type FoundryClaudeModel } from '../../providers/foundry/types';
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
  deployments: `${id}-deployments`,
};
const endpointInput = useTemplateRef<HTMLInputElement>('endpointInput');
const deploymentInputs = useTemplateRef<HTMLInputElement[]>('deploymentInputs');

// --- The endpoint and the deployments' names ---------------------------------------------------------------------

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
  watch(saved, showSaved); // Clear saved data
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
  return reactive({ text, refused, showSaved, onInput, commit });
}
const endpoint = useSavedText(
  () => settings.foundryResource,
  (text) => settings.setFoundryEndpoint(text),
);
/** Each Claude model DeScribe offers, and its deployment's name while it is ticked. */
const deployments = FOUNDRY_CLAUDE_MODELS.map((model) => ({
  model,
  label: projectModelLabel(model),
  inputId: `${id}-${model}`,
  errorId: `${id}-${model}-error`,
  name: useSavedText(
    () => settings.foundryDeployments[model] ?? '',
    (text) => settings.setFoundryDeployment(model, text),
  ),
}));
const isDeployed = (model: FoundryClaudeModel) => settings.foundryDeployments[model] !== undefined;
const deployed = computed(() => deployments.filter((d) => isDeployed(d.model)));

function setDeployed({ model, name }: (typeof deployments)[number], event: Event): void {
  settings.setFoundryDeployed(model, (event.target as HTMLInputElement).checked);
  name.showSaved(); // refused text doesn't come back with the box
}

// --- Verify ---------------------------------------------------------------------------------------------------

/** From the text in the box, which may not be saved yet. */
const canVerify = computed(
  () =>
    endpoint.text.trim() !== '' && settings.foundryKey.trim() !== '' && deployed.value.length > 0,
);
const checking = computed(() => checker.status === 'checking');

/** One line for transcription, and one for each deployment. */
const checks = computed(() => {
  if (!checker.results) return [];
  const { speech, claude } = checker.results;
  return [
    { what: 'Transcription', ...speech },
    ...claude.map(({ model, result }) => ({ what: projectModelLabel(model), ...result })),
  ];
});

function verify(): void {
  if (checking.value) return;
  if (!endpoint.commit()) {
    endpointInput.value?.focus();
    return;
  }
  const refused = deployed.value.filter((d) => !d.name.commit())[0];
  if (refused) deploymentInputs.value?.find((el) => el.id === refused.inputId)?.focus();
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

      <!-- An empty name means the one Foundry gives a deployment by default, which the placeholder shows. -->
      <div role="group" :aria-labelledby="ids.deployments">
        <div class="field-head deployments-head">
          <p :id="ids.deployments" class="label">Claude deployments</p>
          <template v-for="d in deployed" :key="d.model">
            <p v-if="d.name.refused" :id="d.errorId" class="bad" role="alert">
              {{ d.label }}: this looks like an API key. Enter the deployment's name.
            </p>
          </template>
        </div>
        <div v-for="d in deployments" :key="d.model" class="deployment">
          <label class="choice">
            <input
              type="checkbox"
              :checked="isDeployed(d.model)"
              @change="setDeployed(d, $event)"
            />
            {{ d.label }}
          </label>
          <template v-if="isDeployed(d.model)">
            <label :for="d.inputId" class="visually-hidden">{{ d.label }} deployment name</label>
            <input
              :id="d.inputId"
              ref="deploymentInputs"
              v-model="d.name.text"
              type="text"
              class="control"
              :placeholder="d.model"
              :aria-invalid="d.name.refused"
              :aria-describedby="d.name.refused ? d.errorId : undefined"
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              @input="d.name.onInput"
              @change="d.name.commit"
            />
          </template>
        </div>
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
            :key="check.what"
            :class="check.ok ? 'ok' : 'bad'"
            data-testid="foundry-check"
          >
            <span aria-hidden="true">{{ check.ok ? '✓' : '✗' }}</span>
            {{ check.what }}: {{ check.message }}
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

.deployments-head {
  margin-bottom: var(--space-2);
}
/* The name sits beside its tick box. The row is as tall without it, so ticking moves nothing. */
.deployment {
  display: grid;
  grid-template-columns: 7rem minmax(0, 23rem);
  align-items: center;
  min-height: 2.75rem;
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

.deployment + .deployment {
  margin-top: var(--space-2);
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
