/**
 * How DeScribe signs in to Foundry. A key now; a later phase can add a token from the Azure CLI (Phase 42, decision 12),
 * and the `switch` in each function below then fails to compile until it is handled.
 */
export type FoundryAuth = { kind: 'key'; key: string };

/** What one speech request needs from a `FoundryAuth`. */
export interface SpeechSignIn {
  headers: Record<string, string>;
  /** What to remove from anything shown about the request: `foundryError`'s `secret`. */
  secret: string;
}

/**
 * Signs a speech request in. Request code uses only this, never `auth` itself. It is a promise because a token has to be
 * fetched, so adding one changes no request code.
 */
export async function speechSignIn(auth: FoundryAuth): Promise<SpeechSignIn> {
  switch (auth.kind) {
    case 'key':
      return { headers: { 'Ocp-Apim-Subscription-Key': auth.key }, secret: auth.key };
  }
}

/** What Claude's client needs from a `FoundryAuth`. One for a client and its errors, so they agree on the secret. */
export interface ClaudeSignIn {
  /** The SDK client's own options: the key, or later `azureADTokenProvider`, which it calls for every request. */
  credentials: { apiKey: string };
  /** There is nothing to sign in with, so no request is worth making. */
  empty: boolean;
  /** What to remove from an error now. A function, because a token changes between requests. */
  secret(): string;
}

/** Signs Claude's client in. Like `speechSignIn`, the only place that reads `auth` for its half. */
export function claudeSignIn(auth: FoundryAuth): ClaudeSignIn {
  switch (auth.kind) {
    case 'key': {
      const apiKey = auth.key.trim();
      return { credentials: { apiKey }, empty: apiKey === '', secret: () => apiKey };
    }
  }
}
