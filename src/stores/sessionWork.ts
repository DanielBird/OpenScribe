import { defineStore } from 'pinia';
import { onScopeDispose, shallowReactive } from 'vue';

/** Whether a store is working on a session now. Reactive: it reads that store's own state. */
type WorksOn = (sessionId: string) => boolean;

// Who is working on a session's summary (audit of 21 December 2026, DES-2). The pipeline and the summary editor keep out
// of each other's way through this store, so neither needs the other. It holds no state of theirs, only the question to
// ask. A store that hasn't been used yet has no work, so nobody to ask means no.
export const useSessionWorkStore = defineStore('sessionWork', () => {
  const holders = shallowReactive<{ pipeline: WorksOn | null; editor: WorksOn | null }>({
    pipeline: null,
    editor: null,
  });

  /** Called in the setup of the store that does the work: it is asked until that store is disposed. */
  function register(who: keyof typeof holders, worksOn: WorksOn): void {
    holders[who] = worksOn;
    onScopeDispose(() => {
      if (holders[who] === worksOn) holders[who] = null;
    });
  }

  /** The pipeline has the session queued or running: its summary may be about to be replaced. */
  function isInPipeline(sessionId: string): boolean {
    return holders.pipeline?.(sessionId) ?? false;
  }

  /** Its summary is being edited by hand, or has changes that couldn't be saved: the user has to finish with it first. */
  function needsUser(sessionId: string): boolean {
    return holders.editor?.(sessionId) ?? false;
  }

  return { register, isInPipeline, needsUser };
});
