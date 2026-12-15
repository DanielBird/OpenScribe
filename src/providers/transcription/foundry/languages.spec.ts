import { describe, expect, it } from 'vitest';
import { normalizeLanguage } from '../../../domain/transcript';
import { ELEVENLABS_LANGUAGES } from '../elevenlabs/languages';
import { FOUNDRY_LANGUAGES, fromFoundryLocale, toFoundryLanguage } from './languages';

describe('MAI-Transcribe’s languages', () => {
  it('has 65', () => {
    expect(new Set(FOUNDRY_LANGUAGES).size).toBe(65);
  });

  it.each(FOUNDRY_LANGUAGES)('%s becomes a code DeScribe keeps, and back', (code) => {
    const ours = fromFoundryLocale(code);
    expect(normalizeLanguage(ours)).toBe(ours);
    expect(toFoundryLanguage(ours)).toBe(code);
  });

  it('keeps a choice made for ElevenLabs, Norwegian included, except Belarusian', () => {
    const ours = new Set(FOUNDRY_LANGUAGES.map(fromFoundryLocale));
    const lost = ELEVENLABS_LANGUAGES.map(normalizeLanguage).filter((code) => !ours.has(code));
    expect(lost).toEqual(['be']);
  });

  it.each([
    ['en-US', 'en'],
    ['en-us', 'en'],
    ['nb-NO', 'no'],
    ['', ''],
  ])('reads the locale "%s" as "%s"', (locale, code) => {
    expect(fromFoundryLocale(locale)).toBe(code);
  });
});
