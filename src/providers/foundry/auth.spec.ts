import { expect, it } from 'vitest';
import { authHeaders } from './auth';

it('sends a key in the speech API’s header, and nothing else', () => {
  expect(authHeaders({ kind: 'key', key: 'test-key' })).toEqual({
    'Ocp-Apim-Subscription-Key': 'test-key',
  });
});
