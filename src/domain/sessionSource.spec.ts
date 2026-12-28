import { describe, expect, it } from 'vitest';
import { makeDoc, makeJoinedDoc } from '../testing/transcriptDoc';
import {
  byName,
  clockTime,
  fileIndexAt,
  matchFiles,
  sessionNameFor,
  sourceBaseName,
  withFileBreaks,
  withoutExtension,
} from './sessionSource';

describe('withoutExtension', () => {
  it.each([
    ['interview.mp3', 'interview'],
    ['interview.final.mp3', 'interview.final'],
    ['interview', 'interview'],
    ['.mp3', '.mp3'],
    ['', ''],
  ])('%j → %j', (name, base) => {
    expect(withoutExtension(name)).toBe(base);
  });
});

describe('sourceBaseName', () => {
  it('cuts the extension of one recording, and keeps the whole name of several', () => {
    const { source } = makeDoc();
    expect(sourceBaseName(source)).toBe('interview');
    expect(sourceBaseName(makeJoinedDoc('Interview 12.3').source)).toBe('Interview 12.3');
  });

  it('takes an empty list of files as one recording', () => {
    expect(sourceBaseName({ ...makeDoc().source, files: [] })).toBe('interview');
  });
});

describe('sessionNameFor', () => {
  const files = [{ name: 'part1.final.mp3' }, { name: 'part2.mp3' }];

  it.each([
    ['keeps a typed name whole', ' Interview 12.3 ', 'Interview 12.3'],
    ['makes it one line', 'Interview\r\nwith Anna', 'Interview with Anna'],
    ['falls back to the first file', '', 'part1.final'],
    ['also for a blank name', ' \n ', 'part1.final'],
    ['counts characters, not halves of them', '😀'.repeat(121), '😀'.repeat(120)],
    ['leaves no space at the cut', `${'a'.repeat(119)} b`, 'a'.repeat(119)],
  ])('%s', (_what, typed, name) => {
    expect(sessionNameFor(typed, files)).toBe(name);
  });

  it('cuts a long file name too', () => {
    expect(sessionNameFor('', [{ name: `${'a'.repeat(200)}.mp3` }])).toBe('a'.repeat(120));
  });
});

describe('fileIndexAt', () => {
  const files = [{ start: 0 }, { start: 10 }, { start: 25.5 }];

  it.each([
    [-1, 0],
    [0, 0],
    [9.999, 0],
    [10, 1],
    [25.499, 1],
    [25.5, 2],
    [1000, 2],
    [Number.NaN, 0],
  ])('at %d s: file %d', (sec, index) => {
    expect(fileIndexAt(files, sec)).toBe(index);
  });

  it('is 0 without files', () => {
    expect(fileIndexAt([], 5)).toBe(0);
  });
});

describe('clockTime', () => {
  const files = [
    { start: 0, durationSec: 10 },
    { start: 10, durationSec: 5 },
  ];

  it('is the time in the file after its start', () => {
    expect(clockTime(files, 0, 4)).toBe(4);
    expect(clockTime(files, 1, 4)).toBe(14);
  });

  it('stays before the next file, and at the end in the last', () => {
    expect(fileIndexAt(files, clockTime(files, 0, 10))).toBe(0);
    expect(clockTime(files, 0, 99)).toBeGreaterThan(9.999);
    expect(clockTime(files, 1, 99)).toBe(15);
  });

  it('is the own time of a single recording', () => {
    expect(clockTime([], 0, 99)).toBe(99);
  });
});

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

describe('withFileBreaks', () => {
  const [turn] = makeDoc().turns;
  const at = (...starts: number[]) =>
    starts.map((start, i) => ({ ...turn!, id: `t${i + 1}`, start }));
  const filesAt = (...starts: number[]) =>
    starts.map((start, i) => ({
      ...makeJoinedDoc().source.files![0]!,
      fileName: `part${i + 1}.mp3`,
      start,
    }));
  /** The rows in short: a turn's id, or a break's number, with `-` if the file has no turns. */
  const shown = (...args: Parameters<typeof withFileBreaks>) =>
    withFileBreaks(...args)
      .map((row) => row.turn?.id ?? `${row.fileBreak!.number}${row.fileBreak!.empty ? '-' : ''}`)
      .join(' ');

  it.each<[string, number[], string]>([
    ['a turn in each', [1, 12, 26], '1 t1 2 t2 3 t3'],
    ['several turns in one', [1, 2, 12, 13, 26], '1 t1 t2 2 t3 t4 3 t5'],
    ['turns exactly where files start', [0, 10, 25], '1 t1 2 t2 3 t3'],
    ['the first one empty', [12, 26], '1- 2 t1 3 t2'],
    ['the middle one empty', [1, 26], '1 t1 2- 3 t2'],
    ['the last one empty', [1, 12], '1 t1 2 t2 3-'],
    ['the first two empty', [26], '1- 2- 3 t1'],
    ['the last two empty', [1], '1 t1 2- 3-'],
    ['all empty', [], '1- 2- 3-'],
    ['turns out of order: none lost, no break twice', [26, 1, 12], '1- 2- 3 t1 t2 t3'],
    ['turns before and after every file', [-1, 99], '1 t1 2- 3 t2'],
  ])('%s', (_what, starts, rows) => {
    expect(shown(at(...starts), filesAt(0, 10, 25))).toBe(rows);
  });

  it('gives a single recording only its turns', () => {
    expect(shown(at(1, 12))).toBe('t1 t2');
    expect(shown(at(1, 12), [])).toBe('t1 t2');
    expect(withFileBreaks([], undefined)).toEqual([]);
  });

  it('keeps the turns themselves, and says which file a break is for', () => {
    const { turns, source } = makeJoinedDoc();
    const rows = withFileBreaks(turns, source.files);
    expect(rows.flatMap((row) => row.turn ?? [])).toEqual(turns);
    expect(rows[1]!.turn).toBe(turns[0]);
    expect(rows[6]).toEqual({
      key: 'file-2',
      fileBreak: { file: source.files![1], number: 2, of: 2, empty: false },
    });
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });
});

describe('byName', () => {
  const sorted = (...names: string[]) => byName(names.map((name) => ({ name }))).map((f) => f.name);

  it('reads numbers as numbers', () => {
    expect(sorted('part10.mp3', 'part2.mp3', 'part1.mp3')).toEqual([
      'part1.mp3',
      'part2.mp3',
      'part10.mp3',
    ]);
  });

  it('puts a name before the same name with something after it', () => {
    expect(sorted('Recording (3).m4a', 'Recording (2).m4a', 'Recording.m4a')).toEqual([
      'Recording.m4a',
      'Recording (2).m4a',
      'Recording (3).m4a',
    ]);
    expect(sorted('int-2.mp3', 'int.mp3')).toEqual(['int.mp3', 'int-2.mp3']);
  });

  it('goes by the extension between equal names, and leaves its input alone', () => {
    const files = [{ name: 'a.wav' }, { name: 'a.mp3' }];
    expect(byName(files).map((f) => f.name)).toEqual(['a.mp3', 'a.wav']);
    expect(files.map((f) => f.name)).toEqual(['a.wav', 'a.mp3']);
  });
});
