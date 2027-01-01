import { describe, expect, it } from 'vitest';
import { GLOSSARY_FILE } from '../domain/projectGlossary';
import { memoryFolder } from '../testing/memoryFolder';
import { FUTURE_FIELD, glossaryFileText } from '../testing/projectSeed';
import { listGlossaryCopies, readGlossary, statGlossary, writeGlossary } from './glossaryFile';

describe('the glossary file', () => {
  it('is read as it was written', async () => {
    const folder = memoryFolder('P', { [GLOSSARY_FILE]: glossaryFileText(['Oticon']) });
    const { file, stat } = await readGlossary(folder);
    expect(file.terms.map((t) => t.text)).toEqual(['Oticon']);
    await writeGlossary(folder, { ...file, terms: [] }, stat);
    expect((await readGlossary(folder)).file.terms).toEqual([]);
  });

  it('has no stat while there is none', async () => {
    expect(await statGlossary(memoryFolder('P'))).toBeNull();
  });

  it('is not written over when it is not as expected', async () => {
    const folder = memoryFolder('P', { [GLOSSARY_FILE]: glossaryFileText(['Oticon']) });
    const { file, stat } = await readGlossary(folder);
    await expect(writeGlossary(folder, file, 'new')).rejects.toMatchObject({ kind: 'changed' });
    folder.put(GLOSSARY_FILE, glossaryFileText(['Philips']));
    await expect(writeGlossary(folder, file, stat)).rejects.toMatchObject({ kind: 'changed' });
  });

  it('keeps fields a newer build added, at every level (D38)', async () => {
    const seed = JSON.parse(glossaryFileText(['Oticon'])) as { terms: object[] };
    const future = { ...seed, ...FUTURE_FIELD, terms: [{ ...seed.terms[0], ...FUTURE_FIELD }] };
    const folder = memoryFolder('P', { [GLOSSARY_FILE]: JSON.stringify(future) });
    const { file, stat } = await readGlossary(folder);
    await writeGlossary(folder, file, stat);
    expect(JSON.parse(folder.text(GLOSSARY_FILE)!)).toEqual(future);
  });

  it.each([
    ['not JSON', 'x'],
    ['another kind', JSON.stringify({ kind: 'describe.project', schemaVersion: 1, terms: [] })],
    ['a newer schema', JSON.stringify({ kind: 'describe.glossary', schemaVersion: 2, terms: [] })],
  ])('is invalid when it is %s', async (_name, text) => {
    const folder = memoryFolder('P', { [GLOSSARY_FILE]: text });
    await expect(readGlossary(folder)).rejects.toMatchObject({ kind: 'invalid' });
  });

  const NEWER = JSON.stringify({ kind: 'describe.glossary', schemaVersion: 2, terms: {} });
  const COPY = 'describe-glossary-LAPTOP.json';
  const UPDATE = "It's from a newer version of DeScribe. Update DeScribe.";

  it.each([
    ['damaged', GLOSSARY_FILE, 'x', "It's damaged. Restore an earlier version of it in OneDrive."],
    ['from a newer version', GLOSSARY_FILE, NEWER, UPDATE],
    ['a damaged copy', COPY, 'x', "This file isn't one DeScribe can read."],
    ['a copy from a newer version', COPY, NEWER, UPDATE],
  ])('says what to do when it is %s (GLO-9)', async (_name, name, text, userMessage) => {
    const folder = memoryFolder('P', { [name]: text });
    await expect(readGlossary(folder, name)).rejects.toMatchObject({
      kind: 'invalid',
      userMessage,
      path: name,
    });
  });

  it('lists its copies, and no other file', async () => {
    const folder = memoryFolder('P', {
      [GLOSSARY_FILE]: glossaryFileText([]),
      'describe-glossary-LAPTOP.json': glossaryFileText([]),
      'describe-glossary - Copy.json': glossaryFileText([]),
      'describe-project.json': '{}',
      'describe-glossary.json.crswap': '',
    });
    expect((await listGlossaryCopies(folder, await folder.list())).map((c) => c.name)).toEqual([
      'describe-glossary - Copy.json',
      'describe-glossary-LAPTOP.json',
    ]);
  });
});
