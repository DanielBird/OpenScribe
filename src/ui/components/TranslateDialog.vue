<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import {
  isCloudLlmProvider,
  type CloudLlmProviderId,
  type LlmProviderId,
} from '../../domain/transcript';
import {
  isCatalogProvider,
  isKnownModel,
  LLM_MODELS,
  LOCAL_MODEL,
} from '../../providers/llm/models';
import { useLocalModelStore } from '../../stores/localModel';
import { useSettingsStore } from '../../stores/settings';
import { useTranslationStore } from '../../stores/translation';
import { PROVIDER_LIST, PROVIDER_NAMES } from '../providerNames';
import ApiKeyField from './ApiKeyField.vue';
import ConfirmDialog from './ConfirmDialog.vue';

// Choices for "Translate to English": provider, model and, when needed, the key. The translation itself
// runs after the dialog closes; TranslateButton shows its progress (DECISIONS.md D14). In the desktop app a third
// provider, **This computer**, is Gemma (Phase 40, decision 11): no key and no data notice, and greyed out until it is
// downloaded. Its words are desktop-only constants, so none of them reaches the web build.
const LOCAL_RADIO = __DESKTOP__
  ? { label: 'This computer', note: 'Download Gemma in Settings' }
  : null;
const props = defineProps<{
  open: boolean;
  /**
   * `replace`: a translation exists already, and this one replaces it. `update`: some turns changed since it was
   * made, and only those are translated (DECISIONS.md D39).
   */
  mode: 'new' | 'update' | 'replace';
  /** How many turns changed, for `update`. */
  changed?: number;
}>();
const emit = defineEmits<{
  translate: [provider: LlmProviderId, model: string];
  cancel: [];
}>();

const settings = useSettingsStore();
const translation = useTranslationStore();
const localModel = useLocalModelStore();
const id = useId();
const ids = { model: `${id}-model`, localNote: `${id}-local-note` };

const provider = ref<LlmProviderId>(settings.translationProvider);
const model = ref<string>(settings.translationModel);
/** The cloud provider chosen, or null for This computer. */
const cloud = computed<CloudLlmProviderId | null>(() =>
  isCloudLlmProvider(provider.value) ? provider.value : null,
);
const localReady = computed(() => LOCAL_RADIO !== null && localModel.ready);
const modelOptions = computed(() =>
  isCatalogProvider(provider.value)
    ? LLM_MODELS[provider.value].options
    : [{ id: LOCAL_MODEL.id, label: LOCAL_MODEL.label }],
);
/** Decided when the dialog opens or the provider changes, so the field stays while the key is typed. */
const keyNeeded = ref(false);
const dontShowAgain = ref(false);

const info = computed(() => (cloud.value ? PROVIDER_NAMES[cloud.value] : null));
const message = computed(() => {
  if (props.mode === 'replace') return 'This replaces the English translation.';
  if (props.mode === 'new') return '';
  const n = props.changed ?? 0;
  return `Translates only the ${n === 1 ? 'turn' : `${n} turns`} that changed.`;
});
const CONFIRM_LABELS = { new: 'Translate', update: 'Update', replace: 'Re-translate' } as const;
const keyMissing = computed(
  () => cloud.value !== null && settings.keyFor(cloud.value).trim() === '',
);
/** Nothing is sent with Gemma, so there's nothing to say about it (decision 12). */
const showNotice = computed(() => cloud.value !== null && !settings.hideTranslationNotice);

function needsKey(p: LlmProviderId): boolean {
  if (!isCloudLlmProvider(p)) return false;
  const authFailed = translation.error?.kind === 'auth' && translation.target?.providerId === p;
  return settings.keyFor(p).trim() === '' || authFailed;
}

/** The last model used with `p`, or its default. Gemma has one. */
function modelFor(p: LlmProviderId): string {
  if (!isCatalogProvider(p)) return LOCAL_MODEL.id;
  const last = settings.translationModel;
  return settings.translationProvider === p && isKnownModel(p, last) ? last : LLM_MODELS[p].default;
}

/**
 * The dialog opened on Claude for a saved This computer only because Gemma's status wasn't known yet (just after
 * launch): it goes back to This computer once the status says Gemma is ready, unless a provider was chosen meanwhile.
 */
const awaitingLocal = ref(false);

function choose(p: LlmProviderId): void {
  provider.value = p;
  model.value = modelFor(p);
  keyNeeded.value = needsKey(p);
}

watch(
  () => props.open,
  (open) => {
    awaitingLocal.value = false;
    if (!open) return;
    // A saved This computer that can't run now opens on Claude, with its notice: nothing is sent before Translate.
    // So does Claude in Foundry, which the dialog doesn't offer yet (Phase 42, task 5).
    const saved = settings.translationProvider;
    const usable = isCatalogProvider(saved) || (saved === 'local' && localReady.value);
    choose(usable ? saved : 'claude');
    awaitingLocal.value =
      saved === 'local' && !usable && LOCAL_RADIO !== null && !localModel.checked;
    dontShowAgain.value = false;
  },
  { immediate: true },
);

watch(
  () => localModel.checked,
  (checked) => {
    if (!checked || !awaitingLocal.value) return;
    awaitingLocal.value = false;
    if (props.open && localReady.value) choose('local');
  },
);

function onProviderChange(): void {
  awaitingLocal.value = false;
  choose(provider.value);
}

function onConfirm(): void {
  if (keyMissing.value) return;
  if (dontShowAgain.value) settings.hideTranslationNotice = true;
  emit('translate', provider.value, model.value);
}
</script>

<template>
  <ConfirmDialog
    :open="open"
    title="Translate to English"
    :message="message"
    :confirm-label="CONFIRM_LABELS[mode]"
    :confirm-disabled="keyMissing"
    @confirm="onConfirm"
    @cancel="emit('cancel')"
  >
    <div class="body">
      <fieldset class="providers">
        <legend class="visually-hidden">Provider</legend>
        <label v-for="p in PROVIDER_LIST" :key="p.id" class="provider">
          <input
            v-model="provider"
            type="radio"
            :name="`${id}-provider`"
            :value="p.id"
            @change="onProviderChange"
          />
          {{ p.label }}
        </label>
        <span v-if="LOCAL_RADIO" class="local">
          <label class="provider" :class="{ disabled: !localReady }">
            <input
              v-model="provider"
              type="radio"
              :name="`${id}-provider`"
              value="local"
              :disabled="!localReady"
              :aria-describedby="localReady ? undefined : ids.localNote"
              @change="onProviderChange"
            />
            {{ LOCAL_RADIO.label }}
          </label>
          <span v-if="!localReady" :id="ids.localNote" class="note">{{ LOCAL_RADIO.note }}</span>
        </span>
      </fieldset>

      <div class="field">
        <label :for="ids.model" class="label">Model</label>
        <select :id="ids.model" :key="provider" v-model="model" class="control">
          <option v-for="m in modelOptions" :key="m.id" :value="m.id">
            {{ m.label }}
          </option>
        </select>
      </div>

      <ApiKeyField
        v-if="keyNeeded && cloud && info"
        :key="provider"
        :provider="cloud"
        :label="info.keyLabel"
      />

      <div v-if="showNotice && info" class="data-notice">
        <p>
          Only the transcript text goes to {{ info.company }} ({{ info.label }}), not the audio.
        </p>
        <label class="dont-show">
          <input v-model="dontShowAgain" type="checkbox" />
          Don't show again
        </label>
      </div>
    </div>
  </ConfirmDialog>
</template>

<style scoped>
.body {
  display: grid;
  gap: var(--space-4);
}

.providers {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-5);
  margin: 0;
  padding: 0;
  border: 0;
}

.provider,
.dont-show {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.provider input {
  margin: 0;
  accent-color: var(--color-accent);
}

.local {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
}

.provider.disabled {
  color: var(--color-text-muted);
}

.note {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
}

.field {
  display: grid;
  gap: var(--space-1);
}

.label {
  font-weight: 600;
}

.data-notice {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  font-size: var(--font-size-sm);
}
</style>
