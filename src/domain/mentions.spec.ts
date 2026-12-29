import { describe, expect, it } from 'vitest';
import {
  mentionAt,
  mentionedIn,
  mentionRows,
  nameableSessions,
  splitMentions,
  type NameableSession,
} from './mentions';

const DAY = 86_400_000;
const FIRST = Date.UTC(2026, 8, 14, 12);

interface Given {
  title: string;
  file?: string;
  day?: number;
  respondents?: string[];
}

/** Sessions `0`, `1`, … Each has its own file name and date unless given. */
const sessionsOf = (...given: (string | Given)[]): NameableSession[] =>
  nameableSessions(
    given.map((g, i) => {
      const { title, file, day, respondents } = typeof g === 'string' ? { title: g } : (g as Given);
      return {
        id: String(i),
        title,
        fileName: file ?? `rec${i}.m4a`,
        recordedAt: FIRST + (day ?? i) * DAY,
        respondents: respondents ?? [],
      };
    }),
  );
const labels = (...given: (string | Given)[]) => sessionsOf(...given).map((s) => s.label);

/** The labels named in a text, once each. */
const named = (text: string, ...titles: string[]) =>
  mentionedIn(
    text,
    titles.map((label) => ({ label })),
  ).map((item) => item.label);

/** The mentions in a text, as they are written there. */
const written = (text: string, ...titles: string[]) =>
  splitMentions(
    text,
    titles.map((label) => ({ label })),
  )
    .filter((piece) => piece.item)
    .map((piece) => piece.text);

describe('nameableSessions', () => {
  it('uses the title, on one line', () => {
    expect(labels('P01 – kitchen', 'P02\r\n  Leeds ')).toEqual(['P01 – kitchen', 'P02 Leeds']);
  });

  it('adds the file name to a shared title, ignoring case', () => {
    expect(labels({ title: 'P01', file: 'a.m4a' }, 'P02', { title: 'p01', file: 'b.m4a' })).toEqual(
      ['P01 (a.m4a)', 'P02', 'p01 (b.m4a)'],
    );
  });

  it('counts titles that look the same as the same', () => {
    expect(labels('Zo\u00eb', 'Zoe\u0308')).toEqual(['Zo\u00eb (rec0.m4a)', 'Zo\u00eb (rec1.m4a)']);
  });

  it('adds the date if the file name is shared, and only to those that share it', () => {
    expect(
      labels(
        { title: 'P01', file: 'a.m4a' },
        { title: 'P01', file: 'A.m4a' },
        { title: 'P01', file: 'b.m4a' },
      ),
    ).toEqual(['P01 (14 Sept 2026)', 'P01 (15 Sept 2026)', 'P01 (b.m4a)']);
  });

  it('adds the date if the title is the file name', () => {
    const same = { title: 'a.m4a', file: 'a.m4a' };
    expect(labels(same, { ...same, day: 1 })).toEqual([
      'a.m4a (14 Sept 2026)',
      'a.m4a (15 Sept 2026)',
    ]);
  });

  it('adds a number if the date is shared too, or is not a date', () => {
    const same = { title: 'P01', file: 'a.m4a', day: 0 };
    expect(labels(same, same)).toEqual(['P01 (14 Sept 2026, 1)', 'P01 (14 Sept 2026, 2)']);
    const undated = { ...same, day: NaN };
    expect(labels(undated, undated)).toEqual(['P01 (1)', 'P01 (2)']);
  });

  it("never makes a label that is another session's title", () => {
    const shared = [
      { title: 'P01', file: 'a.m4a' },
      { title: 'P01', file: 'b.m4a' },
    ];
    expect(labels(...shared, 'p01 (A.m4a)')).toEqual([
      'P01 (14 Sept 2026)',
      'P01 (b.m4a)',
      'p01 (A.m4a)',
    ]);
    expect(labels('p01 (A.m4a)', ...shared)[0]).toBe('p01 (A.m4a)');
  });

  it('makes unique labels from any mix', () => {
    const titles = [
      'P',
      'p',
      'P (a)',
      'P (14 Sept 2026)',
      'P (14 Sept 2026, 1)',
      'P (14 Sept 2026, 1)',
    ];
    const all = labels(
      ...titles.flatMap((title) =>
        ['a', 'A', 'P'].flatMap((file) => [0, 0, 1].map((day) => ({ title, file, day }))),
      ),
    );
    expect(new Set(all.map((label) => label.toLowerCase())).size).toBe(titles.length * 9);
  });

  it('never makes an empty label', () => {
    expect(labels({ title: ' ', file: 'a.m4a' }, { title: '', file: '' })).toEqual([
      'a.m4a',
      'Untitled',
    ]);
  });
});

describe('mentionedIn', () => {
  it('takes the longest label', () => {
    expect(named('What did @P10 say?', 'P1', 'P10')).toEqual(['P10']);
    expect(named('What did @P10 say?', 'P1')).toEqual([]);
    expect(named('@P01 – kitchen, Leeds', 'P01', 'P01 – kitchen')).toEqual(['P01 – kitchen']);
    expect(named('@P01 bc', 'P01', 'P01 b')).toEqual(['P01']); // the longer one doesn't end there
  });

  it('ignores case but not accents', () => {
    expect(named('@p01 – KITCHEN and @οδος', 'P01 – Kitchen', 'ΟΔΟΣ')).toHaveLength(2);
    expect(named('@Zoe', 'Zoë')).toEqual([]);
  });

  it('needs the start, a space, or an opening bracket or quotation mark before the @', () => {
    for (const before of ['', 'to ', 'to\n', '(', '[', '"', "'", '“', '„', '«', '»']) {
      expect(named(`${before}@P01`, 'P01')).toEqual(['P01']);
    }
    for (const before of ['anna', 'anna.', '1', '@', '/']) {
      expect(named(`${before}@P01`, 'P01')).toEqual([]);
    }
  });

  it('allows punctuation after a label, but no letter, digit or accent', () => {
    for (const after of [',', '.', '?', ')', "'s", '’s', '-', '\n', '🎤']) {
      expect(named(`@P01${after}`, 'P01')).toEqual(['P01']);
    }
    for (const after of ['a', '2', '\u0301', '\u{1D400}']) {
      expect(named(`@P01${after}`, 'P01')).toEqual([]);
    }
    expect(named('@P01 (a.m4a)?', 'P01 (a.m4a)')).toEqual(['P01 (a.m4a)']);
    expect(named('@P01 (a.m4a)x', 'P01 (a.m4a)')).toEqual([]);
  });

  it('leaves ordinary text alone', () => {
    for (const text of ['', 'P01', '@', '@ P01', '@P01 – kit', '@P01 –\nkitchen']) {
      expect(named(text, 'P01 – kitchen')).toEqual([]);
    }
  });

  it('gives each once, in the order they are named', () => {
    expect(named('@P2, @P1 and @p2', 'P1', 'P2')).toEqual(['P2', 'P1']);
  });

  it('reads an @ in a title as part of it', () => {
    expect(named('@Talk @Leeds now', 'Leeds', 'Talk @Leeds')).toEqual(['Talk @Leeds']);
  });
});

describe('splitMentions', () => {
  const pieces = (text: string) =>
    splitMentions(text, [{ label: 'P1' }, { label: 'P2' }]).map((p) => [p.text, p.item?.label]);

  it('gives the text in pieces', () => {
    expect(pieces('Ask @p1 or (@P2).')).toEqual([
      ['Ask ', undefined],
      ['@p1', 'P1'],
      [' or (', undefined],
      ['@P2', 'P2'],
      [').', undefined],
    ]);
    expect(pieces('@P1')).toEqual([['@P1', 'P1']]);
    expect(pieces('None')).toEqual([['None', undefined]]);
    expect(pieces('')).toEqual([]);
  });

  it('finds the right place after letters whose lower case is longer', () => {
    expect(written('İİİ @P1 İ', 'P1')).toEqual(['@P1']);
    expect(written('@istanbul, @İSTANBUL', 'İstanbul')).toEqual(['@istanbul', '@İSTANBUL']);
  });

  it('keeps the length of every letter it compares', () => {
    // If a new version of Unicode adds a letter like `İ`, the mention after it moves.
    let letters = '';
    for (let code = 0x80; code <= 0x10ffff; code++) {
      const letter = String.fromCodePoint(code);
      if (letter.toLowerCase() !== letter) letters += letter;
    }
    expect(written(`${letters} @P1`, 'P1')).toEqual(['@P1']);
  });
});

describe('mentionAt', () => {
  /** `|` is the caret. */
  const at = (text: string) => mentionAt(text.replace('|', ''), text.indexOf('|'));

  it('is what follows the @ up to the caret, spaces included', () => {
    expect(at('@|')).toEqual({ start: 0, query: '' });
    expect(at('Ask @p01 kitch|')).toEqual({ start: 4, query: 'p01 kitch' });
    expect(at('Ask (@p0|1 now')).toEqual({ start: 5, query: 'p0' });
  });

  it('takes the nearest @ that can start one', () => {
    expect(at('@p01 and @p0|')).toEqual({ start: 9, query: 'p0' });
    expect(at('@p01 a@b|')).toEqual({ start: 0, query: 'p01 a@b' });
  });

  it('is null without one', () => {
    for (const text of ['|', 'Ask|', '|@p01', 'anna@p01|', '@ |', '@ p01|', '@p01\nkitch|']) {
      expect(at(text)).toBeNull();
    }
  });
});

describe('mentionRows', () => {
  const rows = (query: string, sessions: NameableSession[]) =>
    mentionRows(query, sessions).map((row) => row.session.label);

  it('gives every session before anything is typed', () => {
    expect(rows('', sessionsOf('B', 'A'))).toEqual(['B', 'A']);
  });

  it('matches the starts of words, in any order, ignoring case, accents and punctuation', () => {
    const sessions = sessionsOf('P01 – Küche, Leeds', 'P02 – garden, Leeds');
    expect(rows('lee', sessions)).toHaveLength(2);
    expect(rows('leeds KUCH', sessions)).toEqual(['P01 – Küche, Leeds']);
    expect(rows('p02, gar', sessions)).toEqual(['P02 – garden, Leeds']);
    expect(rows('eeds', sessions)).toEqual([]);
    expect(rows('-', sessions)).toEqual([]);
  });

  it('finds a session by its file name and respondents, and says which', () => {
    const sessions = sessionsOf(
      { title: 'Home visit', file: 'P07 anna.m4a', respondents: ['Ben Holt', 'Cleo'] },
      'Workshop',
    );
    const matched = (query: string) => mentionRows(query, sessions).map((row) => row.matched);
    expect(matched('home')).toEqual([[]]);
    expect(matched('p07')).toEqual([['P07 anna.m4a']]);
    expect(matched('cleo')).toEqual([['Cleo']]);
    expect(matched('home ben')).toEqual([['Ben Holt']]);
    expect(matched('p07 cleo')).toEqual([['P07 anna.m4a', 'Cleo']]);
    expect(matched('ben workshop')).toEqual([]);
  });

  it('puts a label typed in full first, then label matches, each in the order given', () => {
    const sessions = sessionsOf(
      { title: 'Visit', file: 'P01.m4a' },
      'P01 – kitchen',
      'P01 – garden',
      'P01',
    );
    expect(rows('p0', sessions)).toEqual(['P01 – kitchen', 'P01 – garden', 'P01', 'Visit']);
    expect(rows('p01', sessions)).toEqual(['P01', 'P01 – kitchen', 'P01 – garden', 'Visit']);
  });

  it('closes when a whole label is typed and no longer one starts with it', () => {
    const sessions = sessionsOf('P01 – kitchen', { title: 'Visit', file: 'P01 – kitchen.m4a' });
    expect(rows('P01 – kitche', sessions)).toHaveLength(2);
    expect(rows('p01 – kitchen', sessions)).toEqual([]);
    expect(rows('P01 ', sessionsOf('P01', 'P010'))).toEqual([]);
    expect(rows('Leeds a', sessionsOf('Leeds', 'Leeds 2 about'))).toEqual([]);
  });

  it('stays open while a longer label may follow, but not after punctuation', () => {
    const sessions = sessionsOf('P01', 'P01 – kitchen');
    expect(rows('P01', sessions)).toEqual(['P01', 'P01 – kitchen']);
    expect(rows('P01 ', sessions)).toEqual(['P01', 'P01 – kitchen']);
    expect(rows('P01 kitch', sessions)).toEqual(['P01 – kitchen']);
    expect(rows('P01 –', sessions)).toContain('P01 – kitchen'); // as it is written
    for (const query of ['P01?', 'P01, ', 'P01 ?']) expect(rows(query, sessions)).toEqual([]);
  });
});
