// The HTML file's route to MAI-Transcribe (Phase 44, decisions 2 to 5): the recording as it is, in one request.
import { ProviderError } from '../../errors';
import { FOUNDRY_SPEECH_MESSAGES } from './errors';
import { audioFormatOf } from './format';
import { WHOLE_FILE_LIMITS } from './limits';
import type { SpeechRoute } from './route';
import { sendWhole } from './wholeFile';

const HEAD_BYTES = 4096;

export function wholeFileRoute(): SpeechRoute {
  const { wrongFormat, onePiece, unreadable } = FOUNDRY_SPEECH_MESSAGES;
  return {
    limits: {
      ...WHOLE_FILE_LIMITS,
      accepts: { extensions: ['wav', 'mp3', 'flac', 'ogg', 'opus'], error: wrongFormat },
    },
    async transcribe(file, run) {
      const format = audioFormatOf(await readHead(file));
      if (!format) throw new ProviderError('validation', wrongFormat);
      return sendWhole(file, format, run, { onePiece, unreadable });
    },
  };
}

/** The browser refuses to read a file that was moved, deleted or changed after it was chosen. */
async function readHead(file: File): Promise<Uint8Array> {
  try {
    return new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  } catch (err) {
    const detail = err instanceof Error ? err.name : undefined;
    throw new ProviderError('validation', FOUNDRY_SPEECH_MESSAGES.gone, { detail });
  }
}
