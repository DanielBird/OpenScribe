<script setup lang="ts">
import { ref } from 'vue';
import ownLicence from '../../../LICENSE?raw';
import desktopNotices from '../../../THIRD-PARTY-NOTICES-DESKTOP.txt?raw';
import notices from '../../../THIRD-PARTY-NOTICES.txt?raw';
import { useLocalModelStore } from '../../stores/localModel';
import { useSpeechPackStore } from '../../stores/speechPack';

// Settings' About band (D27): the services and their keys, what is sent where (AGENTS.md rule 2), what is saved, the
// models that run on this computer, and the licences. What only the desktop app does is in constants behind
// `__DESKTOP__`, a literal in each build, so the web build has none of those words.
const version = __APP_VERSION__;
const buildDate = __BUILD_DATE__;

interface Service {
  name: string;
  about: string;
  /** Where to get its key. Hugging Face has none. */
  key?: { label: string; href: string };
  privacy: string;
  terms: string;
}

const SERVICES: readonly Service[] = [
  {
    name: 'ElevenLabs',
    about: 'Cloud transcription. The key needs Speech-to-Text access.',
    key: { label: 'Create a key', href: 'https://elevenlabs.io/app/settings/api-keys' },
    privacy: 'https://elevenlabs.io/privacy-policy',
    terms: 'https://elevenlabs.io/terms-of-use',
  },
  {
    name: 'Anthropic (Claude)',
    about: 'Translation and analysis.',
    key: { label: 'Create a key', href: 'https://console.anthropic.com' },
    privacy: 'https://www.anthropic.com/legal/privacy',
    terms: 'https://www.anthropic.com/legal/commercial-terms',
  },
  {
    name: 'Google (Gemini)',
    about: 'Translation and analysis.',
    key: { label: 'Create a key', href: 'https://aistudio.google.com' },
    privacy: 'https://policies.google.com/privacy',
    terms: 'https://ai.google.dev/gemini-api/terms',
  },
];
const DESKTOP_SERVICES: readonly Service[] = __DESKTOP__
  ? [
      {
        name: 'Microsoft (Foundry)',
        about:
          'Cloud transcription, translation and analysis through your own Microsoft Foundry resource. ' +
          "Copy the endpoint and a key from the resource's Keys and Endpoint page. " +
          'Claude in Foundry is a service that Anthropic operates under its own data terms.',
        key: { label: 'Azure portal', href: 'https://portal.azure.com' },
        privacy: 'https://privacy.microsoft.com/privacystatement',
        // Leads to the terms and the data protection addendum, whichever agreement the user has.
        terms: 'https://azure.microsoft.com/support/legal/',
      },
      {
        name: 'Hugging Face',
        about:
          'The speech models and Gemma, downloaded only when you click Download. DeScribe sends nothing ' +
          'about you or your recordings.',
        privacy: 'https://huggingface.co/privacy',
        terms: 'https://huggingface.co/terms-of-service',
      },
    ]
  : [];
const services = [...SERVICES, ...DESKTOP_SERVICES];

/** Who can receive text. Claude in Foundry is only in the desktop app (D66). */
const LLM_PROVIDERS = __DESKTOP__
  ? 'Anthropic (Claude), Google (Gemini) or Microsoft (Claude in Foundry)'
  : 'Anthropic (Claude) or Google (Gemini)';

/** What is sent, and what isn't with the models on this computer. */
const SENT = __DESKTOP__
  ? {
      transcribe:
        'Your recording and glossary are sent to the service you choose on Setup: ElevenLabs or Microsoft ' +
        '(your own Foundry resource). For Microsoft, DeScribe makes a temporary copy of the audio on this ' +
        'computer and deletes it when the transcription ends.',
      transcribeHere: "the recording is transcribed on this device and isn't sent anywhere.",
      translateHere: "Gemma translates the text on this device and it isn't sent anywhere.",
      analyseHere:
        "With Gemma (this computer) as the project's model, nothing is sent: it all happens here.",
    }
  : null;

/** Where the desktop app (D35) keeps things: its own storage, not a browser's. */
const SAVED_HERE = __DESKTOP__
  ? "are saved in DeScribe's own storage. Remembered API keys are in Windows Credential Manager, or unencrypted in that storage if your organisation blocks it."
  : null;

/**
 * The models on this computer. Names, links and licences come from the pack.json files, so they are the same before and
 * after the download, and can't disagree with what the app downloads (D54).
 */
const MODELS = __DESKTOP__
  ? {
      title: 'Models on this computer',
      uses: [
        { name: 'Transcription', credits: useSpeechPackStore().credits() },
        { name: 'Translation and analysis', credits: useLocalModelStore().credits() },
      ],
      disclaimer: 'DeScribe is not affiliated with or endorsed by NVIDIA or Google.',
    }
  : null;

/** DeScribe's licence, then the notices from scripts/make-notices.mjs. The Rust crates' are only in the desktop build. */
const licences = [ownLicence, notices, ...(__DESKTOP__ ? [desktopNotices] : [])].join('\n\n');
/** The text is long, so it is rendered only while open. */
const licencesOpen = ref(false);
</script>

<template>
  <section class="band" aria-labelledby="settings-about">
    <h2 id="settings-about">About</h2>
    <div class="band-content">
      <p>
        <template v-if="SENT">DeScribe runs on this computer and calls APIs to use LLMs.</template>
        <template v-else
          >DeScribe primarily runs in your browser but makes calls to public APIs to make use of
          LLMs.</template
        >
        DeScribe is
        <a href="https://github.com/DanielBird/OpenScribe" target="_blank" rel="noopener noreferrer"
          >open source</a
        >
        and was developed by
        <a href="https://dtype.app" target="_blank" rel="noopener noreferrer">dtype</a>.
      </p>

      <div class="part">
        <h3>Services and API keys</h3>
        <dl>
          <div v-for="service in services" :key="service.name">
            <dt>{{ service.name }}</dt>
            <dd>
              <p>{{ service.about }}</p>
              <p>
                <template v-if="service.key"
                  ><a :href="service.key.href" target="_blank" rel="noopener noreferrer">{{
                    service.key.label
                  }}</a>
                  ·
                </template>
                <a :href="service.privacy" target="_blank" rel="noopener noreferrer">Privacy</a> ·
                <a :href="service.terms" target="_blank" rel="noopener noreferrer">Terms</a>
              </p>
            </dd>
          </div>
        </dl>
      </div>

      <div class="part">
        <h3>What is sent</h3>
        <dl>
          <div>
            <dt>Transcribe</dt>
            <dd>
              <template v-if="SENT">
                <p>{{ SENT.transcribe }}</p>
                <p>With <strong>This computer</strong>, {{ SENT.transcribeHere }}</p>
              </template>
              <p v-else>Your recording and glossary are sent to ElevenLabs.</p>
            </dd>
          </div>
          <div>
            <dt>Translate</dt>
            <dd>
              <p>
                The transcript text and glossary (not the audio) are sent to the provider you pick:
                {{ LLM_PROVIDERS }}.
              </p>
              <p v-if="SENT">With <strong>This computer</strong>, {{ SENT.translateHere }}</p>
            </dd>
          </div>
          <div>
            <dt>Analyse</dt>
            <dd>
              <p>
                To translate and summarise a session, its text and the project brief are sent to the
                provider chosen for the project: {{ LLM_PROVIDERS }}. When you ask about a project,
                your question, the brief, the summaries and the transcript passages the model reads
                are sent to the same provider.
              </p>
              <p v-if="SENT">{{ SENT.analyseHere }}</p>
            </dd>
          </div>
        </dl>
      </div>

      <div class="part">
        <h3>What is saved</h3>
        <dl>
          <div>
            <dt>{{ SAVED_HERE ? 'On this computer' : 'In this browser' }}</dt>
            <dd>
              <p v-if="SAVED_HERE">
                Your glossary, settings and last transcript, links to your recent project folders,
                and a copy of the projects' transcript text {{ SAVED_HERE }}
              </p>
              <p v-else>
                Your API keys (when remember keys is selected), glossary, settings and last
                transcript, links to your recent project folders, and a copy of the projects'
                transcript text are saved on this computer in your browser's storage.
              </p>
            </dd>
          </div>
          <div>
            <dt>In the project folder</dt>
            <dd>
              <p>
                The transcripts you add to a project, and its brief, summaries and chats. Everyone
                who can open the folder can read them.
              </p>
            </dd>
          </div>
        </dl>
      </div>

      <div v-if="MODELS" class="part">
        <h3>{{ MODELS.title }}</h3>
        <dl>
          <div v-for="use in MODELS.uses" :key="use.name">
            <dt>{{ use.name }}</dt>
            <dd>
              <p v-for="model in use.credits" :key="model.name">
                <a :href="model.card" target="_blank" rel="noopener noreferrer">{{ model.name }}</a>
                (<a :href="model.licence.url" target="_blank" rel="noopener noreferrer">{{
                  model.licence.name
                }}</a
                >), {{ model.copyright }}
              </p>
            </dd>
          </div>
        </dl>
        <p>{{ MODELS.disclaimer }}</p>
      </div>

      <details class="licences" @toggle="licencesOpen = ($event.target as HTMLDetailsElement).open">
        <summary>Licences</summary>
        <pre v-if="licencesOpen" tabindex="0" aria-label="Licence texts">{{ licences }}</pre>
      </details>
      <p class="hint">v{{ version }} · built {{ buildDate }}</p>
    </div>
  </section>
</template>

<style scoped>
.part {
  display: grid;
  gap: var(--space-3);
}

h3 {
  margin: 0;
  font-size: var(--font-size-md);
}

dl {
  display: grid;
  gap: var(--space-3);
  margin: 0;
}

/* Each name in a fixed column with its text beside it, as the bands are. */
dl > div {
  display: grid;
  grid-template-columns: 11rem minmax(0, 1fr);
  gap: var(--space-1) var(--space-4);
}

dt {
  color: var(--color-text-muted);
}

dd {
  display: grid;
  gap: var(--space-1);
  margin: 0;
}

@media (max-width: 40rem) {
  dl > div {
    grid-template-columns: minmax(0, 1fr);
  }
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
