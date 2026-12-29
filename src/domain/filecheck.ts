// Pre-upload checks of the selected file against a provider's limits (DECISIONS.md D2).
import { formatTimestamp } from './transcript';

export interface FileCheck {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export interface AcceptedFormats {
  /** Lower case, without the dot. */
  extensions: readonly string[];
  /**
   * What to say about a file whose name shows that it is in another format: what is wrong, and what to do. One whose
   * extension is unknown or missing gets the usual warning.
   */
  error: string;
}

export interface FileLimits {
  maxFileBytes: number;
  maxDurationSec: number;
  minDurationSec: number;
  /** Only for an engine that can't take every usual format. */
  accepts?: AcceptedFormats;
}

/**
 * File extensions that ElevenLabs and browsers commonly handle. Others get a warning, not an error. `MEDIA_EXTENSIONS` in
 * `src-tauri/src/shared/recording.rs` has the same, plus `amr`: `scripts/rustConstants.spec.ts` compares the two.
 */
export const KNOWN_MEDIA_EXTENSIONS: readonly string[] = [
  'mp3',
  'm4a',
  'wav',
  'aac',
  'flac',
  'ogg',
  'opus',
  'webm',
  'mp4',
  'mov',
  'mkv',
  'wma',
  'aiff',
];

/** Recordings that a browser on Windows often gives no type. They count only where an engine `accepts` some formats. */
const OTHER_RECORDING_EXTENSIONS: readonly string[] = ['amr', '3gp', 'm4b', 'caf', 'dss', 'ds2'];

/** Bytes → `512 B`, `1.5 KB`, `23.4 MB`, `3.0 GB` (binary units, one decimal). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

/**
 * A download's size as people read it: decimal units, as Windows' Store and Hugging Face show them. `340 MB` below
 * 1 GB, `0.8 GB` above 500 MB when `asTotal`, `1.2 GB` from 1 GB.
 */
export function formatDownloadSize(bytes: number, asTotal = false): string {
  const mb = bytes / 1e6;
  if (mb >= 1000 || (asTotal && mb >= 500)) return `${(mb / 1000).toFixed(1)} GB`;
  if (mb >= 1) return `${Math.round(mb)} MB`;
  return bytes >= 1000 ? `${Math.round(bytes / 1000)} kB` : `${bytes} B`;
}

/**
 * Whether `ext`, which the engine doesn't accept, is known to be another format, and not just what follows a dot in a
 * name such as "Interview 12.12.2026". It is if it's a usual media extension, one of the other recordings above, or one
 * that the browser has a `type` for. Any type will do, `text/plain` too: the browser takes it from the extension, and the
 * accepted ones have been let through before this.
 */
function isKnownOtherFormat(ext: string, type: string): boolean {
  return (
    KNOWN_MEDIA_EXTENSIONS.includes(ext) || OTHER_RECORDING_EXTENSIONS.includes(ext) || type !== ''
  );
}

export function checkFile(
  info: { name: string; size: number; type: string; durationSec: number | null },
  limits: FileLimits,
): FileCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { size, durationSec } = info;

  if (size === 0) {
    errors.push('The file is empty. Choose another file.');
  } else if (size > limits.maxFileBytes) {
    errors.push(
      `The file is too large (${formatBytes(size)}). The limit is ${formatBytes(limits.maxFileBytes)}. ` +
        'Export only the audio, or use a compressed format such as MP3.',
    );
  }

  if (durationSec === null) {
    warnings.push("The recording's length couldn't be read. You can still try to transcribe it.");
  } else if (durationSec > limits.maxDurationSec) {
    errors.push(
      `The recording is too long (${formatTimestamp(durationSec)}). ` +
        `The limit is ${formatTimestamp(limits.maxDurationSec)}. Split it into shorter parts.`,
    );
  } else if (size > 0 && durationSec < limits.minDurationSec) {
    errors.push(
      `The recording is too short. It must be at least ${limits.minDurationSec} seconds long.`,
    );
  }

  const dot = info.name.lastIndexOf('.');
  const ext = dot > 0 ? info.name.slice(dot + 1).toLowerCase() : '';
  const isMediaType = /^(audio|video)\//.test(info.type);
  const { accepts } = limits;
  const isAccepted = accepts?.extensions.includes(ext) ?? false;
  if (accepts && ext && !isAccepted && isKnownOtherFormat(ext, info.type)) {
    errors.push(accepts.error);
  } else if (!isAccepted && !KNOWN_MEDIA_EXTENSIONS.includes(ext) && !isMediaType) {
    warnings.push(
      ext
        ? `".${ext}" files are not a usual audio or video format, so the transcription may fail.`
        : 'The file has no extension, so it may not be an audio or video file.',
    );
  }

  return { ok: errors.length === 0, errors, warnings };
}
