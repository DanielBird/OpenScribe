import { describe, expect, it, vi } from 'vitest';
import language from '../../../../fixtures/foundry/error-400-language.json';
import error401 from '../../../../fixtures/foundry/error-401.json';
import error403 from '../../../../fixtures/foundry/error-403.json';
import error404 from '../../../../fixtures/foundry/error-404.json';
import rateLimit from '../../../../fixtures/foundry/error-429.json';
import daily from '../../../../fixtures/foundry/error-429-daily-assumed.json';
import diarization from '../../../../fixtures/foundry/error-503-diarization.json';
import noPhrases from '../../../../fixtures/foundry/no-phrases.json';
import spoken from '../../../../fixtures/foundry/two-speakers-de.json';
import { FOUNDRY_MESSAGES } from '../../foundry/errors';
import type { FoundryConnection } from '../../foundry/types';
import { FOUNDRY_SPEECH_MESSAGES, speechAborted } from './errors';
import type { SpeechPost } from './transport';
import { speechWorks, verifyFoundrySpeech } from './verify';

const KEY = 'test-key-SENTINEL';
const CONNECTION: FoundryConnection = { resource: 'contoso', auth: { kind: 'key', key: KEY } };

/** Verify against one reply, or a request that fails with `reply`. */
function verify(reply: { status: number; body?: unknown } | Error, signal?: AbortSignal) {
  const post = vi.fn<SpeechPost>(async () => {
    if (reply instanceof Error) throw reply;
    const { status, body = '' } = reply;
    const bodyText = typeof body === 'string' ? body : JSON.stringify(body);
    return { status, bodyText, requestId: 'r' };
  });
  const result = verifyFoundrySpeech(CONNECTION, signal ?? new AbortController().signal, {
    post,
    now: () => new Date('2026-12-15T15:30:00Z'),
  });
  return { post, result };
}

describe('verifyFoundrySpeech', () => {
  it('sends a real run’s request, in English, to the resource with its key', async () => {
    const { post, result } = verify({ status: 200, body: noPhrases });
    await result;
    const [url, form, headers] = post.mock.calls[0]!;
    expect(url).toBe(
      'https://contoso.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15',
    );
    expect(headers).toEqual({ 'Ocp-Apim-Subscription-Key': KEY });
    expect(JSON.parse(form.get('definition') as string)).toEqual({
      locales: ['en'],
      diarization: { enabled: true },
      profanityFilterMode: 'None',
      enhancedMode: {
        enabled: true,
        model: 'MAI-Transcribe-2.5',
        modelOptions: { timestamps: 'word', transcribeStyle: 'verbatim' },
      },
    });
  });

  it('sends one second of silence as a 16 kHz mono WAV', async () => {
    const { post, result } = verify({ status: 200 });
    await result;
    const audio = post.mock.calls[0]![1].get('audio') as File;
    expect([audio.name, audio.type]).toEqual(['audio.wav', 'audio/wav']);
    const bytes = await audio.arrayBuffer();
    expect(bytes.byteLength).toBe(44 + 32_000);
    const view = new DataView(bytes);
    const [channels, bits] = [view.getUint16(22, true), view.getUint16(34, true)];
    expect([channels, bits, view.getUint32(24, true)]).toEqual([1, 16, 16_000]);
    expect(view.getUint32(40, true)).toBe(32_000);
    expect(new Uint8Array(bytes, 44).every((b) => b === 0)).toBe(true);
  });

  it.each([
    ['without phrases', noPhrases],
    ['with words', spoken],
    ['that is empty', ''],
    ['that isn’t JSON', 'OK'],
  ])('passes on a reply %s', async (_, body) => {
    expect(await verify({ status: 200, body }).result).toEqual({
      ok: true,
      message: speechWorks(),
    });
  });

  it.each([
    [0, '', FOUNDRY_MESSAGES.network],
    [400, language, /^Microsoft Foundry couldn't run MAI-Transcribe-2\.5: No language was .*\.$/],
    [400, '', "Microsoft Foundry couldn't run MAI-Transcribe-2.5."],
    [401, error401, FOUNDRY_MESSAGES.auth],
    [403, error403, FOUNDRY_MESSAGES.forbidden],
    [404, error404, FOUNDRY_SPEECH_MESSAGES.notFound],
    [429, rateLimit, FOUNDRY_MESSAGES.rateLimit],
    [
      429,
      daily,
      /^This resource has used today's transcription hours\. They reset at \d\d:\d\d\.$/,
    ],
    [503, diarization, FOUNDRY_MESSAGES.server],
  ])('explains a %i, and asks only once', async (status, body, message) => {
    const { post, result } = verify({ status, body });
    expect(await result).toEqual({
      ok: false,
      message: typeof message === 'string' ? message : expect.stringMatching(message),
    });
    expect(post).toHaveBeenCalledOnce();
  });

  it('doesn’t blame the endpoint when no reply comes after the upload', async () => {
    const post: SpeechPost = async (_url, _form, _headers, opts) => {
      opts.onUploadDone?.();
      return { status: 0, bodyText: '', requestId: null };
    };
    const { signal } = new AbortController();
    expect(await verifyFoundrySpeech(CONNECTION, signal, { post })).toEqual({
      ok: false,
      message: FOUNDRY_SPEECH_MESSAGES.noReply,
    });
  });

  it('never shows the key', async () => {
    const refused = { error: { code: KEY, message: `${KEY} is wrong.` } };
    const header = new TypeError(`'${KEY}' is not a valid HTTP header field value`);
    for (const reply of [{ status: 400, body: refused }, { status: 401, body: refused }, header]) {
      const { ok, message } = await verify(reply).result;
      expect(ok).toBe(false);
      expect(message).not.toContain(KEY);
    }
    expect((await verify(header).result).message).toBe(FOUNDRY_MESSAGES.unexpected);
  });

  it('rejects only when it is cancelled', async () => {
    await expect(verify(speechAborted()).result).rejects.toMatchObject({ kind: 'aborted' });
    const late = verify({ status: 200 }, AbortSignal.abort());
    await expect(late.result).rejects.toMatchObject({ kind: 'aborted' });
  });
});
