import { describe, expect, it } from 'vitest';
import { sampleLines } from './speakerSamples';
import type { Turn } from './transcript';

const turnsOf = (...texts: string[]): Turn[] =>
  texts.map((text, i) => ({
    id: `t${i + 1}`,
    speakerId: 'a',
    start: i * 10,
    end: i * 10 + 5,
    text,
    words: [],
  }));
const linesOf = (...texts: string[]) => sampleLines(turnsOf(...texts), 'a').map(({ text }) => text);
const words = (n: number, word = 'word') => Array.from({ length: n }, () => word).join(' ');

describe('sampleLines', () => {
  it('takes the first three turns of at least eight words, and only those', () => {
    expect(
      linesOf('Yes.', words(8, 'a'), words(7, 'b'), words(9, 'c'), words(8, 'd'), words(20, 'e')),
    ).toEqual([words(8, 'a'), words(9, 'c'), words(8, 'd')]);
    expect(linesOf(words(7), `${words(7)} – … !`, words(8))).toEqual([words(8)]);
  });

  it('takes the longest if none has eight words, in the order they were said', () => {
    expect(linesOf('Yes.', 'That is right.', 'No.', 'I think so too.', 'Well, maybe not.')).toEqual(
      ['That is right.', 'I think so too.', 'Well, maybe not.'],
    );
    expect(linesOf('Yes.')).toEqual(['Yes.']);
  });

  it('takes only the speaker’s own turns, with their times', () => {
    const turns = turnsOf('One.', 'Two.');
    turns[0]!.speakerId = 'b';
    expect(sampleLines(turns, 'a')).toEqual([{ start: 10, end: 15, text: 'Two.', english: false }]);
    expect(sampleLines(turns, 'nobody')).toEqual([]);
  });

  it('cuts at the end of a word, after 160 characters at most', () => {
    expect(linesOf(words(32))).toEqual([words(32)]); // 159
    const [cut] = linesOf(words(40));
    expect(cut).toBe(`${words(32)}…`);
    expect(linesOf(`${words(31)}, and more, and more`)[0]).toBe(`${words(31)}, and…`);
  });

  it('cuts one endless word, and never half a character', () => {
    expect(linesOf('x'.repeat(5000))[0]).toBe(`${'x'.repeat(160)}…`);
    const [cut] = linesOf('𝒳'.repeat(300));
    expect(Array.from(cut!).every((c) => c === '𝒳' || c === '…')).toBe(true);
  });

  it('finds words where there are no spaces between them', () => {
    const sentence = '私は毎晩寝る前に補聴器を充電しています。';
    expect(linesOf('はい。', sentence)).toEqual([sentence]);
    const chinese = '我每天晚上睡觉之前都会给我的助听器充电。';
    expect(linesOf('好。', chinese)).toEqual([chinese]);
    const cut = linesOf(sentence.repeat(20))[0]!;
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.length).toBeGreaterThan(140);
    expect(cut.length).toBeLessThanOrEqual(161);
  });

  it('shows the English where a turn has it, and says which it is', () => {
    const lines = sampleLines(turnsOf('Ja.', 'Nein.'), 'a', { t1: words(8) });
    expect(lines).toMatchObject([{ text: words(8), english: true }]);
    expect(sampleLines(turnsOf('Ja.', 'Nein.'), 'a', { t1: 'Yes.' })).toMatchObject([
      { text: 'Yes.', english: true },
      { text: 'Nein.', english: false },
    ]);
  });
});
