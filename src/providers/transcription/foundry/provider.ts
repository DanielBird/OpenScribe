// MAI-Transcribe-2.5 in the user's Microsoft Foundry resource (DECISIONS.md D66; Phase 42): a third
// TranscriptionProvider, in the desktop app only. The app converts the recording on this computer, and this sends it in
// one piece or in parts, and joins the replies.
import { ProviderError } from '../../errors';
import type { PartProgress, TranscriptionProgress, TranscriptionProvider } from '../types';
import { FoundryAudioError, type FoundryAudioBridge, type PreparedAudio } from './bridge';
import {
  audioError,
  FOUNDRY_SPEECH_MESSAGES,
  gaveUpError,
  maybeTooLong,
  oggOpusError,
  speechAborted,
  speechError,
} from './errors';
import { FOUNDRY_LANGUAGES, fromFoundryLocale } from './languages';
import { FOUNDRY_SPEECH_LIMITS, FOUNDRY_SPEECH_MODEL, PARTS } from './limits';
import { mainLanguage, readReply, toTokens } from './mapper';
import {
  durationOf,
  firstNewSec,
  partBlob,
  partsLeft,
  planPart,
  wholePart,
  type Part,
} from './parts';
import { buildFormData, type RequestOptions } from './request';
import { send, wait, type SendOutcome, type SendRequest, type Wait } from './send';
import { stitch } from './stitch';
import { postSpeech, type SpeechPost } from './transport';
import type { StitchedWord } from './types';

export interface FoundryProviderDeps {
  post?: SpeechPost;
  pause?: Wait;
  now?: () => Date;
}

/** A transcript before it becomes tokens. */
interface Transcript {
  words: StitchedWord[];
  durationSec: number;
}

/** What every request of one run shares. `deliver` sends a file and reports its progress. */
interface Run {
  options: RequestOptions;
  now: () => Date;
  deliver(form: FormData, bytes: number, opts: DeliverOptions): Promise<SendOutcome>;
}

interface DeliverOptions extends Pick<SendRequest, 'reached'> {
  /** Only for a recording in parts. */
  part?: PartProgress;
}

export function createFoundryProvider(
  bridge: FoundryAudioBridge,
  { post = postSpeech, pause = wait, now = () => new Date() }: FoundryProviderDeps = {},
): TranscriptionProvider {
  return {
    id: 'foundry',
    model: FOUNDRY_SPEECH_MODEL,
    // `needsKey` means the ElevenLabs key. Foundry's comes in `foundry`.
    needsKey: false,
    supports: { keyterms: true, zeroRetention: false, numSpeakers: true, autoDetect: true },
    limits: FOUNDRY_SPEECH_LIMITS,
    languages: FOUNDRY_LANGUAGES.map(fromFoundryLocale),

    async transcribe(input, { signal, onProgress }) {
      const { foundry: connection, file } = input;
      if (!connection) {
        throw new ProviderError('validation', FOUNDRY_SPEECH_MESSAGES.notSetUp, {
          fixIn: 'settings',
        });
      }
      const run: Run = {
        options: input,
        now,
        deliver: (form, bytes, { reached, part }) =>
          send(
            { connection, form, signal, reached, ...uploadProgress(onProgress, bytes, part) },
            post,
            pause,
          ),
      };
      try {
        onProgress({ phase: 'converting', doneSec: 0, totalSec: null });
        const audio = await prepare(bridge, file, signal, onProgress);
        const { words, durationSec } = await (audio
          ? inParts(run, audio).finally(() => audio.release())
          : inOnePiece(run, file));
        return {
          providerTranscriptId: null,
          languageCode: mainLanguage(words),
          languageProbability: null,
          audioDurationSec: durationSec,
          tokens: toTokens(words),
        };
      } catch (err) {
        if (signal.aborted) throw speechAborted();
        if (err instanceof ProviderError) throw err;
        if (err instanceof FoundryAudioError) throw audioError(err);
        const detail = err instanceof Error ? err.message : undefined;
        throw new ProviderError('unknown', FOUNDRY_SPEECH_MESSAGES.unexpected, { detail });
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

/** One file's progress: `uploading` from 0, then `processing`. A file sent again goes through both again. */
function uploadProgress(
  onProgress: (p: TranscriptionProgress) => void,
  bytes: number,
  part: PartProgress | undefined,
): Pick<SendRequest, 'onUpload' | 'onUploaded'> {
  const which = part ? { part } : {};
  const onUpload = (loaded: number, total: number) =>
    onProgress({ phase: 'uploading', loaded, total: total || bytes, ...which });
  onUpload(0, bytes);
  return { onUpload, onUploaded: () => onProgress({ phase: 'processing', ...which }) };
}

/** Ogg Opus, whole: DeScribe can't cut it. */
async function inOnePiece({ deliver, options, now }: Run, file: File): Promise<Transcript> {
  const audio = file.slice(0, file.size, 'audio/ogg');
  const outcome = await deliver(buildFormData(audio, 'audio.ogg', options), audio.size, {
    reached: false,
  });
  if (!outcome.ok) throw oggOpusError(outcome.failure, outcome.secret, now());
  const { words, durationSec } = readReply(outcome.bodyText);
  return { words: stitch([], wholePart(), words, options.numSpeakers), durationSec };
}

/** The converted recording, one part after another: a part's lead-in needs the speakers of those before it. */
async function inParts(run: Run, audio: PreparedAudio): Promise<Transcript> {
  const { options, now } = run;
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
      words = stitch(words, part, readReply(outcome.bodyText).words, options.numSpeakers);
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
  { deliver, options }: Run,
  audio: PreparedAudio,
  part: Part,
  opts: DeliverOptions,
): Promise<SendOutcome> {
  const blob = await partBlob(audio, part);
  return deliver(buildFormData(blob, 'audio.wav', options), blob.size, opts);
}
