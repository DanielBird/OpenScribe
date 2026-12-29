import { describe, expect, it, vi } from 'vitest';
import { validateList } from '../../../domain/glossary';
import { convertedRoute } from './convertedRoute';
import { FOUNDRY_SPEECH_LIMITS, PARTS } from './limits';
import { createFoundryProvider } from './provider';
import { wholeFileRoute } from './wholeFileRoute';

const keyterms = {
  maxTerms: 10_000,
  maxChars: Infinity,
  maxWords: Infinity,
  forbiddenChars: '',
  maxTotalWords: 10_000,
};

describe('the limits of MAI-Transcribe', () => {
  it('in the desktop app are 10 hours of any format and size', () => {
    const provider = createFoundryProvider(convertedRoute({ prepare: vi.fn<() => never>() }));
    expect(provider.limits).toStrictEqual({
      maxFileBytes: Infinity,
      maxDurationSec: 36_000,
      minDurationSec: 0.1,
      maxSpeakers: 35,
      keyterms,
    });
  });

  it('in the HTML file are 2 hours and 249 MB, of the formats Microsoft takes', () => {
    expect(createFoundryProvider(wholeFileRoute()).limits).toStrictEqual({
      maxFileBytes: 249_000_000,
      maxDurationSec: 7200,
      minDurationSec: 0.1,
      maxSpeakers: 35,
      keyterms,
      accepts: {
        extensions: ['wav', 'wave', 'mp3', 'mpga', 'flac', 'ogg', 'oga', 'opus'],
        error:
          "Microsoft Foundry can't take this format here. Convert the file to MP3, or choose ElevenLabs.",
      },
    });
  });

  it('leave room for every speaker’s clip in the longest part', () => {
    const { newSec, overlapSec, clipSec, gapSec, wholeSec } = PARTS;
    const clips = FOUNDRY_SPEECH_LIMITS.maxSpeakers * (clipSec + gapSec);
    expect(newSec + overlapSec + clips).toBeLessThanOrEqual(wholeSec);
  });

  it('limit the glossary by its words in total, not by its terms', () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
    const terms = [long, 'has [brackets]', ...Array.from({ length: 9_939 }, (_, i) => `t${i}`)];
    const { valid, invalid, overLimit } = validateList(terms, FOUNDRY_SPEECH_LIMITS.keyterms);
    expect(invalid).toEqual([]);
    expect(valid).toHaveLength(9_940);
    expect(overLimit).toEqual(['t9938']);
  });
});
