// Transcription on this computer (DECISIONS.md D50, D51, D53): a second TranscriptionProvider. The engine runs in the
// desktop app's Rust side, through the injected bridge; this maps its result to NormalizedTokens, so segmentation, the
// doc, playback, translation, export and projects don't know which engine ran.
import { cardLabel, type GpuChoice } from '../../../domain/gpuCard';
import { ProviderError } from '../../errors';
import type { TranscriptionProvider } from '../types';
import { LocalSttError, toLocalError, type LocalSttBridge } from './bridge';
import { toProviderError } from './errors';
import { localLimits, localPack } from './limits';
import { toTokens } from './mapper';

export interface LocalSetup {
  /** The graphics card to run on; `null` is the processor (Phase 37). */
  device: GpuChoice | null;
  /** Drop fillers and doubled words, which Parakeet writes (DECISIONS.md D53). */
  cleanUp: boolean;
}

export function createLocalProvider(bridge: LocalSttBridge): TranscriptionProvider<LocalSetup> {
  return {
    id: 'local',
    model: localPack().id,
    // Parakeet detects the language but doesn't report it, so a transcript made on Auto-detect would have none
    // (Phase 34): Setup asks for one instead.
    supports: { keyterms: false, zeroRetention: false, numSpeakers: false, autoDetect: false },
    limits: localLimits(),
    languages: localPack().languages,

    async transcribe(input, { device, cleanUp }, { signal, onProgress }) {
      onProgress({ phase: 'preparing' });
      try {
        // The engine takes neither: Parakeet detects the language itself and the C API ignores the number of
        // speakers (Phase 33). The hint still becomes the doc's language when the engine reports none.
        const result = await bridge.transcribe(
          input.file,
          {
            languageHint: input.languageHint,
            numSpeakers: input.numSpeakers,
            device,
          },
          { signal, onProgress },
        );
        if (signal.aborted) throw new LocalSttError('cancelled', 'cancelled');
        return {
          providerTranscriptId: null,
          languageCode: result.language ?? '',
          languageProbability: null,
          audioDurationSec: result.durationSec,
          tokens: toTokens(result.words, result.speakerSegments, { cleanUp }),
          timings: result.timings,
        };
      } catch (error) {
        if (error instanceof ProviderError) throw error;
        const local = signal.aborted
          ? new LocalSttError('cancelled', 'cancelled')
          : toLocalError(error);
        throw toProviderError(local, {
          fileName: input.file.name,
          card: device ? cardLabel(device) : null,
        });
      }
    },
  };
}
