import type { KeytermLimits } from '../../domain/glossary';
import type { NormalizedToken, NormalizedTranscription } from '../../domain/tokens';
import type { LanguageHint, TranscriptionProviderId } from '../../domain/transcript';
import type { FoundryConnection } from '../foundry/types';

export type { NormalizedToken, NormalizedTranscription, TranscriptionProviderId };

export interface TranscriptionInput {
  file: File;
  /** '' for a provider that needs no key. */
  apiKey: string;
  languageHint: LanguageHint;
  numSpeakers: number | null;
  zeroRetention: boolean;
  keyterms: string[];
  /** Drop fillers and doubled words where the provider writes them (on this computer, DECISIONS.md D53). */
  cleanUp: boolean;
  /** On this computer: the graphics card to run on; none is the processor (Phase 37). */
  device?: GpuChoice | null;
  /** Microsoft Foundry: the resource and how to sign in to it (Phase 42, decision 12). Its key isn't in `apiKey`. */
  foundry?: FoundryConnection;
}

/** A graphics card as saved and sent to Rust: its name, and which of the cards with that name it is (from 0). */
export interface GpuChoice {
  name: string;
  nth: number;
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

export interface TranscriptionProvider {
  readonly id: TranscriptionProviderId;
  /** The model, as the doc records it: ElevenLabs' model id, or the speech pack's id on this computer. */
  readonly model: string;
  readonly needsKey: boolean;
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
    maxSpeakers: number;
    keyterms?: KeytermLimits;
  };
  /** The languages that can be chosen instead of Auto-detect, as `normalizeLanguage()` codes. */
  readonly languages: readonly string[];
  transcribe(
    input: TranscriptionInput,
    opts: { signal: AbortSignal; onProgress: (p: TranscriptionProgress) => void },
  ): Promise<TranscriptionRun>;
  verifyKey?(apiKey: string, signal?: AbortSignal): Promise<KeyCheckResult>;
}
