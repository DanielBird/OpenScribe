import 'fake-indexeddb/auto';
import { createStore, set } from 'idb-keyval';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findMatches, shiftMatches } from '../domain/replace';
import type { TranscriptDoc, Word } from '../domain/transcript';
import { turnSourceHashes } from '../domain/translation';
import * as idb from '../storage/idb';
import {
  makeDoc,
  makeJoinedDoc,
  TEST_TRANSLATION_TEXTS,
  withEditedTurn,
  withSourceHashes,
  withTranslation,
} from '../testing/transcriptDoc';
import { STRONG_CLAUDE } from '../testing/modelRoles';
import { SAVE_DELAY_MS, useTranscriptStore } from './transcript';

// The real IndexedDB code (on fake-indexeddb), with the save and load counted.
vi.mock('../storage/idb', async (importOriginal) => {
  const real = await importOriginal<typeof import('../storage/idb')>();
  return {
    ...real,
    saveLastTranscript: vi.fn(real.saveLastTranscript),
    loadLastTranscript: vi.fn(real.loadLastTranscript),
  };
});

const save = vi.mocked(idb.saveLastTranscript);
const load = vi.mocked(idb.loadLastTranscript);
// fake-indexeddb schedules its work with setImmediate, so only the debounce's timeouts are faked.
const useFakeTimeouts = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
const writeRaw = (value: unknown) =>
  set('describe.v1.lastTranscript', value, createStore('describe-v1', 'keyval'));

describe('transcript store', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    await idb.clearLastTranscript();
    save.mockClear();
    load.mockClear();
  });

  afterEach(() => {
    // Removes the store's pagehide listener and pending save, so they can't leak into the next test.
    useTranscriptStore().$dispose();
    vi.useRealTimers();
  });

  describe('clear', () => {
    it('removes the doc and the saved copy', async () => {
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      store.view = 'en';
      await store.clear();
      expect(store.doc).toBeNull();
      expect(store.view).toBe('original');
      expect(store.hasAutosave).toBe(false);
      await expect(idb.loadLastTranscript()).resolves.toBeNull();
    });

    it('drops a pending rename save and resets saveFailed', async () => {
      const store = useTranscriptStore();
      save.mockResolvedValueOnce(false);
      await store.setDoc(makeDoc());
      expect(store.saveFailed).toBe(true);
      useFakeTimeouts();
      store.renameSpeaker('speaker_0', 'Interviewer');
      await store.clear();
      expect(store.saveFailed).toBe(false);
      save.mockClear();
      vi.advanceTimersByTime(SAVE_DELAY_MS * 2);
      expect(save).not.toHaveBeenCalled();
    });

    it('keeps an autosave that loads afterwards from coming back', async () => {
      await idb.saveLastTranscript(makeDoc());
      const store = useTranscriptStore();
      const loading = store.loadAutosave();
      await store.clear();
      await loading;
      expect(store.doc).toBeNull();
    });
  });

  describe('setDoc', () => {
    it('shows the doc and saves it at once', async () => {
      const store = useTranscriptStore();
      const doc = makeDoc();
      await store.setDoc(doc);
      expect(store.doc).toBe(doc);
      expect(store.hasAutosave).toBe(true);
      expect(store.autosaveInfo).toEqual({
        fileName: 'interview.mp3',
        createdAt: '2026-10-13T12:05:00.000Z',
      });
      expect(save).toHaveBeenCalledExactlyOnceWith(doc);
      await expect(idb.loadLastTranscript()).resolves.toEqual(doc);
    });

    it('reports a failed save', async () => {
      const store = useTranscriptStore();
      save.mockResolvedValueOnce(false);
      await store.setDoc(makeDoc());
      expect(store.saveFailed).toBe(true);
      await store.setDoc(makeDoc());
      expect(store.saveFailed).toBe(false);
    });
  });

  describe('renameSpeaker', () => {
    it('replaces the doc immutably with the trimmed label', async () => {
      const store = useTranscriptStore();
      const before = makeDoc();
      await store.setDoc(before);

      store.renameSpeaker('speaker_0', '  Interviewer  ');

      expect(store.doc).not.toBe(before);
      expect(store.doc?.speakers).not.toBe(before.speakers);
      expect(store.doc?.speakers.map((s) => s.label)).toEqual(['Interviewer', 'Speaker 2']);
      expect(store.doc?.turns).toBe(before.turns); // untouched parts are shared
      expect(before.speakers[0]?.label).toBe('Speaker 1');
    });

    it('restores the default label when the name is empty', async () => {
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      store.renameSpeaker('speaker_1', 'Guest');
      store.renameSpeaker('speaker_1', '   ');
      expect(store.doc?.speakers[1]?.label).toBe('Speaker 2');
    });

    it('does nothing for an unknown speaker, an unchanged label or no doc', async () => {
      const store = useTranscriptStore();
      store.renameSpeaker('speaker_0', 'Nobody'); // no doc
      expect(store.doc).toBeNull();

      await store.setDoc(makeDoc());
      const doc = store.doc;
      store.renameSpeaker('speaker_9', 'Ghost');
      store.renameSpeaker('speaker_0', 'Speaker 1 ');
      expect(store.doc).toBe(doc);
    });

    it('saves once, 500 ms after the last change', async () => {
      useFakeTimeouts();
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      save.mockClear();

      store.renameSpeaker('speaker_0', 'I');
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 100);
      store.renameSpeaker('speaker_0', 'In');
      store.renameSpeaker('speaker_0', 'Interviewer');
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
      expect(save).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0]?.[0].speakers[0]?.label).toBe('Interviewer');
    });

    it('a new doc cancels a pending rename save', async () => {
      useFakeTimeouts();
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      store.renameSpeaker('speaker_0', 'Interviewer');
      const next = makeDoc({ id: 'next' });
      await store.setDoc(next);
      save.mockClear();
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
      expect(save).not.toHaveBeenCalled();
    });

    it('saves a pending rename when the page is hidden', async () => {
      useFakeTimeouts();
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      save.mockClear();
      store.renameSpeaker('speaker_0', 'Interviewer');
      window.dispatchEvent(new Event('pagehide'));
      expect(save).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
      expect(save).toHaveBeenCalledOnce();
    });
  });

  describe('setTurnSpeaker', () => {
    it('gives only that turn to the other speaker, and keeps its English current (D69)', async () => {
      const store = useTranscriptStore();
      const before = withSourceHashes(withTranslation(makeDoc()));
      await store.setDoc(before);

      store.setTurnSpeaker('t1', 'speaker_1');

      const after = store.doc!;
      expect(after.turns[0]).toEqual({ ...before.turns[0], speakerId: 'speaker_1' });
      after.turns.slice(1).forEach((turn, i) => expect(turn).toBe(before.turns[i + 1]));
      expect(after.speakers).toBe(before.speakers);
      expect(after.translations).toBe(before.translations);
      expect(store.staleTurnIds).toEqual([]);
      expect(before.turns[0]?.speakerId).toBe('speaker_0');
    });

    it('does nothing for an unknown turn or speaker, the same speaker or no doc', async () => {
      const store = useTranscriptStore();
      store.setTurnSpeaker('t1', 'speaker_1'); // no doc
      expect(store.doc).toBeNull();

      await store.setDoc(makeDoc());
      const doc = store.doc;
      store.setTurnSpeaker('t99', 'speaker_1');
      store.setTurnSpeaker('t1', 'speaker_9');
      store.setTurnSpeaker('t1', 'speaker_0');
      expect(store.doc).toBe(doc);
    });

    it('is saved, 500 ms later', async () => {
      useFakeTimeouts();
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      save.mockClear();
      store.setTurnSpeaker('t1', 'speaker_1');
      expect(save).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0]?.[0].turns[0]?.speakerId).toBe('speaker_1');
    });
  });

  describe('mergeSpeakers', () => {
    /** The two-speaker transcript, with a third who has t5, and the first two both called Anna. */
    async function withTwoAnnas() {
      const store = useTranscriptStore();
      const doc = makeDoc();
      await store.setDoc({
        ...doc,
        speakers: [
          { id: 'speaker_0', label: 'Anna' },
          { id: 'speaker_1', label: 'Anna' },
          { id: 'speaker_2', label: 'Speaker 3' },
        ],
        turns: doc.turns.map((t) => (t.id === 't5' ? { ...t, speakerId: 'speaker_2' } : t)),
      });
      save.mockClear();
      return store;
    }

    it('merges, is saved once, 500 ms later, and loads again (D72)', async () => {
      useFakeTimeouts();
      const store = await withTwoAnnas();
      store.mergeSpeakers('speaker_1');
      expect(store.doc!.speakers).toEqual([
        { id: 'speaker_0', label: 'Anna' },
        { id: 'speaker_2', label: 'Speaker 3', number: 3 },
      ]);
      expect(save).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
      expect(save).toHaveBeenCalledOnce();
      vi.useRealTimers();
      await store.flush();
      await expect(idb.loadLastTranscript()).resolves.toEqual(store.doc);
    });

    it("clearing a name afterwards restores the speaker's own default", async () => {
      const store = await withTwoAnnas();
      store.mergeSpeakers('speaker_0');
      store.renameSpeaker('speaker_2', 'Ben');
      store.renameSpeaker('speaker_2', '');
      expect(store.doc!.speakers[1]!.label).toBe('Speaker 3');
    });

    it('does nothing when nobody shares the name', async () => {
      const store = await withTwoAnnas();
      const doc = store.doc;
      store.mergeSpeakers('speaker_2');
      expect(store.doc).toBe(doc);
      expect(store.mergeUndo).toBeNull();
    });

    it('can be undone once, and the undo is saved', async () => {
      useFakeTimeouts();
      const store = await withTwoAnnas();
      const doc = store.doc;
      store.mergeSpeakers('speaker_0');
      store.undoMergeSpeakers();
      expect(store.doc).toEqual(doc);
      expect(store.mergeUndo).toBeNull();
      const undone = store.doc;
      store.undoMergeSpeakers();
      expect(store.doc).toBe(undone);
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
      expect(save.mock.lastCall?.[0].speakers).toHaveLength(3);
    });

    it('cannot be undone after leaving Output, or with another transcript or none', async () => {
      const store = await withTwoAnnas();
      const doc = store.doc!;
      const forget: (() => unknown)[] = [
        () => store.forgetMerge(),
        () => store.setDoc(makeDoc()),
        () => store.clear(),
      ];
      for (const act of forget) {
        await store.setDoc(doc);
        store.mergeSpeakers('speaker_0');
        expect(store.mergeUndo).not.toBeNull();
        await act();
        expect(store.mergeUndo).toBeNull();
      }
    });
  });

  describe('matchSpeakers (D92)', () => {
    const joined = makeJoinedDoc();
    const [s1, s2, s3, s4] = joined.speakers.map((s) => s.id);

    async function withParts() {
      const store = useTranscriptStore();
      await store.setDoc(joined);
      return store;
    }

    it('merges them all in one edit, and is undone exactly', async () => {
      const store = await withParts();
      store.renameSpeaker(s3!, 'Anna');
      const before = store.doc;
      expect(
        store.matchSpeakers(
          new Map([
            [s3!, s1!],
            [s4!, s2!],
          ]),
        ),
      ).toBe(true);
      expect(store.doc!.speakers.map((s) => s.label)).toEqual(['Anna', 'Speaker 2']);
      store.undoMergeSpeakers();
      expect(store.doc).toEqual(before);
      expect(store.mergeUndo).toBeNull();
    });

    it('changes nothing without a match', async () => {
      const store = await withParts();
      expect(store.matchSpeakers(new Map())).toBe(false);
      expect(store.doc).toBe(joined);
      expect(store.mergeUndo).toBeNull();
    });

    it('shares one undo with a merge by name, which goes with a deletion', async () => {
      const store = await withParts();
      store.renameSpeaker(s2!, 'Anna');
      store.renameSpeaker(s4!, 'Anna');
      store.matchSpeakers(new Map([[s3!, s1!]]));
      expect(store.mergeUndo?.by).toBe('match');
      store.mergeSpeakers(s2!);
      expect(store.mergeUndo?.by).toBe('name');
      store.undoMergeSpeakers();
      expect(store.doc!.speakers.map((s) => s.id)).toEqual([s1, s2, s4]); // still matched

      store.matchSpeakers(new Map([[s4!, s2!]]));
      expect(store.mergeUndo?.by).toBe('match');
      await store.deleteTurns(new Set(['t1']));
      expect(store.mergeUndo).toBeNull();
    });
  });

  describe('deleteTurns', () => {
    it('deletes for good: saved at once, and gone when it loads again (D77)', async () => {
      useFakeTimeouts();
      const store = useTranscriptStore();
      await store.setDoc(withSourceHashes(withTranslation(makeDoc())));
      store.renameSpeaker('speaker_0', 'Anna'); // still waiting to be saved
      save.mockClear();
      const gone = store.doc!.turns[1]!.text;

      await expect(store.deleteTurns(new Set(['t2', 't3']))).resolves.toBe(true);
      expect(save).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
      expect(save).toHaveBeenCalledOnce();
      vi.useRealTimers();

      const loaded = await idb.loadLastTranscript();
      expect(loaded).toEqual(store.doc);
      expect(loaded!.turns.map((t) => t.id)).toEqual(['t1', 't4', 't5']);
      expect(loaded!.speakers[0]!.label).toBe('Anna');
      expect(JSON.stringify(loaded)).not.toContain(gone);
    });

    it('changes nothing for unknown turns, for every turn, or without a transcript', async () => {
      const store = useTranscriptStore();
      await expect(store.deleteTurns(new Set(['t1']))).resolves.toBe(false);
      await store.setDoc(makeDoc());
      save.mockClear();
      const doc = store.doc;
      await expect(store.deleteTurns(new Set(['t99']))).resolves.toBe(false);
      await expect(store.deleteTurns(new Set(doc!.turns.map((t) => t.id)))).resolves.toBe(false);
      expect(store.doc).toBe(doc);
      expect(save).not.toHaveBeenCalled();
    });

    it('ends the undo of a merge, which could bring a deleted speaker back', async () => {
      const store = useTranscriptStore();
      const doc = makeDoc();
      await store.setDoc({ ...doc, speakers: doc.speakers.map((s) => ({ ...s, label: 'Anna' })) });
      store.mergeSpeakers('speaker_0');
      expect(store.mergeUndo).not.toBeNull();
      await store.deleteTurns(new Set(['t1']));
      expect(store.mergeUndo).toBeNull();
    });
  });

  describe('editTurnText', () => {
    it('replaces only the edited turn, keeping its words, times and speaker', async () => {
      const store = useTranscriptStore();
      const before = withSourceHashes(withTranslation(makeDoc()));
      await store.setDoc(before);

      store.editTurnText('t2', 'Danke, ich bin gern hier.');

      const after = store.doc!;
      expect(after).not.toBe(before);
      expect(after.turns).not.toBe(before.turns);
      expect(after.turns[1]).toEqual({ ...before.turns[1], text: 'Danke, ich bin gern hier.' });
      expect(after.turns[1]?.words).toBe(before.turns[1]?.words);
      after.turns.forEach((turn, i) => {
        if (i !== 1) expect(turn).toBe(before.turns[i]);
      });
      expect(after.speakers).toBe(before.speakers);
      expect(after.translations).toBe(before.translations);
      expect(before.turns[1]?.text).toBe(makeDoc().turns[1]?.text);
    });

    it("marks the edited turn's English out of date (D39)", async () => {
      const store = useTranscriptStore();
      await store.setDoc(withSourceHashes(withTranslation(makeDoc())));
      expect(store.staleTurnIds).toEqual([]);
      store.editTurnText('t2', 'Danke, ich bin gern hier.');
      expect(store.staleTurnIds).toEqual(['t2']);
    });

    it('records what a translation from before D39 was made from: the text before the edit', async () => {
      const store = useTranscriptStore();
      const before = withTranslation(makeDoc());
      await store.setDoc(before);

      store.editTurnText('t2', 'Danke, ich bin gern hier.');

      expect(store.doc?.translations.en?.sourceHashes).toEqual(turnSourceHashes(before.turns));
      expect(store.doc?.translations.en?.texts).toBe(before.translations.en?.texts);
      expect(store.staleTurnIds).toEqual(['t2']);
      store.editTurnText('t4', 'Etwa zwei Jahre.');
      expect(store.staleTurnIds).toEqual(['t2', 't4']);
    });

    it('leaves a doc without a translation without one', async () => {
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      store.editTurnText('t2', 'Danke.');
      expect(store.doc?.translations).toEqual({});
      expect(store.staleTurnIds).toEqual([]);
    });

    it('cleans the text', async () => {
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      store.editTurnText('t1', '  Guten\r\nTag  zusammen. \n');
      expect(store.doc?.turns[0]?.text).toBe('Guten Tag  zusammen.');
    });

    it('does nothing for an unknown turn, empty or unchanged text, or no doc', async () => {
      const store = useTranscriptStore();
      store.editTurnText('t1', 'Hello'); // no doc
      expect(store.doc).toBeNull();

      useFakeTimeouts();
      await store.setDoc(makeDoc());
      const doc = store.doc;
      save.mockClear();
      store.editTurnText('t99', 'Ghost');
      store.editTurnText('t1', ' \n ');
      store.editTurnText('t1', `${doc!.turns[0]!.text}\n`);
      expect(store.doc).toBe(doc);
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
      expect(save).not.toHaveBeenCalled();
    });

    it('saves once, 500 ms after the last change', async () => {
      useFakeTimeouts();
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      save.mockClear();

      store.editTurnText('t1', 'G');
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 100);
      store.editTurnText('t1', 'Gu');
      store.editTurnText('t3', 'Wie lange schon?');
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
      expect(save).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(save).toHaveBeenCalledOnce();
      const saved = save.mock.calls[0]?.[0];
      expect([saved?.turns[0]?.text, saved?.turns[2]?.text]).toEqual(['Gu', 'Wie lange schon?']);
    });

    it('saves a pending edit when the page is hidden', async () => {
      useFakeTimeouts();
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      save.mockClear();
      store.editTurnText('t1', 'Hallo.');
      window.dispatchEvent(new Event('pagehide'));
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0]?.[0].turns[0]?.text).toBe('Hallo.');
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
      expect(save).toHaveBeenCalledOnce();
    });
  });

  describe('replaceMatches', () => {
    /** `makeDoc()` with Anna twice in t1, and in t3's words only (as after Edit text). */
    function named(): TranscriptDoc {
      const doc = makeDoc();
      const word = (text: string, start: number): Word => ({
        text,
        start,
        end: start + 0.4,
        logprob: -0.2,
      });
      return {
        ...doc,
        turns: doc.turns.map((t) => {
          if (t.id === 't1') {
            return {
              ...t,
              text: 'Anna fragte Anna.',
              words: [
                word('Anna', t.start),
                word('fragte', t.start + 0.5),
                word('Anna.', t.start + 1),
              ],
            };
          }
          if (t.id === 't3') return { ...t, words: [...t.words, word('Anna', t.end)] };
          return t;
        }),
      };
    }
    const matchesIn = (doc: TranscriptDoc, find: string, english = false) =>
      findMatches(
        doc.turns.map((t) => ({
          textId: t.id,
          text: english ? (doc.translations.en?.texts[t.id] ?? '') : t.text,
        })),
        find,
      );
    const withFirstText = (doc: TranscriptDoc, text: string): TranscriptDoc => ({
      ...doc,
      turns: [{ ...doc.turns[0]!, text }, ...doc.turns.slice(1)],
    });

    it('changes the text and words of the matched turns only, nothing else', async () => {
      const store = useTranscriptStore();
      const before = withSourceHashes(withTranslation(named()));
      await store.setDoc(before);

      store.replaceMatches(
        'original',
        matchesIn(before, 'anna'),
        '  Participant 1 ',
        'anna',
        'all',
      );

      const after = store.doc!;
      expect(after.turns[0]?.text).toBe('Participant 1 fragte Participant 1.');
      expect(after.turns[0]?.words.map((w) => w.text)).toEqual([
        'Participant 1',
        'fragte',
        'Participant 1.',
      ]);
      expect(after.turns[0]?.words[0]).toMatchObject({
        start: before.turns[0]?.start,
        logprob: null,
      });
      // Replace all also takes the name out of words whose text no longer has it.
      expect(after.turns[2]?.text).toBe(before.turns[2]?.text);
      expect(after.turns[2]?.words.at(-1)?.text).toBe('Participant 1');
      for (const i of [1, 3, 4]) expect(after.turns[i]).toBe(before.turns[i]);
      const shape = (doc: TranscriptDoc) =>
        doc.turns.map(({ id, speakerId, start, end }) => ({ id, speakerId, start, end }));
      expect(shape(after)).toEqual(shape(before));
      expect(after.speakers).toBe(before.speakers);
      expect(after.translations).toBe(before.translations);
    });

    it("Replace changes the occurrence with the match's index in the words, in that turn only", async () => {
      const store = useTranscriptStore();
      const before = named();
      await store.setDoc(before);

      store.replaceMatches('original', [matchesIn(before, 'Anna')[1]!], 'P1', 'Anna', 'one');

      const after = store.doc!;
      expect(after.turns[0]?.text).toBe('Anna fragte P1.');
      expect(after.turns[0]?.words.map((w) => w.text)).toEqual(['Anna', 'fragte', 'P1.']);
      expect(after.turns[0]?.words[0]).toBe(before.turns[0]?.words[0]);
      expect(after.turns[2]).toBe(before.turns[2]);
    });

    it('Replace changes every occurrence in the words when they have more than the text', async () => {
      const store = useTranscriptStore();
      const before = withFirstText(named(), 'Anna fragte.');
      await store.setDoc(before);

      store.replaceMatches('original', matchesIn(before, 'Anna'), 'P1', 'Anna', 'one');

      expect(store.doc?.turns[0]?.text).toBe('P1 fragte.');
      expect(store.doc?.turns[0]?.words.map((w) => w.text)).toEqual(['P1', 'fragte', 'P1.']);
    });

    it('changes only the English texts in the English, keeping what they were made from', async () => {
      const store = useTranscriptStore();
      const before = withSourceHashes(
        withTranslation(makeDoc(), {
          ...TEST_TRANSLATION_TEXTS,
          t2: "Thank you, Anna, I'm pleased.",
        }),
      );
      await store.setDoc(before);

      store.replaceMatches('en', matchesIn(before, 'Anna', true), 'P1', 'Anna', 'all');

      const after = store.doc!;
      const en = after.translations.en!;
      expect(en.texts.t2).toBe("Thank you, P1, I'm pleased.");
      expect(en.texts.t1).toBe(TEST_TRANSLATION_TEXTS.t1);
      expect(en.sourceHashes).toBe(before.translations.en?.sourceHashes);
      expect(after.turns).toBe(before.turns);
      expect(store.staleTurnIds).toEqual([]);
    });

    it("leaves a stale turn's English stale after a replacement in the English", async () => {
      const store = useTranscriptStore();
      const translated = withSourceHashes(
        withTranslation(makeDoc(), { ...TEST_TRANSLATION_TEXTS, t2: 'Thanks, Anna.' }),
      );
      const before = withEditedTurn(translated, 't2', 'Danke, Anna.');
      await store.setDoc(before);
      expect(store.staleTurnIds).toEqual(['t2']);

      store.replaceMatches('en', matchesIn(before, 'Anna', true), 'P1', 'Anna', 'all');

      expect(store.doc?.translations.en?.texts.t2).toBe('Thanks, P1.');
      expect(store.staleTurnIds).toEqual(['t2']);
    });

    it("marks the changed turns' English out of date (D39), also for a translation from before D39", async () => {
      const store = useTranscriptStore();
      const before = withTranslation(named());
      await store.setDoc(before);
      expect(store.staleTurnIds).toEqual([]);

      store.replaceMatches('original', matchesIn(before, 'Anna'), 'P1', 'Anna', 'one');

      expect(store.doc?.translations.en?.sourceHashes).toEqual(turnSourceHashes(before.turns));
      expect(store.staleTurnIds).toEqual(['t1']);
    });

    it('does nothing for an empty replacement, no matches, a stale offset or no change', async () => {
      const store = useTranscriptStore();
      store.replaceMatches('original', [{ textId: 't1', start: 0, end: 4 }], 'P1', 'Anna', 'one');
      expect(store.doc).toBeNull();

      useFakeTimeouts();
      const before = withTranslation(named());
      await store.setDoc(before);
      save.mockClear();
      const matches = matchesIn(before, 'Anna');

      const counts = [
        store.replaceMatches('original', matches, ' \n ', 'Anna', 'all'),
        store.replaceMatches('original', [], 'P1', 'Anna', 'one'),
        store.replaceMatches('en', [], 'P1', 'Anna', 'all'),
        store.replaceMatches(
          'original',
          [{ textId: 't99', start: 0, end: 4 }],
          'P1',
          'Anna',
          'one',
        ),
        store.replaceMatches('original', [{ textId: 't1', start: 1, end: 5 }], 'P1', 'Anna', 'one'),
        store.replaceMatches('en', [{ textId: 't1', start: 0, end: 5 }], 'P1', 'Guten', 'all'),
      ];
      expect(counts).toEqual([0, 0, 0, 0, 0, 0]);
      // Already the replacement: counted as replaced, and nothing changes.
      expect(store.replaceMatches('original', matches, 'Anna', 'Anna', 'all')).toBe(2);
      expect(store.doc).toBe(before);
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
      expect(save).not.toHaveBeenCalled();
    });

    it('leaves a turn without its own English alone in the English', async () => {
      const store = useTranscriptStore();
      const before = withTranslation(makeDoc(), { t1: 'Good afternoon, Anna.' });
      await store.setDoc(before);
      const matches = [
        ...matchesIn(before, 'Anna', true),
        { textId: 't2', start: 0, end: 4 }, // shows its Original
      ];
      expect(store.replaceMatches('en', matches, 'P1', 'Anna', 'all')).toBe(1);
      expect(store.doc?.translations.en?.texts).toEqual({ t1: 'Good afternoon, P1.' });
    });

    it('returns how many of the matches it replaced, leaving out a stale one', async () => {
      const store = useTranscriptStore();
      const before = named();
      await store.setDoc(before);
      const [first, second] = matchesIn(before, 'Anna');
      const stale = { ...second!, start: second!.start + 1, end: second!.end + 1 };
      expect(store.replaceMatches('original', [first!, stale], 'P1', 'Anna', 'all')).toBe(1);
      expect(store.doc?.turns[0]?.text).toBe('P1 fragte Anna.');
    });

    it('Replace all with no matches takes out a name only the words have', async () => {
      const store = useTranscriptStore();
      const before = named();
      await store.setDoc(before);

      expect(store.replaceMatches('original', [], 'P1', 'Anna', 'all')).toBe(0);

      const after = store.doc!;
      expect(after.turns[2]?.text).toBe(before.turns[2]?.text);
      expect(after.turns[2]?.words.at(-1)?.text).toBe('P1');
      // t1's words have the name as often as its text: they are left for its matches.
      expect(after.turns[0]).toBe(before.turns[0]);
    });

    it("Replace all doesn't replace a name inside an earlier replacement's words again", async () => {
      const store = useTranscriptStore();
      await store.setDoc(named());
      const [first, second] = matchesIn(store.doc!, 'Anna');
      store.replaceMatches('original', [first!], 'Anna B.', 'Anna', 'one');
      store.replaceMatches(
        'original',
        shiftMatches([second!], first!, 'Anna B.'),
        'Anna B.',
        'Anna',
        'all',
      );

      expect(store.doc?.turns[0]?.text).toBe('Anna B. fragte Anna B..');
      expect(store.doc?.turns[0]?.words.map((w) => w.text)).toEqual([
        'Anna B.',
        'fragte',
        'Anna B..',
      ]);
    });

    it('fixes the case of a name', async () => {
      const store = useTranscriptStore();
      const before = withFirstText(named(), 'anna fragte Anna.');
      await store.setDoc(before);
      store.replaceMatches(
        'original',
        matchesIn(before, 'anna').slice(0, 1),
        'Anna',
        'anna',
        'one',
      );
      expect(store.doc?.turns[0]?.text).toBe('Anna fragte Anna.');
    });

    it('saves once, 500 ms after the last change', async () => {
      useFakeTimeouts();
      const store = useTranscriptStore();
      await store.setDoc(named());
      save.mockClear();

      const [first, second] = matchesIn(store.doc!, 'Anna');
      store.replaceMatches('original', [first!], 'P1', 'Anna', 'one');
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 100);
      store.replaceMatches('original', shiftMatches([second!], first!, 'P1'), 'P1', 'Anna', 'one');
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 1);
      expect(save).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(save).toHaveBeenCalledOnce();
      const saved = save.mock.calls[0]?.[0];
      expect(saved?.turns[0]?.text).toBe('P1 fragte P1.');
      expect(saved?.turns[0]?.words.map((w) => w.text)).toEqual(['P1', 'fragte', 'P1.']);
    });
  });

  describe('showTurn', () => {
    it('asks Output for the turn, in English only when there is a translation', async () => {
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      store.showTurn('t2', true);
      expect(store.view).toBe('original');
      expect(store.revealTurnId).toBe('t2');

      await store.setDoc(withTranslation(makeDoc()));
      expect(store.revealTurnId).toBeNull();
      store.showTurn('t3', true);
      expect(store.view).toBe('en');
      expect(store.revealTurnId).toBe('t3');
      store.showTurn('t3', false);
      expect(store.view).toBe('original');
    });

    it('is forgotten when the transcript goes', async () => {
      const store = useTranscriptStore();
      await store.setDoc(makeDoc());
      store.showTurn('t2', false);
      await store.clear();
      expect(store.revealTurnId).toBeNull();
      store.showTurn('t2', false);
      expect(store.revealTurnId).toBeNull();
    });
  });

  describe('setTranslation', () => {
    const translation = {
      provider: 'claude' as const,
      model: STRONG_CLAUDE.id,
      createdAt: '2026-10-13T12:30:00Z',
      texts: TEST_TRANSLATION_TEXTS,
    };

    it('adds the translation immutably, shows English and saves at once', async () => {
      const store = useTranscriptStore();
      const before = makeDoc();
      await store.setDoc(before);
      save.mockClear();

      await expect(store.setTranslation(before.id, translation)).resolves.toBe(true);

      expect(store.doc).not.toBe(before);
      expect(store.doc?.translations.en).toEqual(translation);
      expect(before.translations.en).toBeUndefined();
      expect(store.view).toBe('en');
      expect(save).toHaveBeenCalledOnce();
      await expect(idb.loadLastTranscript()).resolves.toEqual(store.doc);
    });

    it('keeps a speaker rename made while it ran, and saves it with the translation', async () => {
      useFakeTimeouts();
      const store = useTranscriptStore();
      const doc = makeDoc();
      await store.setDoc(doc);
      store.renameSpeaker('speaker_0', 'Interviewer');
      save.mockClear();

      await store.setTranslation(doc.id, translation);
      expect(store.doc?.speakers[0]?.label).toBe('Interviewer');
      expect(save).toHaveBeenCalledOnce();
      expect(save.mock.calls[0]?.[0].speakers[0]?.label).toBe('Interviewer');
      await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
      expect(save).toHaveBeenCalledOnce(); // the pending rename save was folded in
    });

    it('does nothing when the doc has been replaced', async () => {
      const store = useTranscriptStore();
      await store.setDoc(makeDoc({ id: 'next' }));
      const current = store.doc;
      save.mockClear();
      await expect(store.setTranslation('old', translation)).resolves.toBe(false);
      expect(store.doc).toBe(current);
      expect(store.view).toBe('original');
      expect(save).not.toHaveBeenCalled();
    });

    it('a new doc shows the original again', async () => {
      const store = useTranscriptStore();
      const doc = makeDoc();
      await store.setDoc(doc);
      await store.setTranslation(doc.id, translation);
      await store.setDoc(makeDoc({ id: 'next' }));
      expect(store.view).toBe('original');
    });
  });

  describe('loadAutosave', () => {
    it('loads a valid saved transcript without saving it again', async () => {
      const doc = makeDoc();
      await idb.saveLastTranscript(doc);
      save.mockClear();
      const store = useTranscriptStore();
      await store.loadAutosave();
      expect(store.doc).toEqual(doc);
      expect(store.hasAutosave).toBe(true);
      expect(save).not.toHaveBeenCalled();
    });

    it.each([
      ['nothing saved', undefined],
      ['an invalid doc', { ...makeDoc(), turns: 'nope' }],
      ['a doc from another schema version', { ...makeDoc(), schemaVersion: 2 }],
    ])('leaves the store empty with %s', async (_name, value) => {
      if (value !== undefined) await writeRaw(value);
      const store = useTranscriptStore();
      await store.loadAutosave();
      expect(store.doc).toBeNull();
      expect(store.hasAutosave).toBe(false);
      expect(store.autosaveInfo).toBeNull();
    });

    it("doesn't replace a doc set while it was loading", async () => {
      await idb.saveLastTranscript(makeDoc({ id: 'old' }));
      const store = useTranscriptStore();
      const loading = store.loadAutosave();
      const fresh = makeDoc({ id: 'fresh' });
      await store.setDoc(fresh);
      await loading;
      expect(store.doc).toBe(fresh);
    });
  });
});
