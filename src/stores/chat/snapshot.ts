// What a chat is frozen with, and how the project has moved on since (audit of 21 December 2026, BUG-1 and BUG-3).
import { computed, shallowRef } from 'vue';
import { EMPTY_BRIEF } from '../../domain/project';
import type { SessionSummaryFile } from '../../domain/summary';
import { renderContext } from '../../features/agent/context';
import { createCorpusReader, type CorpusReader } from '../../features/agent/corpus';
import type { useProjectStore } from '../project';

/** What a conversation is frozen with when it starts (PROJECTS.md §5.5): the corpus, its context, the session keys. */
export interface Snapshot {
  /** What the agent searches and reads. Quotes are checked against the transcripts as they are now (`quoteCorpus`). */
  corpus: CorpusReader;
  context: string;
  /**
   * Session id → key, for every session the chat has ever had: one that is missing now keeps its key, so the key is
   * never given to another session.
   */
  sessionKeys: Readonly<Record<string, string>>;
  /** The sessions as they were, by id, to notice those added, changed or removed later. */
  sessions: ReadonlyMap<string, { transcriptHash: string; summary: SessionSummaryFile | null }>;
}

/** What the snapshot is taken of: the open project. The project store is one. */
export type SnapshotSource = Pick<
  ReturnType<typeof useProjectStore>,
  'project' | 'corpus' | 'sessions'
>;

export function createChatSnapshot(project: SnapshotSource) {
  /** Frozen at the first question, or when a saved chat is opened; `null` before it. */
  const current = shallowRef<Snapshot | null>(null);

  /**
   * Sessions added or removed since the chat started, or whose transcript or summary changed. The project store keeps a
   * summary file's object while the file is unchanged, and a save or a newer file makes a new one; a file read again
   * with the same content (a reload of the folder) isn't a change.
   */
  const newSessionCount = computed(() => {
    const before = current.value?.sessions;
    if (!before) return 0;
    let kept = 0;
    const addedOrChanged = project.sessions.filter((s) => {
      const then = before.get(s.sessionId);
      if (!then) return true;
      kept++;
      if (s.text.transcriptHash !== then.transcriptHash) return true;
      const now = s.summary;
      if (now === null || now === then.summary) return false;
      return (
        then.summary === null ||
        now.createdAt !== then.summary.createdAt ||
        JSON.stringify(now.summary) !== JSON.stringify(then.summary.summary)
      );
    }).length;
    return addedOrChanged + (before.size - kept);
  });

  /** The sessions' summaries as they are now, by session id. */
  function currentSummaries(): Map<string, SessionSummaryFile> {
    return new Map(project.sessions.flatMap((s) => (s.summary ? [[s.sessionId, s.summary]] : [])));
  }

  /** Freezes the project as it is now. `fixedKeys`: an opened chat's session keys, which its answers' quote refs use. */
  function take(fixedKeys: Readonly<Record<string, string>> = {}): Snapshot {
    const corpus = createCorpusReader(project.corpus, currentSummaries(), fixedKeys);
    const open = project.project;
    const taken: Snapshot = {
      corpus,
      context: renderContext(open?.name ?? '', open?.brief ?? EMPTY_BRIEF, corpus),
      sessionKeys: {
        ...fixedKeys,
        ...Object.fromEntries(corpus.sessions.map((s) => [s.text.sessionId, s.key])),
      },
      sessions: new Map(
        project.sessions.map((s) => [
          s.sessionId,
          { transcriptHash: s.text.transcriptHash, summary: s.summary },
        ]),
      ),
    };
    current.value = taken;
    return taken;
  }

  /**
   * The chat's sessions as they are now, under the chat's keys: what its quotes are checked against and shown from
   * (`null` before the first question). The agent goes on reading the snapshot, so the cached context holds, but a
   * quote is verified only if the transcript still says it. Sessions added since have no key in this chat.
   */
  const quoteCorpus = computed(() => {
    const keys = current.value?.sessionKeys;
    if (!keys) return null;
    const texts = project.corpus.filter((text) => Object.hasOwn(keys, text.sessionId));
    return createCorpusReader(texts, currentSummaries(), keys);
  });

  function clear(): void {
    current.value = null;
  }

  return { current, quoteCorpus, newSessionCount, take, clear };
}
