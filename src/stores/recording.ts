import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { checkFile, type FileCheck } from '../domain/filecheck';
import { probeDuration } from '../media/probeDuration';
import { useSettingsStore } from './settings';
import { TRANSCRIPTION_MISSING_MESSAGES } from './transcriptionRequest';

// The recording chosen on Setup, its number of speakers, and what is still missing before it can be transcribed. All of
// it belongs to one run and none is saved: what is saved is in settings.ts, which never uses this store (DECISIONS.md D87).
export const useRecordingStore = defineStore('recording', () => {
  const settings = useSettingsStore();

  /** Per run, not persisted. `null` = Auto. An entry that isn't a number is stored as `NaN`. */
  const numSpeakers = ref<number | null>(null);

  // --- Recording ----------------------------------------------------------------------------------

  const file = shallowRef<File | null>(null);
  const fileDurationSec = ref<number | null>(null);
  const fileProbing = ref(false);
  let probeSeq = 0;
  let probeController: AbortController | null = null;

  function cancelProbe(): void {
    probeSeq++;
    probeController?.abort();
    probeController = null;
  }

  /** Selects a file and reads its duration. A newer selection cancels this probe and wins. */
  async function setFile(next: File): Promise<void> {
    cancelProbe();
    const seq = probeSeq;
    const controller = new AbortController();
    probeController = controller;
    file.value = next;
    fileDurationSec.value = null;
    fileProbing.value = true;

    const duration = await probeDuration(next, undefined, controller.signal);
    if (seq !== probeSeq) return;
    probeController = null;
    fileDurationSec.value = duration;
    fileProbing.value = false;
  }

  function clearFile(): void {
    cancelProbe();
    file.value = null;
    fileDurationSec.value = null;
    fileProbing.value = false;
  }

  /** `null` while there is no file or its duration is still being read. */
  const fileCheck = computed<FileCheck | null>(() => {
    const f = file.value;
    if (!f || fileProbing.value) return null;
    return checkFile(
      { name: f.name, size: f.size, type: f.type, durationSec: fileDurationSec.value },
      settings.limits,
    );
  });

  // --- Readiness ----------------------------------------------------------------------------------

  const speakersValid = computed(() => {
    const n = numSpeakers.value;
    if (!settings.transcription.supports.numSpeakers) return true; // not asked for (Phase 33)
    return n === null || (Number.isInteger(n) && n >= 1 && n <= settings.limits.maxSpeakers);
  });

  /** Why Next is disabled, in the order of the form. Empty when ready. */
  const missingRequirements = computed(() => {
    const missing: string[] = [];
    if (!file.value) missing.push('Choose a recording.');
    else if (fileProbing.value) missing.push('Wait while the recording is checked.');
    else if (!fileCheck.value?.ok) {
      missing.push('Choose a recording that meets the limits shown above.');
    }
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
    file,
    fileDurationSec,
    fileProbing,
    fileCheck,
    numSpeakers,
    missingRequirements,
    isReady,
    setFile,
    clearFile,
  };
});
