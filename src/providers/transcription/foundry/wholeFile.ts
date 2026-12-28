// A file sent as it is, in one request: every recording in the HTML file (Phase 44), and Ogg Opus in the desktop app.
import { wholeFileError, type WholeFileWords } from './errors';
import type { SpeechFormat } from './format';
import { readReply } from './mapper';
import { wholePart } from './parts';
import { buildFormData } from './request';
import type { SpeechRun, SpeechTranscript } from './route';
import { stitch } from './stitch';

const MIME_TYPES: Record<SpeechFormat, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
};

/** `file` goes from disk as a slice, never read into memory here. `words` are the route's own, for a failure. */
export async function sendWhole(
  file: File,
  format: SpeechFormat,
  { deliver, options, now }: SpeechRun,
  words: WholeFileWords,
): Promise<SpeechTranscript> {
  const audio = file.slice(0, file.size, MIME_TYPES[format]);
  const form = buildFormData(audio, `audio.${format}`, options);
  const outcome = await deliver(form, audio.size, { reached: false });
  if (!outcome.ok) throw wholeFileError(outcome.failure, outcome.secret, now(), words);
  const reply = readReply(outcome.bodyText);
  return { words: stitch([], wholePart(), reply.words), durationSec: reply.durationSec };
}
