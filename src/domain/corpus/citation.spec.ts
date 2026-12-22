import { describe, expect, it } from 'vitest';
import { formatCitation, formatCitations, turnSource, type CitationParts } from './citation';
import type { SessionText, SessionTurn } from './sessionText';

const QUOTE: CitationParts = {
  text: 'I just put them on the charger by the bed.',
  speakerLabel: 'Anna (P02)',
  start: 2472.6,
  sessionTitle: 'P02 – home visit, Lyon',
  translatedFrom: null,
};

describe('formatCitation', () => {
  it('gives the quote, speaker, time and session', () => {
    expect(formatCitation(QUOTE)).toBe(
      '"I just put them on the charger by the bed." — Anna (P02), 00:41:12, P02 – home visit, Lyon',
    );
  });

  it('says when the text is a translation, naming the original language', () => {
    expect(formatCitation({ ...QUOTE, translatedFrom: 'fra' })).toBe(
      '"I just put them on the charger by the bed." — Anna (P02), 00:41:12, P02 – home visit, Lyon ' +
        '(translated from French)',
    );
    expect(formatCitation({ ...QUOTE, translatedFrom: 'de' })).toMatch(
      /\(translated from German\)$/,
    );
  });

  it('keeps a quote on one line', () => {
    const citation = formatCitation({
      ...QUOTE,
      text: ' Charger\nby the bed. ',
      speakerLabel: 'Anna\n',
      sessionTitle: 'P02\r\nLyon',
    });
    expect(citation).toBe('"Charger by the bed." — Anna, 00:41:12, P02 Lyon');
  });
});

describe('turnSource', () => {
  const turn = (over: Partial<SessionTurn> = {}): SessionTurn => ({
    id: 't1',
    speakerId: 'A',
    start: 65,
    text: 'Jede Nacht.',
    en: null,
    ...over,
  });
  const session = (languageCode: string): SessionText => ({
    sessionId: 's',
    recordingName: 'r.mp3',
    recordedAt: 0,
    durationSec: null,
    languageCode,
    speakers: [{ id: 'A', label: 'Anna\n(P02)' }],
    turns: [],
    transcriptHash: 'h',
  });

  it('names the speaker, the time and the language of a translated turn', () => {
    expect(turnSource(session('de'), turn({ en: 'Every night.' }))).toEqual({
      speakerLabel: 'Anna (P02)',
      start: 65,
      translatedFrom: 'de',
    });
  });

  it("isn't a translation without English, or in an English session that was translated (D68)", () => {
    expect(turnSource(session('de'), turn()).translatedFrom).toBeNull();
    expect(turnSource(session('en'), turn({ en: 'Every night.' })).translatedFrom).toBeNull();
  });

  it("falls back to the id of a speaker the session doesn't list", () => {
    expect(turnSource(session('de'), turn({ speakerId: 'B' })).speakerLabel).toBe('B');
  });
});

describe('formatCitations', () => {
  it('separates quotes with a blank line', () => {
    const second = { ...QUOTE, text: 'Every night.', start: 65, translatedFrom: 'fr' };
    expect(formatCitations([QUOTE, second])).toBe(
      `${formatCitation(QUOTE)}\n\n"Every night." — Anna (P02), 00:01:05, P02 – home visit, Lyon (translated from French)`,
    );
  });

  it('gives an empty string for no quotes', () => {
    expect(formatCitations([])).toBe('');
  });
});
