<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, useTemplateRef } from 'vue';
import { useNavStore } from '../../stores/nav';
import { useProjectStore } from '../../stores/project';
import { useSavedDataStore } from '../../stores/savedData';
import {
  useSettingsStore,
  type KeyNotice,
  type KeyProvider,
  type Theme,
} from '../../stores/settings';
import { useSummaryEditStore } from '../../stores/summaryEdit';
import { useTranscriptStore } from '../../stores/transcript';
import AccordionBand from '../components/AccordionBand.vue';
import AboutSection from '../components/AboutSection.vue';
import ApiKeyField from '../components/ApiKeyField.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import FoundrySection from '../components/FoundrySection.vue';
import LocalModelSectionImpl from '../components/LocalModelSection.vue';
import SpeechPackSectionImpl from '../components/SpeechPackSection.vue';
import StepFooter from '../components/StepFooter.vue';
import { useConfirm } from '../composables/useConfirm';

// Opened from Home, or from any other page's footer: the theme, the API keys, saved data, and what is sent where (D27).
const settings = useSettingsStore();
const savedData = useSavedDataStore();
const transcript = useTranscriptStore();
const summaryEdit = useSummaryEditStore();
const project = useProjectStore();
const nav = useNavStore();
const { confirm, dialog: confirmDialog } = useConfirm();

const id = useId();
const ids = {
  theme: `${id}-theme`,
  rememberKeys: `${id}-remember-keys`,
  rememberKeysHelp: `${id}-remember-keys-help`,
  keyNotice: `${id}-key-notice`,
  userName: `${id}-user-name`,
  userNameHelp: `${id}-user-name-help`,
};
/** In the order shown. */
const THEMES: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' };
/** The desktop app (D35) keeps its data in its own storage, not a browser's. */
const desktop = __DESKTOP__;
/** The API keys band. Like every band that opens, it starts closed each time Settings opens. */
const keysOpen = ref(false);
const firstKey = useTemplateRef<InstanceType<typeof ApiKeyField>>('firstKey');
const rememberEl = useTemplateRef<HTMLInputElement>('remember');
const forgetEl = useTemplateRef<HTMLElement>('forget');
/** The speech models' band (D54): only in the desktop app. A literal `false` in the web build, which drops it. */
const SpeechPackSection = __DESKTOP__ ? SpeechPackSectionImpl : null;
/** Gemma's band (Phase 40, decision 12), desktop only in the same way. */
const LocalModelSection = __DESKTOP__ ? LocalModelSectionImpl : null;

/** What Windows did with the saved keys (Phase 43, D67), constants so the web build has none of them. */
const KEY_NOTICES: Record<KeyNotice, string> | null = __DESKTOP__
  ? {
      blocked:
        "Your organisation blocks Windows Credential Manager, so remembered keys are stored unencrypted in DeScribe's local storage on this computer.",
      blockedKept:
        "Your organisation blocks Windows Credential Manager, so keys you enter now are remembered unencrypted, in DeScribe's local storage on this computer.",
      blockedLost:
        "Your organisation blocks Windows Credential Manager, so remembered keys are stored unencrypted in DeScribe's local storage on this computer. Windows can't open keys you saved before: enter them again.",
      save: "Windows couldn't save your keys. DeScribe keeps them until you close it.",
      forget:
        "Windows couldn't delete a saved key ({keys}), so it may come back. Delete it in Credential Manager.",
      read: "Windows couldn't open your saved keys. Restart DeScribe, or enter them again.",
      move: "Windows couldn't protect your saved keys. DeScribe will try again when it next starts.",
    }
  : null;
/** For `{keys}` above. */
const KEY_NAMES: Record<KeyProvider, string> = {
  elevenlabs: 'ElevenLabs',
  claude: 'Claude',
  gemini: 'Gemini',
  foundry: 'Microsoft Foundry',
};
const keyNotice = computed(() => {
  if (!KEY_NOTICES || !settings.keyNotice) return '';
  const names = settings.undeletedKeys.map((p) => KEY_NAMES[p]).join(', ');
  return KEY_NOTICES[settings.keyNotice].replace('{keys}', names);
});
const keyFailed = computed(() => !settings.keyNotice?.startsWith('blocked'));

// The user may come back from deleting a key's entry in Windows' own window, as the notice asks.
if (__DESKTOP__) {
  onMounted(() => window.addEventListener('focus', settings.retryKeyDeletes));
  onUnmounted(() => window.removeEventListener('focus', settings.retryKeyDeletes));
}

/** For screen readers only: results that aren't visible where focus is. */
const announcement = ref('');

/** The button disappears with the keys. If it had focus, that moves to the first key field, or while those are closed
    to the checkbox beside it. */
async function keepFocus(): Promise<void> {
  await nextTick();
  const lost = !document.activeElement || document.activeElement === document.body;
  if (!lost || forgetEl.value) return;
  const keyInput = (firstKey.value?.$el as HTMLElement | undefined)?.querySelector('input');
  (keysOpen.value ? keyInput : rememberEl.value)?.focus();
}

async function forgetAllKeys(): Promise<void> {
  announcement.value = '';
  const before = keyNotice.value;
  const done = settings.forgetAllKeys();
  await keepFocus();
  const forgotten = await done;
  // A key that couldn't be read keeps the button until Windows has deleted it.
  await keepFocus();
  if (forgotten) announcement.value = 'Keys forgotten.';
  // The notice announces itself, unless it already said the same.
  else if (keyNotice.value === before) announcement.value = before;
}

async function clearSavedData(): Promise<void> {
  announcement.value = '';
  const ok = await confirm({
    title: 'Clear saved data?',
    message:
      'This deletes your settings, last transcript and the link to your project from this ' +
      `${desktop ? 'app' : 'browser'}. Your API keys stay, and so do the project's files.` +
      (transcript.unsavedInProject
        ? " Your last transcript's latest changes aren't saved in its project."
        : '') +
      (summaryEdit.unsaved ? " Your changes to a summary aren't saved in its project." : '') +
      (project.glossaryUnsaved ? " Your changes to a project's glossary aren't saved in it." : ''),
    confirmLabel: 'Clear',
    danger: true,
  });
  if (!ok) return;
  await savedData.clearSavedData();
  announcement.value = 'Saved data cleared.';
}
</script>

<template>
  <section class="view" aria-labelledby="settings-title">
    <!-- The top row shows the title; this heading names the view and takes focus on a mode change. -->
    <h1 id="settings-title" class="visually-hidden" tabindex="-1">Settings</h1>

    <div class="sheet" :class="{ desktop }">
      <section class="band" aria-labelledby="settings-appearance">
        <h2 id="settings-appearance">Appearance</h2>
        <div class="band-content">
          <fieldset class="themes" aria-labelledby="settings-appearance">
            <label v-for="(label, theme) in THEMES" :key="theme" class="choice">
              <input v-model="settings.theme" type="radio" :name="ids.theme" :value="theme" />
              {{ label }}
            </label>
          </fieldset>
        </div>
      </section>

      <section class="band" aria-labelledby="settings-key-storage">
        <h2 id="settings-key-storage">Key storage</h2>
        <div class="band-content">
          <div class="remember">
            <input
              :id="ids.rememberKeys"
              ref="remember"
              type="checkbox"
              :checked="settings.rememberKeys"
              :aria-describedby="
                keyNotice ? `${ids.rememberKeysHelp} ${ids.keyNotice}` : ids.rememberKeysHelp
              "
              @change="settings.setRememberKeys(($event.target as HTMLInputElement).checked)"
            />
            <label :for="ids.rememberKeys">Remember keys on this computer</label>
            <div class="remember-notes">
              <p :id="ids.rememberKeysHelp" class="hint">
                <template v-if="!desktop"
                  >Any web page you open from a file on this computer can read or replace
                  them.</template
                >
                {{ desktop ? 'Untick' : 'Leave unticked' }} on shared computers.
              </p>
              <!-- Always there, so that a screen reader announces what appears in it. What was there when Settings
                   opened may not be announced, so it also describes the checkbox. -->
              <p
                v-if="KEY_NOTICES"
                :id="ids.keyNotice"
                class="key-notice"
                :class="{ failed: keyFailed }"
                role="status"
              >
                {{ keyNotice }}
              </p>
            </div>
            <!-- Beside the checkbox, not below it: it appears with the first key, and mustn't move the field being typed in. -->
            <button
              v-if="settings.canForgetKeys"
              ref="forget"
              type="button"
              class="button forget"
              @click="forgetAllKeys"
            >
              Forget all keys
            </button>
          </div>
        </div>
      </section>

      <section class="band" aria-labelledby="settings-data">
        <h2 id="settings-data">Saved data</h2>
        <div class="band-content">
          <div>
            <button type="button" class="button" @click="clearSavedData">Clear saved data…</button>
          </div>
        </div>
      </section>

      <AccordionBand v-model:open="keysOpen" title="API keys">
        <ApiKeyField ref="firstKey" provider="elevenlabs" label="ElevenLabs API key" verifiable />
        <ApiKeyField provider="claude" label="Claude (Anthropic) API key" verifiable />
        <ApiKeyField provider="gemini" label="Gemini (Google) API key" verifiable />
      </AccordionBand>

      <FoundrySection />
      <component :is="SpeechPackSection" v-if="SpeechPackSection" />
      <component :is="LocalModelSection" v-if="LocalModelSection" />

      <AccordionBand title="Chats">
        <div class="name-field">
          <label :for="ids.userName" class="label">Your name</label>
          <input
            :id="ids.userName"
            v-model="settings.userName"
            type="text"
            class="control"
            :placeholder="settings.generatedName"
            :aria-describedby="ids.userNameHelp"
            autocomplete="name"
          />
          <p :id="ids.userNameHelp" class="hint">
            Colleagues see it on the chats you save in a project.
          </p>
        </div>
      </AccordionBand>

      <AboutSection />
    </div>

    <span class="visually-hidden" role="status" aria-live="polite">{{ announcement }}</span>

    <StepFooter>
      <template #back>
        <button type="button" class="button" @click="nav.leaveSettings()">
          <svg
            class="step-arrow step-arrow-back"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M13 8H3M7 4 3 8l4 4" />
          </svg>
          Back
        </button>
      </template>
    </StepFooter>

    <ConfirmDialog v-bind="confirmDialog" />
  </section>
</template>

<style scoped>
/* Fills <main>, so the StepFooter can sit at the bottom of the window. */
.view {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-6);
}

/* The desktop app's longest name, Transcribe on this computer, fits on one line. The HTML file's names are short. */
.sheet.desktop {
  --band-name-width: 14rem;
}

.themes {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-5);
  margin: 0;
  padding: 0;
  border: 0;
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

.remember {
  display: grid;
  grid-template-columns: auto 1fr auto;
  grid-template-rows: minmax(calc(2.25rem + 2px), auto); /* room for the button, before it shows */
  align-items: center;
  gap: var(--space-1) var(--space-2);
}

.remember-notes {
  grid-row: 2;
  grid-column: 2 / -1;
}

.forget {
  grid-row: 1;
  grid-column: 3;
}

.key-notice {
  font-size: var(--font-size-sm);
}

.key-notice.failed {
  color: var(--color-danger);
}

.name-field {
  display: grid;
  gap: var(--space-2);
}

.name-field .label {
  font-weight: 600;
}

.name-field .control {
  max-width: 24rem;
}
</style>
