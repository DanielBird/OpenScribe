import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { sessionNameFor } from '../domain/sessionSource';
import {
  createProbedRecordings,
  newRecording,
  type ChosenRecording,
} from './recording/probedRecordings';
import { useProjectChoiceStore } from './projectChoice';
import { useSettingsStore } from './settings';
import { TRANSCRIPTION_MISSING_MESSAGES } from './transcriptionRequest';

export { newRecording, type ChosenRecording };

// The recordings chosen on Setup, in order (DECISIONS.md D92), their number of speakers, and what is still missing before
// they can be transcribed. All of it belongs to one run and none is saved: what is saved is in settings.ts, which never
// uses this store (D87).
export const useRecordingStore = defineStore('recording', () => {
  const settings = useSettingsStore();
  const project = useProjectChoiceStore();

  /** Per run, not persisted. `null` = Auto. An entry that isn't a number is stored as `NaN`. */
  const numSpeakers = ref<number | null>(null);

  // --- Recordings ---------------------------------------------------------------------------------

  const { recordings, checks, set } = createProbedRecordings();
  /** Empty unless there are several. */
  const sessionName = ref('');

  /** Puts these on Setup, in this order. `name` is the session's, and only several files have one. */
  function setRecordings(next: readonly ChosenRecording[], name: string): void {
    set(next);
    sessionName.value =
      next.length > 1
        ? sessionNameFor(
            name,
            next.map((entry) => entry.file),
          )
        : '';
  }

  function clear(): void {
    setRecordings([], '');
  }

  // --- Readiness ----------------------------------------------------------------------------------

  /** Whether the number of speakers is asked for and sent. Each of several files can have another (D92). */
  const takesNumSpeakers = computed(
    () => settings.transcription.supports.numSpeakers && recordings.value.length < 2,
  );

  const speakersValid = computed(() => {
    const n = numSpeakers.value;
    if (!takesNumSpeakers.value) return true;
    return n === null || (Number.isInteger(n) && n >= 1 && n <= settings.limits.maxSpeakers);
  });

  /** Why Next is disabled, in the order of the form. Empty when ready. */
  const missingRequirements = computed(() => {
    const missing: string[] = [];
    const several = recordings.value.length > 1;
    if (recordings.value.length === 0) missing.push('Choose a recording.');
    // Before the wait: with many files, one that can't be sent is known long before the last is checked.
    else if ([...checks.value.values()].some((check) => !check.ok)) {
      missing.push(
        several
          ? "Remove the recordings that don't meet the limits shown above."
          : 'Choose a recording that meets the limits shown above.',
      );
    } else if (recordings.value.some((entry) => entry.probing)) {
      missing.push(`Wait while the ${several ? 'recordings are' : 'recording is'} checked.`);
    }
    if (project.choice === null) missing.push('Choose a project, or No project.');
    if (settings.engineChecking) missing.push('Wait while the speech models are checked.');
    else {
      const needs = settings.transcriptionMissing(settings.transcriptionEngine);
      if (needs) missing.push(TRANSCRIPTION_MISSING_MESSAGES[needs]);
    }
    if (!speakersValid.value) {
      missing.push(
        `Number of speakers must be a whole number from 1 to ${settings.limits.maxSpeakers}.`,
      );
    }
    return missing;
  });

  const isReady = computed(() => missingRequirements.value.length === 0);

  return {
    recordings,
    checks,
    sessionName: computed(() => sessionName.value),
    setRecordings,
    clear,
    numSpeakers,
    takesNumSpeakers,
    missingRequirements,
    isReady,
  };
});
