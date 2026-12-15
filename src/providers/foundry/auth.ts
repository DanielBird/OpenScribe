/**
 * How DeScribe signs in to Foundry. A key now; a later phase can add a token from the Azure CLI (Phase 42, decision 12),
 * and the `switch` below then fails to compile until it is handled.
 */
export type FoundryAuth = { kind: 'key'; key: string };

/** The speech request's auth header. */
export function authHeaders(auth: FoundryAuth): Record<string, string> {
  switch (auth.kind) {
    case 'key':
      return { 'Ocp-Apim-Subscription-Key': auth.key };
  }
}
