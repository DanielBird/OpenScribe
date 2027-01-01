// The project file of the open project: saving its name and brief, and the copies OneDrive sets aside when two people
// change it (DECISIONS.md D78).
import { computed, shallowRef } from 'vue';
import {
  cleanLines,
  projectCopyKey,
  sameBrief,
  type ProjectBrief,
  type ProjectFile,
} from '../../domain/project';
import {
  FolderError,
  saveFolderHandle,
  type FileStat,
  type ProjectFolder,
} from '../../storage/folder';
import {
  listProjectCopies,
  readProject,
  readProjectCopy,
  sameStat,
  writeProject,
  type ListRoot,
} from '../../storage/projectFiles';
import { isPermissionError, messageOf, PROJECT_MESSAGES, sameProblems } from './messages';
import { hasProject, type ProjectAccess, type ProjectConnection } from './openProject';
import type { BriefCopy, FileProblem, SaveBriefResult } from './types';

export interface BriefOptions {
  connection(): ProjectConnection | null;
  isLoading(): boolean;
  /** Makes `file`, as just read or written, the project file of `from`. */
  setProject(from: ProjectConnection, file: ProjectFile, stat: FileStat): void;
  /** Loads the sessions and chats of the project file that was just set. */
  reload(): Promise<void>;
  lostAccess(): void;
}

export function createBriefRepository(
  access: Pick<ProjectAccess, 'isCurrent'>,
  options: BriefOptions,
) {
  /** The copies of the project file in the folder (D78), and those that couldn't be read. */
  const projectCopies = shallowRef<BriefCopy[]>([]);
  const briefProblems = shallowRef<FileProblem[]>([]);
  /** The copies the user has to choose about: they say something else than the project file, and nobody has chosen yet. */
  const briefCopies = computed(() => {
    const current = options.connection()?.read?.file;
    if (!current) return [];
    const settled = new Set(current.settledCopies);
    return projectCopies.value.filter(
      ({ name, file }) =>
        file.id === current.id &&
        !sameBrief(file, current) &&
        !settled.has(projectCopyKey(name, file)),
    );
  });

  function clear(): void {
    projectCopies.value = [];
    briefProblems.value = [];
  }

  /** Looks for copies of the project file (D78), and reads those that are new or changed. A lost permission is passed on. */
  async function scanCopies(
    f: ProjectFolder,
    stale: () => boolean,
    listRoot: ListRoot,
  ): Promise<void> {
    const files = await listProjectCopies(f, await listRoot());
    if (stale()) return;
    const before = projectCopies.value;
    const next: BriefCopy[] = [];
    const failed: FileProblem[] = [];
    for (const { name, stat } of files) {
      const prior = before.find((c) => c.name === name && sameStat(c.stat, stat));
      if (prior) {
        next.push(prior);
        continue;
      }
      try {
        next.push({ name, ...(await readProjectCopy(f, name)) });
      } catch (err) {
        if (isPermissionError(err)) throw err;
        failed.push({ file: name, message: messageOf(err) });
      }
      if (stale()) return;
    }
    if (next.length !== before.length || next.some((c, i) => c !== before[i]))
      projectCopies.value = next;
    if (!sameProblems(failed, briefProblems.value)) briefProblems.value = failed;
  }

  /**
   * Saves the name and the brief. `base` is the project file's stat when the editing started, so a colleague's
   * change in between is never overwritten without a choice (`changed`: offer **Reload**).
   */
  function saveBrief(name: string, brief: ProjectBrief, base: FileStat): Promise<SaveBriefResult> {
    // Spread, so fields a newer build wrote are kept (D38).
    return changeProjectFile(base, (current) => ({
      ...current,
      name: name.trim(),
      updatedAt: new Date().toISOString(),
      brief: {
        ...current.brief,
        researchQuestions: cleanLines(brief.researchQuestions),
        context: brief.context.trim(),
        metadataFields: cleanLines(brief.metadataFields),
      },
    }));
  }

  /**
   * Settles a conflict copy of the project file (D78): the project's name and brief become the copy's, or stay. Either
   * way the choice is noted in the project file, so colleagues aren't asked again; the copy itself is left in the
   * folder. `base` is the project file's stat when the two versions were shown.
   */
  function settleBriefCopy(
    copy: BriefCopy,
    use: 'current' | 'copy',
    base: FileStat,
  ): Promise<SaveBriefResult> {
    return changeProjectFile(base, (current) => ({
      ...current,
      ...(use === 'copy' && {
        name: copy.file.name,
        brief: copy.file.brief,
        updatedAt: new Date().toISOString(),
      }),
      settledCopies: [
        ...new Set([
          ...(current.settledCopies ?? []),
          ...(copy.file.settledCopies ?? []),
          projectCopyKey(copy.name, copy.file),
        ]),
      ],
    }));
  }

  async function changeProjectFile(
    base: FileStat,
    change: (current: ProjectFile) => ProjectFile,
  ): Promise<SaveBriefResult> {
    const p = options.connection();
    // While a project loads, the brief may have been typed for the one that was open before.
    if (!hasProject(p) || options.isLoading())
      return { ok: false, reason: 'failed', message: PROJECT_MESSAGES.unexpected };
    const next = change(p.read.file);
    try {
      const stat = await writeProject(p.folder, next, base);
      if (!access.isCurrent(p)) return { ok: true }; // another folder is open: this one's name isn't its
      options.setProject(p, next, stat);
      await saveFolderHandle(p.handle, next.name);
      return { ok: true };
    } catch (err) {
      if (err instanceof FolderError && err.kind === 'changed') {
        return { ok: false, reason: 'changed', message: PROJECT_MESSAGES.briefChanged };
      }
      return { ok: false, reason: 'failed', message: messageOf(err) };
    }
  }

  /** Reads the project file again (**Reload** after a conflict). Resolves its stat, or `null` if it failed. */
  async function reloadProject(): Promise<FileStat | null> {
    const p = options.connection();
    if (!p) return null;
    try {
      const reread = await readProject(p.folder);
      if (!access.isCurrent(p)) return null;
      const isSame = p.read?.file.id === reread.project.id;
      options.setProject(p, reread.project, reread.stat);
      if (!isSame) await options.reload(); // the folder holds another project now
      return reread.stat;
    } catch (err) {
      if (access.isCurrent(p) && isPermissionError(err)) options.lostAccess();
      return null;
    }
  }

  return {
    briefCopies,
    briefProblems,
    clear,
    scanCopies,
    saveBrief,
    settleBriefCopy,
    reloadProject,
  };
}
