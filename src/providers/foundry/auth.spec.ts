import { expect, it } from 'vitest';
import { speechSignIn } from './auth';

it('sends a key in the speech API’s header and nothing else, and names it as the secret', async () => {
  expect(await speechSignIn({ kind: 'key', key: 'test-key' })).toEqual({
    headers: { 'Ocp-Apim-Subscription-Key': 'test-key' },
    secret: 'test-key',
  });
});
