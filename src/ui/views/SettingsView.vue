<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useId, useTemplateRef } from 'vue';
import ownLicence from '../../../LICENSE?raw';
import desktopNotices from '../../../THIRD-PARTY-NOTICES-DESKTOP.txt?raw';
import notices from '../../../THIRD-PARTY-NOTICES.txt?raw';
import { useNavStore } from '../../stores/nav';
import { useSavedDataStore } from '../../stores/savedData';
import { useSettingsStore, type KeyNotice, type KeyProvider } from '../../stores/settings';
import { useTranscriptStore } from '../../stores/transcript';
import ApiKeyField from '../components/ApiKeyField.vue';
import ConfirmDialog from '../components/ConfirmDialog.vue';
import FoundrySectionImpl from '../components/FoundrySection.vue';
import GemmaCreditImpl from '../components/GemmaCredit.vue';
import LocalModelSectionImpl from '../components/LocalModelSection.vue';
import SpeechModelsCreditImpl from '../components/SpeechModelsCredit.vue';
import SpeechPackSectionImpl from '../components/SpeechPackSection.vue';
import StepFooter from '../components/StepFooter.vue';
import { useConfirm } from '../composables/useConfirm';

// Opened from the footer, from any mode: the API keys, saved data, and what is sent where (D27).
const settings = useSettingsStore();
const savedData = useSavedDataStore();
const transcript = useTranscriptStore();
const nav = useNavStore();
const { confirm, dialog: confirmDialog } = useConfirm();

const id = useId();
const ids = {
  rememberKeys: `${id}-remember-keys`,
  rememberKeysHelp: `${id}-remember-keys-help`,
  keyNotice: `${id}-key-notice`,
  userName: `${id}-user-name`,
  userNameHelp: `${id}-user-name-help`,
};
const version = __APP_VERSION__;
const buildDate = __BUILD_DATE__;
/** The desktop app (D35) keeps its data in its own storage, not a browser's. */
const desktop = __DESKTOP__;
const keysEl = useTemplateRef<HTMLElement>('keys');
const forgetEl = useTemplateRef<HTMLElement>('forget');
/** Microsoft Foundry's band (D66): desktop only, in the same way as the bands below. */
const FoundrySection = __DESKTOP__ ? FoundrySectionImpl : null;
/** The speech models' band (D54): only in the desktop app. A literal `false` in the web build, which drops it. */
const SpeechPackSection = __DESKTOP__ ? SpeechPackSectionImpl : null;
/** About's credit for the speech models (Phase 36), desktop only in the same way. */
const SpeechModelsCredit = __DESKTOP__ ? SpeechModelsCreditImpl : null;
/** Gemma's band and credit (Phase 40, decision 12), desktop only in the same way. */
const LocalModelSection = __DESKTOP__ ? LocalModelSectionImpl : null;
const GemmaCredit = __DESKTOP__ ? GemmaCreditImpl : null;
/** Who can receive text, for About. Claude in Foundry is only in the desktop app (D66). */
const LLM_PROVIDERS = __DESKTOP__
  ? 'Anthropic (Claude), Google (Gemini) or Microsoft (Claude in Foundry)'
  : 'Anthropic (Claude) or Google (Gemini)';
/** About's words for Microsoft Foundry, constants so the web build, which can't use it, has none of them. */
const ABOUT_FOUNDRY = __DESKTOP__
  ? {
      key: "Microsoft Foundry: copy the endpoint and a key from your resource's Keys and Endpoint page in the",
      portal: { label: 'Azure portal', href: 'https://portal.azure.com' },
      transcribe: 'ElevenLabs or Microsoft (your own Foundry resource)',
      copy: 'For Microsoft, DeScribe makes a temporary copy of the audio on this computer and deletes it when the transcription ends.',
      // Not only the company LLM_PROVIDERS names.
      analyse:
        'Claude in Foundry runs through your own Microsoft Foundry resource, on a service that Anthropic operates under its own data terms.',
    }
  : null;
/** About's words for Gemma, constants so the web build, which can't run it, has none of them. */
const ABOUT_GEMMA = __DESKTOP__
  ? {
      translate: 'translated here by Gemma and not sent anywhere',
      analyse:
        "With Gemma (this computer) as the project's model, nothing is sent: it all happens here.",
    }
  : null;

/**
 * DeScribe's licence, then the notices from scripts/make-notices.mjs. The Rust crates' are only in the desktop build:
 * `__DESKTOP__` is a literal there, so the web build drops them.
 */
const licences = [ownLicence, notices, ...(__DESKTOP__ ? [desktopNotices] : [])].join('\n\n');
/** The text is long, so it is rendered only while open. */
const licencesOpen = ref(false);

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
/** About's words for where the desktop app keeps things. */
const ABOUT_KEYS = __DESKTOP__
  ? "are saved in DeScribe's own storage. Remembered API keys are in Windows Credential Manager, or unencrypted in that storage if your organisation blocks it."
  : null;

// The user may come back from deleting a key's entry in Windows' own window, as the notice asks.
if (__DESKTOP__) {
  onMounted(() => window.addEventListener('focus', settings.retryKeyDeletes));
  onUnmounted(() => window.removeEventListener('focus', settings.retryKeyDeletes));
}

/** Hugging Face hosts the speech models' and Gemma's downloads, so it is listed in the desktop app only (D54). */
const HUGGING_FACE = {
  name: 'Hugging Face (speech models and Gemma)',
  privacy: 'https://huggingface.co/privacy',
  terms: 'https://huggingface.co/terms-of-service',
} as const;

const LINKS = [
  {
    name: 'ElevenLabs',
    privacy: 'https://elevenlabs.io/privacy-policy',
    terms: 'https://elevenlabs.io/terms-of-use',
  },
  {
    name: 'Anthropic (Claude)',
    privacy: 'https://www.anthropic.com/legal/privacy',
    terms: 'https://www.anthropic.com/legal/commercial-terms',
  },
  {
    name: 'Google (Gemini)',
    privacy: 'https://policies.google.com/privacy',
    terms: 'https://ai.google.dev/gemini-api/terms',
  },
] as const;
/** Azure's legal page leads to the terms and the data protection addendum, whichever agreement the user has. */
const MICROSOFT = {
  name: 'Microsoft (Foundry)',
  privacy: 'https://privacy.microsoft.com/privacystatement',
  terms: 'https://azure.microsoft.com/support/legal/',
} as const;
const links = __DESKTOP__ ? [...LINKS, MICROSOFT, HUGGING_FACE] : LINKS;

/** For screen readers only: results that aren't visible where focus is. */
const announcement = ref('');

/** The button disappears with the keys. If it had focus, that moves to the first key field. */
async function keepFocus(): Promise<void> {
  await nextTick();
  const lost = !document.activeElement || document.activeElement === document.body;
  if (lost && !forgetEl.value) keysEl.value?.querySelector('input')?.focus();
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
      'This deletes your glossary, settings, last transcript and the link to your project from this ' +
      `${desktop ? 'app' : 'browser'}. Your API keys stay, and so do the project's files.` +
      (transcript.unsavedInProject
        ? " Your last transcript's latest changes aren't saved in its project."
        : ''),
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

    <div class="sheet">
      <section class="band" aria-labelledby="settings-keys">
        <h2 id="settings-keys">API keys</h2>
        <div ref="keys" class="band-content">
          <ApiKeyField provider="elevenlabs" label="ElevenLabs API key" verifiable />
          <ApiKeyField provider="claude" label="Claude (Anthropic) API key" verifiable />
          <ApiKeyField provider="gemini" label="Gemini (Google) API key" verifiable />

          <div class="remember">
            <input
              :id="ids.rememberKeys"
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
                  >Any web page you open from a file on this computer can read them.</template
                >
                Leave unticked on shared computers.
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
          </div>

          <div v-if="settings.canForgetKeys">
            <button ref="forget" type="button" class="button" @click="forgetAllKeys">
              Forget all keys
            </button>
          </div>
        </div>
      </section>

      <component :is="FoundrySection" v-if="FoundrySection" />
      <component :is="SpeechPackSection" v-if="SpeechPackSection" />
      <component :is="LocalModelSection" v-if="LocalModelSection" />

      <section class="band" aria-labelledby="settings-chats">
        <h2 id="settings-chats">Chats</h2>
        <div class="band-content">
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

      <section class="band" aria-labelledby="settings-about">
        <h2 id="settings-about">About</h2>
        <div class="band-content">
          <p>
            <template v-if="desktop"
              >DeScribe runs on this computer and calls APIs to use LLMs.</template
            >
            <template v-else
              >DeScribe primarily runs in your browser but makes calls to public APIs to make use of
              LLMs.</template
            >
            DeScribe is
            <a
              href="https://github.com/DanielBird/OpenScribe"
              target="_blank"
              rel="noopener noreferrer"
              >open source</a
            >
            and was developed by
            <a href="https://dtype.app" target="_blank" rel="noopener noreferrer">dtype</a>.
          </p>
          <div class="part">
            <h3>Getting API keys</h3>
            <ul class="list">
              <li>
                ElevenLabs, for cloud transcription: create one on the
                <a
                  href="https://elevenlabs.io/app/settings/api-keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  >ElevenLabs API keys page</a
                >
                with Speech-to-Text access.
              </li>
              <li>
                Claude or Gemini, to translate and analyse: create one in the
                <a href="https://console.anthropic.com" target="_blank" rel="noopener noreferrer"
                  >Claude Console</a
                >
                or
                <a href="https://aistudio.google.com" target="_blank" rel="noopener noreferrer"
                  >Google AI Studio</a
                >.
              </li>
              <li v-if="ABOUT_FOUNDRY">
                {{ ABOUT_FOUNDRY.key }}
                <a :href="ABOUT_FOUNDRY.portal.href" target="_blank" rel="noopener noreferrer">{{
                  ABOUT_FOUNDRY.portal.label
                }}</a
                >.
              </li>
            </ul>
          </div>
          <div class="part">
            <h3>Transcribe</h3>
            <p>
              <template v-if="ABOUT_FOUNDRY">
                Your recording and glossary are sent to the service you choose on Setup:
                {{ ABOUT_FOUNDRY.transcribe }}. With <strong>This computer</strong>, the recording
                is transcribed on this device and isn't sent anywhere. {{ ABOUT_FOUNDRY.copy }}
              </template>
              <template v-else>
                Your recording and glossary are sent to ElevenLabs for transcription.
              </template>
              If you choose
              <strong>Translate to English</strong>, the transcript text and glossary (not the
              audio) are sent to the provider you pick, {{ LLM_PROVIDERS }}, for
              translation<template v-if="ABOUT_GEMMA"
                >, or, with <strong>This computer</strong>, {{ ABOUT_GEMMA.translate }}</template
              >.
            </p>
          </div>
          <SpeechModelsCredit v-if="SpeechModelsCredit" />
          <div class="part">
            <h3>Analyse</h3>
            <p>
              If you add a session to a project, its transcript is saved in the project folder you
              chose. To translate and summarise a session, its text and the project brief are sent
              to the provider chosen for the project, {{ LLM_PROVIDERS }}. When you ask about a
              project, your question, the brief, the summaries and the transcript passages the model
              reads are sent to the same provider.
              <!-- In one block: Vue drops the line break between two, and with it the space. -->
              <template v-if="ABOUT_FOUNDRY && ABOUT_GEMMA"
                >{{ ABOUT_FOUNDRY.analyse }} {{ ABOUT_GEMMA.analyse }}</template
              >
              Chats are saved in the project folder, where everyone who can open it can read them.
            </p>
          </div>
          <GemmaCredit v-if="GemmaCredit" />
          <div class="part">
            <h3>{{ desktop ? 'On this computer' : 'In this browser' }}</h3>
            <p v-if="ABOUT_KEYS">
              Your glossary, settings and last transcript, links to your recent project folders, and
              a copy of the projects' transcript text {{ ABOUT_KEYS }}
            </p>
            <p v-else>
              Your API keys (when remember keys is selected), glossary, settings and last
              transcript, links to your recent project folders, and a copy of the projects'
              transcript text are saved on this computer in your browser's storage.
            </p>
          </div>
          <div class="part">
            <h3>Privacy and terms</h3>
            <ul class="list">
              <li v-for="link in links" :key="link.name">
                {{ link.name }}:
                <a :href="link.privacy" target="_blank" rel="noopener noreferrer">privacy</a> ·
                <a :href="link.terms" target="_blank" rel="noopener noreferrer">terms</a>
              </li>
            </ul>
          </div>
          <details
            class="licences"
            @toggle="licencesOpen = ($event.target as HTMLDetailsElement).open"
          >
            <summary>Licences</summary>
            <pre v-if="licencesOpen" tabindex="0" aria-label="Licence texts">{{ licences }}</pre>
          </details>
          <p class="hint">v{{ version }} · built {{ buildDate }}</p>
        </div>
      </section>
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

.remember {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: var(--space-1) var(--space-2);
}

.remember-notes {
  grid-column: 2;
}

.key-notice {
  font-size: var(--font-size-sm);
}

.key-notice.failed {
  color: var(--color-danger);
}

.part,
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

h3 {
  margin: 0;
  font-size: var(--font-size-md);
}

.list {
  margin: 0;
  padding-left: var(--space-5);
}

/* A quiet label with Setup's chevron: down when closed, up when open. */
.licences summary {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: 600;
  cursor: pointer;
}

.licences summary:hover {
  color: var(--color-accent);
}

.licences summary::after {
  flex: none;
  width: 0.4rem;
  height: 0.4rem;
  border-right: 1.5px solid;
  border-bottom: 1.5px solid;
  content: '';
  transform: translateY(-25%) rotate(45deg);
  transition: transform 0.2s ease-out;
}

.licences[open] summary::after {
  transform: translateY(25%) rotate(-135deg);
}

.licences pre {
  max-height: 24rem;
  margin: var(--space-2) 0 0;
  padding: var(--space-3);
  overflow: auto;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  font-family: var(--font-mono);
  font-size: var(--font-size-sm);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
