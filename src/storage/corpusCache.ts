// The session-text cache (DECISIONS.md T12): each computer reads a project's transcript files once, and keeps their
// text here, keyed by project id and file name, with the size and modification time it was made from. OneDrive keeps
// both when it frees or downloads a file (reference/file-system-access.md F8), so a hit means the file is unchanged.
// An entry also has the version of the code that made its text: one from another version is a miss.
// Its own database, because idb-keyval can't add a store to `describe-v1`. Without IndexedDB every read is a miss,
// so a project still loads, just more slowly.
import { clear, createStore, delMany, get, keys, set, type UseStore } from 'idb-keyval';
import { SESSION_TEXT_VERSION, type SessionText } from '../domain/corpus/sessionText';
import { z } from '../lib/zod';
import type { FileStat } from './folder';
import { SessionTextSchema } from './schemas';

const DB_NAME = 'describe-v1-corpus';
const STORE_NAME = 'sessions';

/** What the cache keeps for a transcript file: its text, and the `savedAt` that decides between copies. */
export interface CachedSession {
  savedAt: string;
  text: SessionText;
}

const EntrySchema = z.object({
  version: z.literal(SESSION_TEXT_VERSION),
  size: z.number(),
  lastModified: z.number(),
  savedAt: z.string(),
  text: SessionTextSchema,
});

let store: UseStore | null = null;

function getStore(): UseStore | null {
  if (store) return store;
  try {
    store = createStore(DB_NAME, STORE_NAME);
  } catch {
    store = null;
  }
  return store;
}

const keyOf = (projectId: string, file: string) => `${projectId}/${file}`;

/** The cached text of a file, or `null` if there is none, the file has changed, or the entry is damaged or another version's. */
export async function getCachedSession(
  projectId: string,
  file: string,
  stat: FileStat,
): Promise<CachedSession | null> {
  try {
    const s = getStore();
    if (!s) return null;
    const parsed = EntrySchema.safeParse(await get(keyOf(projectId, file), s));
    if (!parsed.success) return null;
    const entry = parsed.data;
    if (entry.size !== stat.size || entry.lastModified !== stat.lastModified) return null;
    return { savedAt: entry.savedAt, text: entry.text };
  } catch {
    return null;
  }
}

export async function putCachedSession(
  projectId: string,
  file: string,
  stat: FileStat,
  session: CachedSession,
): Promise<void> {
  try {
    const s = getStore();
    if (!s) return;
    const entry: z.infer<typeof EntrySchema> = {
      version: SESSION_TEXT_VERSION,
      size: stat.size,
      lastModified: stat.lastModified,
      savedAt: session.savedAt,
      text: session.text,
    };
    await set(keyOf(projectId, file), entry, s);
  } catch {
    // Not cached: the file is read again next time.
  }
}

async function removeWhere(isGone: (key: string) => boolean): Promise<void> {
  try {
    const s = getStore();
    if (!s) return;
    const gone = (await keys(s)).filter((key) => typeof key === 'string' && isGone(key));
    if (gone.length > 0) await delMany(gone, s);
  } catch {
    // Nothing to do: storage is unavailable.
  }
}

/** Removes the project's entries for files that are no longer in `keep`. Other projects' entries stay. */
export function pruneCorpusCache(projectId: string, keep: readonly string[]): Promise<void> {
  const prefix = keyOf(projectId, '');
  const kept = new Set(keep.map((file) => keyOf(projectId, file)));
  return removeWhere((key) => key.startsWith(prefix) && !kept.has(key));
}

/** Removes every entry of a project that isn't in `projectIds`, so old interviews don't stay on the computer. */
export function keepCachedProjects(projectIds: readonly string[]): Promise<void> {
  const prefixes = projectIds.map((id) => keyOf(id, ''));
  return removeWhere((key) => !prefixes.some((prefix) => key.startsWith(prefix)));
}

/** Empties the cache for every project (Clear saved data). */
export async function clearCorpusCache(): Promise<void> {
  try {
    const s = getStore();
    if (s) await clear(s);
  } catch {
    // Nothing to do: storage is unavailable.
  }
}
