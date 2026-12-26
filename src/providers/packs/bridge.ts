// What the desktop app's commands for every model pack have in common (DECISIONS.md D88): the speech models' (stt_*) and
// Gemma's (llm_*). Rust shares the same in src-tauri/src/packs/. Nothing Rust sends is trusted as typed (AGENTS.md rule
// 6). Only the desktop build reaches this module, so nothing here works at import (rule 1).
import { invokeCommand, openChannel } from '../../desktop/ipc';
import { z } from '../../lib/zod';

/** Why a pack's download or removal ended (src-tauri/src/packs/download.rs), `cancelled` and `in-use` included. */
export const DOWNLOAD_ERROR_KINDS = [
  'blocked',
  'offline',
  'busy',
  'disk',
  'write',
  'mismatch',
  'gone',
  'cancelled',
  'in-use',
  'other-window',
] as const;
export type DownloadErrorKind = (typeof DOWNLOAD_ERROR_KINDS)[number];

/** A download or removal that failed, as Rust reports it: a kind, and a detail naming hosts, never a URL or folder. */
export class PackError extends Error {
  constructor(
    public readonly kind: DownloadErrorKind,
    public readonly detail: string,
  ) {
    super(`${kind}: ${detail}`);
    this.name = 'PackError';
  }
}

/** A pack's status, with `pack`, the schema of what Rust says about the pack itself. */
export function packStatusSchema<P extends z.ZodType>(pack: P) {
  const count = z.number().int().nonnegative();
  return z.discriminatedUnion('state', [
    z.object({ state: z.literal('ready'), pack }),
    z.object({ state: z.literal('missing'), pack }),
    z.object({
      state: z.literal('unusable'),
      pack,
      reason: z.enum(['damaged', 'outdated', 'cpu']),
    }),
    z.object({
      state: z.literal('downloading'),
      pack,
      receivedBytes: count,
      totalBytes: count,
    }),
  ]);
}

/** Any pack's status: `P` is what Rust says about the pack. */
export type PackStatus<P extends { downloadBytes: number } = { downloadBytes: number }> = z.infer<
  ReturnType<typeof packStatusSchema<z.ZodType<P>>>
>;

function makeSchemas() {
  const count = z.number().int().nonnegative();
  return {
    progress: z.object({
      receivedBytes: count,
      totalBytes: count,
      checkedBytes: count.optional(),
    }),
    error: z.object({ kind: z.enum(DOWNLOAD_ERROR_KINDS), detail: z.string() }),
  };
}

let cachedSchemas: ReturnType<typeof makeSchemas> | null = null;
const schemas = () => (cachedSchemas ??= makeSchemas());

/** What Rust rejected a download or removal with. Anything unexpected counts as `offline`, with what came. */
export function toPackError(raw: unknown): PackError {
  if (raw instanceof PackError) return raw;
  const parsed = schemas().error.safeParse(raw);
  if (parsed.success) return new PackError(parsed.data.kind, parsed.data.detail);
  const detail =
    raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : 'an unreadable reply';
  return new PackError('offline', detail.slice(0, 300));
}

export interface PackDownloadOptions {
  signal: AbortSignal;
  /** Bytes of the whole download; `checkedBytes` while a file that has arrived is hashed, from a pack that says so. */
  onProgress: (receivedBytes: number, totalBytes: number, checkedBytes?: number) => void;
}

/** What Settings needs of a pack. */
export interface PackBridge<S extends PackStatus = PackStatus> {
  status(): Promise<S>;
  /**
   * Downloads the files this build lists. Rejects with a PackError (`cancelled` when `signal` aborts). Rust takes no
   * URL, host or folder from the page.
   */
  download(opts: PackDownloadOptions): Promise<void>;
  /** Deletes the pack's files and anything a download left. Rejects with a PackError: `in-use` while they're used. */
  remove(): Promise<void>;
}

/**
 * A pack's download and removal, through its commands. `reportsCheck` passes `checkedBytes` on: Rust sends it for every
 * pack, but it says something only when the check takes a while.
 */
export function packCommands(
  commands: { download: string; cancel: string; remove: string },
  { reportsCheck }: { reportsCheck: boolean },
): Pick<PackBridge, 'download' | 'remove'> {
  return {
    async download({ signal, onProgress }) {
      if (signal.aborted) throw new PackError('cancelled', 'cancelled before starting');
      const channel = openChannel((message) => {
        const progress = schemas().progress.safeParse(message);
        if (!progress.success) return;
        const { receivedBytes, totalBytes, checkedBytes } = progress.data;
        onProgress(receivedBytes, totalBytes, reportsCheck ? checkedBytes : undefined);
      });
      // The cancel names the download: Rust keeps one that comes before it, for this download only.
      const downloadId = crypto.randomUUID();
      const cancel = () => {
        invokeCommand(commands.cancel, { downloadId }).catch(() => {});
      };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        await invokeCommand(commands.download, { downloadId, onProgress: channel });
      } catch (error) {
        throw toPackError(error);
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },

    async remove() {
      try {
        await invokeCommand(commands.remove);
      } catch (error) {
        throw toPackError(error);
      }
    },
  };
}
