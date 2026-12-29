// Which of a session's recordings the files chosen for playback are (DECISIONS.md D92).
import type { SourceFile } from './transcript';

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
