// What the project store holds and answers, for the stores and components that use it.
import type { ChatFile } from '../../domain/chat';
import type { SessionText } from '../../domain/corpus/sessionText';
import type { ProjectFile } from '../../domain/project';
import type { SessionSummaryFile } from '../../domain/summary';
import type { TranscriptDoc } from '../../domain/transcript';
import type { FileStat } from '../../storage/folder';
import type { SessionFileInfo } from '../../storage/projectFiles';

/** For the components, which don't import storage (AGENTS.md rule 4). */
export type { FileStat };

/**
 * A summary's status as the files show it (PROJECTS.md §5.3): none yet, up to date, out of date because the
 * transcript or the brief changed, or there but not readable, so it mustn't be taken for missing. The pipeline adds `queued`, `running` and `failed` (`pipeline.statusOf`).
 */
export type FileSummaryStatus = 'none' | 'ok' | 'stale' | 'unreadable';

export interface ProjectSession {
  sessionId: string;
  /** The summary's title, or the recording's name until there is one. */
  title: string;
  transcriptFile: SessionFileInfo;
  text: SessionText;
  summary: SessionSummaryFile | null;
  summaryFile: SessionFileInfo | null;
  status: FileSummaryStatus;
  /** Other files with the same session id (conflict copies), which lost to the newest `savedAt` / `createdAt`. */
  copies: string[];
}

/** A saved chat in the project folder (DECISIONS.md D29), with the name and stat of its file. */
export interface ProjectChat {
  file: ChatFile;
  name: string;
  stat: FileStat;
}

/** Another version of the project file, set aside by OneDrive when two people changed the brief (D78). */
export interface BriefCopy {
  name: string;
  file: ProjectFile;
  stat: FileStat;
}

/** A project in the recent list (D49). Its folder handle stays in this store. */
export interface RecentProject {
  id: string;
  name: string;
}

/** A file that couldn't be read, and why. */
export interface FileProblem {
  file: string;
  message: string;
}

/** Changes to a closed project's glossary that couldn't be saved there. */
export interface UnsavedGlossary {
  /** Stays the same until they are saved or dropped. */
  key: number;
  projectName: string;
  /** Why, if that says more than that saving failed. */
  reason: string | null;
}

export type SaveBriefResult =
  { ok: true } | { ok: false; reason: 'changed' | 'failed'; message: string };

/** A transcript read from the project folder, with the name and stat of its file. */
export interface SessionDocFile {
  doc: TranscriptDoc;
  name: string;
  stat: FileStat;
}
