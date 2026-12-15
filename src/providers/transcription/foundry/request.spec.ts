import { describe, expect, it } from 'vitest';
import { buildDefinition, buildFormData, type RequestOptions } from './request';

const options = (overrides: Partial<RequestOptions> = {}): RequestOptions => ({
  languageHint: 'auto',
  numSpeakers: null,
  keyterms: [],
  ...overrides,
});

const ALWAYS = {
  profanityFilterMode: 'None',
  enhancedMode: {
    enabled: true,
    model: 'MAI-Transcribe-2.5',
    modelOptions: { timestamps: 'word', transcribeStyle: 'verbatim' },
  },
};

describe('the definition', () => {
  it('leaves out what is not set', () => {
    expect(buildDefinition(options())).toEqual({ diarization: { enabled: true }, ...ALWAYS });
  });

  it('names the language, the speakers and the glossary', () => {
    const set = options({ languageHint: 'no', numSpeakers: 3, keyterms: ['Oticon', 'real ear'] });
    expect(buildDefinition(set)).toEqual({
      locales: ['nb'],
      diarization: { enabled: true, maxSpeakers: 3 },
      phraseList: { phrases: ['Oticon', 'real ear'] },
      ...ALWAYS,
    });
  });

  it('doesn’t look for speakers when there is one', () => {
    expect(buildDefinition(options({ numSpeakers: 1 })).diarization).toEqual({ enabled: false });
  });
});

describe('the form', () => {
  it('has the audio under a fixed name, and the definition as JSON', async () => {
    const form = buildFormData(new Blob(['RIFF']), 'audio.wav', options({ languageHint: 'de' }));
    expect([...form.keys()]).toEqual(['audio', 'definition']);
    const audio = form.get('audio') as File;
    expect([audio.name, await audio.text()]).toEqual(['audio.wav', 'RIFF']);
    expect(JSON.parse(form.get('definition') as string)).toMatchObject({ locales: ['de'] });
  });
});
