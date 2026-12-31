import { describe, expect, it } from 'vitest';
import { shallowReactive } from 'vue';
import type { SessionText } from '../../domain/corpus/sessionText';
import type { SessionSummaryFile } from '../../domain/summary';
import { makeSummaryReply } from '../../testing/summary';
import { makeProjectSession, makeSessionText } from '../../testing/projectSessions';
import { createChatSnapshot, type SnapshotSource } from './snapshot';
import { SAVED_MODEL } from '../../testing/projectSeed';

function source(...texts: SessionText[]) {
  const project = shallowReactive<SnapshotSource>({ project: null, corpus: [], sessions: [] });
  const show = (...now: SessionText[]) => {
    project.corpus = now;
    project.sessions = now.map((text) => makeProjectSession(text));
  };
  show(...texts);
  return { project, show };
}

const one = makeSessionText(1);
const two = makeSessionText(2);
const three = makeSessionText(3);

describe('createChatSnapshot', () => {
  it('has nothing before the first question, and after it is cleared', () => {
    const snapshot = createChatSnapshot(source(one).project);
    expect(snapshot.quoteCorpus.value).toBeNull();
    expect(snapshot.newSessionCount.value).toBe(0);

    snapshot.take();
    expect(snapshot.quoteCorpus.value).not.toBeNull();
    snapshot.clear();
    expect(snapshot.current.value).toBeNull();
    expect(snapshot.quoteCorpus.value).toBeNull();
  });

  it('keeps what it was taken with while the project changes, and checks quotes on the project as it is', () => {
    const { project, show } = source(one, two);
    const snapshot = createChatSnapshot(project);
    const taken = snapshot.take();
    const edited = { ...one, transcriptHash: 'edited' };
    show(edited, two, three);

    expect(snapshot.current.value).toBe(taken);
    expect(taken.corpus.byId('session-1')?.text).toBe(one);
    expect(snapshot.quoteCorpus.value?.byId('session-1')?.text).toBe(edited);
    // Added since: no key in this chat.
    expect(snapshot.quoteCorpus.value?.byId('session-3')).toBeUndefined();
    expect(snapshot.newSessionCount.value).toBe(2);
  });

  it('keeps the key of a session that is gone, and never gives it to another', () => {
    const snapshot = createChatSnapshot(source(two, three).project);
    const { sessionKeys } = snapshot.take({ 'session-1': 's1', 'session-2': 's2' });
    expect(sessionKeys).toMatchObject({ 'session-1': 's1', 'session-2': 's2' });
    expect(new Set(Object.values(sessionKeys)).size).toBe(3);
  });

  describe('the sessions that can be named with @ (Phase 49)', () => {
    const ids = (snapshot: ReturnType<typeof createChatSnapshot>) =>
      snapshot.nameable.value.map((s) => s.id);

    it("are the project's before the snapshot, then those in it that are still there, in the project's order", () => {
      const { project, show } = source(three, two, one);
      const snapshot = createChatSnapshot(project);
      expect(ids(snapshot)).toEqual(['session-3', 'session-2', 'session-1']);

      snapshot.take();
      expect(ids(snapshot)).toEqual(['session-3', 'session-2', 'session-1']);
      show(makeSessionText(4), three, one);
      expect(ids(snapshot)).toEqual(['session-3', 'session-1']);

      snapshot.clear();
      expect(ids(snapshot)).toEqual(['session-4', 'session-3', 'session-1']);
    });

    it('have their titles as they are now, and are found by file name and respondent', () => {
      const { project } = source(one);
      const snapshot = createChatSnapshot(project);
      snapshot.take();
      const file: SessionSummaryFile = {
        kind: 'describe.summary',
        schemaVersion: 1,
        sessionId: one.sessionId,
        createdAt: '2026-10-02T00:00:00.000Z',
        model: SAVED_MODEL.id,
        transcriptHash: one.transcriptHash,
        briefHash: 'brief',
        droppedQuotes: 0,
        summary: makeSummaryReply(one, { title: 'Kitchen interview' }),
      };
      project.sessions = [makeProjectSession(one, [], { file })];

      const [session] = snapshot.nameable.value;
      expect(session?.label).toBe('Kitchen interview');
      expect(session?.others.map((o) => o.text)).toEqual(['P01 interview.m4a', 'Anna']);
    });

    it('get their keys from the snapshot, so a text names none before it', () => {
      const snapshot = createChatSnapshot(source(two, one).project);
      const text = 'Compare @P02 interview.m4a and @P01 interview.m4a';
      expect(snapshot.mentionsIn(text)).toEqual([]);
      snapshot.take({ 'session-1': 's7' });
      expect(snapshot.mentionsIn(text)).toEqual([
        { key: 's8', label: 'P02 interview.m4a' },
        { key: 's7', label: 'P01 interview.m4a' },
      ]);
    });
  });
});
