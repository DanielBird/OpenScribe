import { describe, expect, it } from 'vitest';
import { shallowReactive } from 'vue';
import type { SessionText } from '../../domain/corpus/sessionText';
import { makeProjectSession, makeSessionText } from '../../testing/projectSessions';
import { createChatSnapshot, type SnapshotSource } from './snapshot';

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
});
