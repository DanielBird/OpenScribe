import { describe, expect, it } from 'vitest';
import { makeDoc, makeJoinedDoc } from '../testing/transcriptDoc';
import { withFileBreaks } from './transcriptRows';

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
