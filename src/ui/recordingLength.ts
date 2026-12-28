import { formatTimestamp } from '../domain/transcript';
import type { ChosenRecording } from '../stores/recording';

type Length = Pick<ChosenRecording, 'durationSec' | 'probing'>;

const text = (sec: number | null) => (sec === null ? 'unknown' : formatTimestamp(sec));

/** A chosen recording's length, as Setup and the order window show it. */
export function lengthText({ probing, durationSec }: Length): string {
  return probing ? 'Checking…' : text(durationSec);
}

/** The length of all of them. One unknown length makes it unknown. */
export function totalLengthText(entries: readonly Length[]): string {
  if (entries.some((entry) => entry.probing)) return 'Checking…';
  return text(
    entries.reduce<number | null>(
      (sum, { durationSec }) => (sum === null || durationSec === null ? null : sum + durationSec),
      0,
    ),
  );
}
