// The open project as one value (audit of 21 December 2026, DES-1): the folder, the access to it, and the project file
// read from it. It is replaced as a whole and never changed, so the folder and the project always belong together. Work
// that waits keeps the value it started with, and asks `isCurrent` before it keeps anything about what it did.
import type { ProjectFile } from '../../domain/project';
import type { FileStat, ProjectFolder } from '../../storage/folder';

/** The folder in use, and its project file once that has been read. */
export interface ProjectConnection {
  readonly handle: FileSystemDirectoryHandle;
  /** The same object for as long as this folder is in use: it is what tells one connection from another. */
  readonly folder: ProjectFolder;
  /** The project's name when the folder was last used, shown until the project file is read. */
  readonly rememberedName: string;
  readonly read: { readonly file: ProjectFile; readonly stat: FileStat } | null;
}

/** A connection whose project file has been read. */
export interface OpenProject extends ProjectConnection {
  readonly read: { readonly file: ProjectFile; readonly stat: FileStat };
}

export function hasProject(connection: ProjectConnection | null): connection is OpenProject {
  return connection !== null && connection.read !== null;
}

/** What the parts of the project store that read and write its files need from it, and no more. */
export interface ProjectAccess {
  /**
   * The open project, if it is ready to be read and written. Throws `permission` otherwise. `asked`: the project that was
   * open when work that had to wait was asked for. If another is open by now, or none, the work still belongs to `asked`.
   */
  ready(asked?: ProjectConnection | null): OpenProject;
  /**
   * Whether `p`'s folder is still the one in use. A read or write can end after another project was opened, or after
   * **Clear saved data**: its file is right, but nothing about it may be kept here or in the cache.
   */
  isCurrent(p: ProjectConnection): boolean;
  /** Passes on the error of a read or write, and marks access as lost if that is what it says. */
  fail(err: unknown, p: OpenProject): never;
  /** Looks for changes in the folder shortly. */
  scheduleRefresh(): void;
  /** Counts a write, so a scan that started before it doesn't publish an older view. */
  noteWrite(): void;
  writeCount(): number;
}
