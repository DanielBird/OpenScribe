import { describe, expect, it } from 'vitest';
import { FUTURE_FIELD } from '../testing/projectSeed';
import {
  makeDoc,
  makeJoinedDoc,
  withFutureFields,
  withSourceHashes,
  withTranslation,
} from '../testing/transcriptDoc';
import { TranscriptDocSchema } from './schemas';

describe('TranscriptDocSchema', () => {
  it('keeps fields a newer build added, at every level (D38)', () => {
    const doc = withFutureFields(withTranslation(makeDoc()));
    expect(TranscriptDocSchema.parse(structuredClone(doc))).toEqual(doc);
  });

  it('reads the files of a session, and keeps what a newer build added to them (D92)', () => {
    const doc = withFutureFields(makeJoinedDoc());
    expect(doc.source.files?.[1]).toMatchObject(FUTURE_FIELD);
    expect(TranscriptDocSchema.parse(structuredClone(doc))).toEqual(doc);
    expect(TranscriptDocSchema.parse(makeDoc()).source).not.toHaveProperty('files');
  });

  it('reads a translation with or without the hashes of what it was made from (D39)', () => {
    const before = withTranslation(makeDoc());
    expect(TranscriptDocSchema.parse(structuredClone(before))).toEqual(before);
    const after = withSourceHashes(before);
    expect(TranscriptDocSchema.parse(structuredClone(after))).toEqual(after);
    expect(after.translations.en?.sourceHashes).toBeDefined();
  });

  it('reads a transcript with or without terms for its translation (D98)', () => {
    const doc = makeDoc();
    expect(TranscriptDocSchema.parse(structuredClone(doc))).not.toHaveProperty('translationTerms');
    const withTerms = { ...doc, translationTerms: ['Oticon'] };
    expect(TranscriptDocSchema.parse(structuredClone(withTerms))).toEqual(withTerms);
    expect(TranscriptDocSchema.safeParse({ ...doc, translationTerms: [1] }).success).toBe(false);
  });

  it('reads a transcript from any engine, known or not (D52)', () => {
    const doc = makeDoc();
    const by = (provider: string, model: string) => ({
      ...doc,
      request: { ...doc.request, provider, model },
    });
    for (const provider of ['elevenlabs', 'local', 'a-later-engine']) {
      const made = by(provider, 'm1');
      expect(TranscriptDocSchema.parse(structuredClone(made))).toEqual(made);
    }
    expect(TranscriptDocSchema.safeParse(by('', 'm1')).success).toBe(false);
  });

  it('reads a translation from any provider, known or not (D63)', () => {
    const doc = withTranslation(makeDoc());
    const by = (provider: string) => ({
      ...doc,
      translations: { en: { ...doc.translations.en!, provider } },
    });
    for (const provider of ['claude', 'gemini', 'local', 'a-later-provider']) {
      const made = by(provider);
      expect(TranscriptDocSchema.parse(structuredClone(made))).toEqual(made);
    }
    expect(TranscriptDocSchema.safeParse(by('')).success).toBe(false);
  });

  it('still rejects a doc whose known fields are wrong', () => {
    const doc = withFutureFields(makeDoc());
    const turns = [{ ...doc.turns[0], start: 'soon' }];
    expect(TranscriptDocSchema.safeParse({ ...doc, turns }).success).toBe(false);
  });
});
