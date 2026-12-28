import type { AcceptedFormats } from '../../domain/filecheck';
import type { KeytermLimits } from '../../domain/glossary';
import type { GpuChoice } from '../../domain/gpuCard';
import type { NormalizedToken, NormalizedTranscription } from '../../domain/tokens';
import type { LanguageHint, TranscriptionProviderId } from '../../domain/transcript';

export type { NormalizedToken, NormalizedTranscription, TranscriptionProviderId };

/** What to transcribe, and how: the same for every engine. What only one engine takes is in its own `Setup`. */
export interface TranscriptionInput {
  file: File;
  languageHint: LanguageHint;
  numSpeakers: number | null;
  zeroRetention: boolean;
  keyterms: string[];
}

/** Which part of a long recording, from 1 (Phase 42, decision 15). `of` can grow during a run. */
export interface PartProgress {
  index: number;
  of: number;
}

export type TranscriptionProgress =
  /** Microsoft Foundry: converting the recording on this computer, in seconds of audio. */
  | { phase: 'converting'; doneSec: number; totalSec: number | null }
  /** `part` only for a recording that goes in parts, each uploaded and processed in turn. */
  | { phase: 'uploading'; loaded: number; total: number; part?: PartProgress }
  | { phase: 'processing'; part?: PartProgress }
  /** On this computer: reading the recording and loading the models. */
  | { phase: 'preparing' }
  /** On this computer: seconds of audio done, out of the total if the file states it. */
  | { phase: 'transcribing'; doneSec: number; totalSec: number | null };

export interface KeyCheckResult {
  ok: boolean;
  message: string;
}

/** How long a run on this computer took (Phase 34, decision 7): the only measurement the work laptop can give. */
export interface TranscriptionTimings {
  decodeSec: number;
  wordsSec: number;
  speakersSec: number;
  totalSec: number;
  /** The words model's threads on the processor; null on a graphics card. */
  threads: number | null;
  /** The graphics card the run used; null is the processor (Phase 37, decision 7). */
  device: GpuChoice | null;
  peakMemoryBytes: number | null;
  /** Set when the run asked for a card and ran on the processor instead: the card, and why (audit GPU-3). */
  fellBack: { device: GpuChoice; reason: string } | null;
}

/** What a run returns. `timings` only from a provider that measures itself; it never goes into the doc. */
export interface TranscriptionRun extends NormalizedTranscription {
  timings?: TranscriptionTimings;
}

/** What an engine is and takes: all that Setup and the job store need to know of it. */
export interface TranscriptionEngine {
  readonly id: TranscriptionProviderId;
  /** The model, as the doc records it: ElevenLabs' model id, or the speech pack's id on this computer. */
  readonly model: string;
  /** What a request can ask for. A provider that can't take one is sent none, and the doc records none. */
  readonly supports: {
    keyterms: boolean;
    zeroRetention: boolean;
    numSpeakers: boolean;
    /** Whether it reports the language it detected. Without it, Setup asks for one (Phase 36). */
    autoDetect: boolean;
  };
  readonly limits: {
    maxFileBytes: number;
    maxDurationSec: number;
    minDurationSec: number;
    /** Only for an engine that can't take every usual format. */
    accepts?: AcceptedFormats;
    maxSpeakers: number;
    keyterms?: KeytermLimits;
  };
  /** The languages that can be chosen instead of Auto-detect, as `normalizeLanguage()` codes. */
  readonly languages: readonly string[];
}

/**
 * An engine that can run. `Setup` is what only this one needs besides the input, such as how to sign in: each provider
 * has its own type for it, and providers/index.ts lists them.
 */
export interface TranscriptionProvider<Setup> extends TranscriptionEngine {
  transcribe(
    input: TranscriptionInput,
    setup: Setup,
    opts: { signal: AbortSignal; onProgress: (p: TranscriptionProgress) => void },
  ): Promise<TranscriptionRun>;
  verifyKey?(apiKey: string, signal?: AbortSignal): Promise<KeyCheckResult>;
}
