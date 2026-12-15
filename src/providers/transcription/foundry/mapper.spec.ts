import { describe, expect, it } from 'vitest';
import japanese from '../../../../fixtures/foundry/japanese.json';
import noPhrases from '../../../../fixtures/foundry/no-phrases.json';
import noSpeakers from '../../../../fixtures/foundry/no-speakers.json';
import noPunctuation from '../../../../fixtures/foundry/no-word-punctuation-en.json';
import german from '../../../../fixtures/foundry/two-speakers-de.json';
import { buildTurns } from '../../../domain/segmentation';
import { mainLanguage, readReply, toTokens } from './mapper';
import { wholePart } from './parts';
import { stitch } from './stitch';

const read = (reply: unknown) => readReply(JSON.stringify(reply));
const stitched = (reply: unknown) => stitch([], wholePart(), read(reply).words, null);
/** "speaker: text" of each turn, as the transcript shows them. */
const turns = (reply: unknown) =>
  buildTurns(toTokens(stitched(reply))).turns.map((t) => `${t.speakerId}: ${t.text}`);

/** A reply with one phrase. */
const phrase = (text: string, words?: string[], more: object = {}) => ({
  durationMilliseconds: 10_000,
  phrases: [
    {
      offsetMilliseconds: 1000,
      durationMilliseconds: 2000,
      text,
      words: words?.map((w, i) => ({
        text: w,
        offsetMilliseconds: 1000 + i * 100,
        durationMilliseconds: 80,
      })),
      ...more,
    },
  ],
});
const texts = (reply: unknown) => read(reply).words.map((w) => w.space + w.text);

describe('a reply as a transcript', () => {
  it('has the turns of two speakers, numbered as they appear', () => {
    expect(turns(german)).toEqual([
      'speaker_0: Guten Tag und willkommen zu unserem Gespräch.',
      'speaker_1: Danke, ich freue mich sehr.',
      'speaker_0: Wie lange arbeiten Sie schon an dem Projekt?',
      'speaker_1: Seit ungefähr zwei Jahren, gemeinsam mit einem kleinen Team.',
    ]);
  });

  it('takes the punctuation from the phrase when the words have none', () => {
    expect(turns(noPunctuation)).toEqual([
      'speaker_0: So, what did the doctor say?',
      'speaker_1: She said: "Come back in two weeks (or sooner)."',
      "speaker_0: That's good – isn't it?",
    ]);
  });

  it('puts no spaces into a script that has none', () => {
    expect(turns(japanese)).toEqual([
      'speaker_0: 今日は、ありがとうございます。始めましょう。',
      'speaker_1: はい。',
    ]);
  });

  it('has one speaker when the reply names none', () => {
    expect(turns(noSpeakers)).toEqual(['speaker_0: Just one person here. Still the same person.']);
  });

  it('is empty for silence', () => {
    expect(read(noPhrases)).toEqual({ words: [], durationSec: 5 });
    expect(read({ durationMilliseconds: 5000 }).words).toEqual([]);
    expect(toTokens([])).toEqual([]);
  });
});

describe('readReply', () => {
  it('gives times in seconds, with the phrase’s speaker and locale', () => {
    const { words, durationSec } = read(german);
    expect(words[0]).toEqual({
      text: 'Guten',
      start: 0.2,
      end: 0.5,
      speaker: 1,
      locale: 'de',
      space: '',
    });
    expect(durationSec).toBe(german.durationMilliseconds / 1000);
  });

  it('sorts the phrases by time', () => {
    const { phrases } = german;
    const shuffled = { ...german, phrases: [phrases[2], phrases[0], phrases[3], phrases[1]] };
    expect(turns(shuffled)).toEqual(turns(german));
  });

  it.each([
    [
      'quotes and brackets',
      '"Yes," (he) said…',
      ['Yes', 'he', 'said'],
      ['"Yes,"', ' (he)', ' said…'],
    ],
    ['a hyphenated word in two', 'a follow-up', ['a', 'follow', 'up'], ['a', ' follow-', 'up']],
    ['capitals only in the text', 'Dr. Öz came.', ['dr', 'öz', 'came'], ['Dr.', ' Öz', ' came.']],
    [
      'a lowercase word that is also said later',
      'The cat saw the dog.',
      ['the', 'cat', 'saw', 'the', 'dog'],
      ['The', ' cat', ' saw', ' the', ' dog.'],
    ],
    [
      'a lowercase word that is also inside a later one',
      'He was there, right?',
      ['he', 'was', 'there', 'right'],
      ['He', ' was', ' there,', ' right?'],
    ],
    ['punctuation as a word', 'Well, no', ['Well', ',', 'no'], ['Well', ',', ' no']],
    ['a repeated word', 'that that is', ['that', 'that', 'is'], ['that', ' that', ' is']],
    ['odd spacing', '  one \n two ', ['one', 'two'], ['one', ' two']],
  ])('finds the words in the text: %s', (_name, text, words, expected) => {
    expect(texts(phrase(text, words))).toEqual(expected);
  });

  it('keeps the words as sent when they aren’t those of the text', () => {
    expect(texts(phrase('It costs €25.', ['it', 'costs', 'twenty', 'five']))).toEqual([
      'it',
      ' costs',
      ' twenty',
      ' five',
    ]);
    expect(texts(phrase('二十五。', ['二', '五']))).toEqual(['二', '五']);
    expect(texts(phrase('', ['no', 'text']))).toEqual(['no', ' text']);
  });

  it('takes a phrase without words as one word', () => {
    expect(read(phrase('Hello there.')).words).toMatchObject([
      { text: 'Hello there.', start: 1, end: 3, speaker: null },
    ]);
  });

  it.each([
    ['not JSON', '<html>'],
    ['no duration', '{"phrases":[]}'],
    ['a time that is text', JSON.stringify(phrase('a', ['a'], { offsetMilliseconds: '1' }))],
  ])('refuses a reply it can’t read: %s', (_name, body) => {
    expect(() => readReply(body)).toThrow(/couldn't read/);
  });
});

describe('toTokens', () => {
  it('puts spacing between words, over the pause', () => {
    const tokens = toTokens(stitched(phrase('One two', ['One', 'two'])));
    expect(tokens.map((t) => [t.kind, t.text, t.start, t.end])).toEqual([
      ['word', 'One', 1, 1.08],
      ['spacing', ' ', 1.08, 1.1],
      ['word', 'two', 1.1, 1.18],
    ]);
  });
});

describe('mainLanguage', () => {
  const language = (...phrases: [locale: string | null, seconds: number][]) => {
    let at = 0;
    return mainLanguage(
      stitched({
        durationMilliseconds: 1,
        phrases: phrases.map(([locale, sec]) => {
          const offsetMilliseconds = at;
          at += sec * 1000;
          return { offsetMilliseconds, durationMilliseconds: sec * 1000, text: 'x', locale };
        }),
      }),
    );
  };

  it('is the one most of the speech is in, with its regions together', () => {
    expect(language(['de', 5], ['en-US', 3], ['en-gb', 3], ['de', 0.5])).toBe('en');
    expect(language(['nb', 5])).toBe('no');
  });

  it('is empty when the reply names none', () => {
    expect(language([null, 5])).toBe('');
    expect(mainLanguage([])).toBe('');
  });
});
