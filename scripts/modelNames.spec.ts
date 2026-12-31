// @vitest-environment node
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MODELS } from '../src/providers/llm/modelFacts';

// A spec that names a cloud model's version breaks when the model is replaced, though it doesn't test the version
// (Phase 50, P4). Only the models that DeScribe has a record of now count: a retired one's name is old data's.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FILES = [
  'src/**/*.spec.ts',
  'src/**/*.bench.ts',
  'src/testing/**/*.ts',
  'tests/e2e/**/*.ts',
  'scripts/**/*.spec.ts',
];
/** Other projects' sources, which aren't our specs (as in vite.config.ts). */
const SPIKES = 'scripts/spikes/';

/** The files that may name them, and why. One that no longer does can stay. */
const ALLOWED: Readonly<Record<string, string>> = {
  'src/providers/llm/models.spec.ts': 'says which models are offered, with their names and prices',
  'src/testing/projectSeed.ts': 'SAVED_MODEL, which an earlier version saved',
  'src/testing/transcriptDoc.ts': 'a saved translation, whose model the export names',
  'src/features/export/docxModel.spec.ts': 'the export, word for word',
  'tests/e2e/export.e2e.ts': 'a saved translation, and the export word for word',
};

const NAMES = MODELS.filter((m) => m.provider !== 'local').flatMap((m) => [m.id, m.label]);

/** The names in `text`, a regular expression's too, whose dots have a backslash. */
const namesIn = (text: string) => {
  const plain = text.replaceAll('\\', '');
  return NAMES.filter((name) => plain.includes(name));
};

const files = FILES.flatMap((pattern) => globSync(pattern, { cwd: ROOT }))
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => !file.startsWith(SPIKES));

describe('model versions in specs', () => {
  it('finds a name in a string, a Foundry id and a regular expression', () => {
    const [{ id, label }] = MODELS as [{ id: string; label: string }];
    expect(namesIn(`'foundry:${id}'`)).toEqual([id]);
    expect(namesIn(`/^${label.replace('.', '\\.')}/`)).toEqual([label]);
    expect(namesIn('DEFAULT_CLAUDE.id')).toEqual([]);
  });

  it('looks at every kind of spec', () => {
    expect(files).toEqual(
      expect.arrayContaining([
        'scripts/modelNames.spec.ts',
        'src/domain/corpus/search.bench.ts',
        'src/testing/modelRoles.ts',
        'tests/e2e/helpers.ts',
      ]),
    );
  });

  it('are only in the files that need them', () => {
    expect(files).toEqual(expect.arrayContaining(Object.keys(ALLOWED)));
    const found = files
      .filter((file) => !Object.hasOwn(ALLOWED, file))
      .flatMap((file) => {
        const names = namesIn(readFileSync(`${ROOT}/${file}`, 'utf8'));
        return names.length > 0 ? [`${file}: ${names.join(', ')}`] : [];
      });
    expect(
      found,
      'These files name a model’s version. Use a role from src/testing/modelRoles.ts (or SAVED_MODEL from ' +
        'projectSeed.ts for old saved data). If the version itself is tested, add the file to ALLOWED in ' +
        'scripts/modelNames.spec.ts with the reason.',
    ).toEqual([]);
  });
});
