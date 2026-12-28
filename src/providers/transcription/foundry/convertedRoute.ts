// The desktop app's route to MAI-Transcribe (Phase 42, decisions 6 and 15): the app converts the recording on this
// computer, and this sends it in one piece or in parts, and joins the replies.
import type { TranscriptionProgress } from '../types';
import { FoundryAudioError, type FoundryAudioBridge, type PreparedAudio } from './audio';
import {
  audioError,
  FOUNDRY_SPEECH_MESSAGES,
  gaveUpError,
  maybeTooLong,
  speechError,
} from './errors';
import { CONVERTED_LIMITS, PARTS } from './limits';
import { readReply } from './mapper';
import { durationOf, firstNewSec, partBlob, partsLeft, planPart, type Part } from './parts';
import { buildFormData } from './request';
import type { DeliverOptions, SpeechRoute, SpeechRun, SpeechTranscript } from './route';
import type { SendOutcome } from './send';
import { stitch } from './stitch';
import type { StitchedWord } from './types';
import { sendWhole } from './wholeFile';

export function convertedRoute(bridge: FoundryAudioBridge): SpeechRoute {
  return {
    limits: CONVERTED_LIMITS,
    async transcribe(file, run) {
      const { signal, onProgress } = run;
      try {
        onProgress({ phase: 'converting', doneSec: 0, totalSec: null });
        const audio = await prepare(bridge, file, signal, onProgress);
        // Ogg Opus goes whole: DeScribe can't cut it.
        return await (audio
          ? inParts(run, audio).finally(() => audio.release())
          : sendWhole(file, 'ogg', run, { onePiece: FOUNDRY_SPEECH_MESSAGES.oggOpus }));
      } catch (err) {
        throw err instanceof FoundryAudioError ? audioError(err) : err;
      }
    },
  };
}

/** The converted recording, or null for Ogg Opus, which Windows can't read and MAI takes as it is. */
async function prepare(
  bridge: FoundryAudioBridge,
  file: File,
  signal: AbortSignal,
  onProgress: (p: TranscriptionProgress) => void,
): Promise<PreparedAudio | null> {
  try {
    return await bridge.prepare(file, {
      signal,
      onProgress: (progress) => onProgress({ phase: 'converting', ...progress }),
    });
  } catch (err) {
    if (err instanceof FoundryAudioError && err.kind === 'ogg-opus') return null;
    throw err;
  }
}

/** The converted recording, one part after another: a part's lead-in needs the speakers of those before it. */
async function inParts(run: SpeechRun, audio: PreparedAudio): Promise<SpeechTranscript> {
  const { now } = run;
  const durationSec = durationOf(audio);
  let words: StitchedWord[] = [];
  let maxNewSec = firstNewSec(audio);
  let from = 0;
  let index = 1;
  let reached = false;
  while (from < durationSec) {
    const part = planPart(audio, from, maxNewSec, words);
    const of = index - 1 + partsLeft(audio, from, maxNewSec);
    const which = of > 1 ? { index, of } : undefined;
    const outcome = await sendPart(run, audio, part, { reached, part: which });
    reached ||= outcome.ok || outcome.failure.status !== 0;
    if (outcome.ok) {
      words = stitch(words, part, readReply(outcome.bodyText).words);
      from = part.newTo;
      index++;
      continue;
    }

    const { failure, secret } = outcome;
    if (!maybeTooLong(failure)) throw speechError(failure, secret, now());
    const newSec = part.newTo - part.newFrom;
    if (newSec <= PARTS.minNewSec) {
      const name = `part ${index} of ${of}, ${Math.round(newSec / 60)} min`;
      throw gaveUpError(failure, name, secret);
    }
    // Telling speakers apart may be what fails over this length: less new audio for the rest of the run.
    maxNewSec = Math.max(PARTS.minNewSec, newSec / 2);
  }
  return { words, durationSec };
}

/** In a function of its own, so that the part's audio can be let go before the next is read. */
async function sendPart(
  { deliver, options }: SpeechRun,
  audio: PreparedAudio,
  part: Part,
  opts: DeliverOptions,
): Promise<SendOutcome> {
  const blob = await partBlob(audio, part);
  return deliver(buildFormData(blob, 'audio.wav', options), blob.size, opts);
}
