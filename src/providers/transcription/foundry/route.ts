// How a recording gets to MAI-Transcribe is what the builds differ in (Phase 44, decision 1): the desktop app converts it
// (convertedRoute.ts), and the HTML file sends it as it is (wholeFileRoute.ts). provider.ts is the same for both.
import type { PartProgress, TranscriptionEngine, TranscriptionProgress } from '../types';
import type { RequestOptions } from './request';
import type { SendOutcome, SendRequest } from './send';
import type { StitchedWord } from './types';

export interface DeliverOptions extends Pick<SendRequest, 'reached'> {
  /** Only for a recording in parts. */
  part?: PartProgress;
}

/** What a run's requests share: the options, the clock, and `deliver`, which sends a file and reports its progress. */
export interface SpeechRun {
  options: RequestOptions;
  now: () => Date;
  signal: AbortSignal;
  onProgress(progress: TranscriptionProgress): void;
  deliver(form: FormData, bytes: number, opts: DeliverOptions): Promise<SendOutcome>;
}

/** A transcript before it becomes tokens. */
export interface SpeechTranscript {
  words: StitchedWord[];
  durationSec: number;
}

/** How a recording gets to MAI-Transcribe, and which recordings can. One for each build. */
export interface SpeechRoute {
  readonly limits: Pick<
    TranscriptionEngine['limits'],
    'maxFileBytes' | 'maxDurationSec' | 'accepts'
  >;
  transcribe(file: File, run: SpeechRun): Promise<SpeechTranscript>;
}
