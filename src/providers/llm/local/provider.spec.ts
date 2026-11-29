import { describe, expect, it } from 'vitest';
import { z } from '../../../lib/zod';
import {
  fakeLlmBridge,
  textTokens,
  tok,
  type ScriptedReply,
} from '../../../testing/localLlmBridge';
import { ProviderError } from '../../errors';
import { LOCAL_MODEL } from '../models';
import { LocalLlmError } from './bridge';
import { createLocalLlmProvider, type LocalLlmActivity } from './provider';

const Schema = z.object({ translations: z.array(z.object({ id: z.string(), text: z.string() })) });
const REPLY = { translations: [{ id: 't1', text: 'Good day.' }] };

function setup(replies: ScriptedReply[], device = null as { name: string; nth: number } | null) {
  const bridge = fakeLlmBridge(replies);
  const activity: LocalLlmActivity[] = [];
  const provider = createLocalLlmProvider({
    bridge,
    model: LOCAL_MODEL.id,
    device,
    onActivity: (a) => activity.push(a),
  });
  return { bridge, provider, activity };
}

const ask = (
  provider: ReturnType<typeof setup>['provider'],
  signal?: AbortSignal,
  maxOutputTokens?: number,
) =>
  provider.generateStructured({
    system: 'Translate.',
    input: '{"turns":[]}',
    schema: Schema,
    schemaName: 'translation_batch',
    signal,
    maxOutputTokens,
  });

async function failure(promise: Promise<unknown>): Promise<ProviderError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(err instanceof ProviderError))
    throw new Error(`expected a ProviderError, got ${String(err)}`);
  return err;
}

describe('createLocalLlmProvider', () => {
  it('streams a reply into JSON and checks it', async () => {
    const { bridge, provider, activity } = setup([
      {
        events: [{ event: 'loading' }, { event: 'prompt', done: 5, total: 10 }],
        tokens: textTokens(JSON.stringify(REPLY)),
      },
    ]);
    expect(provider.id).toBe('local');
    expect(provider.model).toBe('gemma-4-26b-a4b');
    await expect(ask(provider)).resolves.toEqual(REPLY);
    expect(activity).toEqual([
      { state: 'loading' },
      { state: 'reading', done: 5, total: 10 },
      { state: 'writing' },
    ]);

    const [{ request, device }] = bridge.requests as [(typeof bridge.requests)[number]];
    expect(device).toBeNull();
    expect(request.grammar).toMatch(/^root ::= /m);
    expect(request.lazyGrammar).toBeUndefined();
    // The prompt: the template's markers special, the system prompt and the input as text.
    const text = request.segments.map((s) => s.text).join('');
    expect(text).toBe(
      '<bos><|turn>system\nTranslate.<turn|>\n<|turn>user\n{"turns":[]}<turn|>\n<|turn>model\n<|channel>thought\n<channel|>',
    );
    expect(request.segments.find((s) => s.text.includes('Translate.'))?.special).toBeFalsy();
  });

  it('caps the reply at the file’s structured cap, and keeps a smaller ask', async () => {
    const { bridge, provider } = setup([
      { tokens: textTokens(JSON.stringify(REPLY)) },
      { tokens: textTokens(JSON.stringify(REPLY)) },
    ]);
    await ask(provider, undefined, 32_000);
    await ask(provider, undefined, 2_000);
    expect(bridge.requests.map((r) => r.request.maxTokens)).toEqual([16_384, 2_000]);
  });

  it('runs on the card it was given', async () => {
    const card = { name: 'Intel UHD 770', nth: 0 };
    const { bridge, provider } = setup([{ tokens: textTokens(JSON.stringify(REPLY)) }], card);
    await ask(provider);
    expect(bridge.requests[0]?.device).toEqual(card);
  });

  it.each([
    ['a reply that is not JSON', { tokens: textTokens('{"translations":') }, /not JSON/],
    [
      'a reply the schema refuses',
      { tokens: textTokens('{"translations":[{"id":1}]}') },
      /translations/,
    ],
    [
      'a reply cut off at the cap',
      { tokens: textTokens('{"tr'), stop: 'length' as const },
      /reply cap/,
    ],
    [
      'a special token in the reply',
      { tokens: [tok('<turn|>', true), ...textTokens('{}')] },
      /special token/,
    ],
  ])('says bad_output for %s', async (_name, reply, detail) => {
    const { provider } = setup([reply]);
    const err = await failure(ask(provider));
    expect(err.kind).toBe('bad_output');
    expect(err.userMessage).toBe("Gemma sent a reply that DeScribe couldn't read. Try again.");
    expect(err.opts.detail).toMatch(detail);
  });

  it('is aborted before the request when the signal already is', async () => {
    const { bridge, provider } = setup([]);
    const ctrl = new AbortController();
    ctrl.abort();
    const err = await failure(ask(provider, ctrl.signal));
    expect(err.kind).toBe('aborted');
    expect(bridge.requests).toEqual([]);
  });

  it('is aborted when cancelled during the request', async () => {
    const { bridge, provider } = setup([{ tokens: textTokens('{"tr') }]);
    const ctrl = new AbortController();
    bridge.midway = () => ctrl.abort();
    const err = await failure(ask(provider, ctrl.signal));
    expect(err.kind).toBe('aborted');
    expect(err.userMessage).toBe('Cancelled.');
  });

  it('words too-long for a translation or summary, and names the reason', async () => {
    const { provider } = setup([{ error: new LocalLlmError('too-long', '70000 tokens of 65536') }]);
    const err = await failure(ask(provider));
    expect(err.kind).toBe('validation');
    expect(err.opts.local).toBe('too-long');
    expect(err.userMessage).toBe(
      'This is too long for Gemma on this computer. Choose Claude or Gemini for it.',
    );
    expect(err.opts.detail).toBe('too-long: 70000 tokens of 65536');
  });

  it('names the card it ran on when the card fails', async () => {
    const { provider } = setup([
      { tokens: textTokens(JSON.stringify(REPLY)) },
      { error: new LocalLlmError('gpu', 'decoding failed (status -3)') },
    ]);
    await ask(provider);
    const err = await failure(ask(provider));
    expect(err.userMessage).toBe(
      'The graphics card (NVIDIA GeForce RTX 2070 SUPER) stopped while Gemma was working.',
    );
    expect(err.retryable).toBe(false);
  });
});
