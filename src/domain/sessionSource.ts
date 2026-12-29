// What a transcript was made from: one recording, or a session of several on one clock (DECISIONS.md D92).
import { findActiveTurnIndex } from './playback';
import { cleanTurnText, type SourceFile, type SourceInfo } from './transcript';

/** `interview.final.mp3` → `interview.final`. A name that is only an extension (`.mp3`) is kept whole. */
export function withoutExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

/** The session's name without a file extension. The name of several recordings was typed, and is kept whole. */
export function sourceBaseName(source: SourceInfo): string {
  return source.files?.length ? source.fileName : withoutExtension(source.fileName);
}

/**
 * Most files in a session, as `MAX_CHOSEN` in `src-tauri/src/shared/recording.rs`. `scripts/rustConstants.spec.ts`
 * compares the two.
 */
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
