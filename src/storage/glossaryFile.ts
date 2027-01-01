// Reading and writing the project's shared glossary, `describe-glossary.json` beside the project file (DECISIONS.md D97).
// A file that doesn't match is reported as `invalid`, never repaired (D18).
import {
  GLOSSARY_FILE,
  GLOSSARY_SCHEMA_VERSION,
  isGlossaryFileCopy,
  type GlossaryFile,
} from '../domain/projectGlossary';
import { z } from '../lib/zod';
import {
  FOLDER_MESSAGES,
  FolderError,
  type FileStat,
  type FolderEntry,
  type ProjectFolder,
} from './folder';
import { checkExpected, parseJsonFile, type ExpectedFile } from './projectFiles';

// Read and written back, so it keeps the fields this build doesn't know, at every level (D38).
export const GlossaryFileSchema = z.looseObject({
  kind: z.literal('describe.glossary'),
  schemaVersion: z.literal(GLOSSARY_SCHEMA_VERSION),
  terms: z.array(
    z.looseObject({
      id: z.string().min(1),
      text: z.string(),
      at: z.string(),
      removed: z.literal(true).optional(),
    }),
  ),
}) satisfies z.ZodType<GlossaryFile>;

/** What can be told of a glossary from a newer version, whatever else has changed in it. */
const NewerGlossarySchema = z.object({
  kind: z.literal('describe.glossary'),
  schemaVersion: z.number().gt(GLOSSARY_SCHEMA_VERSION),
});

/** Why a glossary can't be used, and what to do. They don't name the file: a list of files does that itself. */
const GLOSSARY_MESSAGES = {
  newer: "It's from a newer version of DeScribe. Update DeScribe.",
  damaged: "It's damaged. Restore an earlier version of it in OneDrive.",
} as const;

export interface StoredGlossary {
  file: GlossaryFile;
  stat: FileStat;
}

/** The glossary's stat, or `null` if the project has none yet. */
export function statGlossary(folder: ProjectFolder): Promise<FileStat | null> {
  return folder.stat(GLOSSARY_FILE);
}

/**
 * Reads the glossary, or one of its copies by `name`. `not_found` if it isn't there, `invalid` if it can't be used: then the
 * message says what to do, since a run waits for this file (GLO-9).
 */
export async function readGlossary(
  folder: ProjectFolder,
  name: string = GLOSSARY_FILE,
): Promise<StoredGlossary> {
  const { text, stat } = await folder.readText(name);
  try {
    return { file: parseJsonFile(GlossaryFileSchema, text, name), stat };
  } catch {
    throw new FolderError('invalid', whyInvalid(text, name), name);
  }
}

function whyInvalid(text: string, name: string): string {
  try {
    parseJsonFile(NewerGlossarySchema, text, name);
    return GLOSSARY_MESSAGES.newer;
  } catch {
    // A copy isn't worth restoring: nothing waits for it.
    return name === GLOSSARY_FILE ? GLOSSARY_MESSAGES.damaged : FOLDER_MESSAGES.invalid;
  }
}

/** The copies of the glossary among the project folder's entries, such as OneDrive's conflict copies, sorted by name. */
export async function listGlossaryCopies(
  folder: ProjectFolder,
  entries: readonly FolderEntry[],
): Promise<{ name: string; stat: FileStat }[]> {
  const copies: { name: string; stat: FileStat }[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'file' || !isGlossaryFileCopy(entry.name)) continue;
    const stat = await folder.stat(entry.name);
    if (stat !== null) copies.push({ name: entry.name, stat });
  }
  return copies.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** Writes the glossary. Refuses (`changed`) if the file isn't as `expected`. Indented: people may open it. */
export async function writeGlossary(
  folder: ProjectFolder,
  file: GlossaryFile,
  expected: ExpectedFile,
): Promise<FileStat> {
  await checkExpected(folder, GLOSSARY_FILE, expected);
  return folder.writeText(GLOSSARY_FILE, `${JSON.stringify(file, null, 2)}\n`);
}
