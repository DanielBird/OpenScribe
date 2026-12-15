import { describe, expect, it } from 'vitest';
import { validateList } from '../../../domain/glossary';
import { FOUNDRY_SPEECH_LIMITS, PARTS } from './limits';

describe('the limits of MAI-Transcribe', () => {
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
