<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import {
  isCloudLlmProvider,
  type CloudLlmProviderId,
  type LlmProviderId,
} from '../../domain/transcript';
import { FOUNDRY_CLAUDE_MODELS } from '../../providers/foundry/types';
import {
  foundryModelId,
  isCatalogProvider,
  isKnownModel,
  LLM_MODELS,
  LOCAL_MODEL,
  projectModelLabel,
} from '../../providers/llm/models';
import { useLocalModelStore } from '../../stores/localModel';
import { useNavStore } from '../../stores/nav';
import { useSettingsStore } from '../../stores/settings';
import { useTranslationStore } from '../../stores/translation';
import { PROVIDER_LIST, PROVIDER_NAMES } from '../providerNames';
import ApiKeyField from './ApiKeyField.vue';
import ConfirmDialog from './ConfirmDialog.vue';

// Choices for "Translate to English": provider, model and, when needed, the key. The translation itself
// runs after the dialog closes; TranslateButton shows its progress (DECISIONS.md D14). The desktop app has two more
// providers, greyed out until they are set up in Settings: **Claude in Foundry** (Phase 42, decision 4), which has its
// key there, and **This computer**, which is Gemma (Phase 40, decision 11) and has no key and no data notice. Their
// words are desktop-only constants, so none of them reaches the web build.
const DESKTOP_PROVIDERS = __DESKTOP__
  ? ([
      { id: 'foundry', label: PROVIDER_NAMES.foundry.label, note: 'Set up in Settings' },
      { id: 'local', label: 'This computer', note: 'Download Gemma in Settings' },
    ] as const)
  : [];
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
const nav = useNavStore();
const id = useId();
const ids = { model: `${id}-model` };

const provider = ref<LlmProviderId>(settings.translationProvider);
const model = ref<string>(settings.translationModel);
/** The cloud provider chosen, or null for This computer. */
const cloud = computed<CloudLlmProviderId | null>(() =>
  isCloudLlmProvider(provider.value) ? provider.value : null,
);
const desktopProviders = computed(() =>
  DESKTOP_PROVIDERS.map((p) => ({
    ...p,
    ready: p.id === 'foundry' ? settings.foundry !== null : localModel.ready,
    noteId: `${id}-${p.id}-note`,
  })),
);
/** Gemma has one model. Foundry's are greyed out without a deployment, and not listed until Foundry is set up. */
const modelOptions = computed<readonly { id: string; label: string; disabled?: boolean }[]>(() => {
  const p = provider.value;
  if (isCatalogProvider(p)) return LLM_MODELS[p].options;
  if (p === 'local') return [{ id: LOCAL_MODEL.id, label: LOCAL_MODEL.label }];
  if (!settings.foundry) return [];
  return FOUNDRY_CLAUDE_MODELS.map((m) => ({
    id: m,
    label: projectModelLabel(foundryModelId(m)),
    disabled: !settings.foundryRuns(m),
  }));
});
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
/** The provider's key, or Foundry's setup. */
const missing = computed(() => settings.llmMissing(provider.value, model.value) !== null);
/** Nothing is sent with Gemma, so there's nothing to say about it (decision 12). */
const showNotice = computed(() => cloud.value !== null && !settings.hideTranslationNotice);

/** Never for Foundry: it needs more than a key, and its resource can refuse a good one (its network rules). */
function needsKey(p: LlmProviderId): boolean {
  if (!isCatalogProvider(p)) return false;
  const authFailed = translation.error?.kind === 'auth' && translation.target?.providerId === p;
  return settings.llmMissing(p, modelFor(p)) === 'key' || authFailed;
}

/** The last model used with `p`, or its default. In Foundry, one with a deployment ('' while Foundry isn't set up). */
function modelFor(p: LlmProviderId): string {
  if (p === 'local') return LOCAL_MODEL.id;
  const last = settings.translationProvider === p ? settings.translationModel : '';
  if (p === 'foundry') {
    if (settings.foundryRuns(last)) return last;
    return FOUNDRY_CLAUDE_MODELS.find((m) => settings.foundryRuns(m)) ?? '';
  }
  return isKnownModel(p, last) ? last : LLM_MODELS[p].default;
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
    // Claude in Foundry stays chosen while it isn't set up, as after a restart without its key: text meant for the
    // user's own resource must not go to Anthropic by default (D66).
    const saved = settings.translationProvider;
    const waits = saved === 'local' && !localModel.ready;
    choose(waits ? 'claude' : saved);
    awaitingLocal.value = waits && !localModel.checked;
    dontShowAgain.value = false;
  },
  { immediate: true },
);

watch(
  () => localModel.checked,
  (checked) => {
    if (!checked || !awaitingLocal.value) return;
    awaitingLocal.value = false;
    if (props.open && localModel.ready) choose('local');
  },
);

function onProviderChange(): void {
  awaitingLocal.value = false;
  choose(provider.value);
}

function openSettings(): void {
  emit('cancel');
  nav.openSettings();
}

function onConfirm(): void {
  if (missing.value) return;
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
    :confirm-disabled="missing"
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
        <span v-for="p in desktopProviders" :key="p.id" class="desktop-provider">
          <label class="provider" :class="{ disabled: !p.ready }">
            <input
              v-model="provider"
              type="radio"
              :name="`${id}-provider`"
              :value="p.id"
              :disabled="!p.ready"
              :aria-describedby="p.ready ? undefined : p.noteId"
              @change="onProviderChange"
            />
            {{ p.label }}
          </label>
          <button
            v-if="!p.ready"
            :id="p.noteId"
            type="button"
            class="link-button note"
            @click="openSettings"
          >
            {{ p.note }}
          </button>
        </span>
      </fieldset>

      <div v-if="modelOptions.length > 0" class="field">
        <label :for="ids.model" class="label">Model</label>
        <select :id="ids.model" :key="provider" v-model="model" class="control">
          <option v-for="m in modelOptions" :key="m.id" :value="m.id" :disabled="m.disabled">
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

.desktop-provider {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-2);
}

.provider.disabled {
  color: var(--color-text-muted);
}

.note {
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
