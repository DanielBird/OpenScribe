import { defineStore } from 'pinia';
import { computed, ref, shallowRef, toRaw, watch } from 'vue';
import { transcriptHash } from '../domain/corpus/sessionText';
import { deleteTurns as withoutTurns } from '../domain/deleteTurns';
import {
  cleanTurnText,
  type Translation,
  type TranscriptDoc,
  type TranscriptVersion,
} from '../domain/transcript';
import {
  findMatches,
  hiddenInWords,
  replaceInText,
  replaceInWords,
  type TextMatch,
} from '../domain/replace';
import { defaultNameOf, mergeSameName, undoMerge, type MergeUndo } from '../domain/speakers';
import { staleTurnIds as staleTurnIdsOf, turnSourceHashes } from '../domain/translation';
import { FOLDER_MESSAGES, FolderError, type FileStat } from '../storage/folder';
import {
  clearLastTranscript,
  loadLastTranscript,
  loadTranscriptLink,
  saveLastTranscript,
  saveTranscriptLink,
  type TranscriptLink,
} from '../storage/idb';
import { sameStat } from '../storage/projectFiles';
import { createFolderSave, SAVE_DELAY_MS, type FolderNotice, type FolderWrite } from './folderSave';
import { useProjectStore } from './project';

export { SAVE_DELAY_MS };
export type { TranscriptLink };

// The current transcript, autosaved to IndexedDB (DECISIONS.md D10) and, once it is in a project, to its file in the
// project folder (PROJECTS.md §5.2), with a check that nobody else changed the file meanwhile (folderSave.ts). The link
// to the file is remembered with the transcript (DECISIONS.md D25). The doc is a shallowRef and is always replaced
// immutably (DECISIONS.md T4). This store uses the project store; the project store never uses this one.
export const useTranscriptStore = defineStore('transcript', () => {
  const project = useProjectStore();

  const doc = shallowRef<TranscriptDoc | null>(null);
  const view = ref<TranscriptVersion>('original');
  /** The turn Output scrolls to and marks once it shows the transcript (a quote's **Open**, a speaker's circle); Output clears it. */
  const revealTurnId = ref<string | null>(null);
  /** The last merge of speakers, while it can be undone (DECISIONS.md D72). Never saved. */
  const mergeUndo = shallowRef<MergeUndo | null>(null);
  /** True when the last save failed: the transcript lasts only for this tab. */
  const saveFailed = ref(false);

  /** The project file this transcript is saved in, and its stat when Describe last read or wrote it. */
  const projectLink = shallowRef<TranscriptLink | null>(null);
  /** Saves the transcript to its file. The browser's own copy (IndexedDB) is saved first, on the same delay. */
  const folder = createFolderSave({ next: nextWrite, saveChange: saveNow });
  const { conflict: folderConflict, error: folderSaveError, unsaved: folderUnsaved } = folder;
  /** The project that's open isn't the one this transcript is in. */
  const otherProject = ref(false);

  const hasAutosave = computed(() => doc.value !== null);
  const autosaveInfo = computed(() =>
    doc.value ? { fileName: doc.value.source.fileName, createdAt: doc.value.createdAt } : null,
  );

  const folderNotice = computed<FolderNotice | null>(() => {
    const link = projectLink.value;
    if (!link) return null;
    if (otherProject.value && !folderConflict.value) {
      return { kind: 'otherProject', projectName: link.projectName };
    }
    return folder.notice(link.projectName);
  });

  /** Turns whose English is out of date: their text changed since they were translated (DECISIONS.md D39). */
  const staleTurnIds = computed<readonly string[]>(() =>
    doc.value ? staleTurnIdsOf(doc.value) : [],
  );

  /** In a project, with changes its file doesn't have: replacing or clearing the transcript loses them. */
  const unsavedInProject = computed(
    () => projectLink.value !== null && (folderNotice.value !== null || folderUnsaved.value),
  );

  // --- The project link --------------------------------------------------------------------------

  /** Replaces the link and remembers it. A different link starts with a clean slate. */
  function setLink(next: TranscriptLink | null): void {
    const before = projectLink.value;
    if (before === next) return;
    projectLink.value = next;
    if (!next || !before || before.docId !== next.docId || before.fileName !== next.fileName) {
      folder.reset();
      otherProject.value = false;
    }
    if (before || next) void saveTranscriptLink(next);
  }

  /**
   * Links the current transcript to its file in `open` (**Add to project**, **Open transcript**): the project the file
   * was written to or read from, which may not be the open one any more.
   */
  function linkToProject(fileName: string, stat: FileStat, open = project.project): void {
    const current = doc.value;
    if (!current || !open) return;
    setLink({ docId: current.id, projectId: open.id, projectName: open.name, fileName, stat });
  }

  /**
   * Whether this session is the one on Output, linked to its file in the open project. The same session can be in two
   * projects: a link to the other one doesn't count.
   */
  function isOpenHere(sessionId: string): boolean {
    const link = projectLink.value;
    return (
      doc.value?.id === sessionId &&
      link?.docId === sessionId &&
      link.projectId === project.project?.id
    );
  }

  // --- Saving -------------------------------------------------------------------------------------

  /** One write of `current` to its file. */
  function writeOf(current: TranscriptDoc, link: TranscriptLink): FolderWrite {
    return {
      write: (mode) =>
        project.saveSessionTranscript(
          toRaw(current),
          link.fileName,
          mode === 'check' ? link.stat : 'overwrite',
        ),
      isOpen: () => doc.value?.id === current.id,
      isLatest: () => doc.value === current,
      written: (stat) => setLink({ ...(projectLink.value ?? link), stat }),
    };
  }

  /** The current doc, unless the project that's open isn't the one it's in. */
  function nextWrite(): FolderWrite | null {
    const link = projectLink.value;
    const current = doc.value;
    if (!link || !current || link.docId !== current.id) return null;
    if (project.status === 'loading') return null; // syncLink saves once it's ready
    if (project.status === 'reconnect') {
      folderSaveError.value = new FolderError('permission', FOLDER_MESSAGES.permission);
      return null;
    }
    otherProject.value = project.status !== 'ready' || project.project?.id !== link.projectId;
    return otherProject.value ? null : writeOf(current, link);
  }

  /** Saves to the browser now, then to the folder if it doesn't have every change. */
  async function saveNow(): Promise<void> {
    folder.cancelWait();
    await saveToBrowser();
    if (projectLink.value && folderUnsaved.value) await folder.save();
  }

  async function saveToBrowser(): Promise<void> {
    const current = doc.value;
    if (current) saveFailed.value = !(await saveLastTranscript(toRaw(current)));
  }

  /** Saves any waiting change now. Throws what stopped saving to the folder: its file doesn't have every change then. */
  async function saveToFolder(): Promise<void> {
    await folder.flush();
    if (folderConflict.value) throw new FolderError('changed', FOLDER_MESSAGES.changed);
    if (folderSaveError.value) throw folderSaveError.value;
  }

  function scheduleSave(): void {
    if (projectLink.value) folderUnsaved.value = true;
    folder.schedule();
  }

  // --- Actions ------------------------------------------------------------------------------------

  /** Bumped by setDoc, so an autosave that finishes loading later can't replace a newer doc. */
  let docVersion = 0;

  /** Shows a new transcript and saves it at once. It isn't linked to a project file. */
  function setDoc(next: TranscriptDoc): Promise<void> {
    docVersion++;
    folder.cancelWait();
    setLink(null);
    doc.value = next;
    view.value = 'original';
    revealTurnId.value = null;
    mergeUndo.value = null;
    return saveNow();
  }

  /**
   * Adds the English translation to the doc it was made from, shows it and saves at once. Speaker renames
   * made while it ran are kept. Resolves `false` if that doc has been replaced meanwhile.
   */
  function setTranslation(docId: string, translation: Translation): Promise<boolean> {
    const current = doc.value;
    if (!current || current.id !== docId) return Promise.resolve(false);
    doc.value = { ...current, translations: { ...current.translations, en: translation } };
    view.value = 'en';
    if (projectLink.value) folderUnsaved.value = true;
    return saveNow().then(() => true);
  }

  /** Trims `label`; an empty label restores the default ("Speaker 2"). The save is debounced. */
  function renameSpeaker(speakerId: string, label: string): void {
    const current = doc.value;
    if (!current) return;
    const index = current.speakers.findIndex((s) => s.id === speakerId);
    const speaker = current.speakers[index];
    if (!speaker) return;
    const nextLabel = label.trim() || defaultNameOf(speaker, index);
    if (speaker.label === nextLabel) return;

    doc.value = {
      ...current,
      speakers: current.speakers.map((s, i) => (i === index ? { ...s, label: nextLabel } : s)),
    };
    scheduleSave();
  }

  /**
   * Gives one turn to another of the transcript's speakers (DECISIONS.md D69). Ignores an unknown turn or speaker, and
   * the speaker it already has. Only that turn gets a new object. Its English stays current, as that depends only on the
   * text (D39). A speaker left without turns stays in the list, so a turn can be given back. The save is debounced.
   */
  function setTurnSpeaker(turnId: string, speakerId: string): void {
    const current = doc.value;
    if (!current) return;
    const index = current.turns.findIndex((t) => t.id === turnId);
    const turn = current.turns[index];
    if (!turn || turn.speakerId === speakerId) return;
    if (!current.speakers.some((s) => s.id === speakerId)) return;

    const turns = current.turns.slice();
    turns[index] = { ...turn, speakerId };
    doc.value = { ...current, turns };
    scheduleSave();
  }

  /**
   * Merges everyone who has this speaker's name into the first of them (DECISIONS.md D72). Does nothing if nobody
   * shares it. The merge can be undone until the next one, or until `forgetMerge`. The save is debounced.
   */
  function mergeSpeakers(speakerId: string): void {
    const merged = doc.value && mergeSameName(doc.value, speakerId);
    if (!merged) return;
    doc.value = merged.doc;
    mergeUndo.value = merged.undo;
    scheduleSave();
  }

  /** Takes the last merge back, keeping what has changed since. The save is debounced. */
  function undoMergeSpeakers(): void {
    const undo = mergeUndo.value;
    mergeUndo.value = null;
    const before = doc.value && undo && undoMerge(doc.value, undo);
    if (!before) return;
    doc.value = before;
    scheduleSave();
  }

  /** The last merge can't be undone any more: the user has left Output. */
  function forgetMerge(): void {
    mergeUndo.value = null;
  }

  /**
   * Replaces one turn's text, cleaned (DECISIONS.md D19). Ignores an unknown turn, and text that is
   * empty or unchanged once cleaned. Only that turn gets a new object. The save is debounced.
   * A translation from before D39 doesn't say what it was made from: it takes the text before this edit, as the
   * English counted as current until now, so this edit makes the turn's English out of date.
   */
  function editTurnText(turnId: string, text: string): void {
    const current = doc.value;
    if (!current) return;
    const index = current.turns.findIndex((t) => t.id === turnId);
    const turn = current.turns[index];
    const nextText = cleanTurnText(text);
    if (!turn || nextText === '' || nextText === turn.text) return;

    const en = current.translations.en;
    const translations =
      en && !en.sourceHashes
        ? { ...current.translations, en: { ...en, sourceHashes: turnSourceHashes(current.turns) } }
        : current.translations;
    const turns = current.turns.slice();
    turns[index] = { ...turn, text: nextText };
    doc.value = { ...current, turns, translations };
    scheduleSave();
  }

  /**
   * Replaces the matches of `find` in the Original (text and words) or the English (Phase 38, DECISIONS.md D59).
   * The replacement goes in as typed, cleaned (D19); an empty one, or no matches, does nothing. A match that no
   * longer points at `find` in the doc is skipped. `'one'` (Replace) changes, in the turn's words, the occurrence
   * with the match's index. `'all'` (Replace all) changes every occurrence in the words of the matches' turns, and
   * in the words of any turn that has more occurrences than its text shows (`hiddenInWords`, e.g. after Edit text),
   * even with no matches at all. Only turns that change get new objects. The English keeps its `sourceHashes`, so a
   * replacement there doesn't make a stale turn current; one in the Original makes those turns' English out of date
   * (D39), as an edit does. The save is debounced. Returns how many of `matches` were replaced (one that already
   * read as the replacement counts), so the caller can tell a skipped one.
   */
  function replaceMatches(
    version: TranscriptVersion,
    matches: readonly TextMatch[],
    replacement: string,
    find: string,
    scope: 'one' | 'all',
  ): number {
    const current = doc.value;
    const text = cleanTurnText(replacement);
    if (!current || text === '') return 0;
    if (matches.length === 0 && (scope === 'one' || version === 'en')) return 0;
    let replaced = 0;

    const byTurn = new Map<string, TextMatch[]>();
    for (const m of matches) byTurn.set(m.textId, [...(byTurn.get(m.textId) ?? []), m]);
    /** Every match of `find` in `source` now, and those of them that were asked for. */
    const check = (turnId: string, source: string) => {
      const now = findMatches([{ textId: turnId, text: source }], find);
      const wanted = byTurn.get(turnId) ?? [];
      const keep = now.filter((n) => wanted.some((w) => w.start === n.start && w.end === n.end));
      return { now, keep };
    };

    const en = current.translations.en;
    if (version === 'en') {
      if (!en) return 0;
      let texts: Record<string, string> | null = null;
      for (const turnId of byTurn.keys()) {
        if (!Object.hasOwn(en.texts, turnId)) continue;
        const source = en.texts[turnId]!;
        const { keep } = check(turnId, source);
        replaced += keep.length;
        const next = keep.length > 0 ? replaceInText(source, keep, text) : source;
        if (next === source) continue;
        texts ??= { ...en.texts };
        texts[turnId] = next;
      }
      if (!texts) return replaced;
      doc.value = { ...current, translations: { ...current.translations, en: { ...en, texts } } };
      scheduleSave();
      return replaced;
    }

    let changed = false;
    const turns = current.turns.map((turn) => {
      let nextText = turn.text;
      let which: 'all' | { index: number; of: number } | null = null;
      if (byTurn.has(turn.id)) {
        const { now, keep } = check(turn.id, turn.text);
        replaced += keep.length;
        if (keep.length > 0) {
          nextText = replaceInText(turn.text, keep, text);
          which =
            scope === 'one' && keep.length === 1
              ? { index: now.indexOf(keep[0]!), of: now.length }
              : 'all';
        }
      }
      // Replace all also takes the name out of words that the text no longer shows.
      if (!which && scope === 'all' && hiddenInWords(turn.text, turn.words, find) > 0) {
        which = 'all';
      }
      const words = which ? replaceInWords(turn.words, find, text, which) : turn.words;
      if (nextText === turn.text && words === turn.words) return turn;
      changed = true;
      return { ...turn, text: nextText, words };
    });
    if (!changed) return replaced;

    // As in editTurnText: a translation from before D39 was made from the text before this change.
    const translations =
      en && !en.sourceHashes
        ? { ...current.translations, en: { ...en, sourceHashes: turnSourceHashes(current.turns) } }
        : current.translations;
    doc.value = { ...current, turns, translations };
    scheduleSave();
    return replaced;
  }

  /**
   * Deletes turns for good, with their English, and the speakers left without any (DECISIONS.md D77). Saved at once, so
   * closing the tab can't bring them back. A merge can't be undone after it: that could bring a deleted speaker back.
   * Resolves `false`, and changes nothing, if none of them is in the transcript or no turn would be left.
   */
  function deleteTurns(turnIds: ReadonlySet<string>): Promise<boolean> {
    const next = doc.value && withoutTurns(doc.value, turnIds);
    if (!next) return Promise.resolve(false);
    doc.value = next;
    mergeUndo.value = null;
    if (projectLink.value) folderUnsaved.value = true;
    return saveNow().then(() => true);
  }

  /**
   * Asks Output to show a turn: in English when `english` and there is a translation (a quote's words are the
   * English text), otherwise the original.
   */
  function showTurn(turnId: string, english: boolean): void {
    const current = doc.value;
    if (!current) return;
    view.value = english && current.translations.en ? 'en' : 'original';
    revealTurnId.value = turnId;
  }

  /** Removes the transcript from the view and deletes the saved copy ("Clear saved data"). */
  function clear(): Promise<void> {
    folder.cancelWait();
    docVersion++;
    setLink(null);
    doc.value = null;
    view.value = 'original';
    revealTurnId.value = null;
    mergeUndo.value = null;
    saveFailed.value = false;
    return clearLastTranscript();
  }

  /** Loads the last transcript, and its project link if any, at app start. Doesn't navigate. */
  async function loadAutosave(): Promise<void> {
    const version = docVersion;
    const saved = await loadLastTranscript();
    const link = saved ? await loadTranscriptLink() : null;
    if (!saved || version !== docVersion || doc.value !== null) return;
    doc.value = saved;
    if (link && link.docId === saved.id) projectLink.value = link;
  }

  // --- The project folder ---------------------------------------------------------------------------

  /** True while **Add to project** writes the first file; the link follows it. */
  let adding = false;

  /**
   * Saves the current transcript into the open project as a new session and links it (**Add to project**). A
   * transcript that is already in the project is linked to its file instead. Throws `FolderError`.
   */
  async function addToProject(): Promise<void> {
    const current = doc.value;
    if (!current) return;
    if (project.session(current.id)) {
      syncLink();
      return;
    }
    const open = project.project;
    adding = true;
    try {
      const { name, stat } = await project.addSessionTranscript(toRaw(current));
      if (doc.value?.id !== current.id) return;
      linkToProject(name, stat, open);
      // Changed while the file was written: save that too.
      if (doc.value !== current) {
        folderUnsaved.value = true;
        void folder.save();
      }
    } finally {
      adding = false;
    }
  }

  /** Opens a project session on Output, linked to its file. The current transcript's changes are saved first. */
  async function openFromProject(sessionId: string): Promise<void> {
    const open = project.project;
    const read = await project.readSessionDoc(sessionId);
    await folder.flush();
    const saving = setDoc(read.doc);
    linkToProject(read.name, read.stat, open);
    await saving;
  }

  /**
   * **Reload** (the folder's version replaces the open one) or **Keep mine** (the open one overwrites the
   * folder's). Errors show in `folderNotice`.
   */
  async function resolveConflict(choice: 'reload' | 'keep'): Promise<void> {
    const link = projectLink.value;
    const current = doc.value;
    if (!link || !current) return;
    if (choice === 'keep') {
      // The browser's copy first; the folder's follows here.
      if (folder.isWaiting()) {
        folder.cancelWait();
        await saveToBrowser();
      }
      const latest = doc.value;
      if (latest?.id === current.id) await folder.overwrite(writeOf(latest, link));
      return;
    }
    try {
      // The file the project shows now: a colleague's version can be a conflict copy, under another name.
      const session = link.projectId === project.project?.id ? project.session(current.id) : null;
      const read = await project.readSessionFile(session?.transcriptFile.name ?? link.fileName);
      if (doc.value?.id !== current.id || read.doc.id !== current.id) return;
      folder.cancelWait();
      docVersion++;
      doc.value = read.doc;
      mergeUndo.value = null;
      if (!read.doc.translations.en) view.value = 'original';
      setLink({ ...link, fileName: read.name, stat: read.stat });
      folder.reset();
      await saveToBrowser();
    } catch (err) {
      folder.fail(err);
    }
  }

  /** **Try again** after a failed save to the folder. */
  function retryFolderSave(): Promise<void> {
    folderSaveError.value = null;
    otherProject.value = false;
    folderUnsaved.value = true;
    return folder.save();
  }

  /** **Reconnect**, from the click: asks for access again, then saves what the folder doesn't have. */
  async function reconnectFolder(): Promise<void> {
    if (!(await project.reconnect())) return;
    folderSaveError.value = null;
    folderUnsaved.value = true;
    syncLink();
    await folder.running();
  }

  /**
   * Matches the transcript with the project once it's ready, after a reload or a rescan (PROJECTS.md §5.2):
   * - linked, and the file is as Describe left it: save any changes the folder doesn't have;
   * - linked, and the file changed: take its stat if it holds the same text, otherwise stop for a choice;
   * - not linked, but the session is in the project: link it by id, and stop for a choice if the two differ;
   * - linked, but its file is gone from the folder (someone deleted it): drop the link, so **Add to project** is
   *   offered again. A file that is there but can't be read keeps the link.
   */
  function syncLink(): void {
    const current = doc.value;
    const open = project.project;
    if (!current || !open || project.status !== 'ready' || adding) return;
    const link = projectLink.value;
    const session = project.session(current.id);

    if (!link) {
      if (!session) return;
      const { name, stat } = session.transcriptFile;
      setLink({
        docId: current.id,
        projectId: open.id,
        projectName: open.name,
        fileName: name,
        stat,
      });
      if (transcriptHash(current) !== session.text.transcriptHash) folderConflict.value = true;
      return;
    }

    if (link.projectId !== open.id) return; // saves say so when there is something to save
    if (link.projectName !== open.name) setLink({ ...link, projectName: open.name });
    otherProject.value = false;
    if (folderSaveError.value?.kind === 'permission') folderSaveError.value = null;
    if (!session) {
      if (!folder.running() && !project.hasSessionFile(link.fileName)) setLink(null);
      return;
    }
    // Describe's own save is running: it moves the stat on itself.
    if (folder.running() || folderConflict.value) return;

    const file = session.transcriptFile;
    const sameText = transcriptHash(current) === session.text.transcriptHash;
    if (file.name === link.fileName && sameStat(file.stat, link.stat)) {
      if (!sameText || folderUnsaved.value) {
        folderUnsaved.value = true;
        void folder.save();
      }
    } else if (sameText) {
      setLink({ ...(projectLink.value ?? link), fileName: file.name, stat: file.stat });
      folderUnsaved.value = false;
    } else {
      folderConflict.value = true;
    }
  }

  watch(
    [() => project.status, () => project.project, () => project.sessions, () => doc.value?.id],
    () => syncLink(),
  );

  return {
    doc,
    view,
    revealTurnId,
    mergeUndo,
    saveFailed,
    hasAutosave,
    autosaveInfo,
    projectLink,
    folderConflict,
    folderSaveError,
    folderUnsaved,
    folderNotice,
    unsavedInProject,
    staleTurnIds,
    setDoc,
    setTranslation,
    renameSpeaker,
    setTurnSpeaker,
    mergeSpeakers,
    undoMergeSpeakers,
    forgetMerge,
    editTurnText,
    replaceMatches,
    deleteTurns,
    showTurn,
    clear,
    loadAutosave,
    linkToProject,
    isOpenHere,
    saveToFolder,
    flush: folder.flush,
    addToProject,
    openFromProject,
    resolveConflict,
    retryFolderSave,
    reconnectFolder,
    syncLink,
  };
});
