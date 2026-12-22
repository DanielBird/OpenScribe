import { describe, expect, it } from 'vitest';
import { hashParts } from '../hash';
import { mergeSameName } from '../speakers';
import {
  makeDoc,
  TEST_TRANSLATION_TEXTS,
  withEditedTurn,
  withSourceHashes,
  withTranslation,
} from '../../testing/transcriptDoc';
import type { TranscriptDoc } from '../transcript';
import {
  englishText,
  isEnglishSession,
  isTranslatedSession,
  lacksEnglish,
  SESSION_TEXT_VERSION,
  toSessionText,
  transcriptHash,
  turnsWithoutEnglish,
} from './sessionText';

/** `makeDoc()` with its language set to English. */
function englishDoc(): TranscriptDoc {
  const doc = makeDoc();
  return { ...doc, result: { ...doc.result, languageCode: 'eng' } };
}

describe('toSessionText', () => {
  it('keeps what search, cards and quotes need', () => {
    const doc = makeDoc();
    const session = toSessionText(doc);
    expect(session).toMatchObject({
      sessionId: doc.id,
      recordingName: 'interview.mp3',
      recordedAt: 1_760_000_000_000,
      durationSec: 16.6,
      languageCode: 'deu',
      speakers: doc.speakers,
      transcriptHash: transcriptHash(doc),
    });
    expect(session.turns).toHaveLength(doc.turns.length);
    expect(session.turns[0]).toEqual({
      id: 't1',
      speakerId: doc.turns[0]?.speakerId,
      start: doc.turns[0]?.start,
      text: doc.turns[0]?.text,
      en: null,
    });
  });

  // The text cache keeps this between builds. If this fails, raise SESSION_TEXT_VERSION and put the new values here.
  it('has a new version whenever what it makes changes', () => {
    const docs = [
      makeDoc(),
      withTranslation(makeDoc()),
      withTranslation(englishDoc()),
      withEditedTurn(withSourceHashes(withTranslation(makeDoc())), 't1', 'Changed.'),
    ];
    const made = hashParts(docs.map((doc) => JSON.stringify(toSessionText(doc))));
    expect({ version: SESSION_TEXT_VERSION, made }).toEqual({ version: 1, made: '129053dcc6f604' });
  });

  it('drops the word timings', () => {
    const session = toSessionText(makeDoc());
    for (const turn of session.turns) expect(turn).not.toHaveProperty('words');
    expect(JSON.stringify(session)).not.toContain('logprob');
  });

  it('falls back to the probed duration', () => {
    const doc = makeDoc();
    const session = toSessionText({ ...doc, result: { ...doc.result, audioDurationSec: null } });
    expect(session.durationSec).toBe(17.5);
  });

  it('copies the speakers', () => {
    const doc = makeDoc();
    expect(toSessionText(doc).speakers[0]).not.toBe(doc.speakers[0]);
  });

  describe('a German session', () => {
    it('without a translation has no English text', () => {
      const session = toSessionText(makeDoc());
      expect(isEnglishSession(session)).toBe(false);
      expect(isTranslatedSession(session)).toBe(false);
      for (const turn of session.turns) {
        expect(turn.en).toBeNull();
        expect(englishText(session, turn)).toBeNull();
      }
    });

    it('with a translation takes its English text from the translation', () => {
      const session = toSessionText(withTranslation(makeDoc()));
      expect(isTranslatedSession(session)).toBe(true);
      for (const turn of session.turns) {
        expect(turn.en).toBe(TEST_TRANSLATION_TEXTS[turn.id]);
        expect(englishText(session, turn)).toBe(TEST_TRANSLATION_TEXTS[turn.id]);
      }
      expect(lacksEnglish(session)).toBe(false);
    });

    it('has no English text for a turn changed since it was translated (D39)', () => {
      const doc = withEditedTurn(withSourceHashes(withTranslation(makeDoc())), 't3', 'Wie lange?');
      const session = toSessionText(doc);
      const changed = session.turns.find((turn) => turn.id === 't3')!;
      expect(changed.en).toBeNull();
      expect(englishText(session, changed)).toBeNull();
      expect(session.turns.filter((turn) => turn.en !== null)).toHaveLength(4);
      expect(isTranslatedSession(session)).toBe(true);
      expect(lacksEnglish(session)).toBe(true);
    });

    it('keeps the English of a translation from before D39, which has no hashes', () => {
      const session = toSessionText(withEditedTurn(withTranslation(makeDoc()), 't3', 'Wie lange?'));
      expect(session.turns.every((turn) => turn.en !== null)).toBe(true);
    });

    it('without a translation lacks English', () => {
      expect(lacksEnglish(toSessionText(makeDoc()))).toBe(true);
    });
  });

  describe('an English session', () => {
    it('uses its own text as the English text', () => {
      const session = toSessionText(englishDoc());
      expect(isEnglishSession(session)).toBe(true);
      expect(isTranslatedSession(session)).toBe(false);
      for (const turn of session.turns) {
        expect(turn.en).toBeNull();
        expect(englishText(session, turn)).toBe(turn.text);
      }
      expect(lacksEnglish(session)).toBe(false);
    });

    it('uses a translation, made for the other language in it (D68)', () => {
      const session = toSessionText(withTranslation(englishDoc()));
      // Its quotes aren't "translated from English".
      expect(isTranslatedSession(session)).toBe(false);
      expect(lacksEnglish(session)).toBe(false);
      for (const turn of session.turns) {
        expect(englishText(session, turn)).toBe(TEST_TRANSLATION_TEXTS[turn.id]);
      }
    });

    it('lacks English once a translated turn has changed (D68)', () => {
      const doc = withSourceHashes(withTranslation(englishDoc()));
      expect(lacksEnglish(toSessionText(withEditedTurn(doc, 't3', 'Wie lange?')))).toBe(true);
    });

    it.each(['en', 'eng', 'en-GB', 'EN'])('recognises the language code %s', (languageCode) => {
      const doc = englishDoc();
      expect(
        isEnglishSession(toSessionText({ ...doc, result: { ...doc.result, languageCode } })),
      ).toBe(true);
    });
  });
});

describe('turnsWithoutEnglish', () => {
  it('counts the turns an English search skips', () => {
    const german = toSessionText(makeDoc());
    expect(turnsWithoutEnglish(german)).toBe(german.turns.length);
    expect(turnsWithoutEnglish(toSessionText(withTranslation(makeDoc())))).toBe(0);
    const changed = withEditedTurn(
      withSourceHashes(withTranslation(makeDoc())),
      't3',
      'Wie lange?',
    );
    expect(turnsWithoutEnglish(toSessionText(changed))).toBe(1);
  });

  it('leaves out turns with no text', () => {
    const german = toSessionText(makeDoc());
    const [first, ...rest] = german.turns;
    const session = { ...german, turns: [{ ...first!, text: ' ' }, ...rest] };
    expect(turnsWithoutEnglish(session)).toBe(rest.length);
  });

  it('is 0 for an English session, whose own text is searched, translated or not (D68)', () => {
    expect(turnsWithoutEnglish(toSessionText(englishDoc()))).toBe(0);
    const doc = withSourceHashes(withTranslation(englishDoc()));
    expect(turnsWithoutEnglish(toSessionText(withEditedTurn(doc, 't3', 'Wie lange?')))).toBe(0);
  });
});

describe('transcriptHash', () => {
  const doc = withTranslation(makeDoc());
  const base = transcriptHash(doc);

  it('is stable', () => {
    expect(transcriptHash(withTranslation(makeDoc()))).toBe(base);
  });

  it('changes when a speaker is renamed', () => {
    const speakers = doc.speakers.map((s, i) => (i === 0 ? { ...s, label: 'Interviewer' } : s));
    expect(transcriptHash({ ...doc, speakers })).not.toBe(base);
  });

  it('changes when a turn text is edited', () => {
    const turns = doc.turns.map((t, i) => (i === 2 ? { ...t, text: `${t.text}!` } : t));
    expect(transcriptHash({ ...doc, turns })).not.toBe(base);
  });

  it('changes when a turn moves to another speaker', () => {
    const turns = doc.turns.map((t, i) => (i === 0 ? { ...t, speakerId: 'speaker_1' } : t));
    expect(transcriptHash({ ...doc, turns })).not.toBe(base);
  });

  it('changes when speakers are merged, but not with the number a merge gives the others (D72)', () => {
    const speakers = doc.speakers.map((s) => ({ ...s, label: 'Anna' }));
    const before = { ...doc, speakers };
    expect(transcriptHash(mergeSameName(before, 'speaker_0')!.doc)).not.toBe(
      transcriptHash(before),
    );
    const numbered = doc.speakers.map((s, i) => ({ ...s, number: i + 2 }));
    expect(transcriptHash({ ...doc, speakers: numbered })).toBe(base);
  });

  it('changes with a new or different translation', () => {
    expect(transcriptHash(makeDoc())).not.toBe(base);
    const texts = { ...TEST_TRANSLATION_TEXTS, t3: 'How long have you worked on the project?' };
    expect(transcriptHash(withTranslation(makeDoc(), texts))).not.toBe(base);
  });

  it('does not change with word timings, times, dates or the translation model', () => {
    const translation = doc.translations.en;
    if (!translation) throw new Error('expected a translation');
    const changed: TranscriptDoc = {
      ...doc,
      createdAt: '2027-01-01T00:00:00Z',
      source: { ...doc.source, lastModified: 0, durationSec: 99 },
      result: { ...doc.result, audioDurationSec: 99, languageProbability: 0.5 },
      turns: doc.turns.map((t) => ({
        ...t,
        start: t.start + 1,
        end: t.end + 1,
        words: t.words.map((w) => ({ ...w, start: w.start + 1, logprob: -1 })),
      })),
      translations: {
        en: {
          ...translation,
          provider: 'gemini',
          model: 'other',
          createdAt: '2027-01-01T00:00:00Z',
        },
      },
    };
    expect(transcriptHash(changed)).toBe(base);
  });

  it("doesn't change when the translation records what it was made from (D39)", () => {
    // Summaries made before D39 must stay current: their transcriptHash was made without the hashes.
    expect(transcriptHash(withSourceHashes(doc))).toBe(base);
    expect(toSessionText(withSourceHashes(doc)).transcriptHash).toBe(base);
  });

  it('leaves out English that is out of date, so a summary made from it is out of date too', () => {
    const edited = withEditedTurn(withSourceHashes(doc), 't3', 'Wie lange?');
    const staleKept = withEditedTurn(doc, 't3', 'Wie lange?'); // before D39: the English counts as current
    expect(transcriptHash(edited)).not.toBe(transcriptHash(staleKept));
    expect(toSessionText(edited).transcriptHash).toBe(transcriptHash(edited));
  });

  it('changes when an English session is translated (D68)', () => {
    expect(transcriptHash(withTranslation(englishDoc()))).not.toBe(transcriptHash(englishDoc()));
  });
});
