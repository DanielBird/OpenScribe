// The recording, converted by the desktop app's Rust side and read back in ranges (src-tauri/src/foundry/commands.rs;
// docs/reference/desktop.md). Nothing Rust sends is trusted as typed (AGENTS.md rule 6). Only the desktop build reaches
// this module.
import { invokeCommand, openChannel } from '../../../desktop/ipc';
import { tokenOf } from '../../../desktop/recordings';
import { z } from '../../../lib/zod';
import type { ConvertedAudio } from './parts';

/** The most `foundry_read` gives at once (`uploads::MAX_READ`). */
const MAX_READ_BYTES = 16 * 1024 * 1024;

export const FOUNDRY_AUDIO_ERROR_KINDS = [
  'busy',
  'recording',
  'unreadable',
  'ogg-opus',
  'disk',
  'out-of-memory',
  'engine',
  'cancelled',
] as const;
export type FoundryAudioErrorKind = (typeof FOUNDRY_AUDIO_ERROR_KINDS)[number];

/** A failure as Rust reports it: a kind, and a detail that names no path. */
export class FoundryAudioError extends Error {
  constructor(
    public readonly kind: FoundryAudioErrorKind,
    public readonly detail: string,
  ) {
    super(`${kind}: ${detail}`);
    this.name = 'FoundryAudioError';
  }
}

// Made when first used, never at import, so the web build leaves this module out (AGENTS.md rule 1).
function makeSchemas() {
  const seconds = z.number().refine(Number.isFinite, 'not a finite number');
  return {
    prepared: z.object({
      job: z.string().min(1),
      bytes: z.number().int().positive(),
      sampleRate: z.number().int().positive(),
      dataStart: z.number().int().nonnegative(),
    }),
    progress: z.object({
      phase: z.literal('converting'),
      doneSec: seconds.nonnegative(),
      totalSec: seconds.positive().nullable(),
    }),
    error: z.object({ kind: z.string(), detail: z.string() }),
  };
}
let cachedSchemas: ReturnType<typeof makeSchemas> | null = null;
const schemas = () => (cachedSchemas ??= makeSchemas());

const isKind = (kind: string): kind is FoundryAudioErrorKind =>
  (FOUNDRY_AUDIO_ERROR_KINDS as readonly string[]).includes(kind);

/** What Rust rejected with. A kind that only transcribing on this computer has, or anything else, is `engine`. */
function toAudioError(raw: unknown): FoundryAudioError {
  if (raw instanceof FoundryAudioError) return raw;
  const parsed = schemas().error.safeParse(raw);
  if (parsed.success) {
    const { kind, detail } = parsed.data;
    return isKind(kind)
      ? new FoundryAudioError(kind, detail)
      : new FoundryAudioError('engine', `${kind}: ${detail}`);
  }
  const detail =
    raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : 'an unreadable reply';
  return new FoundryAudioError('engine', detail.slice(0, 300));
}

/** The converted recording. It is a copy of the recording in the clear, so whoever gets one must release it. */
export interface PreparedAudio extends ConvertedAudio {
  /** Deletes the copy, and lets Windows sleep again. Never rejects: the app deletes what is left when it starts. */
  release(): Promise<void>;
}

export interface FoundryAudioBridge {
  /**
   * Converts the recording to mono audio. Rejects with a FoundryAudioError and leaves no copy: `cancelled` when `signal`
   * aborts, `ogg-opus` for a file that can be uploaded as it is.
   */
  prepare(
    file: File,
    opts: {
      signal: AbortSignal;
      onProgress: (progress: { doneSec: number; totalSec: number | null }) => void;
    },
  ): Promise<PreparedAudio>;
}

/** The bridge to the desktop app's commands. */
export function createTauriFoundryBridge(): FoundryAudioBridge {
  return {
    async prepare(file, { signal, onProgress }) {
      // Rust knows the recording by the token it chose it under; a File from anywhere else has none.
      const token = tokenOf(file);
      if (token === null) {
        throw new FoundryAudioError('recording', 'the recording was not chosen by the app');
      }
      const cancelled = () => new FoundryAudioError('cancelled', 'cancelled');
      if (signal.aborted) throw cancelled();
      const channel = openChannel((message) => {
        const progress = schemas().progress.safeParse(message);
        if (progress.success) {
          onProgress({ doneSec: progress.data.doneSec, totalSec: progress.data.totalSec });
        }
      });
      // The page names the run, since the job has a name only once it is done.
      const runId = crypto.randomUUID();
      const cancel = () => {
        invokeCommand('foundry_cancel', { runId }).catch(() => {});
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const reply = await invokeCommand('foundry_prepare', { token, runId, onProgress: channel });
        const prepared = schemas().prepared.safeParse(reply);
        if (!prepared.success) {
          throw new FoundryAudioError('engine', 'the conversion sent an unreadable result');
        }
        const { job, ...shape } = prepared.data;
        const release = () => releaseCopy(job);
        if (signal.aborted) {
          // The cancel came after Rust's last look for one.
          await release();
          throw cancelled();
        }
        return { ...shape, read: (start, length) => readRange(job, start, length), release };
      } catch (error) {
        throw toAudioError(error);
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },
  };
}

async function releaseCopy(job: string): Promise<void> {
  try {
    await invokeCommand('foundry_release', { job });
  } catch (error) {
    console.warn('DeScribe: the converted recording could not be deleted yet', error);
  }
}

/** A range of the copy in any length, read in pieces Rust allows. */
async function readRange(job: string, start: number, length: number): Promise<Blob> {
  const pieces: ArrayBuffer[] = [];
  for (let done = 0; done < length; done += MAX_READ_BYTES) {
    const size = Math.min(MAX_READ_BYTES, length - done);
    let piece: unknown;
    try {
      piece = await invokeCommand('foundry_read', { job, start: start + done, length: size });
    } catch (error) {
      throw toAudioError(error);
    }
    if (!(piece instanceof ArrayBuffer) || piece.byteLength !== size) {
      throw new FoundryAudioError('engine', 'the converted recording was not read whole');
    }
    pieces.push(piece);
  }
  return new Blob(pieces);
}
