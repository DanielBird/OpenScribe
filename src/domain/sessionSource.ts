// What a transcript was made from: one recording, or a session of several on one clock (DECISIONS.md D92).
import { findActiveTurnIndex } from './playback';
import { cleanTurnText, type SourceFile, type SourceInfo, type Turn } from './transcript';

/** `interview.final.mp3` → `interview.final`. A name that is only an extension (`.mp3`) is kept whole. */
export function withoutExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

/** The session's name without a file extension. The name of several recordings was typed, and is kept whole. */
export function sourceBaseName(source: SourceInfo): string {
  return source.files?.length ? source.fileName : withoutExtension(source.fileName);
}

/** Most files in a session, as `MAX_CHOSEN` in `src-tauri/src/shared/recording.rs`. Keep the two in step. */
export const MAX_SESSION_FILES = 20;

/** Longest name of a session, in characters (code points). */
export const MAX_SESSION_NAME_LENGTH = 120;

/** The name of a session from several files: one line, as typed, or the first file's name if nothing was. */
export function sessionNameFor(typed: string, files: readonly { name: string }[]): string {
  const name = cleanTurnText(typed) || cleanTurnText(withoutExtension(files[0]?.name ?? ''));
  return Array.from(name).slice(0, MAX_SESSION_NAME_LENGTH).join('').trim();
}

/** The index of the file that is on the clock at `sec`: 0 before the first, the last one after the end. */
export function fileIndexAt(files: readonly Pick<SourceFile, 'start'>[], sec: number): number {
  return Math.max(0, findActiveTurnIndex(files, sec));
}

/** How far before the next file's start the clock stops. Half of what a file keeps after its last turn's start. */
const BEFORE_NEXT_FILE_SEC = 0.0005;

/**
 * The time on the running clock at `fileSec` seconds into file `index`. It stays before the next file's start, also when the
 * file goes on for longer than its length on the clock, and at the end of the session in the last one. A single recording
 * (no `files`) has its own time.
 */
export function clockTime(
  files: readonly Pick<SourceFile, 'start' | 'durationSec'>[],
  index: number,
  fileSec: number,
): number {
  const file = files[index];
  if (!file) return fileSec;
  const next = files[index + 1];
  const last = next ? next.start - BEFORE_NEXT_FILE_SEC : file.start + file.durationSec;
  return Math.min(file.start + fileSec, last);
}

/** What a chosen file is recognised by, as a browser `File` has it. Its content isn't read. */
export interface FileIdentity {
  name: string;
  size: number;
  lastModified: number;
}

/**
 * Finds the places in the session of files chosen in any order: by name and size, and by date where several places have
 * the same. A file that is in the session more than once gets all its places. One whose date fits none of them (copying can
 * change it) gets the first that is free. `isFree` says which places can take a file.
 */
export function matchFiles<T extends FileIdentity>(
  files: readonly SourceFile[],
  chosen: readonly T[],
  isFree: (index: number) => boolean,
): { places: Map<number, T>; unknown: T[] } {
  const places = new Map<number, T>();
  const undated: { file: T; indexes: number[] }[] = [];
  const unknown: T[] = [];
  const isOpen = (index: number) => isFree(index) && !places.has(index);

  for (const file of chosen) {
    const indexes = files.flatMap((f, i) =>
      f.fileName === file.name && f.fileSize === file.size ? [i] : [],
    );
    const dated = indexes.filter((i) => files[i]!.lastModified === file.lastModified);
    if (indexes.length === 0) unknown.push(file);
    else if (dated.length === 0) undated.push({ file, indexes });
    else for (const index of dated.filter(isOpen)) places.set(index, file);
  }
  // Last, so that none of them takes the place of a file whose date fits.
  for (const { file, indexes } of undated) {
    const index = indexes.find(isOpen);
    if (index !== undefined) places.set(index, file);
  }
  return { places, unknown };
}

/** Where a file of several starts in the list of turns. */
export interface FileBreak {
  file: SourceFile;
  /** `number` 2 `of` 3. */
  number: number;
  of: number;
  /** No turns: nothing was said in it, or all its turns were deleted (D77). */
  empty: boolean;
}

/** One row of a transcript on screen: a turn, or the break above a file's first turn. `key` is unique in the list. */
export type TranscriptRow =
  | { key: string; turn: Turn; fileBreak?: undefined }
  | { key: string; fileBreak: FileBreak; turn?: undefined };

/**
 * The turns with a break before each file's first one. Every file has its break, in order, also one without turns. A single
 * recording (no `files`) has none.
 */
export function withFileBreaks(
  turns: readonly Turn[],
  files: readonly SourceFile[] = [],
): TranscriptRow[] {
  const rows: TranscriptRow[] = [];
  let shown = 0;
  const addBreak = (empty: boolean): void => {
    const file = files[shown]!;
    const number = ++shown;
    rows.push({ key: `file-${number}`, fileBreak: { file, number, of: files.length, empty } });
  };
  for (const turn of turns) {
    const at = files.length > 0 ? fileIndexAt(files, turn.start) : -1;
    while (shown <= at) addBreak(shown < at); // those passed over have no turns
    rows.push({ key: turn.id, turn });
  }
  while (shown < files.length) addBreak(true);
  return rows;
}

/**
 * The files by name, with numbers read as numbers (`part2` before `part10`). The extension counts only between equal
 * names, or `Recording (2).m4a` would come before `Recording.m4a`.
 */
export function byName<T extends { name: string }>(files: readonly T[]): T[] {
  const { compare } = new Intl.Collator(undefined, { numeric: true });
  return [...files].sort(
    (a, b) =>
      compare(withoutExtension(a.name), withoutExtension(b.name)) || compare(a.name, b.name),
  );
}
