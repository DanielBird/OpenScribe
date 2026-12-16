import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowRef, toRaw, watch } from 'vue';
import type { SessionSummary, SessionSummaryFile } from '../domain/summary';
import { tidySummary } from '../domain/summaryEdit';
import { themeKey } from '../features/summary/themes';
import type { FileStat } from '../storage/folder';
import { createFolderSave, type FolderNotice, type FolderWrite } from './folderSave';
import { usePipelineStore } from './pipeline';
import { useProjectStore } from './project';
import { createUnloadGuard } from './unloadGuard';

const unloadGuard = createUnloadGuard();

// A session summary being corrected by hand in Project mode (Phase 39, DECISIONS.md D60). While editing, the summary
// on screen is a draft held here (a shallowRef, replaced immutably: T4), not the file as last read: a rescan that
// reads a newer file doesn't replace it, and the next save's change check finds it. Changes are saved as the
// transcript's are (folderSave.ts), into the file the summary was read from, with every other field of the file kept.
export const useSummaryEditStore = defineStore('summaryEdit', () => {
  const project = useProjectStore();

  /** The session whose summary is being edited, or `null`. */
  const sessionId = ref<string | null>(null);
  const draft = shallowRef<SessionSummary | null>(null);
  /** Bumped when the draft is replaced from outside the editor (start, **Reload**): the editor shows it anew. */
  const generation = ref(0);
  /** Saves the draft to its file. The unload guard asks before the page is left while there are unsaved changes. */
  const folder = createFolderSave({ next: nextWrite });
  const { conflict, error: saveError, unsaved } = folder;

  /** The file as Describe last read or wrote it, and its stat then. */
  let base: SessionSummaryFile | null = null;
  let baseStat: FileStat | null = null;

  const folderNotice = computed<FolderNotice | null>(() =>
    sessionId.value === null ? null : folder.notice(project.projectName ?? ''),
  );

  /** The theme names the project's other sessions use, as `themeKey`s (A3). */
  const otherThemes = computed(
    () =>
      new Set(
        sessionId.value === null
          ? []
          : project.themesExcept(sessionId.value).map((t) => themeKey(t.name)),
      ),
  );

  /** Whether another session's summary uses this theme name: a renamed or added theme is new unless it does. */
  function isKnownTheme(name: string): boolean {
    const key = themeKey(name);
    return key !== '' && otherThemes.value.has(key);
  }

  function isEditing(id: string): boolean {
    return sessionId.value === id;
  }

  // --- Saving -------------------------------------------------------------------------------------

  /** One write of the draft, with the file's other fields, or `null` when no summary is being edited. */
  function writeOfDraft(): FolderWrite | null {
    const id = sessionId.value;
    const current = draft.value;
    const stat = baseStat;
    if (id === null || !current || !base || !stat) return null;
    const file: SessionSummaryFile = { ...base, summary: toRaw(current) };
    return {
      write: (mode) => project.saveEditedSummary(id, file, mode === 'check' ? stat : undefined),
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

  // Sync: the guard is up as soon as there is something to lose.
  watch(unsaved, (now) => (now ? unloadGuard.hold() : unloadGuard.release()), { flush: 'sync' });
  onScopeDispose(() => unloadGuard.release());

  // --- Editing ------------------------------------------------------------------------------------

  function clear(): void {
    folder.cancelWait();
    folder.reset();
    sessionId.value = null;
    draft.value = null;
    base = null;
    baseStat = null;
  }

  /**
   * Starts editing a session's summary (**Edit**). Refuses (`false`) while the pipeline works on the session, or
   * when it has no summary. Editing another session first ends that one.
   */
  async function start(id: string): Promise<boolean> {
    if (sessionId.value === id) return true;
    if (sessionId.value !== null) await stop();
    const status = usePipelineStore().statusOf(id);
    if (status === 'queued' || status === 'running') return false;
    const session = project.session(id);
    if (!session?.summary || !session.summaryFile) return false;
    sessionId.value = id;
    base = session.summary;
    baseStat = session.summaryFile.stat;
    draft.value = session.summary.summary;
    folder.reset();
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

  /** Leaving the summary (another session, Project mode closed): saves what it can, then ends editing. */
  async function stop(): Promise<void> {
    if (sessionId.value === null) return;
    const id = sessionId.value;
    const current = draft.value;
    if (current) change(tidySummary(current));
    await folder.flush();
    if (sessionId.value === id) clear();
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

  // Another project, or none: the draft belongs to the folder it was read from.
  watch(
    () => project.project?.id,
    (next, before) => {
      if (next !== before && sessionId.value !== null) clear();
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
    start,
    change,
    flush: folder.flush,
    done,
    stop,
    resolveConflict,
    retryFolderSave,
    reconnectFolder,
  };
});
