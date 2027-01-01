// The glossary a project's team shares (DECISIONS.md D97). Each computer merges what it has with what the others wrote, so
// two people can change the list before OneDrive has synced: for each term, the latest edit wins. No history is kept,
// only a marker for each term that was deleted, or a colleague's older copy would bring it back.
import { mergeTerms, normalizeTerm, termKey } from './glossary';

export const GLOSSARY_SCHEMA_VERSION = 1 as const;
/** Not `describe-project…`: older versions take every such file for a copy of the brief (D78). */
export const GLOSSARY_FILE = 'describe-glossary.json';

const GLOSSARY_FILE_COPY = /^describe-glossary.+\.json$/i;

/** Whether a file beside the glossary is a copy of it: OneDrive's (`-LAPTOP-123`), Explorer's ` - Copy`, … */
export function isGlossaryFileCopy(name: string): boolean {
  return GLOSSARY_FILE_COPY.test(name);
}

export interface GlossaryEntry {
  /** Stays the same when the term is edited, so two people's edits of one term are known as such. */
  id: string;
  /** Empty once removed: what was deleted isn't kept. */
  text: string;
  /** ISO: the last edit. */
  at: string;
  removed?: true | undefined;
}

/** `describe-glossary.json` in the project folder. */
export interface GlossaryFile {
  kind: 'describe.glossary';
  schemaVersion: typeof GLOSSARY_SCHEMA_VERSION;
  terms: GlossaryEntry[];
}

/** A term as it is shown. */
export interface GlossaryTerm {
  id: string;
  text: string;
}

/** A whole ISO time with its zone. Without a zone, each computer would read it in its own. */
const ISO_TIME = /^(\d{4}|[+-]\d{6})-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;
/** The last time a `Date` can hold. An edit can't be dated after it, so it doesn't count as a time. */
const LAST_TIME = 8.64e15;

/** When `entry` was last edited: before everything else if `at`, perhaps written by hand, doesn't say. */
function timeOf(entry: GlossaryEntry): number {
  const time = ISO_TIME.test(entry.at) ? Date.parse(entry.at) : NaN;
  return time < LAST_TIME ? time : -Infinity;
}

/**
 * All of an entry, to tell two versions apart: they can have the same text, but differ in a field that a newer version of
 * DeScribe wrote. Sorted, since reading a file can change the order of the fields.
 */
function asText(entry: GlossaryEntry): string {
  const fields = Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify(Object.fromEntries(fields));
}

/** Whether `a` wins over `b`, another version of the same term. Every computer must come to the same answer. */
function wins(a: GlossaryEntry, b: GlossaryEntry): boolean {
  const timeA = timeOf(a);
  const timeB = timeOf(b);
  if (timeA !== timeB) return timeA > timeB;
  if (a.removed !== b.removed) return a.removed === true;
  return asText(a) > asText(b);
}

/**
 * Both lists' terms, each as it was last edited. Merging in another order, or again, gives the same terms. They are in
 * `first`'s order, so give it the project's file: then everyone ends up with the same order too.
 */
export function mergeEntries(
  first: readonly GlossaryEntry[],
  second: readonly GlossaryEntry[],
): GlossaryEntry[] {
  const byId = new Map<string, GlossaryEntry>();
  for (const entry of [...first, ...second]) {
    const other = byId.get(entry.id);
    if (!other || wins(entry, other)) byId.set(entry.id, entry);
  }
  return [...byId.values()];
}

/** Whether `file` has every edit in `entries` already, or a later one. */
export function hasEveryEdit(
  file: readonly GlossaryEntry[],
  entries: readonly GlossaryEntry[],
): boolean {
  const byId = new Map(mergeEntries(file, []).map((entry) => [entry.id, entry]));
  return entries.every((entry) => {
    const other = byId.get(entry.id);
    return other !== undefined && !wins(entry, other);
  });
}

const keyOf = (entry: GlossaryEntry) => termKey(normalizeTerm(entry.text));

/** The last one edited, so a change of case shows. By id if they are as old, the same on every computer. */
function isShownOver(a: GlossaryEntry, b: GlossaryEntry): boolean {
  const timeA = timeOf(a);
  const timeB = timeOf(b);
  return timeA === timeB ? a.id < b.id : timeA > timeB;
}

/** The terms to show and send: none that were removed, and one of those that two people added. */
export function termsOf(entries: readonly GlossaryEntry[]): GlossaryTerm[] {
  const byKey = new Map<string, GlossaryEntry>();
  for (const entry of entries) {
    const key = keyOf(entry);
    if (entry.removed || key === '') continue;
    const other = byKey.get(key);
    if (!other || isShownOver(entry, other)) byKey.set(key, entry);
  }
  return [...byKey.values()].map(({ id, text }) => ({ id, text: normalizeTerm(text) }));
}

/** When an edit of `entry` was made: after the version it replaces, even if this computer's clock is behind. */
function editTime(entry: GlossaryEntry, now: number): string {
  return new Date(Math.max(now, timeOf(entry) + 1)).toISOString();
}

// Spread, so fields a newer build wrote are kept (D38).
const removed = (entry: GlossaryEntry, now: number): GlossaryEntry => ({
  ...entry,
  text: '',
  at: editTime(entry, now),
  removed: true,
});

/** Adds the terms that aren't in the list, compared as `mergeTerms` does. */
export function addTerms(
  entries: readonly GlossaryEntry[],
  incoming: string[],
  now: number,
): { entries: GlossaryEntry[]; added: number; duplicates: number } {
  const before = termsOf(entries).map((term) => term.text);
  const { terms, added, duplicates } = mergeTerms(before, incoming);
  const at = new Date(now).toISOString();
  const fresh = terms
    .slice(before.length)
    .map((text): GlossaryEntry => ({ id: crypto.randomUUID(), text, at }));
  return { entries: [...entries, ...fresh], added, duplicates };
}

/** Changes a term's text, already normalised. What another person added under the old text goes with it. */
export function editTerm(
  entries: readonly GlossaryEntry[],
  id: string,
  text: string,
  now: number,
): GlossaryEntry[] {
  const edited = entries.find((entry) => entry.id === id);
  if (!edited) return [...entries];
  const key = keyOf(edited);
  return entries.map((entry) => {
    if (entry.id === id) return { ...entry, text, at: editTime(entry, now) };
    return !entry.removed && keyOf(entry) === key ? removed(entry, now) : entry;
  });
}

/** Deletes a term, and the same one added by another person. */
export function removeTerm(
  entries: readonly GlossaryEntry[],
  id: string,
  now: number,
): GlossaryEntry[] {
  const gone = entries.find((entry) => entry.id === id);
  if (!gone) return [...entries];
  const key = keyOf(gone);
  return entries.map((entry) =>
    !entry.removed && keyOf(entry) === key ? removed(entry, now) : entry,
  );
}

/** Deletes every term there is now. One that a colleague adds meanwhile stays. */
export function clearTerms(entries: readonly GlossaryEntry[], now: number): GlossaryEntry[] {
  return entries.map((entry) => (entry.removed ? entry : removed(entry, now)));
}
