import { sourceBaseName } from '../../domain/sessionSource';
import type { TranscriptDoc, TranscriptVersion } from '../../domain/transcript';
import { originalLanguageName } from '../../domain/translation';

/** Longest base name kept in an export file name, in characters (code points). */
export const MAX_BASE_LENGTH = 120;

// Characters Windows doesn't allow in file names, plus control characters.
const UNSAFE = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * `<base> - transcript (German).docx`, safe to save on Windows. An original whose language isn't known is
 * `<base> - transcript.docx`.
 */
export function exportFileName(doc: TranscriptDoc, version: TranscriptVersion): string {
  const safe = sourceBaseName(doc.source).replace(UNSAFE, '_').trim();
  const base = Array.from(safe).slice(0, MAX_BASE_LENGTH).join('').trim() || 'Untitled';
  const language = version === 'en' ? 'English' : originalLanguageName(doc);
  return language ? `${base} - transcript (${language}).docx` : `${base} - transcript.docx`;
}
