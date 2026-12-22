// Which file stands for a session or a chat when several have its id (OneDrive's conflict copies), and the lists made
// from them. Pure: it reads nothing.
import type { ChatFile } from '../../domain/chat';
import type { SessionText } from '../../domain/corpus/sessionText';
import { sessionFileName } from '../../domain/sessionFiles';
import type { SessionSummaryFile } from '../../domain/summary';
import type { FileStat } from '../../storage/folder';
import type { SessionFileInfo } from '../../storage/projectFiles';
import type { ProjectChat, ProjectSession } from './types';

/** What Describe knows about a transcript file it has read: the stat it was read at, and its text. */
export interface KnownFile {
  stat: FileStat;
  savedAt: string;
  text: SessionText;
}

/** A chat file Describe has read or written. Chats are small and aren't cached. */
export interface KnownChat {
  stat: FileStat;
  file: ChatFile;
  conflictCopy: boolean;
}

/** A summary file Describe has read. Summaries are small and aren't cached (Phase 15). */
export interface KnownSummary {
  stat: FileStat;
  file: SessionSummaryFile;
}

function timeOf(iso: string): number {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? -Infinity : t;
}

interface Candidate<T, I extends { name: string; conflictCopy: boolean } = SessionFileInfo> {
  info: I;
  time: number;
  /** Breaks a tie on `time`, newest first: a summary file's `lastModified`, since a hand edit keeps `createdAt`. */
  tie?: number;
  value: T;
}

/** Newest first, then by `tie`; a file that isn't a conflict copy wins a tie. */
function newestFirst<T, I extends { name: string; conflictCopy: boolean }>(
  a: Candidate<T, I>,
  b: Candidate<T, I>,
): number {
  return (
    b.time - a.time ||
    (b.tie ?? 0) - (a.tie ?? 0) ||
    Number(a.info.conflictCopy) - Number(b.info.conflictCopy) ||
    (a.info.name < b.info.name ? -1 : 1)
  );
}

export function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/**
 * Groups the files by session id and sorts the sessions newest recording first. For duplicates, the newest
 * `savedAt` (transcripts) or `createdAt` (summaries) wins, and the others are listed as copies. Copies of a summary
 * edited by hand share a `createdAt` (D60): the one written last wins.
 */
export function groupSessions(
  listing: readonly SessionFileInfo[],
  known: ReadonlyMap<string, KnownFile>,
  summaries: ReadonlyMap<string, KnownSummary>,
  currentBriefHash: string,
): ProjectSession[] {
  const transcriptsById = new Map<string, Candidate<KnownFile>[]>();
  const summariesById = new Map<string, Candidate<KnownSummary>[]>();
  for (const info of listing) {
    if (info.kind === 'transcript') {
      const file = known.get(info.name);
      if (!file) continue;
      push(transcriptsById, file.text.sessionId, {
        info: { ...info, stat: file.stat },
        time: timeOf(file.savedAt),
        value: file,
      });
    } else {
      const summary = summaries.get(info.name);
      if (!summary) continue;
      push(summariesById, summary.file.sessionId, {
        info: { ...info, stat: summary.stat },
        time: timeOf(summary.file.createdAt),
        tie: summary.stat.lastModified,
        value: summary,
      });
    }
  }

  const unread = new Set(
    listing.filter((f) => f.kind === 'summary' && !summaries.has(f.name)).map((f) => f.name),
  );
  const sessions: ProjectSession[] = [];
  for (const [sessionId, group] of transcriptsById) {
    const [winner, ...others] = group.sort(newestFirst);
    if (!winner) continue;
    const [summary, ...otherSummaries] = (summariesById.get(sessionId) ?? []).sort(newestFirst);
    const text = winner.value.text;
    const file = summary?.value.file ?? null;
    sessions.push({
      sessionId,
      title: file?.summary.title || text.recordingName,
      transcriptFile: winner.info,
      text,
      summary: file,
      summaryFile: summary?.info ?? null,
      status: !file
        ? unread.has(sessionFileName(winner.info.base, 'summary'))
          ? 'unreadable'
          : 'none'
        : file.transcriptHash === text.transcriptHash && file.briefHash === currentBriefHash
          ? 'ok'
          : 'stale',
      copies: [...others, ...otherSummaries].map((o) => o.info.name),
    });
  }
  return sessions.sort(
    (a, b) =>
      b.text.recordedAt - a.text.recordedAt ||
      a.text.recordingName.localeCompare(b.text.recordingName) ||
      (a.sessionId < b.sessionId ? -1 : 1),
  );
}

/**
 * One entry per chat, newest activity first. Of a chat's copies (a OneDrive conflict copy), the newest `updatedAt`
 * wins, and a file that isn't a copy wins a tie.
 */
export function groupChats(known: ReadonlyMap<string, KnownChat>): ProjectChat[] {
  const byId = new Map<string, Candidate<KnownChat, { name: string; conflictCopy: boolean }>[]>();
  for (const [name, chat] of known) {
    push(byId, chat.file.id, {
      info: { name, conflictCopy: chat.conflictCopy },
      time: timeOf(chat.file.updatedAt),
      value: chat,
    });
  }
  const chats: ProjectChat[] = [];
  for (const group of byId.values()) {
    const [winner] = group.sort(newestFirst);
    if (winner)
      chats.push({ file: winner.value.file, name: winner.info.name, stat: winner.value.stat });
  }
  return chats.sort(
    (a, b) => timeOf(b.file.updatedAt) - timeOf(a.file.updatedAt) || (a.name < b.name ? -1 : 1),
  );
}
