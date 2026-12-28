// The last run on this computer: what Settings shows (Phase 36), and how the work laptop is measured. The job store has it.
import { shallowRef } from 'vue';
import { z } from '../lib/zod';
import type { TranscriptionRun, TranscriptionTimings } from '../providers/transcription/types';
import { readJson, removeKey, writeJson } from '../storage/local';

export interface LocalRunRecord {
  at: string; // ISO
  audioSec: number | null;
  timings: TranscriptionTimings;
}

const LAST_LOCAL_RUN_KEY = 'lastLocalRun';

/**
 * A card in the record: `{ name, nth }`, or the name alone from before audit GPU-6, which reads as the first card with
 * that name.
 */
const savedCard = z.union([
  z.object({ name: z.string(), nth: z.number().int().nonnegative() }),
  z.string().transform((name) => ({ name, nth: 0 })),
]);

const LocalRunSchema = z.object({
  at: z.string(),
  audioSec: z.number().nullable(),
  timings: z.object({
    decodeSec: z.number(),
    wordsSec: z.number(),
    speakersSec: z.number(),
    totalSec: z.number(),
    threads: z.number().nullable(),
    // A run saved before Phase 37 has none: it ran on the processor.
    device: savedCard.nullable().catch(null),
    peakMemoryBytes: z.number().nullable(),
    // A run saved before audit GPU-3 has none: it didn't fall back, or doesn't say.
    fellBack: z.object({ device: savedCard, reason: z.string() }).nullable().catch(null),
  }),
});

function loadLastLocalRun(): LocalRunRecord | null {
  const parsed = LocalRunSchema.safeParse(readJson<unknown>('local', LAST_LOCAL_RUN_KEY, null));
  return parsed.success ? parsed.data : null;
}

export function createLastLocalRun() {
  const last = shallowRef<LocalRunRecord | null>(loadLastLocalRun());

  /** Remembers how long `run` took, if its engine measured it. */
  function record({ timings, audioDurationSec }: TranscriptionRun): void {
    if (!timings) return;
    last.value = { at: new Date().toISOString(), audioSec: audioDurationSec, timings };
    writeJson('local', LAST_LOCAL_RUN_KEY, last.value);
  }

  function clear(): void {
    last.value = null;
    removeKey('local', LAST_LOCAL_RUN_KEY);
  }

  return { last, record, clear };
}
