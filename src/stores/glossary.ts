import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
import {
  normalizeTerm,
  parseTerms,
  termKey,
  validateList,
  type KeytermLimits,
} from '../domain/glossary';
import {
  addTerms,
  clearTerms,
  editTerm,
  removeTerm as withoutTerm,
  termsOf,
  type GlossaryEntry,
} from '../domain/projectGlossary';
import { ELEVENLABS_LIMITS } from '../providers/transcription/elevenlabs/limits';
import { removeKey } from '../storage/local';
import { useProjectStore } from './project';
import { useProjectChoiceStore } from './projectChoice';
import { useSettingsStore } from './settings';

/** The list each computer had before it belonged to the project. It is only deleted now, never read (D97). */
const OLD_GLOSSARY_KEY = 'glossary';

export type UpdateResult = { ok: true } | { ok: false; reason: 'empty' | 'duplicate' };

/**
 * `unchosen`: no project, nor **No project**, is chosen on Setup. `closed`: the chosen project isn't open, so its terms
 * aren't known. `loading` and `error` are about the project's glossary file.
 */
export type GlossaryState = 'unchosen' | 'closed' | 'loading' | 'error' | 'ready';

// The terms sent with the recording to an engine that takes them (DECISIONS.md D6), and used to translate it: those of the
// project chosen on Setup, kept in its folder for the whole team (D97), or, for no project, a list that starts blank and lasts
// until DeScribe closes.
export const useGlossaryStore = defineStore('glossary', () => {
  const settings = useSettingsStore();
  const project = useProjectStore();
  const chosen = useProjectChoiceStore();

  /** The limits of the engine chosen on Setup. This computer takes no terms, so there the list is held to ElevenLabs'. */
  const limits = computed<KeytermLimits>(
    () => settings.limits.keyterms ?? ELEVENLABS_LIMITS.keyterms,
  );
  /** The list for no project. Never saved. */
  const own = shallowRef<GlossaryEntry[]>([]);
  const isShared = computed(() => chosen.projectId !== null);

  const state = computed<GlossaryState>(() => {
    if (chosen.choice === null) return 'unchosen';
    if (!isShared.value) return 'ready';
    return chosen.isOpen ? project.glossaryStatus : 'closed';
  });

  const terms = computed(() => {
    if (!isShared.value) return termsOf(own.value);
    return state.value === 'ready' ? termsOf(project.glossaryEntries) : [];
  });
  const texts = computed(() => terms.value.map((term) => term.text));
  const validation = computed(() => validateList(texts.value, limits.value));
  /** What is used: terms that break the engine's limits are left out (with ElevenLabs, one would fail the run). */
  const validTerms = computed(() => validation.value.valid);
  const count = computed(() => terms.value.length);

  /**
   * Why a run can't start yet: its project's terms aren't known. Also for an engine that takes none, as they are saved with
   * the transcript for its translation (D98).
   */
  const missingRequirements = computed(() => {
    switch (state.value) {
      case 'closed':
        return [`Open “${chosen.projectName}” to use its glossary.`];
      case 'loading':
        return ['Wait while the glossary is read.'];
      case 'error':
        return ["To run without the project's terms, choose No project on Setup."];
      default:
        return [];
    }
  });

  /** Why the project's list couldn't be saved, or `null`. */
  const saveError = computed(() => {
    const notice = isShared.value ? project.glossaryNotice : null;
    return notice?.kind === 'retry' ? notice.message : null;
  });

  function change(next: (entries: readonly GlossaryEntry[]) => GlossaryEntry[]): void {
    if (isShared.value) {
      if (state.value === 'ready') project.changeGlossary(next);
    } else own.value = next(own.value);
  }

  function addFromText(raw: string): { added: number; duplicates: number } {
    let result = { added: 0, duplicates: 0 };
    change((entries) => {
      const { entries: next, added, duplicates } = addTerms(entries, parseTerms(raw), Date.now());
      result = { added, duplicates };
      return next;
    });
    return result;
  }

  /** By id, as a colleague's terms can arrive at any time. A term that is gone by now stays gone. */
  function updateTerm(id: string, value: string): UpdateResult {
    const current = terms.value.find((term) => term.id === id);
    if (!current) return { ok: true };
    const text = normalizeTerm(value);
    if (text === '') return { ok: false, reason: 'empty' };
    const key = termKey(text);
    if (terms.value.some((term) => term.id !== id && termKey(term.text) === key)) {
      return { ok: false, reason: 'duplicate' };
    }
    if (current.text !== text) change((entries) => editTerm(entries, id, text, Date.now()));
    return { ok: true };
  }

  function removeTerm(id: string): void {
    change((entries) => withoutTerm(entries, id, Date.now()));
  }

  /** Empties the list: the project's for everyone. */
  function clear(): void {
    change((entries) => clearTerms(entries, Date.now()));
  }

  /** **Clear saved data**: forgets what is on this computer. The project's glossary is never touched. */
  function forget(): void {
    own.value = [];
    removeKey('local', OLD_GLOSSARY_KEY);
  }

  return {
    state,
    isShared,
    terms,
    texts,
    saveError,
    limits,
    validation,
    validTerms,
    missingRequirements,
    count,
    addFromText,
    updateTerm,
    removeTerm,
    clear,
    forget,
    retrySave: () => project.saveGlossary(),
    retryRead: () => project.retryGlossary(),
  };
});
