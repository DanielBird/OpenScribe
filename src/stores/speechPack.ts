import { defineStore } from 'pinia';
import { getLocalSttBridge } from '../providers';
import type { ModelCredit } from '../providers/packs/credits';
import type { LocalSttBridge, LocalSttStatus } from '../providers/transcription/local/bridge';
import { speechModelCredits } from '../providers/transcription/local/limits';
import { SPEECH_WORDING } from '../providers/transcription/local/wording';
import { createModelPack } from './modelPack';

// The speech models for transcribing on this computer (DECISIONS.md D50, D54): their status, the download and its
// progress, and removal (modelPack.ts). Desktop only. The store outlives Settings, so a download keeps going when the
// user leaves it, and the section shows it on return. Phase 36's Setup reads `status`.
export const useSpeechPackStore = defineStore('speechPack', () => {
  const pack = createModelPack<LocalSttStatus, LocalSttBridge>({
    bridge: getLocalSttBridge,
    words: __DESKTOP__ ? SPEECH_WORDING : null,
    whose: 'the speech models’',
  });

  /** About's credit for the models (Phase 36): the same before and after the download. None in the web build. */
  function credits(): readonly ModelCredit[] {
    return __DESKTOP__ ? speechModelCredits() : [];
  }

  return { ...pack, credits };
});
