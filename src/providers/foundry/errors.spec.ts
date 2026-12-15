import { describe, expect, it } from 'vitest';
import { technicalDetails } from '../errors';
import { FOUNDRY_MESSAGES, foundryError, parseFoundryError } from './errors';

const KEY = 'test-key-foundry';
const NOT_FOUND = 'Microsoft Foundry has no deployment named x. Check it in Settings.';
const errorOf = (failure: Parameters<typeof foundryError>[0]) =>
  foundryError(failure, { notFound: NOT_FOUND, secret: KEY });

describe('parseFoundryError', () => {
  it('reads Azure’s JSON', () => {
    expect(parseFoundryError('{"error":{"code":"401","message":"Access denied."}}')).toEqual({
      code: '401',
      message: 'Access denied.',
    });
  });

  it('reads JSON without an `error` around it, and a code that is a number', () => {
    expect(parseFoundryError('{"code":401,"message":"Access denied."}')).toEqual({
      code: '401',
      message: 'Access denied.',
    });
  });

  it('prefers the nested error, which is more specific', () => {
    const body = {
      error: {
        code: 'InvalidArgument',
        message: 'Invalid argument.',
        innerError: { code: 'AudioLengthLimitExceeded', message: 'The audio is too long.' },
      },
    };
    expect(parseFoundryError(JSON.stringify(body))).toEqual({
      code: 'AudioLengthLimitExceeded',
      message: 'The audio is too long.',
    });
  });

  const PROSE =
    'MAI service returned an error: ServiceUnavailable - ' +
    '{"error":{"code":"diarization_unavailable","message":"Diarization is unavailable."}}';
  const FROM_MAI = { code: 'diarization_unavailable', message: 'Diarization is unavailable.' };

  it('reads MAI’s prose around JSON, as the body or as the message', () => {
    expect(parseFoundryError(PROSE)).toEqual(FROM_MAI);
    const wrapped = JSON.stringify({ error: { code: 'ServiceUnavailable', message: PROSE } });
    expect(parseFoundryError(wrapped)).toEqual(FROM_MAI);
  });

  it('keeps a message that has braces but no JSON', () => {
    expect(parseFoundryError('{"error":{"message":"Unknown field {x}."}}')).toEqual({
      message: 'Unknown field {x}.',
    });
  });

  it.each(['', 'Bad gateway', '<html>{}</html>', '[1]', '{"error":', '{"error":null}', '{}'])(
    'gives nothing for %j',
    (body) => {
      expect(parseFoundryError(body)).toEqual({});
    },
  );
});

describe('foundryError', () => {
  it.each([
    [0, 'network', FOUNDRY_MESSAGES.network, true, undefined],
    [401, 'auth', FOUNDRY_MESSAGES.auth, false, 'settings'],
    [403, 'auth', FOUNDRY_MESSAGES.forbidden, false, undefined],
    [404, 'validation', NOT_FOUND, false, 'settings'],
    [408, 'server', FOUNDRY_MESSAGES.server, true, undefined],
    [429, 'rate_limit', FOUNDRY_MESSAGES.rateLimit, true, undefined],
    [500, 'server', FOUNDRY_MESSAGES.server, true, undefined],
    [503, 'server', FOUNDRY_MESSAGES.server, true, undefined],
    [418, 'unknown', FOUNDRY_MESSAGES.unexpected, false, undefined],
  ] as const)('maps %s to %s', (status, kind, message, retryable, fixIn) => {
    const err = errorOf({ status });
    expect(err.kind).toBe(kind);
    expect(err.userMessage).toBe(message);
    expect(err.retryable).toBe(retryable);
    expect(err.opts.status).toBe(status);
    expect(err.opts.fixIn).toBe(fixIn);
    expect(err.opts.detail).toBeUndefined();
  });

  it('puts the code, the message and the request id in Technical details', () => {
    const err = errorOf({ status: 500, code: 'Internal', message: 'Oops.', requestId: 'r-1' });
    expect(technicalDetails(err)).toBe('server · HTTP 500\nInternal: Oops. (request r-1)');
    expect(errorOf({ status: 500, requestId: 'r-1' }).opts.detail).toBe('request r-1');
  });

  it('shortens a long message and keeps the request id', () => {
    const detail = errorOf({ status: 500, message: 'x'.repeat(1000), requestId: 'r-1' }).opts
      .detail;
    expect(detail).toMatch(/^x{299}… \(request r-1\)$/);
  });

  it('never shows the key, also where the message is cut', () => {
    for (const before of ['', 'x'.repeat(290)]) {
      const err = foundryError(
        { status: 401, code: KEY, message: `${before}${KEY} is wrong`, requestId: KEY },
        { notFound: KEY, secret: KEY },
      );
      const shown = `${err.userMessage} ${err.opts.detail}`;
      expect(shown).not.toContain(KEY.slice(0, 8));
      expect(shown).toContain('[redacted]');
    }
    expect(foundryError({ status: 404 }, { notFound: `No ${KEY}.`, secret: KEY }).userMessage).toBe(
      'No [redacted].',
    );
  });
});
