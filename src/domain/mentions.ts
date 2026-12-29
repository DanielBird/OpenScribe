// Sessions named with `@` in a chat question (Phase 49). A mention is an `@` followed by a session's label, in plain
// text. This finds them in a text, and makes the list offered while one is typed.
import { matchString } from './corpus/normalize';
import { oneLine } from './text';
import { formatDate } from './transcript';

interface MentionSource {
  id: string;
  title: string;
  fileName: string;
  recordedAt: number; // ms epoch
  respondents: readonly string[];
}

/** A session that can be named. What the list searches is prepared once, not on every keystroke. */
export interface NameableSession {
  readonly id: string;
  readonly label: string; // unique (ignoring case), on one line, without the `@`
  readonly words: string; // the label's `matchString`
  /** What else finds it: the file name, then the respondents. */
  readonly others: readonly { readonly text: string; readonly words: string }[];
}

interface Labelled {
  readonly label: string;
}

/** What an `@` can follow. German and Danish can open with `»`, and Swedish with `”`, so closing marks count too. */
const BEFORE = /[\s\p{Ps}\p{Pi}\p{Pf}"']/u;
const WORD_CHARACTER = /[\p{L}\p{N}\p{M}]/u;
const ENDS_IN_WORD = /[\p{L}\p{N}\p{M}]$/u;

/**
 * Text for comparing without case, as long as the original, so that offsets hold in both. `İ` is the only letter whose
 * lower case has another length, and `Σ` the only one whose lower case depends on the letters around it.
 */
function fold(text: string): string {
  return text.replace(/İ/g, 'i').toLowerCase().replace(/ς/g, 'σ');
}

/** One form for text that looks the same: on one line, with accents composed. */
function clean(text: string): string {
  return oneLine(text.normalize('NFC'));
}

/**
 * The sessions with their labels, in the order given. A label is the title. Sessions that share a title get the file
 * name after it, else the date, else a number: the first that no other of them has, and that gives a new label.
 */
export function nameableSessions(sources: readonly MentionSource[]): NameableSession[] {
  const sessions = sources.map((source) => {
    const file = clean(source.fileName);
    const title = clean(source.title) || file || 'Untitled';
    return { source, title, key: fold(title), file, fileKey: fold(file), date: '' };
  });
  const groups = new Map<string, typeof sessions>();
  for (const session of sessions) {
    const group = groups.get(session.key);
    if (group) group.push(session);
    else groups.set(session.key, [session]);
  }

  // Formatting a date is slow, and only a shared title needs one.
  for (const group of groups.values()) {
    if (group.length === 1) continue;
    for (const session of group) session.date = formatDate(session.source.recordedAt);
  }

  // Every title is taken from the start, so a label made here is never another session's own title.
  const taken = new Set(groups.keys());
  const labelOf = (session: (typeof sessions)[number]): string => {
    const { title, key, file, fileKey, date } = session;
    const group = groups.get(key) ?? [];
    if (group.length === 1) return title;
    const only = (same: (other: typeof session) => boolean) => group.filter(same).length === 1;
    const claim = (label: string) => {
      if (taken.has(fold(label))) return false;
      taken.add(fold(label));
      return true;
    };
    const withFile = `${title} (${file})`;
    if (file && fileKey !== key && only((s) => s.fileKey === fileKey) && claim(withFile)) {
      return withFile;
    }
    const withDate = `${title} (${date})`;
    if (date && only((s) => s.date === date) && claim(withDate)) return withDate;
    for (let n = 1; ; n++) {
      const numbered = `${title} (${date ? `${date}, ` : ''}${n})`;
      if (claim(numbered)) return numbered;
    }
  };

  return sessions.map((session) => {
    const { source, file } = session;
    const label = labelOf(session);
    return {
      id: source.id,
      label,
      words: matchString(label),
      others: [file, ...source.respondents.map(clean)].map((text) => ({
        text,
        words: matchString(text),
      })),
    };
  });
}

/**
 * The mentions in a text, in order. The longest label wins, so `@P10` is never `@P1`, and a letter or digit can't
 * follow it.
 */
function findMentions<T extends Labelled>(
  text: string,
  items: readonly T[],
): { start: number; end: number; item: T }[] {
  const found: { start: number; end: number; item: T }[] = [];
  if (!text.includes('@')) return found;
  const folded = fold(text);
  const labels = items
    .map((item) => ({ item, key: fold(item.label) }))
    .sort((a, b) => b.key.length - a.key.length);
  let start = text.indexOf('@');
  while (start >= 0) {
    let next = start + 1;
    if (opens(text, start)) {
      const match = labels.find(
        ({ key }) => folded.startsWith(key, start + 1) && endsAt(text, start + 1 + key.length),
      );
      if (match) {
        next += match.key.length;
        found.push({ start, end: next, item: match.item });
      }
    }
    start = text.indexOf('@', next);
  }
  return found;
}

/** True when the `@` at `at` can start a mention: not one in an email address. */
function opens(text: string, at: number): boolean {
  return at === 0 || BEFORE.test(text.charAt(at - 1));
}

/** True when a label can end at `end`: no letter, digit or accent follows. */
function endsAt(text: string, end: number): boolean {
  const next = text.codePointAt(end);
  return next === undefined || !WORD_CHARACTER.test(String.fromCodePoint(next));
}

/** What a text names: each item once, in the order it is first named. */
export function mentionedIn<T extends Labelled>(text: string, items: readonly T[]): T[] {
  return [...new Set(findMentions(text, items).map(({ item }) => item))];
}

/** A text in pieces that join to give it back. `item` is what a piece names, or `null` for ordinary text. */
export function splitMentions<T extends Labelled>(
  text: string,
  items: readonly T[],
): { text: string; item: T | null }[] {
  const pieces: { text: string; item: T | null }[] = [];
  let at = 0;
  for (const { start, end, item } of findMentions(text, items)) {
    if (start > at) pieces.push({ text: text.slice(at, start), item: null });
    pieces.push({ text: text.slice(start, end), item });
    at = end;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), item: null });
  return pieces;
}

/**
 * The mention being typed at the caret: where its `@` is, and what follows it up to the caret, spaces included. `null`
 * when there is none, or when a space follows the `@`.
 */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret);
  for (let start = before.length - 1; start >= 0; start--) {
    if (before[start] !== '@' || !opens(before, start)) continue;
    const query = before.slice(start + 1);
    return /^\s|[\r\n]/.test(query) ? null : { start, query };
  }
  return null;
}

/** A row of the list. `matched` is what found the session besides its label, to show under it. */
export interface MentionRow {
  session: NameableSession;
  matched: string[];
}

/**
 * The rows for what is typed after an `@`; none means that the list is closed. Each word must start a word of the
 * label, the file name or a respondent's name. A label typed in full comes first, then the other label matches.
 */
export function mentionRows(query: string, sessions: readonly NameableSession[]): MentionRow[] {
  if (query === '') return sessions.map((session) => ({ session, matched: [] }));
  const words = wordsOf(query);
  if (words.length === 0) return [];

  const typed = findMentions(`@${query}`, sessions).find(({ start }) => start === 0);
  const rest = typed ? query.slice(typed.end - 1) : '';
  if (typed && !longerLabel(query, rest, typed.item, sessions)) return [];

  const exact: MentionRow[] = [];
  const byLabel: MentionRow[] = [];
  const byOthers: MentionRow[] = [];
  for (const session of sessions) {
    const matched = matchedBy(words, session);
    if (!matched) continue;
    const whole = session === typed?.item && rest.trim() === '';
    (whole ? exact : matched.length === 0 ? byLabel : byOthers).push({ session, matched });
  }
  return [...exact, ...byLabel, ...byOthers];
}

function wordsOf(text: string): string[] {
  return matchString(text).split(' ').filter(Boolean);
}

/**
 * True when the query, which starts with the whole label of `typed`, may still become a longer one. Words are compared
 * too, so `P01 kitch` can become `P01 – kitchen`, but not after punctuation: `P01?` ends the mention.
 */
function longerLabel(
  query: string,
  rest: string,
  typed: NameableSession,
  sessions: readonly NameableSession[],
): boolean {
  const key = fold(query);
  const goesOn = rest.trim() === '' || (/^\s/.test(rest) && wordsOf(rest).length > 0);
  const words = matchString(query);
  const start = ENDS_IN_WORD.test(query) ? words.trimEnd() : words;
  return sessions.some(
    (s) => s !== typed && (fold(s.label).startsWith(key) || (goesOn && s.words.startsWith(start))),
  );
}

/** The file name and respondents needed to find every word, none if the label has them all; `null` for no match. */
function matchedBy(words: readonly string[], session: NameableSession): string[] | null {
  const lacking = (from: readonly string[], text: string) =>
    from.filter((word) => !text.includes(` ${word}`));
  const matched: string[] = [];
  let left = lacking(words, session.words);
  for (const other of session.others) {
    if (left.length === 0) break;
    const still = lacking(left, other.words);
    if (still.length < left.length) matched.push(other.text);
    left = still;
  }
  return left.length === 0 ? matched : null;
}
