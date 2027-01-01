// Reading and writing the project's shared glossary, `describe-glossary.json` beside the project file (DECISIONS.md D97).
// A file that doesn't match is reported as `invalid`, never repaired (D18).
import {
  GLOSSARY_FILE,
  GLOSSARY_SCHEMA_VERSION,
  isGlossaryFileCopy,
  type GlossaryFile,
} from '../domain/projectGlossary';
import { z } from '../lib/zod';
import type { FileStat, ProjectFolder } from './folder';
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

export interface StoredGlossary {
  file: GlossaryFile;
  stat: FileStat;
}

/** The glossary's stat, or `null` if the project has none yet. */
export function statGlossary(folder: ProjectFolder): Promise<FileStat | null> {
  return folder.stat(GLOSSARY_FILE);
}

/** Reads the glossary, or one of its copies by `name`. `not_found` if it isn't there, `invalid` if it can't be used. */
export async function readGlossary(
  folder: ProjectFolder,
  name: string = GLOSSARY_FILE,
): Promise<StoredGlossary> {
  const { text, stat } = await folder.readText(name);
  return { file: parseJsonFile(GlossaryFileSchema, text, name), stat };
}

/** The copies of the glossary beside it, such as OneDrive's conflict copies, sorted by name. */
export async function listGlossaryCopies(
  folder: ProjectFolder,
): Promise<{ name: string; stat: FileStat }[]> {
  const copies: { name: string; stat: FileStat }[] = [];
  for (const entry of await folder.list()) {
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
