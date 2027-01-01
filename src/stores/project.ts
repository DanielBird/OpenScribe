import { defineStore } from 'pinia';
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue';
import { briefHash, type ProjectFile } from '../domain/project';
import { PROJECT_FILE } from '../domain/sessionFiles';
import { clearCorpusCache } from '../storage/corpusCache';
import {
  FOLDER_MESSAGES,
  FolderError,
  folderPermission,
  forgetFolderHandle,
  forgetRecentFolders,
  isFolderAccessSupported,
  loadFolderHandle,
  openFolder,
  pickFolder,
  requestFolderPermission,
  saveFolderHandle,
  type FileStat,
  type ProjectFolder,
} from '../storage/folder';
import {
  createProject,
  listRootOnce,
  readProject,
  sameStat,
  type ListRoot,
} from '../storage/projectFiles';
import { createBriefRepository } from './project/brief';
import { createChatRepository } from './project/chats';
import { createGlossaryRepository } from './project/glossary';
import { isPermissionError, messageOf, PROJECT_MESSAGES } from './project/messages';
import {
  hasProject,
  type OpenProject,
  type ProjectAccess,
  type ProjectConnection,
} from './project/openProject';
import { createRecentProjects } from './project/recent';
import { createSessionRepository } from './project/sessions';

export { PROJECT_MESSAGES } from './project/messages';
export { MAX_RECENT_PROJECTS } from './project/recent';
export type * from './project/types';

export type ProjectStatus = 'unsupported' | 'none' | 'reconnect' | 'loading' | 'ready' | 'error';

/** Focus and `visibilitychange` often come together: one rescan, this long after the last. */
export const REFRESH_DELAY_MS = 300;
/** A window that stays in front never gets focus again: it rescans this often while it is visible (D43). */
export const RESCAN_INTERVAL_MS = 120_000;

export interface OpenOptions {
  /** `false`: don't wait for the sessions to be read, only until the project is the open one. */
  wait?: boolean;
}

/** The project file is gone, and with it, usually, the whole folder: it was moved, renamed or deleted. */
const isProjectGone = (err: unknown) =>
  err instanceof FolderError && err.kind === 'not_found' && err.path === PROJECT_FILE;

function projectFileMessage(err: unknown): string {
  if (err instanceof FolderError && err.path === PROJECT_FILE) {
    if (err.kind === 'not_found') return PROJECT_MESSAGES.projectFileMissing;
    if (err.kind === 'invalid') return PROJECT_MESSAGES.projectFileInvalid;
  }
  return messageOf(err);
}

/**
 * For a folder just picked, before it's adopted. Access to it was never granted, so a permission error means the
 * browser refused it (a declined prompt, or a policy that blocks folder access): there is nothing to reconnect.
 */
function pickedFolderMessage(err: unknown): string {
  return isPermissionError(err) ? PROJECT_MESSAGES.accessRefused : projectFileMessage(err);
}

// The project folder in Project mode (PROJECTS.md §5.2, §5.4): connecting, loading, and the rescans (on focus, and every
// two minutes while the window is visible). What it holds is split over ./project/: the sessions and their files, the
// chats, the brief, the glossary and the recent list, which this store puts together and hands on. It is the only store that holds the
// folder, as one value with the project read from it (openProject.ts).
export const useProjectStore = defineStore('project', () => {
  const status = ref<ProjectStatus>(isFolderAccessSupported() ? 'none' : 'unsupported');
  /**
   * The folder and the project file read from it, as one value (openProject.ts). Private: it is returned only because
   * Pinia wants every ref, and for specs. Changed only by `setConnection`.
   */
  const connection = shallowRef<ProjectConnection | null>(null);
  const project = computed(() => connection.value?.read?.file ?? null);
  /** The project file's stat when it was last read or written, for the change check. */
  const projectStat = computed(() => connection.value?.read?.stat ?? null);
  /** The project's name: the remembered one before access is granted, then the project file's. */
  const projectName = computed(
    () => project.value?.name ?? connection.value?.rememberedName ?? null,
  );
  const progress = ref({ done: 0, total: 0 });
  /** Why the project couldn't be loaded (status `error`). */
  const error = ref<string | null>(null);
  /** A message about the last Open or New, e.g. a folder that isn't a project. */
  const notice = ref<string | null>(null);
  /** The hash of the current brief; a summary made with another brief is out of date. */
  const currentBriefHash = computed(() => (project.value ? briefHash(project.value.brief) : ''));

  /** Bumped by every load, and when the folder is forgotten: an older load or rescan sees it and stops. */
  let seq = 0;
  /** Bumped by every write, so a rescan that started before it doesn't publish an older view. */
  let writes = 0;
  let initStarted = false;
  let refreshing = false;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * The folders are compared, not the project ids: a copied project folder has the same id, and the same folder opened
   * again has been read anew.
   */
  function isCurrent(p: ProjectConnection): boolean {
    return connection.value?.folder === p.folder;
  }

  const access: ProjectAccess = {
    ready(asked = null) {
      if (hasProject(asked) && !isCurrent(asked)) return asked;
      const p = connection.value;
      if (status.value !== 'ready' || !hasProject(p)) {
        throw new FolderError('permission', FOLDER_MESSAGES.permission);
      }
      return p;
    },
    isCurrent,
    fail(err, p) {
      if (isCurrent(p) && isPermissionError(err) && status.value === 'ready') {
        status.value = 'reconnect';
      }
      throw err;
    },
    scheduleRefresh,
    noteWrite: () => void writes++,
    writeCount: () => writes,
  };
  const recent = createRecentProjects(() => project.value?.id);
  const sessionFiles = createSessionRepository(access, () => currentBriefHash.value);
  const chatFiles = createChatRepository(access);
  const glossary = createGlossaryRepository(access);
  const brief = createBriefRepository(access, {
    connection: () => connection.value,
    isLoading: () => status.value === 'loading',
    setProject,
    reload: () => load(true),
    lostAccess: () => {
      status.value = 'reconnect';
    },
  });

  /**
   * Replaces the open project. In the same step the sessions of another project go, or, when only the brief changed,
   * every summary made with the old one becomes out of date.
   */
  function setConnection(next: ProjectConnection | null): void {
    const idBefore = project.value?.id;
    const hashBefore = currentBriefHash.value;
    connection.value = next;
    if (project.value?.id !== idBefore) clearFiles();
    else if (currentBriefHash.value !== hashBefore && sessionFiles.sessions.value.length > 0)
      sessionFiles.rebuild();
  }

  /** Forgets what was read from the folder. */
  function clearFiles(): void {
    sessionFiles.clear();
    chatFiles.clear();
    brief.clear();
    glossary.clear();
  }

  /** The project file of `from`, as just read or written. */
  function setProject(from: ProjectConnection, file: ProjectFile, stat: FileStat): void {
    const next: OpenProject = { ...from, read: { file, stat } };
    setConnection(next);
    recent.remember(next);
  }

  // --- Loading -------------------------------------------------------------------------------------

  /**
   * Reads the project file, then the glossary and every session's files, with progress, side by side, then the chats.
   * The project can be `ready` before its glossary is. `fileRead`: the project file was read just now (`adopt`), so it
   * isn't read again.
   */
  async function load(fileRead = false): Promise<void> {
    const from = connection.value;
    if (!from) return;
    const f = from.folder;
    const run = ++seq;
    const stale = () => run !== seq;
    status.value = 'loading';
    error.value = null;
    progress.value = { done: 0, total: 0 };
    try {
      let id = from.read?.file.id;
      if (!fileRead || id === undefined) {
        const opened = await readProject(f);
        if (stale()) return;
        id = opened.project.id;
        setProject(from, opened.project, opened.stat);
      }
      // Side by side, as either can be slow: the sessions can take a minute the first time, and the listing for the
      // glossary's copies about 11 s (Rule 7). The glossary starts first, since a transcription needs nothing else.
      const listRoot = listRootOnce(f);
      const glossaryRead = scanGlossary(stale, listRoot);
      // Awaited below. It can fail before that, and would count as an error that nobody handles.
      glossaryRead.catch(() => undefined);
      const scan = await sessionFiles.scan(f, id, stale, (done, total) => {
        progress.value = { done, total };
      });
      if (!scan) return;
      sessionFiles.publish(scan);
      status.value = 'ready';
      await sessionFiles.pruneCache(id, scan);
      await recent.dropOldText();
      // The sessions show first; the rest follows. Other failures wait for the next rescan.
      try {
        await glossaryRead;
        if (stale()) return;
        await brief.scanCopies(f, stale, listRoot);
        if (stale()) return;
        await chatFiles.scan(f, stale);
      } catch (err) {
        if (!stale() && isPermissionError(err)) status.value = 'reconnect';
      }
    } catch (err) {
      if (stale()) return;
      if (isPermissionError(err)) {
        status.value = 'reconnect';
      } else {
        error.value = projectFileMessage(err);
        status.value = 'error';
      }
    }
  }

  /**
   * Rescans in the background: the project file's stat, the listing, and only new or changed files. It never
   * blocks the UI, and is skipped while another runs (a listing can take ~11 s while OneDrive catches up, Rule 7).
   */
  async function refresh(): Promise<void> {
    const p = connection.value;
    if (status.value !== 'ready' || refreshing || !hasProject(p)) return;
    const f = p.folder;
    const { id } = p.read.file;
    const run = seq;
    const writesAtStart = writes;
    const stale = () => run !== seq;
    refreshing = true;
    try {
      const stat = await f.stat(PROJECT_FILE);
      if (stale()) return;
      if (stat && projectStat.value && !sameStat(stat, projectStat.value)) {
        try {
          const reread = await readProject(f);
          if (stale()) return;
          if (reread.project.id === id) setProject(p, reread.project, reread.stat);
        } catch (err) {
          if (isPermissionError(err)) throw err;
          // Keep the brief that's shown; the next load reports the problem.
        }
      }
      const listRoot = listRootOnce(f);
      await scanGlossary(stale, listRoot);
      if (stale()) return;

      const scan = await sessionFiles.scan(f, id, stale);
      if (!scan) return;
      // Describe wrote a file meanwhile: this listing may predate it. Look again shortly.
      if (writes !== writesAtStart) {
        scheduleRefresh();
        return;
      }
      if (!sessionFiles.isUnchanged(scan)) {
        sessionFiles.publish(scan);
        await sessionFiles.pruneCache(id, scan);
      }
      await brief.scanCopies(f, stale, listRoot);
      if (stale()) return;
      // Colleagues' chats arrive through OneDrive too.
      await chatFiles.scan(f, stale);
    } catch (err) {
      if (stale()) return;
      if (isPermissionError(err)) status.value = 'reconnect';
      else if (isProjectGone(err)) {
        // What was read is kept, with its cache, for **Try again**.
        error.value = projectFileMessage(err);
        status.value = 'error';
      }
      // Anything else: keep what's shown, and try again on the next focus.
    } finally {
      refreshing = false;
    }
  }

  /** Reads the open project's glossary (D97). Only a lost permission is passed on. */
  async function scanGlossary(stale: () => boolean, listRoot?: ListRoot): Promise<void> {
    const p = connection.value;
    if (hasProject(p)) await glossary.scan(p, stale, listRoot ?? listRootOnce(p.folder));
  }

  /** **Try again**, when the glossary's file couldn't be read. */
  async function retryGlossary(): Promise<void> {
    const run = seq;
    try {
      await scanGlossary(() => run !== seq);
    } catch {
      if (run === seq && status.value === 'ready') status.value = 'reconnect';
    }
  }

  function scheduleRefresh(): void {
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void refresh();
    }, REFRESH_DELAY_MS);
  }

  // Colleagues' new sessions arrive through OneDrive: rescan when the window comes back, and every two minutes while
  // it's visible. A rescan that finds nothing new changes nothing (refresh()).
  const whenVisible = () => {
    if (document.visibilityState === 'visible') scheduleRefresh();
  };
  const onFocus = () => scheduleRefresh();
  window.addEventListener('focus', onFocus);
  document.addEventListener('visibilitychange', whenVisible);
  // The interval runs only while a project is open, so nothing ticks without one.
  let rescanTimer: ReturnType<typeof setInterval> | null = null;
  function stopRescans(): void {
    if (rescanTimer !== null) clearInterval(rescanTimer);
    rescanTimer = null;
  }
  watch(
    status,
    (now) => {
      if (now !== 'ready') stopRescans();
      else if (rescanTimer === null) rescanTimer = setInterval(whenVisible, RESCAN_INTERVAL_MS);
    },
    { flush: 'sync' },
  );
  onScopeDispose(() => {
    window.removeEventListener('focus', onFocus);
    document.removeEventListener('visibilitychange', whenVisible);
    stopRescans();
    if (refreshTimer !== null) clearTimeout(refreshTimer);
  });

  // --- Connecting ----------------------------------------------------------------------------------

  /** At app start: the remembered folder, and whether access must be asked for again. Reads no file until it has. */
  async function init(): Promise<void> {
    if (initStarted) return;
    initStarted = true;
    if (!isFolderAccessSupported()) {
      status.value = 'unsupported';
      return;
    }
    const run = seq;
    const [stored] = await Promise.all([loadFolderHandle(), recent.load()]);
    if (run !== seq) return; // the user opened a project meanwhile
    if (!stored) {
      status.value = 'none';
      return;
    }
    setConnection({
      handle: stored.handle,
      folder: openFolder(stored.handle),
      rememberedName: stored.projectName,
      read: null,
    });
    const permission = await folderPermission(stored.handle);
    if (run !== seq) return;
    // On file:// access ends with every browser session (F5); `denied` was never seen and is treated alike.
    if (permission === 'granted') await load();
    else status.value = 'reconnect';
  }

  /**
   * Makes the picked folder's project the open one, remembers it, and loads it. The folder, its project and `loading`
   * change in one step, which also makes older work stale: nothing sees one project with the other's folder.
   * Resolves when it is loaded, or at once without `wait`.
   */
  async function adopt(
    handle: FileSystemDirectoryHandle,
    folder: ProjectFolder,
    { project: file, stat }: { project: ProjectFile; stat: FileStat },
    { wait = true }: OpenOptions,
  ): Promise<void> {
    const opened: OpenProject = {
      handle,
      folder,
      rememberedName: file.name,
      read: { file, stat },
    };
    setConnection(opened);
    const loading = load(true);
    recent.remember(opened, true);
    const done = Promise.all([loading, saveFolderHandle(handle, file.name)]);
    if (wait) await done;
  }

  /** Asks for a folder. `null` if the picker was dismissed or failed (then `notice` says why). */
  async function pick(): Promise<FileSystemDirectoryHandle | null> {
    try {
      return await pickFolder();
    } catch (err) {
      if (!(err instanceof FolderError && err.kind === 'cancelled')) {
        notice.value = pickedFolderMessage(err);
      }
      return null;
    }
  }

  /**
   * **Open project…**, from a click. A folder without a project file is refused with a notice, and the current
   * project, if any, stays. Resolves whether a project was opened.
   */
  async function openProject(options: OpenOptions = {}): Promise<boolean> {
    notice.value = null;
    const picked = await pick();
    if (!picked) return false;
    const f = openFolder(picked);
    let opened: Awaited<ReturnType<typeof readProject>>;
    try {
      opened = await readProject(f);
    } catch (err) {
      notice.value =
        err instanceof FolderError && err.kind === 'not_found'
          ? PROJECT_MESSAGES.notAProject
          : pickedFolderMessage(err);
      return false;
    }
    await adopt(picked, f, opened, options);
    return true;
  }

  /**
   * **New project…**, from a click. A folder that's already a project simply opens. Resolves `{ created }`, or
   * `null` if nothing was opened.
   */
  async function newProject(options: OpenOptions = {}): Promise<{ created: boolean } | null> {
    notice.value = null;
    const picked = await pick();
    if (!picked) return null;
    const f = openFolder(picked);
    try {
      let created = false;
      let opened: Awaited<ReturnType<typeof readProject>>;
      if ((await f.stat(PROJECT_FILE)) === null) {
        try {
          opened = await createProject(f, f.name);
          created = true;
        } catch (err) {
          // Someone made one meanwhile: open it.
          if (!(err instanceof FolderError && err.kind === 'changed')) throw err;
          opened = await readProject(f);
        }
      } else {
        opened = await readProject(f);
      }
      await adopt(picked, f, opened, options);
      return { created };
    } catch (err) {
      notice.value = pickedFolderMessage(err);
      return null;
    }
  }

  /** **Reconnect**, from a click: asks the browser for access again, then loads. Resolves whether it's ready. */
  async function reconnect(): Promise<boolean> {
    const h = connection.value?.handle;
    if (!h) return false;
    notice.value = null;
    // Before any other await: the browser only shows its prompt during the click.
    if (await requestFolderPermission(h)) await load();
    return status.value === 'ready';
  }

  /**
   * Opens a project from the recent list, from a click (D49). If access is refused or the folder can't be read, `notice`
   * says why and the open project stays; a folder that's gone also leaves the list, unless its project is the open one.
   * Resolves whether it's ready, or, without `wait`, whether it was opened.
   */
  async function openRecent(id: string, options: OpenOptions = {}): Promise<boolean> {
    notice.value = null;
    const entry = recent.find(id);
    if (!entry) return false;
    // Before any other await: the browser only shows its prompt during the click.
    if (!(await requestFolderPermission(entry.handle))) {
      notice.value = PROJECT_MESSAGES.accessRefused;
      return false;
    }
    const f = openFolder(entry.handle);
    let opened: Awaited<ReturnType<typeof readProject>>;
    try {
      opened = await readProject(f);
    } catch (err) {
      if (err instanceof FolderError && err.kind === 'not_found') {
        // The open project stays in the list, as it can still be chosen: a later click tries its folder again.
        if (project.value?.id !== id) recent.remove(id);
        notice.value = PROJECT_MESSAGES.projectGone(entry.projectName);
      } else {
        notice.value = pickedFolderMessage(err);
      }
      return false;
    }
    await adopt(entry.handle, f, opened, options);
    return options.wait === false || status.value === 'ready';
  }

  /** **Try again** after an error. */
  function retry(): Promise<void> {
    notice.value = null;
    return load();
  }

  // --- Clear saved data ----------------------------------------------------------------------------

  /** Forgets the folder, and empties the text cache. The folder's files are never touched. */
  async function forget(): Promise<void> {
    seq++;
    if (refreshTimer !== null) clearTimeout(refreshTimer);
    refreshTimer = null;
    setConnection(null);
    clearFiles();
    glossary.forget();
    error.value = null;
    notice.value = null;
    progress.value = { done: 0, total: 0 };
    status.value = isFolderAccessSupported() ? 'none' : 'unsupported';
    recent.clear();
    await Promise.all([forgetFolderHandle(), forgetRecentFolders(), clearCorpusCache()]);
  }

  return {
    status,
    connection,
    projectName,
    project,
    projectStat,
    progress,
    error,
    notice,
    init,
    load: () => load(),
    refresh,
    scheduleRefresh,
    openProject,
    newProject,
    openRecent,
    reconnect,
    retry,
    recentProjects: recent.recentProjects,
    sessions: sessionFiles.sessions,
    corpus: sessionFiles.corpus,
    problems: sessionFiles.problems,
    themeVocabulary: sessionFiles.themeVocabulary,
    session: sessionFiles.session,
    hasSessionFile: sessionFiles.hasSessionFile,
    themesExcept: sessionFiles.themesExcept,
    addSessionTranscript: sessionFiles.addSessionTranscript,
    saveSessionTranscript: sessionFiles.saveSessionTranscript,
    readSessionFile: sessionFiles.readSessionFile,
    readSessionDoc: sessionFiles.readSessionDoc,
    checkSummaryTarget: sessionFiles.checkSummaryTarget,
    saveSessionSummary: sessionFiles.saveSessionSummary,
    saveEditedSummary: sessionFiles.saveEditedSummary,
    readSessionSummary: sessionFiles.readSessionSummary,
    chats: chatFiles.chats,
    chatProblems: chatFiles.chatProblems,
    chatsLoaded: chatFiles.chatsLoaded,
    /** The open project, for a save that may have to wait: `saveChat` then writes where it was asked for. */
    here: () => connection.value,
    saveChat: chatFiles.saveChat,
    briefCopies: brief.briefCopies,
    briefProblems: brief.briefProblems,
    saveBrief: brief.saveBrief,
    settleBriefCopy: brief.settleBriefCopy,
    reloadProject: brief.reloadProject,
    glossaryEntries: glossary.entries,
    glossaryStatus: glossary.glossaryStatus,
    glossaryError: glossary.glossaryError,
    glossaryProblems: glossary.glossaryProblems,
    glossaryUnsaved: glossary.glossaryUnsaved,
    glossaryNotice: glossary.glossaryNotice,
    unsavedGlossaries: glossary.unsavedGlossaries,
    retryUnsavedGlossary: glossary.retryUnsavedGlossary,
    discardUnsavedGlossary: glossary.discardUnsavedGlossary,
    changeGlossary: glossary.changeGlossary,
    saveGlossary: glossary.saveGlossary,
    retryGlossary,
    forget,
  };
});
