import { defineStore } from 'pinia';
import { useGlossaryStore } from './glossary';
import { useJobStore } from './job';
import { useNavStore } from './nav';
import { usePipelineStore } from './pipeline';
import { useProjectStore } from './project';
import { useProjectChoiceStore } from './projectChoice';
import { useSettingsStore } from './settings';
import { useStaleNoticeStore } from './staleNotice';
import { useTranscriptStore } from './transcript';

// "Clear saved data" on Settings: the preferences, the last transcript, the last local run's timings,
// the files of an unfinished session that are transcribed, the glossary terms typed for no project,
// the remembered project folder and its text cache, and the dismissed out-of-date notices. API keys are separate
// ("Forget all keys" in the settings store), and the project folder's own files are never touched.
export const useSavedDataStore = defineStore('savedData', () => {
  /** Deletes the saved data and resets what is shown. A transcription that is running carries on. */
  async function clearSavedData(): Promise<void> {
    usePipelineStore().cancel();
    useGlossaryStore().forget();
    useProjectChoiceStore().choose(null);
    useSettingsStore().resetPrefs();
    useStaleNoticeStore().forget();
    const cleared = Promise.all([useTranscriptStore().clear(), useProjectStore().forget()]);
    useJobStore().dismiss();
    useJobStore().forgetFinished();
    useJobStore().clearLastLocalRun();
    const nav = useNavStore();
    // Without changing the mode, so clearing on Home stays on Home.
    if (!nav.canEnter(nav.step)) nav.resetStep();
    await cleared;
  }

  return { clearSavedData };
});
