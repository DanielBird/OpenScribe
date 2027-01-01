import { describe, expect, it } from 'vitest';
import {
  addTerms,
  clearTerms,
  editTerm,
  hasEveryEdit,
  isGlossaryFileCopy,
  mergeEntries,
  removeTerm,
  termsOf,
  type GlossaryEntry,
} from './projectGlossary';
import { isProjectFileCopy } from './sessionFiles';

const T0 = Date.UTC(2027, 0, 1, 9);
const MINUTE = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

const entry = (id: string, text: string, at = T0): GlossaryEntry => ({ id, text, at: iso(at) });
const texts = (entries: readonly GlossaryEntry[]) => termsOf(entries).map((t) => t.text);
const idOf = (entries: readonly GlossaryEntry[], text: string) =>
  termsOf(entries).find((t) => t.text === text)!.id;
const byId = (entries: readonly GlossaryEntry[]) =>
  [...entries].sort((a, b) => (a.id < b.id ? -1 : 1));

/** Both ways round, which must agree. */
function merged(a: readonly GlossaryEntry[], b: readonly GlossaryEntry[]): GlossaryEntry[] {
  const result = mergeEntries(a, b);
  expect(byId(mergeEntries(b, a))).toEqual(byId(result));
  expect(mergeEntries(result, b)).toEqual(result);
  return result;
}

describe('file names', () => {
  it('tells a copy from the glossary, and neither is taken for a copy of the brief', () => {
    expect(isGlossaryFileCopy('describe-glossary.json')).toBe(false);
    for (const copy of ['describe-glossary-LAPTOP-123.json', 'describe-glossary - Copy.json']) {
      expect(isGlossaryFileCopy(copy)).toBe(true);
      expect(isProjectFileCopy(copy)).toBe(false);
    }
    expect(isProjectFileCopy('describe-glossary.json')).toBe(false);
  });
});

describe('two people edit at the same time', () => {
  const start = [entry('a', 'Oticn'), entry('b', 'Philips')];

  it('keeps what both added', () => {
    const anna = addTerms(start, ['Anna term'], T0 + MINUTE).entries;
    const ben = addTerms(start, ['Ben term'], T0 + 2 * MINUTE).entries;
    expect(texts(merged(anna, ben))).toEqual(['Oticn', 'Philips', 'Anna term', 'Ben term']);
  });

  it('takes the later edit of one term', () => {
    const anna = editTerm(start, 'a', 'Oticon', T0 + 2 * MINUTE);
    const ben = editTerm(start, 'a', 'Otikon', T0 + MINUTE);
    expect(texts(merged(anna, ben))).toEqual(['Oticon', 'Philips']);
  });

  it('takes the later of an edit and a deletion', () => {
    const edited = (at: number) => editTerm(start, 'a', 'Oticon', at);
    const deleted = (at: number) => removeTerm(start, 'a', at);
    expect(texts(merged(edited(T0 + 1), deleted(T0 + 2)))).toEqual(['Philips']);
    expect(texts(merged(edited(T0 + 2), deleted(T0 + 1)))).toEqual(['Oticon', 'Philips']);
  });

  it('agrees when both were edited at the same moment', () => {
    const at = T0 + MINUTE;
    merged(editTerm(start, 'a', 'Oticon', at), editTerm(start, 'a', 'Otikon', at));
    merged(editTerm(start, 'a', 'Oticon', at), removeTerm(start, 'a', at));
  });

  it("isn't undone by an older copy", () => {
    expect(texts(merged(start, removeTerm(start, 'a', T0 + 1)))).toEqual(['Philips']);
    const cleared = clearTerms(start, T0 + 1);
    expect(texts(merged(start, cleared))).toEqual([]);
    const added = addTerms(start, ['new'], T0 + 1).entries;
    expect(texts(merged(added, cleared))).toEqual(['new']);
  });

  it('lets an edit made on a slow clock win over the version it replaces', () => {
    const ahead = [entry('a', 'Oticn', T0 + 60 * MINUTE)];
    expect(texts(merged(ahead, editTerm(ahead, 'a', 'Oticon', T0)))).toEqual(['Oticon']);
    expect(texts(merged(ahead, removeTerm(ahead, 'a', T0)))).toEqual([]);
  });
});

describe('a time that DeScribe did not write', () => {
  const at = (time: string, text = 'Oticn'): GlossaryEntry => ({ id: 'a', text, at: time });

  it.each([
    ['not a time', 'yesterday'],
    ['a date in words', 'Jan 1 2026'],
    ['no zone', '2026-01-01T09:00:00'],
    ['an offset', '2027-01-01T13:59:00+05:00'],
    ['no milliseconds', '2099-01-01T00:00:00Z'],
    ['the last one there is', '+275760-09-13T00:00:00.000Z'],
  ])('lets the term be changed and deleted: %s', (_name, time) => {
    const before = [at(time)];
    expect(texts(merged(before, editTerm(before, 'a', 'Oticon', T0)))).toEqual(['Oticon']);
    expect(texts(merged(before, removeTerm(before, 'a', T0)))).toEqual([]);
  });

  it('is older than any other when it has no zone, since computers would read it differently', () => {
    const list = merged([at('2030-01-01T09:00:00', 'no zone')], [at(iso(T0), 'zone')]);
    expect(texts(list)).toEqual(['zone']);
  });

  it('is compared as a time between two terms that are the same', () => {
    const earlier = { ...at('2027-01-01T12:00:00+05:00', 'Oticon'), id: 'x' };
    const later = { ...at('2027-01-01T09:00:00Z', 'oticon'), id: 'y' };
    expect(texts([earlier, later])).toEqual(['oticon']);
    expect(texts([later, earlier])).toEqual(['oticon']);

    const undated = [earlier, later].map((term) => ({ ...term, at: 'yesterday' }));
    expect(texts(undated)).toEqual(['Oticon']);
    expect(texts(undated.reverse())).toEqual(['Oticon']);
  });
});

it.each<[string, GlossaryEntry[]]>([
  [
    'one moment written in three ways',
    ['2027-01-01T09:00:00Z', '2027-01-01T09:00:00.000Z', '2027-01-01T14:00:00+05:00'].map((at) => ({
      id: 'a',
      text: 'Oticon',
      at,
    })),
  ],
  ['no times', ['x', 'y', 'z'].map((at) => ({ id: 'a', text: 'Oticon', at }))],
  ['only unknown fields that differ', [1, 2, 3].map((n) => ({ ...entry('a', 'Oticon'), n }))],
])('keeps the same version in whatever order they are merged: %s', (_name, [a, b, c]) => {
  const orders = [
    [a!, b!, c!],
    [a!, c!, b!],
    [b!, a!, c!],
    [b!, c!, a!],
    [c!, a!, b!],
    [c!, b!, a!],
  ];
  const kept = orders.map((order) => mergeEntries(order, []));
  for (const result of kept) expect(result).toEqual(kept[0]);
});

describe('the same term added by two people', () => {
  const both = [entry('a', 'Oticon'), entry('b', 'oticon', T0 + 1), entry('c', 'Philips')];

  it('shows once, as last written', () => {
    expect(termsOf(both)).toEqual([
      { id: 'b', text: 'oticon' },
      { id: 'c', text: 'Philips' },
    ]);
  });

  it('is deleted once', () => {
    expect(texts(removeTerm(both, 'b', T0 + 2))).toEqual(['Philips']);
  });

  it('is edited once: the old text does not come back', () => {
    expect(texts(editTerm(both, 'b', 'Oticon Intent', T0 + 2))).toEqual([
      'Oticon Intent',
      'Philips',
    ]);
  });
});

describe('changing the list', () => {
  it('adds in order, skips duplicates and counts them', () => {
    const { entries, added, duplicates } = addTerms(
      [entry('a', 'Oticon')],
      ['Philips', 'OTICON', 'hearing aid'],
      T0,
    );
    expect(texts(entries)).toEqual(['Oticon', 'Philips', 'hearing aid']);
    expect([added, duplicates]).toEqual([2, 1]);
  });

  it('can add a term again after it was deleted', () => {
    const gone = removeTerm([entry('a', 'Oticon')], 'a', T0 + 1);
    expect(texts(addTerms(gone, ['Oticon'], T0 + 2).entries)).toEqual(['Oticon']);
  });

  it('keeps no text of a deleted term', () => {
    const gone = removeTerm([entry('a', 'Anna Jensen')], 'a', T0 + 1);
    expect(gone).toEqual([{ id: 'a', text: '', at: iso(T0 + 1), removed: true }]);
  });

  it('keeps fields it does not know', () => {
    const future = [{ ...entry('a', 'Oticn'), addedLater: 1 }];
    expect(editTerm(future, 'a', 'Oticon', T0 + 1)[0]).toMatchObject({ addedLater: 1 });
    expect(removeTerm(future, 'a', T0 + 1)[0]).toMatchObject({ addedLater: 1 });
  });

  it('ignores a term that is gone', () => {
    const list = [entry('a', 'Oticon')];
    expect(editTerm(list, 'x', 'y', T0)).toEqual(list);
    expect(removeTerm(list, 'x', T0)).toEqual(list);
  });

  it('finds a term by its id', () => {
    const { entries } = addTerms([], ['Oticon', 'Philips'], T0);
    expect(texts(removeTerm(entries, idOf(entries, 'Oticon'), T0))).toEqual(['Philips']);
  });
});

describe('hasEveryEdit', () => {
  const file = [entry('a', 'Oticon')];
  it('tells whether a list has something the file lacks', () => {
    expect(hasEveryEdit(file, file)).toBe(true);
    expect(hasEveryEdit(file, [])).toBe(true);
    expect(hasEveryEdit(file, addTerms(file, ['x'], T0).entries)).toBe(false);
    expect(hasEveryEdit(file, removeTerm(file, 'a', T0))).toBe(false);
    expect(hasEveryEdit(editTerm(file, 'a', 'Oticon A/S', T0), file)).toBe(true);
  });

  it("doesn't mind the order of an entry's fields, which reading a file can change", () => {
    const inMemory = { ...entry('a', ''), addedLater: 1, removed: true as const };
    const read = { ...entry('a', ''), removed: true as const, addedLater: 1 };
    expect(hasEveryEdit([read], [inMemory])).toBe(true);
    expect(hasEveryEdit([inMemory], [read])).toBe(true);
  });
});

it('ignores an entry with no text, and cleans up one edited by hand', () => {
  expect(texts([entry('a', '  '), entry('b', ' "hearing   aid" ')])).toEqual(['hearing aid']);
});
