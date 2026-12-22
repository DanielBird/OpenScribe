// A session's current text, and changes to it, wherever it is (audit of 21 December 2026, DES-2): in the transcript store
// while it is open on Output, linked to the open project, and in its file otherwise. The pipeline makes one, and needn't
// know which of the two it is, or how either is saved.
import { toRaw } from 'vue';
import {
  lacksEnglish,
  toSessionText,
  transcriptHash,
  type SessionText,
} from '../domain/corpus/sessionText';
import type { TranscriptDoc, Translation } from '../domain/transcript';
import { needsTranslation } from '../domain/translation';
import { FOLDER_MESSAGES, FolderError } from '../storage/folder';
import type { useProjectStore } from './project';
import type { useTranscriptStore } from './transcript';

type Project = Pick<
  ReturnType<typeof useProjectStore>,
  'session' | 'readSessionDoc' | 'saveSessionTranscript'
>;
type Transcript = Pick<
  ReturnType<typeof useTranscriptStore>,
  'doc' | 'projectLink' | 'isOpenHere' | 'saveToFolder' | 'setTranslation'
>;

/** All but `needsEnglish` throw `FolderError` when the folder can't be read, or doesn't get the change. */
export interface SessionDocs {
  /** Whether some turn has no current English text. Also for a transcript on Output that isn't in the project yet. */
  needsEnglish(sessionId: string): boolean;
  /** The whole transcript as it is now, changes on Output included. */
  read(sessionId: string): Promise<TranscriptDoc>;
  /** The text the project folder has. Changes on Output are saved first. */
  savedText(sessionId: string): Promise<SessionText>;
  /**
   * Adds the English made from `source`, and saves it. In a file, only if that still holds the text that was translated
   * (`changed` otherwise). On Output, an edited turn's English is out of date instead (D39).
   */
  addTranslation(source: TranscriptDoc, translation: Translation): Promise<void>;
}

export function createSessionDocs(project: Project, transcript: Transcript): SessionDocs {
  /** The session's transcript on Output, if that is where it is worked on. */
  function onOutput(sessionId: string): TranscriptDoc | null {
    return transcript.isOpenHere(sessionId) ? toRaw(transcript.doc) : null;
  }

  function needsEnglish(sessionId: string): boolean {
    const session = project.session(sessionId);
    const notAdded = transcript.doc?.id === sessionId && (!session || !transcript.projectLink);
    const doc = notAdded ? transcript.doc : onOutput(sessionId);
    if (doc) return needsTranslation(doc);
    return !!session && lacksEnglish(session.text);
  }

  async function read(sessionId: string): Promise<TranscriptDoc> {
    return onOutput(sessionId) ?? (await project.readSessionDoc(sessionId)).doc;
  }

  async function savedText(sessionId: string): Promise<SessionText> {
    if (onOutput(sessionId)) {
      await transcript.saveToFolder();
      // It can be replaced on Output while it is saved: then its file has it.
      const doc = onOutput(sessionId);
      if (doc) return toSessionText(doc);
    }
    const session = project.session(sessionId);
    if (!session) throw new FolderError('not_found', FOLDER_MESSAGES.notFound);
    return session.text;
  }

  async function addTranslation(source: TranscriptDoc, translation: Translation): Promise<void> {
    // Asked now, not when the translation started: the transcript on Output may have been replaced meanwhile.
    if (onOutput(source.id) && (await transcript.setTranslation(source.id, translation))) {
      await transcript.saveToFolder();
      return;
    }
    const { doc, name, stat } = await project.readSessionDoc(source.id);
    if (transcriptHash(doc) !== transcriptHash(source)) {
      throw new FolderError('changed', FOLDER_MESSAGES.changed);
    }
    await project.saveSessionTranscript(
      { ...doc, translations: { ...doc.translations, en: translation } },
      name,
      stat,
    );
  }

  return { needsEnglish, read, savedText, addTranslation };
}
