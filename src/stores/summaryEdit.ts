import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowRef, toRaw, watch } from 'vue';
import type { TextMatch } from '../domain/replace';
import type { SessionSummary, SessionSummaryFile } from '../domain/summary';
import { tidySummary } from '../domain/summaryEdit';
import { replaceInSummary } from '../domain/summaryReplace';
import { cleanTurnText } from '../domain/transcript';
import { themeKey } from '../features/summary/themes';
import type { FileStat } from '../storage/folder';
import { createFolderSave, type FolderNotice, type FolderWrite } from './folderSave';
import { useProjectStore } from './project';
import { useSessionWorkStore } from './sessionWork';
import { createUnloadGuard } from './unloadGuard';

const unloadGuard = createUnloadGuard();

// A session summary being corrected by hand in Project mode (Phase 39, DECISIONS.md D60). While editing, the summary
// on screen is a draft held here (a shallowRef, replaced immutably: T4), not the file as last read: a rescan that
// reads a newer file doesn't replace it, and the next save's change check finds it. Changes are saved as the
// transcript's are (folderSave.ts), into the file the summary was read from, with every other field of the file kept.
// A find and replace (D74) is saved through the same draft without turning editing on: that draft goes once the file
// has it.
// A draft that can't be saved is never dropped without the user's choice: it outlives leaving the summary, and opening
// another project, until it's saved or discarded (UnsavedSummaryNotice.vue).
export const useSummaryEditStore = defineStore('summaryEdit', () => {
  const project = useProjectStore();
  const work = useSessionWorkStore();

  /** The session the draft is of, or `null` when there is none. */
  const sessionId = ref<string | null>(null);
  /** The project the draft's summary is in. */
  const owner = shallowRef<{ id: string; name: string } | null>(null);
  const draft = shallowRef<SessionSummary | null>(null);
  /** The draft is typed in (**Edit**), until **Done**. Otherwise it only holds a replacement until it's saved. */
  const typing = ref(false);
  /** Bumped when the draft is replaced from outside the editor (start, **Reload**): the editor shows it anew. */
  const generation = ref(0);
  /** Saves the draft to its file. The unload guard asks before the page is left while there are unsaved changes. */
  const folder = createFolderSave({ next: nextWrite });
  const { conflict, error: saveError, unsaved } = folder;

  /** The file as Describe last read or wrote it, and its stat then. */
  let base: SessionSummaryFile | null = null;
  let baseStat: FileStat | null = null;

  /** The draft's project is the open one. */
  const isHere = computed(() => owner.value !== null && project.project?.id === owner.value.id);

  const folderNotice = computed<FolderNotice | null>(() => {
    if (sessionId.value === null || !owner.value) return null;
    if (isHere.value) return folder.notice(owner.value.name);
    return unsaved.value ? { kind: 'otherProject', projectName: owner.value.name } : null;
  });

  /** The theme names the project's sessions other than `id` use, as `themeKey`s (A3). */
  const themesBeside = (id: string) =>
    new Set(project.themesExcept(id).map((t) => themeKey(t.name)));
  const otherThemes = computed(() =>
    sessionId.value === null ? new Set<string>() : themesBeside(sessionId.value),
  );

  /** Whether another session's summary uses this theme name: a renamed or added theme is new unless it does. */
  function isKnownTheme(name: string): boolean {
    const key = themeKey(name);
    return key !== '' && otherThemes.value.has(key);
  }

  /** Whether the session's summary is being edited by hand (**Edit**). */
  function isEditing(id: string): boolean {
    return hasDraft(id) && typing.value;
  }

  /** Whether the session's summary has a draft: it's being edited, or a replacement isn't saved yet. */
  function hasDraft(id: string): boolean {
    return sessionId.value === id && isHere.value;
  }

  /** Whether the user has to finish with the draft first: **Done**, or the notice for a save that stopped. */
  function needsUser(id: string): boolean {
    return hasDraft(id) && (typing.value || folderNotice.value !== null);
  }
  work.register('editor', needsUser);

  /** A session's summary as it is now: its draft, or the file's. */
  function summaryOf(id: string): SessionSummary | null {
    return hasDraft(id) ? draft.value : (project.session(id)?.summary?.summary ?? null);
  }

  // --- Saving -------------------------------------------------------------------------------------

  /** One write of the draft, with the file's other fields, or `null` when no summary is being edited. */
  function writeOfDraft(): FolderWrite | null {
    const id = sessionId.value;
    const current = draft.value;
    const stat = baseStat;
    if (id === null || !current || !base || !stat || !isHere.value) return null;
    // The save follows once the project is ready again (below).
    if (project.status === 'loading') return null;
    const file: SessionSummaryFile = { ...base, summary: toRaw(current) };
    return {
      write: (mode) => project.saveEditedSummary(id, file, mode === 'check' ? stat : 'overwrite'),
      isOpen: () => sessionId.value === id,
      isLatest: () => draft.value === current,
      written: (next) => {
        base = file;
        baseStat = next;
      },
    };
  }

  function nextWrite(): FolderWrite | 'saved' | null {
    const write = writeOfDraft();
    return write && draft.value === base?.summary ? 'saved' : write;
  }

  /** Saves now, with any change still waiting. */
  function save(): Promise<void> {
    folder.cancelWait();
    return folder.save();
  }

  // Sync: the guard is up as soon as there is something to lose. A replacement's draft goes once the file has it (or
  // **Reload** dropped it), so the next one starts from the file as it is then.
  watch(
    unsaved,
    (now) => {
      if (now) {
        unloadGuard.hold();
        return;
      }
      unloadGuard.release();
      if (sessionId.value !== null && !typing.value) clear();
    },
    { flush: 'sync' },
  );
  onScopeDispose(() => unloadGuard.release());

  // --- Editing ------------------------------------------------------------------------------------

  /** Ends editing and drops the draft, saved or not (**Discard changes**). */
  function clear(): void {
    sessionId.value = null;
    owner.value = null;
    draft.value = null;
    typing.value = false;
    base = null;
    baseStat = null;
    folder.cancelWait();
    folder.reset();
  }

  /** Makes the draft from the session's file. Refuses as `start` does. */
  function open(id: string): boolean {
    if (work.isInPipeline(id)) return false;
    const session = project.session(id);
    const current = project.project;
    if (!session?.summary || !session.summaryFile || !current) return false;
    folder.reset();
    sessionId.value = id;
    owner.value = { id: current.id, name: current.name };
    base = session.summary;
    baseStat = session.summaryFile.stat;
    draft.value = session.summary.summary;
    return true;
  }

  /**
   * Starts editing a session's summary (**Edit**). Refuses (`false`) while the pipeline works on the session, or
   * when it has no summary. Editing another session first ends that one, and refuses if its changes can't be saved.
   */
  async function start(id: string): Promise<boolean> {
    if (isEditing(id)) return true;
    if (sessionId.value !== null && !hasDraft(id) && !(await stop())) return false;
    // A draft that isn't saved yet (a replacement's, or one that was left) is gone on with.
    if (!hasDraft(id) && !open(id)) return false;
    typing.value = true;
    generation.value++;
    return true;
  }

  /** The editor's change: the draft is replaced, and saved after the delay. */
  function change(next: SessionSummary): void {
    if (sessionId.value === null || next === draft.value) return;
    draft.value = next;
    unsaved.value = true;
    if (!conflict.value) folder.schedule();
  }

  /**
   * Replaces matches of `find` in a session's summary (D74), as `transcript.replaceMatches` does in a transcript: the
   * replacement is cleaned, and a match that no longer points at `find` is skipped. Saved as an edit is, without
   * turning editing on. Does nothing while the pipeline works on the session, or while another session's draft is
   * still being saved. Returns how many of `matches` were replaced.
   */
  function replaceMatches(
    id: string,
    matches: readonly TextMatch[],
    replacement: string,
    find: string,
  ): number {
    const text = cleanTurnText(replacement);
    const current = summaryOf(id);
    if (!current || text === '' || (sessionId.value !== null && !hasDraft(id))) return 0;
    const known = themesBeside(id);
    const { summary, replaced } = replaceInSummary(current, matches, text, find, (name) =>
      known.has(themeKey(name)),
    );
    if (summary === current) return replaced;
    if (!hasDraft(id) && !open(id)) return 0;
    change(summary);
    return replaced;
  }

  /**
   * **Done**: the draft is tidied (empty themes and detail rows go) and saved. Editing ends once the file has it;
   * while it can't be saved (a conflict, a lost folder), editing goes on with the notice (`false`).
   */
  async function done(): Promise<boolean> {
    if (sessionId.value === null) return true;
    const current = draft.value;
    if (current) change(tidySummary(current));
    await folder.flush();
    if (unsaved.value || conflict.value || saveError.value) return false;
    clear();
    return true;
  }

  /**
   * Leaving the summary (another session, Project mode closed): saves the draft and ends editing. A draft that can't be
   * saved is kept with its notice, as a replacement's is (`false`): it goes once it's saved or discarded.
   */
  async function stop(): Promise<boolean> {
    if (sessionId.value === null) return true;
    const id = sessionId.value;
    const current = draft.value;
    if (current) change(tidySummary(current));
    await folder.flush();
    if (sessionId.value !== id) return true;
    if (unsaved.value) {
      typing.value = false;
      return false;
    }
    clear();
    return true;
  }

  /**
   * **Reload** (the file's version replaces the draft, and editing goes on from it) or **Keep mine** (the draft
   * overwrites the file). Errors show in `folderNotice`.
   */
  async function resolveConflict(choice: 'reload' | 'keep'): Promise<void> {
    const id = sessionId.value;
    if (id === null) return;
    if (choice === 'keep') {
      folder.cancelWait();
      await folder.running();
      const write = sessionId.value === id ? writeOfDraft() : null;
      if (write) await folder.overwrite(write);
      return;
    }
    try {
      const read = await project.readSessionSummary(id);
      if (sessionId.value !== id) return;
      folder.cancelWait();
      base = read.file;
      baseStat = read.stat;
      draft.value = read.file.summary;
      generation.value++;
      folder.reset();
    } catch (err) {
      if (sessionId.value === id) folder.fail(err);
    }
  }

  /** **Try again** after a failed save. */
  function retryFolderSave(): Promise<void> {
    saveError.value = null;
    return save();
  }

  /** **Reconnect**: asks for access to the folder again, then saves. */
  async function reconnectFolder(): Promise<void> {
    if (!(await project.reconnect())) return;
    saveError.value = null;
    await save();
  }

  // Another project: the draft belongs to the folder it was read from, and waits for it if it isn't saved. None
  // (**Clear saved data**): it goes.
  watch(
    () => project.project?.id,
    (next) => {
      if (sessionId.value === null || isHere.value) return;
      if (next === undefined || !unsaved.value) clear();
      else typing.value = false;
    },
  );
  // Its project is ready again, after **Reconnect** or once it's opened again.
  watch(
    () => project.status,
    (status) => {
      if (status === 'ready' && isHere.value && unsaved.value && !conflict.value) void save();
    },
  );

  return {
    sessionId,
    draft,
    generation,
    conflict,
    saveError,
    unsaved,
    folderNotice,
    isKnownTheme,
    isEditing,
    hasDraft,
    needsUser,
    summaryOf,
    start,
    change,
    replaceMatches,
    flush: folder.flush,
    done,
    stop,
    discard: clear,
    resolveConflict,
    retryFolderSave,
    reconnectFolder,
  };
});
