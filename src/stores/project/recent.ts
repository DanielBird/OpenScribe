// The project folders opened on this computer (DECISIONS.md D49), and the text cache that is kept for them.
import { computed, shallowRef } from 'vue';
import { keepCachedProjects } from '../../storage/corpusCache';
import { loadRecentFolders, saveRecentFolders, type RecentFolder } from '../../storage/folder';
import type { OpenProject } from './openProject';
import type { RecentProject } from './types';

/** How many project folders the recent list keeps (D49). */
export const MAX_RECENT_PROJECTS = 10;

/** `openId`: the open project's id, whose cached text is always kept. */
export function createRecentProjects(openId: () => string | undefined) {
  /** Most recent first. Plain objects: IndexedDB can't clone proxies. */
  const recent = shallowRef<RecentFolder[]>([]);
  const recentProjects = computed<RecentProject[]>(() =>
    recent.value.map((r) => ({ id: r.projectId, name: r.projectName })),
  );

  /** Reads the saved list, unless a project was opened meanwhile. */
  async function load(): Promise<void> {
    const saved = await loadRecentFolders();
    if (recent.value.length === 0) recent.value = saved;
  }

  function set(next: RecentFolder[]): void {
    recent.value = next;
    void saveRecentFolders(next);
    void dropOldText();
  }

  /** The text cache keeps only the open project and those in the recent list. */
  function dropOldText(): Promise<void> {
    const open = openId();
    const ids = recent.value.map((r) => r.projectId);
    return keepCachedProjects(open === undefined ? ids : [open, ...ids]);
  }

  /**
   * Puts the open project first in the recent list under its current name. Saves only when that changes the list, or
   * for a folder that was just opened (`adopted`): its handle replaces the one in the list, in case the folder moved.
   */
  function remember({ handle, read: { file } }: OpenProject, adopted = false): void {
    const [first] = recent.value;
    if (!adopted && first?.projectId === file.id && first.projectName === file.name) return;
    set(
      [
        { handle, projectId: file.id, projectName: file.name },
        ...recent.value.filter((r) => r.projectId !== file.id),
      ].slice(0, MAX_RECENT_PROJECTS),
    );
  }

  function find(id: string): RecentFolder | undefined {
    return recent.value.find((r) => r.projectId === id);
  }

  function remove(id: string): void {
    set(recent.value.filter((r) => r.projectId !== id));
  }

  /** Empties the list here. `forgetRecentFolders` empties the saved one. */
  function clear(): void {
    recent.value = [];
  }

  return { recentProjects, load, remember, find, remove, dropOldText, clear };
}
