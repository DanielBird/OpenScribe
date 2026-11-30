// Gemma's side of the desktop app (src-tauri/src/llm/commands.rs, Phase 40): its status, download and removal for
// Settings, and its requests for the provider. Nothing Rust sends is trusted as typed: every reply is parsed here
// (AGENTS.md rule 6). Only the desktop build reaches this module.
import { invokeCommand, openChannel } from '../../../desktop/ipc';
import { z } from '../../../lib/zod';
import { SpeechPackError, toSpeechPackError } from '../../transcription/local/bridge';
import type { GpuChoice } from '../../transcription/types';

/** What a Gemma request fails with (src-tauri/src/llm/error.rs): the worker's kinds, and the app's `not-ready`. */
export const LOCAL_LLM_ERROR_KINDS = [
  'no-card',
  'memory',
  'too-long',
  'gpu',
  'cancelled',
  'not-ready',
  'engine',
] as const;
export type LocalLlmErrorKind = (typeof LOCAL_LLM_ERROR_KINDS)[number];

/** A request that failed, as Rust reports it: a kind, and a detail with no prompt or reply text and no paths. */
export class LocalLlmError extends Error {
  constructor(
    public readonly kind: LocalLlmErrorKind,
    public readonly detail: string,
    /** The card Gemma had loaded the model on, when the failure came after that (the `gpu` message names it). */
    public readonly card: GpuChoice | null = null,
  ) {
    super(`${kind}: ${detail}`);
    this.name = 'LocalLlmError';
  }
}

/** A piece of the prompt: the template's markers are `special`, everything else is text (decision 7). */
export interface LlmSegment {
  text: string;
  special?: boolean;
}

/** What the page asks of Gemma. Rust refuses any other field, and caps `maxTokens` with the pack's reply caps. */
export interface LocalLlmRequest {
  segments: readonly LlmSegment[];
  /** GBNF that holds the whole reply (structured output, decision 8). */
  grammar?: string;
  /** GBNF that starts at one of its triggers, each a special token's text (a tool call, decision 9). */
  lazyGrammar?: { grammar: string; triggers: readonly string[] };
  maxTokens: number;
}

// The schemas are made when first used, never at import: a module with no top-level work is one the web build leaves
// out (AGENTS.md rule 1).
function makeSchemas() {
  const finite = z.number().refine(Number.isFinite, 'not a finite number');
  const count = z.number().int().nonnegative();
  const pack = z.object({
    id: z.string().min(1),
    version: z.string().min(1),
    downloadBytes: count,
  });
  const card = z.object({ name: z.string().min(1), nth: count });
  return {
    status: z.discriminatedUnion('state', [
      z.object({ state: z.literal('ready'), pack }),
      z.object({ state: z.literal('missing'), pack }),
      z.object({
        state: z.literal('unusable'),
        pack,
        reason: z.enum(['cpu', 'damaged', 'outdated']),
      }),
      z.object({
        state: z.literal('downloading'),
        pack,
        receivedBytes: count,
        totalBytes: count,
      }),
    ]),
    downloadProgress: z.object({
      receivedBytes: count,
      totalBytes: count,
      checkedBytes: count.optional(),
    }),
    event: z.discriminatedUnion('event', [
      z.object({ event: z.literal('waiting') }),
      z.object({ event: z.literal('loading') }),
      z.object({ event: z.literal('prompt'), done: count, total: count }),
      z.object({ event: z.literal('token'), text: z.string(), special: z.boolean() }),
    ]),
    result: z.object({
      stop: z.enum(['end', 'length']),
      usage: z.object({ promptTokens: count, cachedTokens: count, outputTokens: count }),
      timings: z.object({
        card,
        placement: z.enum(['card', 'experts-on-processor']),
        loadSec: finite.nonnegative(),
        loadedNow: z.boolean(),
        promptSec: finite.nonnegative(),
        outputSec: finite.nonnegative(),
        promptPerSec: finite.nonnegative(),
        outputPerSec: finite.nonnegative(),
        /** With the experts on the processor, the last layers whose experts went on the card. */
        cardExpertLayers: count.optional(),
        /** Tokens the grammar refused and the worker drew again. */
        grammarRefusals: count.optional(),
      }),
    }),
    error: z.object({
      kind: z.enum(LOCAL_LLM_ERROR_KINDS),
      detail: z.string(),
      card: card.optional(),
    }),
  };
}

type Schemas = ReturnType<typeof makeSchemas>;
let cachedSchemas: Schemas | null = null;

/** What every reply from Rust is checked against. */
export function llmBridgeSchemas(): Schemas {
  return (cachedSchemas ??= makeSchemas());
}

export type LocalLlmStatus = z.infer<Schemas['status']>;
export type LocalLlmEvent = z.infer<Schemas['event']>;
export type LocalLlmResult = z.infer<Schemas['result']>;
export type LocalLlmTimings = LocalLlmResult['timings'];
/** A finished request's tokens and timings, for Settings' Timings (decision 12). */
export type LocalLlmRun = Pick<LocalLlmResult, 'usage' | 'timings'>;

/** What Rust rejected a request with, as a LocalLlmError. Anything unexpected is an engine failure. */
export function toLocalLlmError(raw: unknown): LocalLlmError {
  if (raw instanceof LocalLlmError) return raw;
  const parsed = llmBridgeSchemas().error.safeParse(raw);
  if (parsed.success) {
    const { kind, detail, card } = parsed.data;
    return new LocalLlmError(kind, detail, card ?? null);
  }
  const detail =
    raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : 'an unreadable reply';
  return new LocalLlmError('engine', detail.slice(0, 300));
}

export interface LocalLlmBridge {
  status(): Promise<LocalLlmStatus>;
  /**
   * Downloads Gemma's file, reporting bytes of the whole download, and `checkedBytes` while the file that has arrived
   * is hashed. Rejects with a SpeechPackError, since both packs share Rust's download (`cancelled` when `signal`
   * aborts). Rust takes no URL, host or folder from the page.
   */
  download(opts: {
    signal: AbortSignal;
    onProgress: (receivedBytes: number, totalBytes: number, checkedBytes?: number) => void;
  }): Promise<void>;
  /** Deletes Gemma's file. Rejects with a SpeechPackError: `in-use` while a request runs or waits. */
  removeModel(): Promise<void>;
  /**
   * Runs one request once the requests before it are done, on `device` (the saved card; null is the default card).
   * Rejects with a LocalLlmError: `cancelled` when `signal` aborts.
   */
  generate(
    request: LocalLlmRequest,
    opts: {
      device: GpuChoice | null;
      signal: AbortSignal;
      onEvent: (event: LocalLlmEvent) => void;
    },
  ): Promise<LocalLlmResult>;
  /** The last finished request's timings, for naming the card in a failure. */
  lastTimings(): LocalLlmTimings | null;
  /** The last finished request's tokens and timings, for Settings' Timings. */
  lastRun(): LocalLlmRun | null;
}

/** The bridge to the desktop app's commands. */
export function createTauriLlmBridge(): LocalLlmBridge {
  let last: LocalLlmRun | null = null;
  return {
    async status() {
      try {
        return llmBridgeSchemas().status.parse(await invokeCommand('llm_status'));
      } catch (error) {
        throw toLocalLlmError(error);
      }
    },

    async download({ signal, onProgress }) {
      if (signal.aborted) throw new SpeechPackError('cancelled', 'cancelled before starting');
      const channel = openChannel((message) => {
        const progress = llmBridgeSchemas().downloadProgress.safeParse(message);
        if (progress.success) {
          const { receivedBytes, totalBytes, checkedBytes } = progress.data;
          onProgress(receivedBytes, totalBytes, checkedBytes);
        }
      });
      const downloadId = crypto.randomUUID();
      const cancel = () => {
        invokeCommand('llm_download_cancel', { downloadId }).catch(() => {});
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        await invokeCommand('llm_download', { downloadId, onProgress: channel });
      } catch (error) {
        throw toSpeechPackError(error);
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },

    async removeModel() {
      try {
        await invokeCommand('llm_remove_model');
      } catch (error) {
        throw toSpeechPackError(error);
      }
    },

    async generate(request, { device, signal, onEvent }) {
      if (signal.aborted) throw new LocalLlmError('cancelled', 'cancelled before starting');
      // A malformed event is dropped, as the speech bridge drops malformed progress.
      const channel = openChannel((message) => {
        const event = llmBridgeSchemas().event.safeParse(message);
        if (event.success) onEvent(event.data);
      });
      // The cancel names the request: Rust keeps one that comes before the request, for that request only.
      const requestId = crypto.randomUUID();
      const cancel = () => {
        invokeCommand('llm_cancel', { requestId }).catch(() => {});
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const reply = await invokeCommand('llm_generate', {
          requestId,
          device: device ? { name: device.name, nth: device.nth } : null,
          request: {
            segments: request.segments.map((s) =>
              s.special ? { text: s.text, special: true } : { text: s.text },
            ),
            ...(request.grammar !== undefined ? { grammar: request.grammar } : {}),
            ...(request.lazyGrammar
              ? {
                  lazyGrammar: {
                    grammar: request.lazyGrammar.grammar,
                    triggers: [...request.lazyGrammar.triggers],
                  },
                }
              : {}),
            maxTokens: request.maxTokens,
          },
          onEvent: channel,
        });
        const result = llmBridgeSchemas().result.safeParse(reply);
        if (!result.success) throw new LocalLlmError('engine', 'Gemma sent an unreadable result');
        last = { usage: result.data.usage, timings: result.data.timings };
        return result.data;
      } catch (error) {
        throw toLocalLlmError(error);
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },

    lastTimings: () => last?.timings ?? null,
    lastRun: () => last,
  };
}
