import { describe, expect, it } from 'vitest';
import twoSpeakers from '../../fixtures/elevenlabs/two-speakers-short.json';
import { toNormalized } from '../providers/transcription/elevenlabs/mapper';
import { createFinishedFiles, type Asked } from './finishedFiles';

const RESULT = toNormalized(twoSpeakers);
const OTHER = { ...RESULT, providerTranscriptId: 'other' };
const file = (name = 'part1.mp3') => new File(['x'], name, { lastModified: 1 });

const ASKED: Asked = {
  provider: 'local',
  model: 'm1',
  languageHint: 'de',
  numSpeakers: null,
  zeroRetention: false,
  keyterms: ['Oticon', 'Widex'],
  cleanUp: true,
};
/** One change for each field: a new field doesn't compile until it is here. */
const CHANGED: { [K in keyof Asked]: Asked[K] } = {
  provider: 'elevenlabs',
  model: 'm2',
  languageHint: 'fr',
  numSpeakers: 2,
  zeroRetention: true,
  keyterms: ['Oticon'],
  cleanUp: false,
};

describe('finished files', () => {
  it('finds a result by the file itself and an equal request', () => {
    const finished = createFinishedFiles();
    const a = file();
    expect(finished.waiting.value).toBe(false);
    finished.remember(a, ASKED, RESULT);
    expect(finished.waiting.value).toBe(true);
    expect(finished.find(a, { ...ASKED, keyterms: [...ASKED.keyterms] })).toBe(RESULT);
    expect(finished.find(file(), ASKED)).toBeNull(); // the same name, size and date
  });

  it.each(Object.entries(CHANGED))('finds nothing with another %s', (key, value) => {
    const finished = createFinishedFiles();
    const a = file();
    finished.remember(a, ASKED, RESULT);
    expect(finished.find(a, { ...ASKED, [key]: value })).toBeNull();
  });

  it('finds a result with the same terms in another order, but not with another term', () => {
    const finished = createFinishedFiles();
    const a = file();
    finished.remember(a, ASKED, RESULT);
    expect(finished.find(a, { ...ASKED, keyterms: ['Widex', 'Oticon'] })).toBe(RESULT);
    expect(finished.find(a, { ...ASKED, keyterms: ['Oticon', 'Demant'] })).toBeNull();
  });

  it('counts the finished files that were asked for in another way', () => {
    const finished = createFinishedFiles();
    const [a, b, c] = [file('a.mp3'), file('b.mp3'), file('c.mp3')];
    finished.remember(a, ASKED, RESULT);
    finished.remember(b, { ...ASKED, languageHint: 'fr' }, RESULT);
    const all = new Set([a, b, c]); // c isn't finished
    expect(finished.countOutdated(all, ASKED)).toBe(1);
    expect(finished.countOutdated(all, { ...ASKED, keyterms: [] })).toBe(2);
    expect(finished.countOutdated(new Set([a, c]), ASKED)).toBe(0);
  });

  it('keeps one result for each file, the last', () => {
    const finished = createFinishedFiles();
    const a = file();
    finished.remember(a, ASKED, RESULT);
    finished.remember(a, { ...ASKED, languageHint: 'fr' }, OTHER);
    expect(finished.find(a, ASKED)).toBeNull();
    expect(finished.find(a, { ...ASKED, languageHint: 'fr' })).toBe(OTHER);
  });

  it('forgets the files that aren’t needed, or all', () => {
    const finished = createFinishedFiles();
    const [a, b] = [file('a.mp3'), file('b.mp3')];
    finished.remember(a, ASKED, RESULT);
    finished.remember(b, ASKED, RESULT);
    finished.keepOnly(new Set([b, file('c.mp3')]));
    expect([finished.find(a, ASKED), finished.find(b, ASKED)]).toEqual([null, RESULT]);
    finished.clear();
    expect(finished.waiting.value).toBe(false);
  });
});
