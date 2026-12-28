<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue';
import { useNavStore } from '../../stores/nav';
import { useRecordingStore } from '../../stores/recording';
import { useSettingsStore } from '../../stores/settings';
import { useSpeechPackStore } from '../../stores/speechPack';
import FileDrop from '../components/FileDrop.vue';
import LastTranscriptBanner from '../components/LastTranscriptBanner.vue';
import StepFooter from '../components/StepFooter.vue';

const settings = useSettingsStore();
const recording = useRecordingStore();
const nav = useNavStore();
const id = useId();
const ids = {
  language: `${id}-language`,
  speakers: `${id}-speakers`,
  speakersHelp: `${id}-speakers-help`,
  zeroRetention: `${id}-zero-retention`,
  zeroRetentionHelp: `${id}-zero-retention-help`,
  optionsPanel: `${id}-options-panel`,
  engine: `${id}-engine`,
  engineNote: `${id}-engine-note`,
  resource: `${id}-resource`,
};

// Whether This computer is offered depends on the speech models (Phase 36, decision 2): ask Rust each time Setup opens,
// as well as at start (main.ts).
if (__DESKTOP__) onMounted(() => void useSpeechPackStore().refresh());
/**
 * The Foundry resource saved in Settings, set up or not. Another local HTML file can replace it (D70), so the HTML file
 * names it. The desktop app has a storage of its own.
 */
const resource = computed(() => (__DESKTOP__ ? '' : settings.foundryResource));
/**
 * Where a recording can be transcribed. Foundry is listed before it is set up, with the way to Settings (Phase 42,
 * decision 4), and stays chosen without its key. This computer is listed in the desktop app, once its speech models are
 * ready. `describedBy` is what a screen reader adds to the choice.
 */
const engines = computed(() => {
  const foundryReady = settings.foundry !== null;
  const foundryNotes = [
    ...(foundryReady ? [] : [ids.engineNote]),
    ...(resource.value ? [ids.resource] : []),
  ];
  return [
    { id: 'elevenlabs', label: 'ElevenLabs', ready: true, describedBy: undefined },
    {
      id: 'foundry',
      label: 'Microsoft Foundry',
      ready: foundryReady,
      describedBy: foundryNotes.join(' ') || undefined,
    },
    ...(__DESKTOP__ && settings.localAvailable
      ? [{ id: 'local', label: 'This computer', ready: true, describedBy: undefined } as const]
      : []),
  ] as const;
});
const supports = computed(() => settings.transcription.supports);

const optionsOpen = ref(false);
// The keys are on Settings (D27); Setup only points there while the required one is missing.
const keyMissing = computed(
  () => settings.transcriptionMissing(settings.transcriptionEngine) === 'key',
);

// Auto-detect only where the engine reports what it detected: on this computer a language is chosen (Phase 36).
const languages = computed(() =>
  supports.value.autoDetect
    ? [{ code: 'auto', label: 'Auto-detect' }, ...settings.languages]
    : settings.languages,
);

// NaN (an entry that isn't a number) is left out so that re-rendering doesn't wipe what the user typed.
const speakersValue = computed(() => {
  const n = recording.numSpeakers;
  return n === null || Number.isNaN(n) ? undefined : n;
});

function onSpeakersInput(event: Event): void {
  const el = event.target as HTMLInputElement;
  if (el.validity.badInput) recording.numSpeakers = Number.NaN;
  else recording.numSpeakers = el.value === '' ? null : Number(el.value);
}

// Collapsed, Options says what it holds, so it needn't be opened to check.
const optionsSummary = computed(() => {
  const language =
    languages.value.find((lang) => lang.code === settings.languageHint)?.label ?? 'Auto-detect';
  const parts = [`Language: ${language}`];
  if (supports.value.numSpeakers) parts.push(`Speakers: ${speakersValue.value ?? 'Auto'}`);
  if (supports.value.zeroRetention && settings.zeroRetention) parts.push('Zero retention');
  return parts.join(' · ');
});
</script>

<template>
  <section class="view" aria-labelledby="setup-title">
    <!-- The step nav shows the title; this heading names the view and takes focus on step change. -->
    <h1 id="setup-title" class="visually-hidden" tabindex="-1">Setup</h1>

    <div class="sheet">
      <section class="band" aria-labelledby="setup-recording">
        <h2 id="setup-recording">Recording</h2>
        <div class="band-content recording">
          <FileDrop
            :file="recording.file"
            :duration-sec="recording.fileDurationSec"
            :probing="recording.fileProbing"
            :check="recording.fileCheck"
            @select="recording.setFile"
            @remove="recording.clearFile"
          />
          <LastTranscriptBanner />
        </div>
      </section>

      <section class="band" aria-labelledby="setup-engine">
        <h2 id="setup-engine">Transcribe with</h2>
        <div class="band-content engine-content">
          <fieldset class="engine" aria-labelledby="setup-engine">
            <span v-for="engine in engines" :key="engine.id" class="engine-option">
              <label class="choice" :class="{ disabled: !engine.ready }">
                <input
                  type="radio"
                  :name="ids.engine"
                  :value="engine.id"
                  :checked="settings.transcriptionEngine === engine.id"
                  :disabled="!engine.ready"
                  :aria-describedby="engine.describedBy"
                  @change="settings.setTranscriptionEngine(engine.id)"
                />
                {{ engine.label }}
              </label>
              <button
                v-if="!engine.ready"
                :id="ids.engineNote"
                type="button"
                class="link-button note"
                @click="nav.openSettings()"
              >
                Set up in Settings
              </button>
            </span>
          </fieldset>
          <!-- Hidden rather than gone while another engine is chosen: it still describes Foundry's radio. -->
          <p
            v-if="resource"
            v-show="settings.transcriptionEngine === 'foundry'"
            :id="ids.resource"
            class="resource"
          >
            Resource: <span class="resource-name">{{ resource }}</span>
          </p>
        </div>
      </section>

      <Transition name="reveal">
        <section v-if="keyMissing" class="band" aria-labelledby="setup-key">
          <h2 id="setup-key">API key</h2>
          <div class="band-content">
            <div>
              <button type="button" class="button" @click="nav.openSettings()">
                Open Settings
              </button>
            </div>
          </div>
        </section>
      </Transition>

      <section class="band" aria-labelledby="setup-options">
        <h2 id="setup-options">
          <button
            type="button"
            class="band-toggle"
            :aria-expanded="optionsOpen"
            :aria-controls="ids.optionsPanel"
            @click="optionsOpen = !optionsOpen"
          >
            Options
          </button>
        </h2>
        <p v-if="!optionsOpen" class="band-summary">{{ optionsSummary }}</p>
        <div v-show="optionsOpen" :id="ids.optionsPanel" class="band-content">
          <div class="field">
            <label :for="ids.language" class="label">Language</label>
            <select :id="ids.language" v-model="settings.languageHint" class="control">
              <option v-for="lang in languages" :key="lang.code" :value="lang.code">
                {{ lang.label }}
              </option>
            </select>
          </div>

          <div v-if="supports.numSpeakers" class="field">
            <label :for="ids.speakers" class="label">Number of speakers</label>
            <input
              :id="ids.speakers"
              class="control speakers"
              type="number"
              inputmode="numeric"
              min="1"
              :max="settings.limits.maxSpeakers"
              step="1"
              placeholder="Auto"
              :value="speakersValue"
              :aria-describedby="ids.speakersHelp"
              @input="onSpeakersInput"
            />
            <p :id="ids.speakersHelp" class="hint">
              Set this if you know it (e.g. 2 for an interview). It improves speaker separation.
            </p>
          </div>

          <div v-if="supports.zeroRetention" class="field">
            <label :for="ids.zeroRetention" class="label">Zero retention</label>
            <button
              :id="ids.zeroRetention"
              type="button"
              role="switch"
              class="control toggle"
              :aria-checked="settings.zeroRetention"
              :aria-describedby="ids.zeroRetentionHelp"
              @click="settings.zeroRetention = !settings.zeroRetention"
            >
              {{ settings.zeroRetention ? 'On' : 'Off' }}
            </button>
            <p :id="ids.zeroRetentionHelp" class="hint">
              Asks ElevenLabs not to store your audio or transcript. Only Enterprise plans can use
              this.
            </p>
          </div>
        </div>
      </section>
    </div>

    <StepFooter :missing="recording.missingRequirements">
      <template #primary="{ describedBy }">
        <button
          type="button"
          class="button button-primary"
          :disabled="!recording.isReady"
          :aria-describedby="describedBy"
          @click="nav.goTo('glossary')"
        >
          Next
          <svg
            class="step-arrow step-arrow-next"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.5"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M3 8h10M9 4l4 4-4 4" />
          </svg>
        </button>
      </template>
    </StepFooter>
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

/* The band layout itself and its toggle are in base.css, shared with Settings. */

/* The height of a field's control, which its label is centred against. */
.view {
  --field-height: 2.625rem;
}

/* Collapsed, the summary's first line sits where the first label sits when open (centred against its
   control), so neither it nor the band's name, which shares its baseline, moves as Options opens. */
.band-summary {
  grid-column: 2;
  grid-row: 1;
  min-width: 0;
  padding-top: calc((var(--field-height) - 1lh) / 2);
  color: var(--color-text-muted);
  overflow-wrap: anywhere;
  transition: color 0.15s;
}

.band:has(.band-toggle:hover) .band-summary {
  color: var(--color-text);
}

/* Where to transcribe: the choices on one line, with the way to Settings beside one that isn't set up. */
.engine-content {
  gap: var(--space-2);
}

.engine {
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

.engine-option {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.choice.disabled {
  color: var(--color-text-muted);
  cursor: default;
}

.note {
  font-size: var(--font-size-sm);
}

.resource {
  color: var(--color-text-muted);
}

.resource-name {
  color: var(--color-text);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.choice input {
  margin: 0;
  accent-color: var(--color-accent);
}

/* The API key band grows open and folds shut as the engine changes: its height, padding and rule move
   together, and the content fades. interpolate-size lets height go to and from auto (as in AppHeader). */
.reveal-enter-active,
.reveal-leave-active {
  overflow: clip;
  interpolate-size: allow-keywords;
  transition:
    height 0.3s cubic-bezier(0.22, 1, 0.36, 1),
    padding-block 0.3s cubic-bezier(0.22, 1, 0.36, 1),
    border-top-width 0.3s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.2s ease-out;
}

.reveal-enter-from,
.reveal-leave-to {
  height: 0;
  padding-block: 0;
  border-top-width: 0;
  opacity: 0;
}

/* The last-transcript line sits close to the recording. */
.band-content.recording {
  gap: var(--space-3);
}

/* Label (and hint, if any) on the left; the control on the right, centred against both. */
.field {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: center;
  column-gap: var(--space-4);
}

.field .label {
  grid-column: 1;
  grid-row: 1;
}

.field .hint {
  grid-column: 1;
  grid-row: 2;
  margin-top: var(--space-1);
}

.field > :is(.control, .toggle) {
  grid-column: 2;
  grid-row: 1 / span 2;
}

.field:not(:has(.hint)) > :is(.control, .toggle) {
  grid-row: 1;
}

.label {
  font-weight: 600;
}

/* The select and the number input share one width. */
.field .control {
  box-sizing: border-box;
  width: 8rem;
  height: var(--field-height);
}

.speakers {
  text-align: center;
}

.toggle {
  cursor: pointer;
}

.toggle:hover {
  border-color: var(--color-accent);
}

.toggle[aria-checked='true'] {
  border-color: var(--color-accent);
  background: var(--color-accent);
  color: var(--color-on-accent);
}

/* Narrow windows stack each band's name above its summary, as base.css does for its content. */
@media (max-width: 40rem) {
  .band-summary {
    grid-column: 1;
    grid-row: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .reveal-enter-active,
  .reveal-leave-active,
  .band-summary {
    transition: none;
  }
}
</style>
