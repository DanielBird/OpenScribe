export type ProviderErrorKind =
  | 'auth'
  | 'quota'
  | 'validation'
  | 'rate_limit'
  | 'server'
  | 'network'
  | 'aborted'
  | 'refused'
  | 'bad_output'
  | 'unknown';

/** Gemma's failures that aren't a `ProviderErrorKind` of their own (Phase 40, decision 13). */
export type LocalLlmReason = 'not-ready' | 'no-card' | 'memory' | 'too-long' | 'gpu' | 'engine';

/** An error from any AI provider, with a message that is safe to show (it never contains secrets). */
export class ProviderError extends Error {
  constructor(
    public readonly kind: ProviderErrorKind,
    public readonly userMessage: string, // safe to show; never contains secrets
    public readonly opts: {
      status?: number;
      retryable?: boolean;
      detail?: string;
      /**
       * Every later request would fail too, until something is put right: work that is queued stops. Set by the
       * provider that knows; `ProviderError.lasting` has the default.
       */
      lasting?: boolean;
      /** Where the user can fix it, when that's a place in the app: Settings (Phase 36). */
      fixIn?: 'settings';
      /** A run on a graphics card that failed can run again on the processor (Phase 37, decision 6). */
      retryOn?: 'processor';
      /**
       * The same request can work once the user has put right what refused it, such as the key, the endpoint or the
       * network, so Try again is offered for a kind that otherwise hides it (Microsoft Foundry, Phase 42).
       */
      retryOnceFixed?: boolean;
      /** Why Gemma on this computer failed (Phase 40, decision 13), so `/compact` can tell `too-long` apart. */
      local?: LocalLlmReason;
    } = {},
  ) {
    super(userMessage);
    this.name = 'ProviderError';
  }

  get retryable(): boolean {
    return this.opts.retryable ?? ['rate_limit', 'server', 'network'].includes(this.kind);
  }

  /** Every later request would fail too. A bad key, a spent quota and whatever is fixed in Settings always last. */
  get lasting(): boolean {
    return (
      this.opts.lasting ??
      (this.kind === 'auth' || this.kind === 'quota' || this.opts.fixIn === 'settings')
    );
  }
}

/** Replaces every occurrence of `secret` in `text`. Use on anything derived from a response. */
export function redactSecret(text: string, secret: string): string {
  return secret.length >= 4 ? text.replaceAll(secret, '[redacted]') : text;
}

/** Returns `err` with the secret removed from its message and detail (the same object if nothing changed). */
export function withoutSecret(err: ProviderError, secret: string): ProviderError {
  const userMessage = redactSecret(err.userMessage, secret);
  const detail = err.opts.detail === undefined ? undefined : redactSecret(err.opts.detail, secret);
  if (userMessage === err.userMessage && detail === err.opts.detail) return err;
  return new ProviderError(err.kind, userMessage, { ...err.opts, detail });
}

/**
 * What a report about `err` needs beyond its message (DECISIONS.md D41): "<kind> · HTTP <status>", then the detail on
 * a second line. `null` when it isn't a ProviderError or has neither a status nor a detail.
 */
export function technicalDetails(err: unknown): string | null {
  if (!(err instanceof ProviderError)) return null;
  const { status, detail } = err.opts;
  if (status === undefined && !detail) return null;
  const head = status === undefined ? err.kind : `${err.kind} · HTTP ${status}`;
  return detail ? `${head}\n${detail}` : head;
}
