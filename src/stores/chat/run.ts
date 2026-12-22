// One request to the agent at a time, a question or a `/compact`: how it starts, ends, fails, and is stopped. What each
// does with the outcome is its own.
import { ref } from 'vue';
import type { ProviderError } from '../../providers/errors';
import type { GemmaWait } from '../localModel';
import { chatError } from './messages';

/** What a request gets from its run. */
export interface RunContext {
  signal: AbortSignal;
  onGemma: (wait: GemmaWait) => void;
}

/** Exactly one of `done`, `failed` and `stopped` is called, or none if the run is cancelled. */
export interface RunSteps<T> {
  request: (context: RunContext) => Promise<T>;
  /** The run is over, however it ended: called before the others, and when it is cancelled. */
  ended?: () => void;
  done: (result: T) => void;
  failed: (error: ProviderError) => void;
  stopped: () => void;
}

/** The run under way, and how to end it. */
interface CurrentRun extends Pick<RunSteps<unknown>, 'ended' | 'stopped'> {
  controller: AbortController;
}

export function createChatRun() {
  /** While a Gemma request waits for the model to load or for another request (Phase 40, decision 13). */
  const gemma = ref<GemmaWait>(null);
  let current: CurrentRun | null = null;

  /** Runs `steps`. Never rejects. What arrives after the run was stopped or cancelled is ignored. */
  async function start<T>(steps: RunSteps<T>): Promise<void> {
    const controller = new AbortController();
    const mine: CurrentRun = { controller, ended: steps.ended, stopped: steps.stopped };
    current = mine;
    const isCurrent = () => current === mine;
    try {
      const result = await steps.request({
        signal: controller.signal,
        onGemma: (wait) => {
          if (isCurrent()) gemma.value = wait;
        },
      });
      if (!isCurrent()) return;
      steps.ended?.();
      steps.done(result);
    } catch (err) {
      if (!isCurrent()) return;
      steps.ended?.();
      steps.failed(chatError(err));
    } finally {
      if (isCurrent()) {
        current = null;
        gemma.value = null;
      }
    }
  }

  /** Aborts the run, and says nothing but `ended`: its chat is gone. Returns it. */
  function cancel(): CurrentRun | null {
    const run = current;
    if (!run) return null;
    current = null;
    gemma.value = null;
    run.controller.abort();
    run.ended?.();
    return run;
  }

  /** Ends the run at once, as stopped. */
  function stop(): void {
    cancel()?.stopped();
  }

  return { gemma, start, stop, cancel };
}
