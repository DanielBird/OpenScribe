// The sessions of the open project: their transcript and summary files in `sessions/`, what has been read of them
// (cached per computer), and every read and write the pipeline, Output and the summary editor make. Sessions and the
// corpus are shallowRefs, replaced and never mutated (AGENTS.md rule 8).
import { computed, shallowRef } from 'vue';
import { toSessionText, type SessionText } from '../../domain/corpus/sessionText';
import { classifySessionFile, sessionFileName, SESSIONS_DIR } from '../../domain/sessionFiles';
import type { SessionSummaryFile } from '../../domain/summary';
import type { TranscriptDoc } from '../../domain/transcript';
import { themeVocabulary as vocabularyOf, type ThemeCount } from '../../features/summary/themes';
import { getCachedSession, pruneCorpusCache, putCachedSession } from '../../storage/corpusCache';
import {
  FOLDER_MESSAGES,
  FolderError,
  type FileStat,
  type ProjectFolder,
} from '../../storage/folder';
import {
  listSessionFiles,
  readSummaryFile,
  readTranscriptFile,
  sameStat,
  writeSummaryFile,
  writeTranscriptFile,
  type SessionFileInfo,
} from '../../storage/projectFiles';
import { groupSessions, push, type KnownFile, type KnownSummary } from './grouping';
import { isPermissionError, messageOf, PROJECT_MESSAGES, sameProblems } from './messages';
import type { OpenProject, ProjectAccess } from './openProject';
import type { FileProblem, ProjectSession, SessionDocFile } from './types';

/** Every session file as one scan found it: what was read, and what couldn't be. */
export interface SessionScan {
  files: SessionFileInfo[];
  next: Map<string, KnownFile>;
  nextSummaries: Map<string, KnownSummary>;
  failed: FileProblem[];
}

/** Puts `info` into a listing in place of a file with the same name. */
function withFile(listing: readonly SessionFileInfo[], info: SessionFileInfo): SessionFileInfo[] {
  return [...listing.filter((f) => f.name !== info.name), info];
}

function fileInfo(name: string, stat: FileStat): SessionFileInfo {
  const parsed = classifySessionFile(name);
  if (!parsed) throw new FolderError('invalid', FOLDER_MESSAGES.badPath, name);
  return { name, ...parsed, stat };
}

/** `briefHash`: the hash of the current brief; a summary made with another brief is out of date. */
export function createSessionRepository(access: ProjectAccess, briefHash: () => string) {
  const sessions = shallowRef<ProjectSession[]>([]);
  const corpus = shallowRef<SessionText[]>([]);
  const problems = shallowRef<FileProblem[]>([]);
  const sessionMap = computed(() => new Map(sessions.value.map((s) => [s.sessionId, s])));
  /** Every theme name in the project's summaries, with how often it is used (A3). */
  const themeVocabulary = computed(() => vocabularyOf(summariesOf(sessions.value)));

  /** The transcript and summary files in the last listing, updated by Describe's own writes. */
  let listing: SessionFileInfo[] = [];
  /** Transcript files read so far, by file name. */
  let known = new Map<string, KnownFile>();
  /** Summary files read so far, by file name. */
  let knownSummaries = new Map<string, KnownSummary>();

  function summariesOf(list: readonly ProjectSession[]) {
    return list.flatMap((s) => (s.summary ? [s.summary.summary] : []));
  }

  function rebuild(): void {
    const grouped = groupSessions(listing, known, knownSummaries, briefHash());
    sessions.value = grouped;
    // The corpus keeps its identity when no text changed (a new summary, a brief edit), so search isn't redone.
    const texts = grouped.map((s) => s.text);
    const before = corpus.value;
    if (texts.length !== before.length || texts.some((t, i) => t !== before[i])) {
      corpus.value = texts;
    }
  }

  /** Forgets every session. */
  function clear(): void {
    listing = [];
    known = new Map();
    knownSummaries = new Map();
    sessions.value = [];
    corpus.value = [];
    problems.value = [];
  }

  // --- Scanning -------------------------------------------------------------------------------------

  /**
   * A transcript's text: what was read already, the cache, or the file itself. `permission` is passed on. A read that
   * went stale caches nothing: **Clear saved data** may have emptied the cache meanwhile.
   */
  async function readSession(
    f: ProjectFolder,
    projectId: string,
    info: SessionFileInfo,
    stale: () => boolean,
  ): Promise<KnownFile | FileProblem> {
    const prior = known.get(info.name);
    if (prior && sameStat(prior.stat, info.stat)) return prior;
    const cached = await getCachedSession(projectId, info.name, info.stat);
    if (cached) return { stat: info.stat, ...cached };
    try {
      const { file, stat } = await readTranscriptFile(f, info.name);
      const read: KnownFile = { stat, savedAt: file.savedAt, text: toSessionText(file.doc) };
      if (!stale()) {
        await putCachedSession(projectId, info.name, stat, {
          savedAt: read.savedAt,
          text: read.text,
        });
      }
      return read;
    } catch (err) {
      if (isPermissionError(err)) throw err;
      return { file: info.name, message: messageOf(err) };
    }
  }

  /** A summary: what was read already, or the file itself. `permission` is passed on. */
  async function readSummary(
    f: ProjectFolder,
    info: SessionFileInfo,
  ): Promise<KnownSummary | FileProblem> {
    const prior = knownSummaries.get(info.name);
    if (prior && sameStat(prior.stat, info.stat)) return prior;
    try {
      return await readSummaryFile(f, info.name);
    } catch (err) {
      if (isPermissionError(err)) throw err;
      return { file: info.name, message: messageOf(err) };
    }
  }

  /**
   * Reads every file in `files` that isn't known yet (or changed), one at a time (reference doc Rule 6). Each
   * session's summaries are read right after its transcript, so `onSession` counts sessions. Resolves `null` if
   * the run went stale.
   */
  async function readAll(
    f: ProjectFolder,
    projectId: string,
    files: readonly SessionFileInfo[],
    stale: () => boolean,
    onSession?: () => void,
  ): Promise<{
    next: Map<string, KnownFile>;
    nextSummaries: Map<string, KnownSummary>;
    failed: FileProblem[];
  } | null> {
    const next = new Map<string, KnownFile>();
    const nextSummaries = new Map<string, KnownSummary>();
    const failed: FileProblem[] = [];
    const summariesByBase = new Map<string, SessionFileInfo[]>();
    for (const info of files) if (info.kind === 'summary') push(summariesByBase, info.base, info);

    const takeSummaries = async (list: readonly SessionFileInfo[]) => {
      for (const info of list) {
        const result = await readSummary(f, info);
        if (stale()) return false;
        if ('stat' in result) nextSummaries.set(info.name, result);
        else failed.push(result);
      }
      return true;
    };

    for (const info of files) {
      if (info.kind !== 'transcript') continue;
      const result = await readSession(f, projectId, info, stale);
      if (stale()) return null;
      if ('text' in result) next.set(info.name, result);
      else failed.push(result);
      const own = summariesByBase.get(info.base);
      summariesByBase.delete(info.base);
      if (own && !(await takeSummaries(own))) return null;
      onSession?.();
    }
    // Summaries whose base has no transcript: usually orphans, but read them, as the id inside decides.
    for (const list of summariesByBase.values()) {
      if (!(await takeSummaries(list))) return null;
    }
    return { next, nextSummaries, failed };
  }

  /**
   * Lists the session files and reads the new and changed ones. Nothing shows until `publish`. `onProgress` counts
   * transcripts. Resolves `null` if the run went stale.
   */
  async function scan(
    f: ProjectFolder,
    projectId: string,
    stale: () => boolean,
    onProgress?: (done: number, total: number) => void,
  ): Promise<SessionScan | null> {
    const files = await listSessionFiles(f);
    if (stale()) return null;
    const total = files.filter((x) => x.kind === 'transcript').length;
    let done = 0;
    onProgress?.(done, total);
    const read = await readAll(f, projectId, files, stale, () => onProgress?.(++done, total));
    return read && !stale() ? { files, ...read } : null;
  }

  /** Whether the scan found nothing that isn't shown already. */
  function isUnchanged({ next, nextSummaries, failed }: SessionScan): boolean {
    return (
      next.size === known.size &&
      [...next].every(([name, file]) => known.get(name) === file) &&
      nextSummaries.size === knownSummaries.size &&
      [...nextSummaries].every(([name, file]) => knownSummaries.get(name) === file) &&
      sameProblems(failed, problems.value)
    );
  }

  function publish(scanned: SessionScan): void {
    listing = scanned.files;
    known = scanned.next;
    knownSummaries = scanned.nextSummaries;
    problems.value = scanned.failed;
    rebuild();
  }

  /** Drops the cached text of files that the scan no longer found. */
  function pruneCache(projectId: string, { next }: SessionScan): Promise<void> {
    return pruneCorpusCache(projectId, [...next.keys()]);
  }

  // --- Reading and writing one session ----------------------------------------------------------------

  /** What Describe now knows about a summary file it wrote or read. */
  function recordSummary(p: OpenProject, name: string, known: KnownSummary): void {
    if (!access.isCurrent(p)) {
      access.scheduleRefresh(); // the same project may have been opened again meanwhile
      return;
    }
    access.noteWrite();
    listing = withFile(listing, fileInfo(name, known.stat));
    knownSummaries = new Map(knownSummaries).set(name, known);
    rebuild();
  }

  /** What Describe now knows about a transcript file it wrote or read, without reading it again. */
  function recordTranscript(
    p: OpenProject,
    name: string,
    stat: FileStat,
    savedAt: string,
    doc: TranscriptDoc,
  ): void {
    if (!access.isCurrent(p)) {
      access.scheduleRefresh(); // the same project may have been opened again meanwhile
      return;
    }
    access.noteWrite();
    const text = toSessionText(doc);
    listing = withFile(listing, fileInfo(name, stat));
    known = new Map(known).set(name, { stat, savedAt, text });
    void putCachedSession(p.read.file.id, name, stat, { savedAt, text });
    rebuild();
  }

  /** Writes a new session's transcript file (**Add to project**). `changed` if the file exists already. */
  async function addSessionTranscript(
    doc: TranscriptDoc,
  ): Promise<{ name: string; stat: FileStat }> {
    const p = access.ready();
    try {
      const { name, stat, savedAt } = await writeTranscriptFile(p.folder, doc, { expected: 'new' });
      recordTranscript(p, name, stat, savedAt, doc);
      return { name, stat };
    } catch (err) {
      access.fail(err, p);
    }
  }

  /**
   * Saves a session's transcript into its file. Refuses (`changed`) if the file isn't as `expected`; `'overwrite'` is
   * for **Keep mine**. Resolves the new stat.
   */
  async function saveSessionTranscript(
    doc: TranscriptDoc,
    name: string,
    expected: FileStat | 'overwrite',
  ): Promise<FileStat> {
    const p = access.ready();
    try {
      const written = await writeTranscriptFile(p.folder, doc, { name, expected });
      recordTranscript(p, name, written.stat, written.savedAt, doc);
      return written.stat;
    } catch (err) {
      access.fail(err, p);
    }
  }

  /** Reads a transcript file in full (word timings included), and notes what it holds. */
  async function readSessionFile(name: string): Promise<SessionDocFile> {
    const p = access.ready();
    try {
      const { file, stat } = await readTranscriptFile(p.folder, name);
      const prior = known.get(name);
      if (!prior || !sameStat(prior.stat, stat)) {
        recordTranscript(p, name, stat, file.savedAt, file.doc);
      }
      return { doc: file.doc, name, stat };
    } catch (err) {
      access.fail(err, p);
    }
  }

  /** Reads a session's transcript from the file that represents it. */
  function readSessionDoc(sessionId: string): Promise<SessionDocFile> {
    const session = sessionMap.value.get(sessionId);
    if (!session) {
      return Promise.reject(new FolderError('not_found', FOLDER_MESSAGES.notFound));
    }
    return readSessionFile(session.transcriptFile.name);
  }

  /**
   * The file a session's new summary goes into, and what that file is now. Refuses (`changed`) if it holds something
   * that hasn't been read here: it may be a colleague's edits. What has been read can be replaced (D60, D79).
   */
  async function summaryTarget(
    p: OpenProject,
    sessionId: string,
  ): Promise<{ name: string; expected: FileStat | 'new' }> {
    const base = sessionMap.value.get(sessionId)?.transcriptFile.base;
    if (base === undefined) throw new FolderError('not_found', FOLDER_MESSAGES.notFound);
    const name = sessionFileName(base, 'summary');
    const read = knownSummaries.get(name);
    const current = await p.folder.stat(`${SESSIONS_DIR}/${name}`);
    if (current === null) return { name, expected: 'new' };
    if (read && sameStat(read.stat, current)) return { name, expected: current };
    access.scheduleRefresh();
    throw new FolderError('changed', PROJECT_MESSAGES.summaryUnread, name);
  }

  /** Whether `saveSessionSummary` would refuse, asked before a summary is paid for. */
  async function checkSummaryTarget(sessionId: string): Promise<void> {
    const p = access.ready();
    try {
      await summaryTarget(p, sessionId);
    } catch (err) {
      access.fail(err, p);
    }
  }

  /**
   * Writes a session's new summary file, next to its transcript (`<base>.summary.json`). Refuses as `summaryTarget`
   * does.
   */
  async function saveSessionSummary(sessionId: string, file: SessionSummaryFile): Promise<void> {
    const p = access.ready();
    try {
      const { name, expected } = await summaryTarget(p, sessionId);
      const { stat } = await writeSummaryFile(p.folder, file, name, expected);
      recordSummary(p, name, { stat, file });
    } catch (err) {
      access.fail(err, p);
    }
  }

  /**
   * Saves a summary edited by hand (Phase 39) into the file the session's summary was read from. Refuses (`changed`) if
   * the file isn't as `expected`; `'overwrite'` is for **Keep mine**. Resolves the new stat.
   */
  async function saveEditedSummary(
    sessionId: string,
    file: SessionSummaryFile,
    expected: FileStat | 'overwrite',
  ): Promise<FileStat> {
    const p = access.ready();
    const name = sessionMap.value.get(sessionId)?.summaryFile?.name;
    if (!name) throw new FolderError('not_found', FOLDER_MESSAGES.notFound);
    try {
      const { stat } = await writeSummaryFile(p.folder, file, name, expected);
      recordSummary(p, name, { stat, file });
      return stat;
    } catch (err) {
      access.fail(err, p);
    }
  }

  /** Reads a session's summary file again (**Reload**), and notes what it holds. */
  async function readSessionSummary(
    sessionId: string,
  ): Promise<{ file: SessionSummaryFile; stat: FileStat }> {
    const p = access.ready();
    const name = sessionMap.value.get(sessionId)?.summaryFile?.name;
    if (!name) throw new FolderError('not_found', FOLDER_MESSAGES.notFound);
    try {
      const read = await readSummaryFile(p.folder, name);
      const prior = knownSummaries.get(name);
      if (!prior || !sameStat(prior.stat, read.stat)) {
        recordSummary(p, name, read);
        return read;
      }
      return prior;
    } catch (err) {
      access.fail(err, p);
    }
  }

  function session(sessionId: string): ProjectSession | undefined {
    return sessionMap.value.get(sessionId);
  }

  /** Whether the last listing (with Describe's own writes since) has this file, readable or not. */
  function hasSessionFile(name: string): boolean {
    return listing.some((f) => f.name === name);
  }

  /** The theme vocabulary without one session's own summary, so a **Regenerate** isn't steered by itself. */
  function themesExcept(sessionId: string): ThemeCount[] {
    return vocabularyOf(summariesOf(sessions.value.filter((s) => s.sessionId !== sessionId)));
  }

  return {
    sessions,
    corpus,
    problems,
    themeVocabulary,
    rebuild,
    clear,
    scan,
    isUnchanged,
    publish,
    pruneCache,
    addSessionTranscript,
    saveSessionTranscript,
    readSessionFile,
    readSessionDoc,
    checkSummaryTarget,
    saveSessionSummary,
    saveEditedSummary,
    readSessionSummary,
    session,
    hasSessionFile,
    themesExcept,
  };
}
