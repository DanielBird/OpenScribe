// The project store's messages, and which of them a failed read or write gives.
import { FolderError } from '../../storage/folder';
import type { FileProblem } from './types';

export const PROJECT_MESSAGES = {
  notAProject:
    "This folder isn't a DeScribe project. Choose the project folder, or use New project.",
  projectFileMissing:
    "The project's describe-project.json is missing. Open the project folder again.",
  projectFileInvalid: "DeScribe can't read this project's describe-project.json.",
  briefChanged: 'Someone else changed the brief. Reload to see their version.',
  accessRefused:
    "The browser didn't let DeScribe use this folder. Try again and allow access. If it keeps failing, ask IT " +
    'whether folder access is blocked.',
  projectGone: (name: string) =>
    `DeScribe can't find “${name}”. It may have been moved or deleted. If it was moved, open it from its new folder.`,
  summaryUnread:
    "This session's summary file is new or has changed, so DeScribe didn't replace it. Look at the summary again " +
    'before you make a new one.',
  glossaryUnread: (why: string) => `DeScribe can't read describe-glossary.json. ${why}`,
  glossaryBusy:
    "DeScribe couldn't save the glossary, because someone else kept changing it. Try again.",
  unexpected: 'Something went wrong. Try again.',
} as const;

export function messageOf(err: unknown): string {
  return err instanceof FolderError && err.userMessage
    ? err.userMessage
    : PROJECT_MESSAGES.unexpected;
}

export const isPermissionError = (err: unknown) =>
  err instanceof FolderError && err.kind === 'permission';

export const sameProblems = (a: readonly FileProblem[], b: readonly FileProblem[]) =>
  a.length === b.length && a.every((p, i) => p.file === b[i]?.file && p.message === b[i]?.message);
