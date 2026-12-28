// The recordings, chosen by the desktop app's Rust side and handed to the page as real Files (DECISIONS.md D53): files the
// user picks with Windows' Open dialog or drops on the window. Rust keeps each path under a token; the page gets read-only
// file handles and calls `getFile()`, so playback, the duration probe and an ElevenLabs upload work on them as on any
// File. A local transcription names a recording by its token (`tokenOf`).
//
// The files of one choice or drop come in one message, their tokens and handles in the same order (D92). All of them are
// opened, or none.
//
// A handover can fail: WebView2 refuses the files (Rust reports it), or `getFile()` does. Either way the dialog's
// promise rejects and a drop's listener hears why, so no file is waited for in silence.
import { z } from '../lib/zod';
import { invokeCommand, onHostMessage, type HostMessage } from './ipc';

/** Longest wait for the chosen files once Rust has handed them over. It normally takes milliseconds. */
const HANDOVER_TIMEOUT_MS = 10_000;

// Made when first used, never at import, so the web build leaves this module out (AGENTS.md rule 1).
function makeSchemas() {
  const token = z.string().regex(/^[0-9a-f]{32}$/);
  const reason = z.enum(['recording', 'recordings', 'too-many']);
  return {
    tokens: z.array(token),
    recording: z.object({
      kind: z.literal('describe.recording'),
      tokens: z.array(token).min(1),
      via: z.enum(['dialog', 'drop']),
      x: z.number().optional(),
      y: z.number().optional(),
    }),
    drag: z.object({ kind: z.literal('describe.drag'), over: z.boolean() }),
    dropFailed: z.object({
      kind: z.literal('describe.drop-failed'),
      x: z.number(),
      y: z.number(),
      reason,
      detail: z.string(),
    }),
    rustError: z.object({ kind: reason, detail: z.string() }),
  };
}
let cachedSchemas: ReturnType<typeof makeSchemas> | null = null;
const schemas = () => (cachedSchemas ??= makeSchemas());

/** What a failure is about: the one file (or the dialog itself), several, or too many of them. As Rust names them. */
export type RecordingErrorReason = 'recording' | 'recordings' | 'too-many';

/** Recordings that couldn't be handed to the page. `detail` is for Technical details, and names no file. */
export class RecordingError extends Error {
  constructor(
    public readonly detail: string,
    public readonly reason: RecordingErrorReason = 'recording',
  ) {
    super(detail);
    this.name = 'RecordingError';
  }
}

/** The files dropped on the window together, or why they couldn't be opened, with where they were dropped. */
export type DroppedRecordings = ({ files: File[] } | { error: RecordingError }) & {
  /** CSS pixels from the top left of the page. */
  x: number;
  y: number;
};

type Outcome = File[] | RecordingError;

const tokenOfFile = new WeakMap<File, string>();
/** Choices (or their failures) that arrived before the command that made them returned, by their first token. */
const arrived = new Map<string, Outcome>();
const waiting = new Map<string, (outcome: Outcome) => void>();
const dropListeners = new Set<(drop: DroppedRecordings) => void>();
const dragListeners = new Set<(over: boolean) => void>();
let listening = false;

interface FileHandle {
  kind: string;
  getFile(): Promise<File>;
}

function isFileHandle(value: unknown): value is FileHandle {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'file' &&
    typeof (value as { getFile?: unknown }).getFile === 'function'
  );
}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
}

/** Why `stt_choose_recording` failed. */
function rustError(cause: unknown): RecordingError {
  const rust = schemas().rustError.safeParse(cause);
  return rust.success
    ? new RecordingError(rust.data.detail, rust.data.kind)
    : new RecordingError(messageOf(cause));
}

/** The files handed over as `objects`, each known by the token in its place from here on. */
async function filesFrom(tokens: readonly string[], objects: readonly unknown[]): Promise<Outcome> {
  const several = tokens.length > 1;
  const fail = (detail: string) => new RecordingError(detail, several ? 'recordings' : 'recording');
  if (objects.length !== tokens.length || !objects.every(isFileHandle)) {
    return fail(several ? 'files came without their handles' : 'the file came without its handle');
  }
  const opened = await Promise.allSettled(objects.map((handle) => handle.getFile()));
  const files: File[] = [];
  for (const [index, result] of opened.entries()) {
    if (result.status === 'rejected') {
      const which = several ? `file ${index + 1} of ${tokens.length}` : 'the file';
      return fail(`couldn't open ${which} handed over: ${messageOf(result.reason)}`);
    }
    files.push(result.value);
  }
  files.forEach((file, index) => tokenOfFile.set(file, tokens[index]!));
  return files;
}

function tellDropListeners(drop: DroppedRecordings): void {
  for (const listener of dropListeners) listener(drop);
}

async function receive(message: HostMessage): Promise<void> {
  const drag = schemas().drag.safeParse(message.data);
  if (drag.success) {
    for (const listener of dragListeners) listener(drag.data.over);
    return;
  }
  const failed = schemas().dropFailed.safeParse(message.data);
  if (failed.success) {
    const { x, y, reason, detail } = failed.data;
    tellDropListeners({ error: new RecordingError(detail, reason), x, y });
    return;
  }
  const parsed = schemas().recording.safeParse(message.data);
  if (!parsed.success) return;
  const { tokens, via, x = 0, y = 0 } = parsed.data;
  const outcome = await filesFrom(tokens, message.objects);
  if (via === 'drop') {
    const failed = outcome instanceof RecordingError;
    tellDropListeners(failed ? { error: outcome, x, y } : { files: outcome, x, y });
    return;
  }
  // Tokens are never used twice, so the first one tells one choice from another.
  const key = tokens[0]!;
  const settle = waiting.get(key);
  if (settle) {
    waiting.delete(key);
    settle(outcome);
  } else {
    arrived.set(key, outcome);
  }
}

function listen(): void {
  if (listening) return;
  listening = true;
  onHostMessage((message) => {
    receive(message).catch((error: unknown) =>
      console.error('DeScribe: recordings handed over failed', error),
    );
  });
}

/** The files handed over under these tokens, once they arrive, or why they didn't. Gives up after HANDOVER_TIMEOUT_MS. */
function handedOver(tokens: readonly string[]): Promise<Outcome> {
  const key = tokens[0]!;
  const early = arrived.get(key);
  if (early) {
    arrived.delete(key);
    return Promise.resolve(early);
  }
  return new Promise<Outcome>((resolve) => {
    // On a timeout the waiter stays, so files that arrive late are dropped rather than kept in `arrived`.
    const timer = setTimeout(
      () =>
        resolve(
          tokens.length > 1
            ? new RecordingError('the files never reached the page', 'recordings')
            : new RecordingError('the file never reached the page'),
        ),
      HANDOVER_TIMEOUT_MS,
    );
    waiting.set(key, (outcome) => {
      clearTimeout(timer);
      resolve(outcome);
    });
  });
}

/**
 * Shows Windows' Open dialog, for one file or for `multiple`. The chosen files, in no order that means anything, or none
 * if the user cancelled. Rejects with a RecordingError if the dialog failed, there were too many files, or one of them
 * couldn't be handed to the page.
 */
export async function chooseRecordings(multiple: boolean): Promise<File[]> {
  listen();
  let reply: unknown;
  try {
    reply = await invokeCommand('stt_choose_recording', { multiple });
  } catch (cause) {
    throw rustError(cause);
  }
  const tokens = schemas().tokens.safeParse(reply);
  if (!tokens.success) throw new RecordingError('Rust sent an unexpected reply');
  if (tokens.data.length === 0) return [];
  const outcome = await handedOver(tokens.data);
  if (outcome instanceof RecordingError) throw outcome;
  return outcome;
}

/** Calls `listener` for the recordings of each drop on the window. Returns a function that stops it. */
export function onDroppedRecordings(listener: (drop: DroppedRecordings) => void): () => void {
  listen();
  dropListeners.add(listener);
  return () => dropListeners.delete(listener);
}

/** Calls `listener` when a file is dragged over the window (true) and when it leaves or is dropped (false). */
export function onDragOverWindow(listener: (over: boolean) => void): () => void {
  listen();
  dragListeners.add(listener);
  return () => dragListeners.delete(listener);
}

/** The token Rust keeps the file's path under, if Rust chose it. */
export function tokenOf(file: File): string | null {
  return tokenOfFile.get(file) ?? null;
}
