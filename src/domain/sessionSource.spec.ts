import { describe, expect, it } from 'vitest';
import { makeDoc, makeJoinedDoc } from '../testing/transcriptDoc';
import {
  byName,
  clockTime,
  fileIndexAt,
  sessionNameFor,
  sourceBaseName,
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
