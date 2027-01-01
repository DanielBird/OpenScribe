import 'fake-indexeddb/auto';
import { flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import twoSpeakers from '../../fixtures/elevenlabs/two-speakers-short.json';
import { toSessionText } from '../domain/corpus/sessionText';
import { getTranscriptionProvider, setTranscriptionProviderForTests } from '../providers/index';
import { toNormalized } from '../providers/transcription/elevenlabs/mapper';
import type { NormalizedTranscription } from '../providers/transcription/types';
import { getCachedSession, putCachedSession } from '../storage/corpusCache';
import { loadFolderHandle, saveFolderHandle } from '../storage/folder';
import * as idb from '../storage/idb';
import { probedRecording } from '../testing/recording';
import { makeDoc } from '../testing/transcriptDoc';
import { rememberForTest } from '../testing/projectSessions';
import { STRONG_FOUNDRY } from '../testing/modelRoles';
import { useGlossaryStore } from './glossary';
import { useJobStore } from './job';
import { useNavStore } from './nav';
import { useProjectStore } from './project';
import { useRecordingStore } from './recording';
import { useSavedDataStore } from './savedData';
import { useSettingsStore } from './settings';
import { useTranscriptStore } from './transcript';
import { anyGuardHeld } from './unloadGuard';

const stored = (key: string) => localStorage.getItem(`describe.v1.${key}`);

describe('savedData store', () => {
  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    await idb.clearLastTranscript();
    setActivePinia(createPinia());
  });

  /** A glossary, changed prefs, a remembered key and a saved transcript shown on Output. */
  async function withEverythingSaved() {
    const glossary = useGlossaryStore();
    glossary.addFromText('Oticon\nHörgerät');
    const settings = useSettingsStore();
    settings.languageHint = 'de';
    settings.setRememberKeys(true);
    settings.setKey('elevenlabs', 'test-key');
    const transcript = useTranscriptStore();
    await transcript.setDoc(makeDoc());
    const nav = useNavStore();
    nav.goTo('output');
    return { glossary, settings, transcript, nav };
  }

  it('clears the glossary, prefs and last transcript, and keeps the keys', async () => {
    const { glossary, settings, transcript } = await withEverythingSaved();
    // The list an earlier version saved here (D97).
    localStorage.setItem('describe.v1.glossary', '["Anna Jensen"]');
    await useSavedDataStore().clearSavedData();

    expect(glossary.terms).toEqual([]);
    expect(stored('glossary')).toBeNull();
    expect(settings.languageHint).toBe('auto');
    expect(stored('prefs')).toBeNull();
    expect(transcript.doc).toBeNull();
    await expect(idb.loadLastTranscript()).resolves.toBeNull();

    expect(settings.elevenLabsKey).toBe('test-key');
    expect(stored('key.elevenlabs')).toBe('"test-key"');
  });

  it('forgets the Microsoft Foundry resource and keeps its key (D66)', async () => {
    const { settings } = await withEverythingSaved();
    settings.foundryKey = 'test-key-f';
    settings.foundryResource = 'contoso';
    settings.setFoundryDeployment(STRONG_FOUNDRY.id, 'my-claude');
    await useSavedDataStore().clearSavedData();

    expect(settings.foundryResource).toBe('');
    expect(settings.foundryDeployments).toEqual({});
    expect(stored('prefs')).toBeNull();
    expect(settings.foundryKey).toBe('test-key-f');
    expect(stored('key.foundry')).toBe('"test-key-f"');
  });

  it('goes back to Setup when Output has nothing left to show', async () => {
    const { nav } = await withEverythingSaved();
    await useSavedDataStore().clearSavedData();
    expect(nav.step).toBe('setup');
    expect(nav.canEnter('output')).toBe(false);
  });

  it('on Home, puts Transcribe back on Setup and stays on Home', async () => {
    const { nav } = await withEverythingSaved();
    nav.goHome();
    await useSavedDataStore().clearSavedData();
    expect(nav.mode).toBe('home');
    expect(nav.step).toBe('setup');
  });

  it('stays on the current step when it can still be entered', async () => {
    const { nav } = await withEverythingSaved();
    nav.goTo('glossary');
    await useSavedDataStore().clearSavedData();
    expect(nav.step).toBe('glossary');
  });

  it('closes a finished run so Output is locked again', async () => {
    const { nav } = await withEverythingSaved();
    const job = useJobStore();
    job.status = 'done';
    await useSavedDataStore().clearSavedData();
    expect(job.status).toBe('idle');
    expect(nav.step).toBe('setup');
  });

  it('leaves a running transcription alone, on Output', async () => {
    const { nav } = await withEverythingSaved();
    const job = useJobStore();
    job.status = 'uploading';
    await useSavedDataStore().clearSavedData();
    expect(job.status).toBe('uploading');
    expect(nav.step).toBe('output');
  });

  it('forgets the finished files of a session, but not those of a run that is active', async () => {
    let next: { resolve: (r: NormalizedTranscription) => void; reject: (e: unknown) => void };
    setTranscriptionProviderForTests({
      ...getTranscriptionProvider('elevenlabs'),
      transcribe: () => new Promise((resolve, reject) => (next = { resolve, reject })),
    });
    const job = useJobStore();
    try {
      useSettingsStore().elevenLabsKey = 'test-key';
      const parts = ['part1.mp3', 'part2.mp3'].map((name) => new File(['x'], name));
      useRecordingStore().setRecordings(
        parts.map((file) => probedRecording(file)),
        '',
      );
      void job.start();
      next!.resolve(toNormalized(twoSpeakers));
      await flushPromises();
      await useSavedDataStore().clearSavedData();
      expect([job.isActive, job.canContinue]).toEqual([true, true]);
      expect(anyGuardHeld()).toBe(true);

      next!.reject(new Error('stopped'));
      await flushPromises();
      expect(job.canContinue).toBe(true);
      await useSavedDataStore().clearSavedData();
      expect([job.status, job.canContinue]).toEqual(['idle', false]);
      expect(anyGuardHeld()).toBe(false);
    } finally {
      job.$dispose();
      setTranscriptionProviderForTests(null);
    }
  });

  it('forgets the project folder and empties the text cache', async () => {
    const stat = { size: 1, lastModified: 2 };
    const handle = { kind: 'directory', name: 'Hearing' } as unknown as FileSystemDirectoryHandle;
    await saveFolderHandle(handle, 'Hearing at home');
    await putCachedSession('p1', 'a.transcript.json', stat, {
      savedAt: '2026-10-01T00:00:00Z',
      text: toSessionText(makeDoc()),
    });
    const project = useProjectStore();
    rememberForTest(project, 'Hearing at home');
    localStorage.setItem('describe.v1.dismissedStale', '{"p1/s1":"mark"}');

    await useSavedDataStore().clearSavedData();
    await expect(loadFolderHandle()).resolves.toBeNull();
    await expect(getCachedSession('p1', 'a.transcript.json', stat)).resolves.toBeNull();
    expect(project.projectName).toBeNull();
    expect(localStorage.getItem('describe.v1.dismissedStale')).toBeNull();
  });
});
