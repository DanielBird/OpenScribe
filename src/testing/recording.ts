// Test-only helper: a recording whose length is known, so that a list doesn't read it. Not imported by the app.
import { newRecording, type ChosenRecording } from '../stores/recording';

export function probedRecording(file: File, durationSec: number | null = null): ChosenRecording {
  return { ...newRecording(file), durationSec, probing: false };
}
