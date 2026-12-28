import { describe, expect, it } from 'vitest';
import type { EngineSetup } from '../providers/index';
import {
  cleanUpOf,
  onProcessor,
  setupAgain,
  setupFor,
  transcriptionMissingError,
  type EngineSettings,
} from './transcriptionRequest';

const CARD = { name: 'AMD Radeon 740M Graphics', nth: 1 };
const FOUNDRY = { resource: 'contoso', auth: { kind: 'key', key: 'test-key-foundry' } } as const;

/** Set up for every engine, so a setup that takes from another's shows. */
const settings = (overrides: Partial<EngineSettings> = {}): EngineSettings => ({
  elevenLabsKey: 'test-key',
  foundry: FOUNDRY,
  localDevice: CARD,
  localTextCleanUp: true,
  ...overrides,
});

describe('what each engine takes from Settings', () => {
  it('ElevenLabs takes its key, and nothing else', () => {
    expect(setupFor('elevenlabs', settings())).toEqual({
      setup: { id: 'elevenlabs', setup: { apiKey: 'test-key' } },
      missing: null,
    });
    for (const elevenLabsKey of ['', '  ']) {
      expect(setupFor('elevenlabs', settings({ elevenLabsKey }))).toEqual({
        setup: null,
        missing: 'key',
      });
    }
  });

  it('Foundry takes its connection, and no ElevenLabs key', () => {
    expect(setupFor('foundry', settings({ elevenLabsKey: '' }))).toEqual({
      setup: { id: 'foundry', setup: FOUNDRY },
      missing: null,
    });
    expect(setupFor('foundry', settings({ foundry: null }))).toEqual({
      setup: null,
      missing: 'setup',
    });
  });

  it('this computer takes its card and the clean-up, and needs neither of the others', () => {
    const bare = settings({ elevenLabsKey: '', foundry: null });
    expect(setupFor('local', bare)).toEqual({
      setup: { id: 'local', setup: { device: CARD, cleanUp: true } },
      missing: null,
    });
    expect(
      setupFor('local', { ...bare, localDevice: 'cpu', localTextCleanUp: false }).setup,
    ).toEqual({ id: 'local', setup: { device: null, cleanUp: false } });
  });
});

describe('running again', () => {
  it('signs in as Settings is now, or says what is missing now', () => {
    const elevenLabs: EngineSetup = { id: 'elevenlabs', setup: { apiKey: 'old' } };
    expect(setupAgain(elevenLabs, settings()).setup?.setup).toEqual({ apiKey: 'test-key' });
    expect(setupAgain(elevenLabs, settings({ elevenLabsKey: '' })).missing).toBe('key');
    const foundry: EngineSetup = { id: 'foundry', setup: { ...FOUNDRY, resource: 'old' } };
    expect(setupAgain(foundry, settings()).setup?.setup).toEqual(FOUNDRY);
    expect(setupAgain(foundry, settings({ foundry: null })).missing).toBe('setup');
  });

  it('keeps the card and clean-up of a run on this computer', () => {
    const local: EngineSetup = { id: 'local', setup: { device: null, cleanUp: false } };
    expect(setupAgain(local, settings())).toEqual({ setup: local, missing: null });
  });

  it('moves only a run on this computer to the processor', () => {
    const local: EngineSetup = { id: 'local', setup: { device: CARD, cleanUp: false } };
    expect(onProcessor(local)).toEqual({ id: 'local', setup: { device: null, cleanUp: false } });
    expect(onProcessor({ id: 'elevenlabs', setup: { apiKey: 'test-key' } })).toBeNull();
    expect(onProcessor({ id: 'foundry', setup: FOUNDRY })).toBeNull();
  });
});

describe('cleanUpOf', () => {
  it('is the choice of a run on this computer, and null for the other engines', () => {
    for (const cleanUp of [true, false]) {
      expect(cleanUpOf({ id: 'local', setup: { device: CARD, cleanUp } })).toBe(cleanUp);
    }
    expect(cleanUpOf({ id: 'elevenlabs', setup: { apiKey: 'test-key' } })).toBeNull();
    expect(cleanUpOf({ id: 'foundry', setup: FOUNDRY })).toBeNull();
  });
});

describe('transcriptionMissingError', () => {
  it('names the key, or offers Settings and then Try again for Foundry', () => {
    const key = transcriptionMissingError('key');
    expect([key.kind, key.userMessage, key.opts]).toEqual([
      'validation',
      'Add your ElevenLabs API key in Settings.',
      {},
    ]);
    const setup = transcriptionMissingError('setup');
    expect([setup.kind, setup.userMessage, setup.opts]).toEqual([
      'validation',
      'Set up Microsoft Foundry in Settings.',
      { fixIn: 'settings', retryOnceFixed: true },
    ]);
  });
});
