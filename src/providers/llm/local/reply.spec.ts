import { describe, expect, it } from 'vitest';
import chatToolCall from '../../../../fixtures/local-llm/fake-chat-tool-call.json';
import malformedCall from '../../../../fixtures/local-llm/fake-malformed-call.json';
import markerAsText from '../../../../fixtures/local-llm/fake-marker-as-text.json';
import { ReplyReader, type ReplyToken } from './reply';

/** The fake worker's scripts (Task 4): each reply's tokens, `special` false when left out. */
const tokensOf = (
  script: { replies: { tokens: { text: string; special?: boolean }[] }[] },
  n: number,
) => (script.replies[n]?.tokens ?? []).map((t) => ({ text: t.text, special: t.special ?? false }));

function read(tokens: readonly ReplyToken[], startsInThought = false) {
  const streamed: string[] = [];
  const reader = new ReplyReader((delta) => streamed.push(delta), startsInThought);
  for (const t of tokens) reader.push(t);
  return { ...reader.finish(), streamed: streamed.join('') };
}

const sp = (text: string): ReplyToken => ({ text, special: true });
const tx = (text: string): ReplyToken => ({ text, special: false });

describe('ReplyReader', () => {
  it('reads a thought and a call from the fake worker’s script, streaming nothing', () => {
    const reply = read(tokensOf(chatToolCall, 0));
    expect(reply.calls).toEqual([{ name: 'search', input: { query: 'budget' } }]);
    expect(reply.thought).toBe('I should search.');
    expect(reply.streamed).toBe('');
    expect(reply.malformed).toBeNull();
  });

  it('streams the answer and keeps the thought apart', () => {
    const reply = read(tokensOf(chatToolCall, 1));
    expect(reply.streamed).toBe('The budget was discussed in session 3.');
    expect(reply.text).toBe(reply.streamed);
    expect(reply.thought).toBe('Found it.');
    expect(reply.calls).toEqual([]);
  });

  it('keeps marker text that came as ordinary tokens as text: no call', () => {
    const reply = read(tokensOf(markerAsText, 0));
    expect(reply.calls).toEqual([]);
    expect(reply.malformed).toBeNull();
    expect(reply.streamed).toBe('She typed <|tool_call>call:search{} into the chat.');
  });

  it('says why a call couldn’t be read', () => {
    expect(read(tokensOf(malformedCall, 0)).malformed).toMatch(/couldn't be read/);
    expect(read(tokensOf(malformedCall, 1)).calls).toEqual([
      { name: 'search', input: { query: 'x' } },
    ]);
  });

  it('reads every kind of argument, and parallel calls', () => {
    const reply = read([
      sp('<|tool_call>'),
      tx('call:read_transcript{after:0,original:true,page:-2.5e1,none:null,sessions:['),
      sp('<|"|>'),
      tx('s1'),
      sp('<|"|>'),
      tx(','),
      sp('<|"|>'),
      tx('s, "2"'),
      sp('<|"|>'),
      tx('],nested:{a:[]},session:'),
      sp('<|"|>'),
      tx('<|"|> and {braces}'),
      sp('<|"|>'),
      tx('}'),
      sp('<tool_call|>'),
      sp('<|tool_call>'),
      tx('call:list_themes{}'),
      sp('<tool_call|>'),
    ]);
    expect(reply.malformed).toBeNull();
    expect(reply.calls).toEqual([
      {
        name: 'read_transcript',
        input: {
          after: 0,
          original: true,
          page: -25,
          none: null,
          sessions: ['s1', 's, "2"'],
          nested: { a: [] },
          session: '<|"|> and {braces}',
        },
      },
      { name: 'list_themes', input: {} },
    ]);
  });

  it.each([
    [
      'another special token inside',
      [tx('call:x{a:'), sp('<|"|>'), sp('<turn|>'), sp('<|"|>'), tx('}')],
    ],
    ['an unfinished string', [tx('call:x{a:'), sp('<|"|>'), tx('b}')]],
    ['a repeated argument', [tx('call:x{a:1,a:2}')]],
    ['text after the arguments', [tx('call:x{} more')]],
    ['no name', [tx('call:{}')]],
    ['no call: prefix', [tx('x{}')]],
    ['a bare word', [tx('call:x{a:yes}')]],
  ])('marks %s malformed', (_name, body) => {
    const reply = read([sp('<|tool_call>'), ...body, sp('<tool_call|>')]);
    expect(reply.malformed).not.toBeNull();
    expect(reply.calls).toEqual([]);
  });

  it('starts inside a thought when the prompt opened it', () => {
    const reply = read([tx('Still thinking.'), sp('<channel|>'), tx('Answer.')], true);
    expect(reply.thought).toBe('Still thinking.');
    expect(reply.streamed).toBe('Answer.');
  });

  it('drops stray special tokens instead of streaming them', () => {
    const reply = read([tx('A'), sp('<turn|>'), sp('<|turn>'), sp('<channel|>'), tx('B')]);
    expect(reply.streamed).toBe('AB');
  });

  it('notices a reply that ended inside a call', () => {
    const reply = read([sp('<|tool_call>'), tx('call:x{a:')]);
    expect(reply.unfinishedCall).toBe(true);
    expect(reply.calls).toEqual([]);
  });

  it('ends a thought at a call', () => {
    const reply = read([
      sp('<|channel>'),
      tx('thought\nGo.'),
      sp('<|tool_call>'),
      tx('call:x{}'),
      sp('<tool_call|>'),
    ]);
    expect(reply.thought).toBe('Go.');
    expect(reply.calls).toEqual([{ name: 'x', input: {} }]);
  });
});
