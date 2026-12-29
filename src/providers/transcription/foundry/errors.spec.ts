import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import length from '../../../../fixtures/foundry/error-400-length.json';
import language from '../../../../fixtures/foundry/error-400-language.json';
import error401 from '../../../../fixtures/foundry/error-401.json';
import error403 from '../../../../fixtures/foundry/error-403.json';
import error404 from '../../../../fixtures/foundry/error-404.json';
import timeout from '../../../../fixtures/foundry/error-408.json';
import error413 from '../../../../fixtures/foundry/error-413.json';
import error415 from '../../../../fixtures/foundry/error-415.json';
import rateLimit from '../../../../fixtures/foundry/error-429.json';
import daily from '../../../../fixtures/foundry/error-429-daily-assumed.json';
import diarization from '../../../../fixtures/foundry/error-503-diarization.json';
import { technicalDetails } from '../../errors';
import { FOUNDRY_MESSAGES, parseFoundryError } from '../../foundry/errors';
import { FOUNDRY_AUDIO_ERROR_KINDS, FoundryAudioError } from './audio';
import {
  audioError,
  FOUNDRY_SPEECH_MESSAGES,
  gaveUpError,
  isDailyLimit,
  isTemporary,
  maybeTooLong,
  speechError,
  wholeFileError,
  type SpeechFailure,
} from './errors';

const KEY = 'test-key-SENTINEL-0123';
/** Not a fixture: only the code is documented. */
const badFormat = {
  error: {
    code: 'InvalidArgument',
    innerError: { code: 'InvalidAudioFormat', message: 'The format is not supported.' },
  },
};
const NOW = new Date('2026-12-15T15:30:00Z');

/** After the whole upload, unless there was no reply: then the resource wasn't reached. */
const failure = (status: number, body: unknown = {}, uploaded = status !== 0): SpeechFailure => ({
  status,
  uploaded,
  requestId: 'req-1',
  ...parseFoundryError(typeof body === 'string' ? body : JSON.stringify(body)),
});
const shown = (status: number, body?: unknown) => speechError(failure(status, body), KEY, NOW);

describe('a refused request', () => {
  it.each([
    [0, '', 'network', /^Couldn't reach your Foundry resource/],
    [401, error401, 'auth', /doesn't accept this key/],
    [403, error403, 'auth', /may accept only some networks/],
    [404, error404, 'validation', /couldn't find this resource. Check the endpoint/],
    [429, rateLimit, 'rate_limit', /Try again in a minute/],
    [408, timeout, 'server', /had a problem/],
    [503, diarization, 'server', /had a problem/],
    [413, error413, 'validation', /Please report this/],
    [415, error415, 'validation', /Please report this/],
    [400, language, 'validation', /recording: No language was identified in the audio\.$/],
    [422, {}, 'validation', /^Microsoft Foundry couldn't process the recording\.$/],
  ])('%s is explained', (status, body, kind, message) => {
    const error = shown(status, body);
    expect(error.kind).toBe(kind);
    expect(error.userMessage).toMatch(message);
    expect(error.opts.status).toBe(status);
    expect(technicalDetails(error)).toContain('request req-1');
  });

  it('without a reply doesn’t blame the endpoint once everything was uploaded', () => {
    const words = (uploaded: boolean) => {
      const { kind, userMessage } = speechError(failure(0, '', uploaded), KEY, NOW);
      return [kind, userMessage];
    };
    expect(words(true)).toEqual(['network', FOUNDRY_SPEECH_MESSAGES.noReply]);
    expect(words(false)).toEqual(['network', FOUNDRY_MESSAGES.network]);
  });

  it('starts a refusal as the caller says, and nothing else', () => {
    const start = "Microsoft Foundry couldn't run it";
    const message = (status: number, body: unknown) =>
      speechError(failure(status, body), KEY, NOW, start).userMessage;
    expect(message(400, language)).toBe(`${start}: No language was identified in the audio.`);
    expect(message(422, {})).toBe(`${start}.`);
    // Verify has no recording to report.
    for (const body of [error413, error415]) {
      const status = body === error413 ? 413 : 415;
      expect(message(status, body)).toMatch(/^Microsoft Foundry couldn't run it[:.]/);
      expect(message(status, body)).not.toContain('recording');
    }
    expect(message(401, error401)).toBe(shown(401, error401).userMessage);
  });

  it('never shows the key, also where a long reason is cut', () => {
    const echo = `${'x'.repeat(290)} ${KEY} was refused`;
    for (const status of [400, 401, 413, 429, 500]) {
      const error = shown(status, { error: { code: KEY, message: echo } });
      const all = `${error.userMessage}\n${technicalDetails(error)}`;
      expect(all).not.toContain('SENTINEL');
      expect(all).not.toContain(KEY.slice(0, 8));
    }
  });
});

describe('the daily audio limit', () => {
  beforeEach(() => vi.stubEnv('TZ', 'Europe/Oslo'));
  afterEach(() => vi.unstubAllEnvs());

  it('says when the hours reset, on this computer’s clock', () => {
    const error = shown(429, daily);
    expect(error.kind).toBe('quota');
    expect(error.userMessage).toMatch(
      /used today's transcription hours\. They reset at \d\d:\d\d\.$/,
    );
    const reset = new Date('2026-12-16T00:00:00Z');
    const local = `${String(reset.getHours()).padStart(2, '0')}:${String(reset.getMinutes()).padStart(2, '0')}`;
    expect(error.userMessage).toContain(local);
  });

  it.each([
    ['You used 100 audio hours per day.', true],
    ['The audio quota of this resource is used up.', true],
    ['Requests exceeded the call rate limit. Retry after 10 seconds.', false],
    ['Too many audio requests.', false],
    ['', false],
  ])('is recognised by its words only: %s', (message, expected) => {
    expect(isDailyLimit({ status: 429, message })).toBe(expected);
    expect(isDailyLimit({ status: 400, message })).toBe(false);
  });
});

describe('what a failure means for the run', () => {
  it.each([
    // status, body, sent again, shorter parts
    [0, '', true, false],
    [408, timeout, true, true],
    [429, rateLimit, true, false],
    [429, daily, false, false],
    [500, '', true, true],
    [503, diarization, true, true],
    [501, '', false, true],
    [400, length, false, true],
    [400, language, false, false],
    [401, error401, false, false],
    [413, error413, false, false],
  ])('%s: sent again %#', (status, body, again, shorter) => {
    expect([isTemporary(failure(status, body)), maybeTooLong(failure(status, body))]).toEqual([
      again,
      shorter,
    ]);
  });

  it('isn’t too long only because no reply came after the upload', () => {
    const lost = failure(0, '', true);
    expect([isTemporary(lost), maybeTooLong(lost)]).toEqual([true, false]);
  });

  it('names the shortest part that failed in Technical details', () => {
    const error = gaveUpError(failure(503, diarization), 'part 3 of 9, 10 min', KEY);
    expect(error.userMessage).toBe(FOUNDRY_SPEECH_MESSAGES.gaveUp);
    expect(technicalDetails(error)).toMatch(
      /^server · HTTP 503\ndiarization_unavailable: part 3 of 9, 10 min: MAI service/,
    );
    expect(gaveUpError(failure(500), 'part 1 of 1, 5 min', KEY).opts.detail).toBe(
      'part 1 of 1, 5 min (request req-1)',
    );
  });
});

describe('an Ogg Opus file in the desktop app', () => {
  const oggOpusError = (failure: SpeechFailure) =>
    wholeFileError(failure, KEY, NOW, { onePiece: FOUNDRY_SPEECH_MESSAGES.oggOpus });

  it.each([
    [400, length, 'validation'],
    [413, error413, 'validation'],
    [408, timeout, 'server'],
    [503, diarization, 'server'],
  ])('needs another format after a %s', (status, body, kind) => {
    const error = oggOpusError(failure(status, body));
    expect([error.kind, error.userMessage]).toEqual([kind, FOUNDRY_SPEECH_MESSAGES.oggOpus]);
  });

  it('can be split when no reply came after the upload', () => {
    expect(oggOpusError(failure(0, '', true)).userMessage).toBe(
      FOUNDRY_SPEECH_MESSAGES.noReplyToWholeFile,
    );
  });

  it('has the usual message for anything else', () => {
    expect(oggOpusError(failure(401, error401)).kind).toBe('auth');
    expect(oggOpusError(failure(415, error415)).userMessage).toBe(
      FOUNDRY_SPEECH_MESSAGES.refusedFile,
    );
    expect(oggOpusError(failure(400, badFormat)).userMessage).toBe(
      "Microsoft Foundry couldn't process the recording: The format is not supported.",
    );
  });
});

describe('a recording that the HTML file sent as it is', () => {
  const { onePiece, unreadable } = FOUNDRY_SPEECH_MESSAGES;
  const error = (status: number, body?: unknown) =>
    wholeFileError(failure(status, body), KEY, NOW, { onePiece, unreadable });

  it.each([
    [400, length, 'validation', onePiece],
    [413, error413, 'validation', onePiece],
    [408, timeout, 'server', onePiece],
    [500, '', 'server', onePiece],
    [501, '', 'server', onePiece],
    [503, diarization, 'server', onePiece],
    [415, error415, 'validation', unreadable],
    [400, badFormat, 'validation', unreadable],
  ])('%s says what to do with it', (status, body, kind, message) => {
    const { kind: found, userMessage, opts } = error(status, body);
    expect([found, userMessage, opts.status]).toEqual([kind, message, status]);
  });

  it('can be split when no reply came after the upload', () => {
    const found = wholeFileError(failure(0, '', true), KEY, NOW, { onePiece, unreadable });
    expect([found.kind, found.userMessage]).toEqual([
      'network',
      FOUNDRY_SPEECH_MESSAGES.noReplyToWholeFile,
    ]);
  });

  it.each([
    [0, ''],
    [400, language],
    [401, error401],
    [403, error403],
    [404, error404],
    [422, {}],
    [429, rateLimit],
    [429, daily],
  ])('%s has the usual message', (status, body) => {
    expect(error(status, body)).toEqual(shown(status, body));
  });

  it('never shows the key', () => {
    for (const status of [400, 408, 413, 415, 503]) {
      const found = error(status, { error: { code: KEY, message: `bad ${KEY}` } });
      expect(`${found.userMessage}\n${technicalDetails(found)}`).not.toContain('SENTINEL');
    }
  });
});

describe('a failure on this computer', () => {
  it.each(FOUNDRY_AUDIO_ERROR_KINDS)('%s has a message, with its detail kept apart', (kind) => {
    const error = audioError(new FoundryAudioError(kind, 'the detail'));
    expect(error.userMessage).not.toContain('the detail');
    expect(error.opts.detail).toBe(`${kind}: the detail`);
    expect(error.kind === 'aborted').toBe(kind === 'cancelled');
  });
});
