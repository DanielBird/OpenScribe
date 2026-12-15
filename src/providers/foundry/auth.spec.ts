import { expect, it } from 'vitest';
import { claudeSignIn, speechSignIn } from './auth';

it('sends a key in the speech API’s header and nothing else, and names it as the secret', async () => {
  expect(await speechSignIn({ kind: 'key', key: 'test-key' })).toEqual({
    headers: { 'Ocp-Apim-Subscription-Key': 'test-key' },
    secret: 'test-key',
  });
});

it('gives Claude’s client the key, trimmed, and says when there is none', () => {
  const signIn = claudeSignIn({ kind: 'key', key: ' test-key ' });
  expect(signIn).toMatchObject({ credentials: { apiKey: 'test-key' }, empty: false });
  expect(signIn.secret()).toBe('test-key');
  expect(claudeSignIn({ kind: 'key', key: ' ' }).empty).toBe(true);
});
