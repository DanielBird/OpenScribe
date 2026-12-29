import { describe, expect, it } from 'vitest';
import { makeJoinedDoc } from '../testing/transcriptDoc';
import { matchFiles } from './fileMatching';

describe('matchFiles', () => {
  const part = (fileName: string, lastModified = 1, fileSize = 100) => ({
    ...makeJoinedDoc().source.files![0]!,
    fileName,
    lastModified,
    fileSize,
  });
  const file = (name: string, lastModified = 1, size = 100) => ({ name, lastModified, size });
  const free = () => true;
  const found = (...args: Parameters<typeof matchFiles>) => {
    const { places, unknown } = matchFiles(...args);
    return [Object.fromEntries(places), unknown];
  };

  it('finds files in any order, also with another date, and names the others', () => {
    const [a, b] = [file('a.mp3', 9), file('b.mp3')];
    const others = [file('c.mp3'), file('a.mp3', 1, 99)];
    expect(found([part('a.mp3'), part('b.mp3')], [b, ...others, a], free)).toEqual([
      { 0: a, 1: b },
      others,
    ]);
  });

  it('tells files with the same name and size apart by date', () => {
    const files = [part('rec.wav', 1), part('rec.wav', 2)];
    const [first, second] = [file('rec.wav', 1), file('rec.wav', 2)];
    expect(found(files, [second, first], free)).toEqual([{ 0: first, 1: second }, []]);
    expect(found(files, [second], free)).toEqual([{ 1: second }, []]);
  });

  it('gives one whose date fits none of them the first place that is left', () => {
    const files = [part('rec.wav', 1), part('rec.wav', 2)];
    const [copied, second] = [file('rec.wav', 9), file('rec.wav', 2)];
    expect(found(files, [copied, second], free)).toEqual([{ 0: copied, 1: second }, []]);
    expect(found(files, [copied], (i) => i !== 0)).toEqual([{ 1: copied }, []]);
  });

  it('puts the same recording in all its places', () => {
    const twice = file('a.mp3');
    expect(found([part('a.mp3'), part('b.mp3'), part('a.mp3')], [twice], free)).toEqual([
      { 0: twice, 2: twice },
      [],
    ]);
  });

  it('leaves a place that is taken, and gives its file no other', () => {
    const files = [part('rec.wav', 1), part('rec.wav', 2)];
    expect(found(files, [file('rec.wav', 1)], (i) => i !== 0)).toEqual([{}, []]);
  });
});
