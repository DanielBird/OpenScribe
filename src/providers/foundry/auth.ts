/**
 * How DeScribe signs in to Foundry. A key now; a later phase can add a token from the Azure CLI (Phase 42, decision 12),
 * and the `switch` below then fails to compile until it is handled.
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
