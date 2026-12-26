import { describe, expect, it } from 'vitest';
import { makeDoc, withSourceHashes, withTranslation } from '../testing/transcriptDoc';
import { staleTurnIds, turnSourceHashes } from './translation';
import { withTurns, withTurnText } from './turnText';

describe('withTurns', () => {
  const changed = (doc = makeDoc()) =>
    doc.turns.map((t) => (t.id === 't2' ? { ...t, text: 'Changed.' } : t));

  it('records what a translation from before D39 was made from: the text before the change', () => {
    const doc = withTranslation(makeDoc());
    const next = withTurns(doc, changed(doc));
    expect(next.translations.en?.sourceHashes).toEqual(turnSourceHashes(doc.turns));
    expect(staleTurnIds(next)).toEqual(['t2']);
    expect(doc.translations.en?.sourceHashes).toBeUndefined();
  });

  it('keeps the hashes a translation has', () => {
    const doc = withSourceHashes(withTranslation(makeDoc()));
    const next = withTurns(doc, changed(doc));
    expect(next.translations).toBe(doc.translations);
    expect(staleTurnIds(next)).toEqual(['t2']);
  });

  it('leaves a transcript without a translation without one', () => {
    expect(withTurns(makeDoc(), changed()).translations.en).toBeUndefined();
  });
});

describe('withTurnText', () => {
  it('replaces only that turn, with the text cleaned, keeping its words', () => {
    const doc = makeDoc();
    const next = withTurnText(doc, 't2', '  Vielen\nDank. ')!;
    expect(next.turns[1]).toEqual({ ...doc.turns[1], text: 'Vielen Dank.' });
    for (const i of [0, 2, 3, 4]) expect(next.turns[i]).toBe(doc.turns[i]);
  });

  it("makes the turn's English out of date, also for a translation from before D39", () => {
    const next = withTurnText(withTranslation(makeDoc()), 't2', 'Changed.')!;
    expect(staleTurnIds(next)).toEqual(['t2']);
  });

  it('is null for an unknown turn, and for empty or unchanged text', () => {
    const doc = makeDoc();
    expect(withTurnText(doc, 't99', 'Text')).toBeNull();
    expect(withTurnText(doc, 't2', ' \n ')).toBeNull();
    expect(withTurnText(doc, 't2', ` ${doc.turns[1]!.text} `)).toBeNull();
  });
});
