import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { useProjectStore } from './project';

/** A recording that is for no project. */
export const NO_PROJECT = 'none';

// Which project the recordings on Setup are for, chosen there before the glossary, whose terms are the project's
// (DECISIONS.md D97). Not saved, and nothing is chosen at the start: a recording for no project never gets a project's
// terms by accident. It is known by its id, so opening another project in Analyse doesn't change it.
export const useProjectChoiceStore = defineStore('projectChoice', () => {
  const project = useProjectStore();
  const chosen = ref<string | null>(null);

  const openId = computed(() => project.project?.id ?? null);

  function nameOf(id: string): string | null {
    if (id === openId.value) return project.projectName;
    return project.recentProjects.find((p) => p.id === id)?.name ?? null;
  }

  /** A project's id, `NO_PROJECT`, or `null` while nothing is chosen. Without folder access there is nothing to choose. */
  const choice = computed(() => {
    if (project.status === 'unsupported') return NO_PROJECT;
    const id = chosen.value;
    // A project that is gone, or that **Clear saved data** forgot, is no longer chosen.
    return id === null || id === NO_PROJECT || nameOf(id) !== null ? id : null;
  });
  const projectId = computed(() => (choice.value === NO_PROJECT ? null : choice.value));
  const projectName = computed(() => (projectId.value ? nameOf(projectId.value) : null));
  /** The chosen project is the open one, and its folder can be used. */
  const isOpen = computed(
    () =>
      projectId.value !== null &&
      projectId.value === openId.value &&
      (project.status === 'ready' || project.status === 'loading'),
  );

  function choose(id: string | null): void {
    chosen.value = id;
  }

  /**
   * Opens the chosen project, from a click, as the browser may ask for access. Resolves whether it can be used, without
   * waiting for its sessions; if not, `project.notice` says why. There is nothing to open for no project.
   */
  async function open(): Promise<boolean> {
    if (choice.value === null) return false;
    if (projectId.value === null || isOpen.value) return true;
    return project.openRecent(projectId.value, { wait: false });
  }

  return { choice, projectId, projectName, isOpen, choose, open };
});
