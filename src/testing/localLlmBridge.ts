// Test only: a scriptable LocalLlmBridge (the desktop app's Gemma commands) for provider, store and component specs.
// Each `generate` plays the next scripted reply: its events, then its result or its error.
import {
  LocalLlmError,
  type LocalLlmBridge,
  type LocalLlmEvent,
  type LocalLlmRequest,
  type LocalLlmResult,
  type LocalLlmRun,
  type LocalLlmStatus,
  type LocalLlmTimings,
} from '../providers/llm/local/bridge';
import { SpeechPackError } from '../providers/transcription/local/bridge';
import type { GpuChoice } from '../providers/transcription/types';

export const TEST_LLM_PACK = {
  id: 'google-gemma-test-1',
  version: '1.0.0',
  downloadBytes: 14_439_363_584,
};

export const TEST_TIMINGS: LocalLlmTimings = {
  card: { name: 'NVIDIA GeForce RTX 2070 SUPER', nth: 0 },
  placement: 'experts-on-processor',
  loadSec: 1.9,
  loadedNow: false,
  promptSec: 1,
  outputSec: 2,
  promptPerSec: 175,
  outputPerSec: 24,
};

/** A token: `special` for the template's markers. */
export const tok = (text: string, special = false): LocalLlmEvent => ({
  event: 'token',
  text,
  special,
});

export interface ScriptedReply {
  /** Before the tokens: `waiting`, `loading`, `prompt`. */
  events?: LocalLlmEvent[];
  tokens?: LocalLlmEvent[];
  stop?: 'end' | 'length';
  usage?: Partial<LocalLlmResult['usage']>;
  /** Fails the request with this instead of a result, after the events and tokens. */
  error?: LocalLlmError;
}

export interface FakeLlmBridge extends LocalLlmBridge {
  /** What each `generate` plays, in order. */
  replies: ScriptedReply[];
  /** Every request, with the card it named. */
  requests: { request: LocalLlmRequest; device: GpuChoice | null }[];
  /** What `status()` answers. */
  next: LocalLlmStatus;
  /** Set by the test: called between the tokens and the end, as a cancel would come. */
  midway?: () => void;
  /** Each call to `status`, `download` and `removeModel`, in order. */
  calls: string[];
  /** Sends progress to the running download: `checkedBytes` while the file that has arrived is checked. */
  progress(receivedBytes: number, totalBytes?: number, checkedBytes?: number): void;
  /** Ends the running download: with an error, or successfully. */
  finish(error?: SpeechPackError): void;
  /** Makes `removeModel()` fail with this. */
  removeFails: SpeechPackError | null;
  /** Sets what `lastRun()` answers, as a finished request would. */
  setLastRun(run: LocalLlmRun | null): void;
}

export function fakeLlmBridge(replies: ScriptedReply[] = []): FakeLlmBridge {
  let last: LocalLlmRun | null = null;
  let onProgress: ((r: number, t: number, c?: number) => void) | null = null;
  let settle: ((error?: SpeechPackError) => void) | null = null;
  const bridge: FakeLlmBridge = {
    replies,
    requests: [],
    calls: [],
    removeFails: null,
    next: { state: 'ready', pack: TEST_LLM_PACK },
    status() {
      bridge.calls.push('status');
      return Promise.resolve(bridge.next);
    },
    download({ signal, onProgress: report }) {
      bridge.calls.push('download');
      onProgress = report;
      return new Promise<void>((resolve, reject) => {
        settle = (error) => {
          settle = null;
          onProgress = null;
          if (error) reject(error);
          else resolve();
        };
        signal.addEventListener(
          'abort',
          () => settle?.(new SpeechPackError('cancelled', 'cancelled')),
          { once: true },
        );
      });
    },
    removeModel() {
      bridge.calls.push('remove');
      return bridge.removeFails ? Promise.reject(bridge.removeFails) : Promise.resolve();
    },
    progress(receivedBytes, totalBytes = TEST_LLM_PACK.downloadBytes, checkedBytes) {
      onProgress?.(receivedBytes, totalBytes, checkedBytes);
    },
    finish(error) {
      settle?.(error);
    },
    setLastRun(run) {
      last = run;
    },
    lastTimings: (): LocalLlmTimings | null => last?.timings ?? null,
    lastRun: () => last,
    async generate(request, { device, signal, onEvent }) {
      bridge.requests.push({ request, device });
      if (signal.aborted) throw new LocalLlmError('cancelled', 'cancelled before starting');
      const reply = bridge.replies.shift();
      if (!reply) throw new Error('fakeLlmBridge: no reply scripted');
      for (const event of [...(reply.events ?? []), ...(reply.tokens ?? [])]) onEvent(event);
      bridge.midway?.();
      await Promise.resolve();
      if (signal.aborted) throw new LocalLlmError('cancelled', 'cancelled');
      if (reply.error) throw reply.error;
      const usage = { promptTokens: 100, cachedTokens: 0, outputTokens: 10, ...reply.usage };
      last = { usage, timings: TEST_TIMINGS };
      return { stop: reply.stop ?? 'end', usage, timings: TEST_TIMINGS };
    },
  };
  return bridge;
}

/** The tokens of `text`, a few characters each, as ordinary text. */
export function textTokens(text: string): LocalLlmEvent[] {
  return (text.match(/[\s\S]{1,4}/g) ?? []).map((piece) => tok(piece));
}
