// The rows of a transcript on screen: its turns, with a break where each file of several starts (DECISIONS.md D92).
import { fileIndexAt } from './sessionSource';
import type { SourceFile, Turn } from './transcript';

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
