// The recording as the desktop app converts it, and how that can fail. bridge.ts gets it from Rust.
import type { ConvertedAudio } from './parts';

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
