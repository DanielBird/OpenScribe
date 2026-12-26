// The local provider's side of the desktop app (src-tauri/src/stt/commands.rs). Nothing Rust sends is trusted as
// typed: every reply is parsed here (AGENTS.md rule 6). Only the desktop build reaches this module.
import { invokeCommand, openChannel } from '../../../desktop/ipc';
import { tokenOf } from '../../../desktop/recordings';
import type { GpuChoice } from '../../../domain/gpuCard';
import { z } from '../../../lib/zod';
import { packCommands, packStatusSchema, type PackBridge } from '../../packs/bridge';
import type { TranscriptionProgress } from '../types';

export const LOCAL_ERROR_KINDS = [
  'busy',
  'downloading',
  'recording',
  'pack-missing',
  'pack-damaged',
  'pack-outdated',
  'cpu',
  'unreadable',
  'out-of-memory',
  'engine',
  'gpu',
  'cancelled',
] as const;
export type LocalErrorKind = (typeof LOCAL_ERROR_KINDS)[number];

/** A failure as Rust reports it: a kind, and a detail with no paths outside the pack. */
export class LocalSttError extends Error {
  constructor(
    public readonly kind: LocalErrorKind,
    public readonly detail: string,
  ) {
    super(`${kind}: ${detail}`);
    this.name = 'LocalSttError';
  }
}

// The schemas are made when first used, never at import: a module with no top-level work is one the web build leaves
// out (AGENTS.md rule 1).
function makeSchemas() {
  const finite = z.number().refine(Number.isFinite, 'not a finite number');
  const pack = z.object({
    id: z.string().min(1),
    version: z.string().min(1),
    languages: z.array(z.string()),
    maxSpeakers: z.number().int().positive(),
    downloadBytes: z.number().int().nonnegative(),
  });
  const gpuDevice = z.object({
    name: z.string().min(1),
    kind: z.enum(['gpu', 'integrated-gpu']),
    memoryBytes: z.number().int().nonnegative(),
  });
  // A card as the job named it, so two identical cards stay apart (audit GPU-6).
  const card = z.object({ name: z.string().min(1), nth: z.number().int().nonnegative() });
  return {
    pack,
    gpuDevice,
    devices: z.array(gpuDevice),
    status: packStatusSchema(pack),
    result: z.object({
      language: z.string().nullable(),
      durationSec: finite.nonnegative(),
      words: z.array(
        z.object({
          text: z.string(),
          start: finite,
          end: finite,
          confidence: z.number().nullable(),
        }),
      ),
      speakerSegments: z.array(
        z.object({ speaker: z.number().int().nonnegative(), start: finite, end: finite }),
      ),
      timings: z.object({
        decodeSec: finite,
        wordsSec: finite,
        speakersSec: finite,
        totalSec: finite,
        threads: z.number().int().positive().nullable(),
        device: card.nullable(),
        peakMemoryBytes: z.number().int().nonnegative().nullable(),
        fellBack: z.object({ device: card, reason: z.string() }).nullable(),
      }),
    }),
    progress: z.discriminatedUnion('phase', [
      z.object({ phase: z.literal('preparing') }),
      z.object({
        phase: z.literal('transcribing'),
        doneSec: finite.nonnegative(),
        totalSec: finite.positive().nullable(),
      }),
    ]),
    error: z.object({ kind: z.enum(LOCAL_ERROR_KINDS), detail: z.string() }),
  };
}

type Schemas = ReturnType<typeof makeSchemas>;
let cachedSchemas: Schemas | null = null;

/** What every reply from Rust is checked against. */
export function bridgeSchemas(): Schemas {
  return (cachedSchemas ??= makeSchemas());
}

export type SpeechPackInfo = z.infer<Schemas['pack']>;
export type LocalSttStatus = z.infer<Schemas['status']>;
export type LocalSttResult = z.infer<Schemas['result']>;
export type LocalSttTimings = LocalSttResult['timings'];
/** A graphics card the desktop app's Vulkan engine found, in ggml's order (Phase 37). */
export type GpuDevice = z.infer<Schemas['gpuDevice']>;

/** What Rust rejected with, as a LocalSttError. Anything unexpected is an engine failure. */
export function toLocalError(raw: unknown): LocalSttError {
  if (raw instanceof LocalSttError) return raw;
  const parsed = bridgeSchemas().error.safeParse(raw);
  if (parsed.success) return new LocalSttError(parsed.data.kind, parsed.data.detail);
  const detail =
    raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : 'an unreadable reply';
  return new LocalSttError('engine', detail.slice(0, 300));
}

/** The speech commands. The download and removal reject with a PackError, the rest with a LocalSttError. */
export interface LocalSttBridge extends PackBridge<LocalSttStatus> {
  /** The graphics cards the models can run on: none without one, or without Vulkan. */
  devices(): Promise<GpuDevice[]>;
  /** `device` is the card to run on; null is the processor. Rust falls back to the processor when it's gone. */
  transcribe(
    file: File,
    options: { languageHint: string; numSpeakers: number | null; device: GpuChoice | null },
    opts: { signal: AbortSignal; onProgress: (p: TranscriptionProgress) => void },
  ): Promise<LocalSttResult>;
}

/** The bridge to the desktop app's commands. */
export function createTauriSttBridge(): LocalSttBridge {
  return {
    // Two files of under a gigabyte: their check is over too soon to be worth saying.
    ...packCommands(
      { download: 'stt_download', cancel: 'stt_download_cancel', remove: 'stt_remove_models' },
      { reportsCheck: false },
    ),

    async status() {
      try {
        return bridgeSchemas().status.parse(await invokeCommand('stt_status'));
      } catch (error) {
        throw toLocalError(error);
      }
    },

    async devices() {
      try {
        return bridgeSchemas().devices.parse(await invokeCommand('stt_devices'));
      } catch (error) {
        throw toLocalError(error);
      }
    },

    async transcribe(file, { device }, { signal, onProgress }) {
      // The engine names the recording by the token Rust chose it under; a File from anywhere else has none.
      const token = tokenOf(file);
      if (token === null) {
        throw new LocalSttError('recording', 'the recording was not chosen by the app');
      }
      if (signal.aborted) throw new LocalSttError('cancelled', 'cancelled before starting');
      const channel = openChannel((message) => {
        const progress = bridgeSchemas().progress.safeParse(message);
        if (progress.success) onProgress(progress.data);
      });
      // The cancel names the run: nothing orders it after Rust has taken the run's place, so Rust keeps one that comes
      // first, for this run only.
      const runId = crypto.randomUUID();
      const cancel = () => {
        invokeCommand('stt_cancel', { runId }).catch(() => {});
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        // A run on the processor sends what it did before Phase 37.
        const reply = await invokeCommand('stt_start', {
          token,
          runId,
          ...(device ? { device: { name: device.name, nth: device.nth } } : {}),
          onProgress: channel,
        });
        const result = bridgeSchemas().result.safeParse(reply);
        if (!result.success) {
          throw new LocalSttError('engine', 'the engine sent an unreadable result');
        }
        return result.data;
      } catch (error) {
        throw toLocalError(error);
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },
  };
}
