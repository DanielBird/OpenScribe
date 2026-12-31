// @vitest-environment node
// AGENTS.md rule 4, checked with the project's own ESLint config (audit MNT-2 of 26 December 2026). ESLint replaces a
// rule's options per file instead of merging them, so a block that leaves a restriction out would lose it silently.
// The files are made up: only their paths matter. `src-tauri/tests/layering.rs` does the same for Rust.
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const IMPORTS = 'no-restricted-imports';
const SYNTAX = 'no-restricted-syntax';
const TIMEOUT = 60_000;

let eslint: ESLint;

/** Which of the two layering rules reject `code` in `file`. In a `.vue` file it is the script, unless it is a template. */
async function rejectedBy(file: string, code: string): Promise<string[]> {
  let text = `${code}\n`;
  if (code.startsWith('<template>')) text = `<script setup lang="ts"></script>\n\n${text}`;
  else if (file.endsWith('.vue')) {
    text = `<script setup lang="ts">\n${text}</script>\n\n<template><p /></template>\n`;
  }
  const [result] = await eslint.lintText(text, { filePath: file });
  if (!result) throw new Error(`ESLint ignores ${file}`);
  const fatal = result.messages.find((message) => message.fatal);
  if (fatal) throw new Error(`${file}: ${fatal.message}`);
  const rules = result.messages.map((message) => (message.ruleId ?? '').replace(/^vue\//, ''));
  return [...new Set(rules)].filter((rule) => rule === IMPORTS || rule === SYNTAX);
}

beforeAll(async () => {
  eslint = new ESLint();
  // The first file loads the config and its plugins.
  await eslint.lintText('', { filePath: 'src/domain/madeUp.ts' });
}, TIMEOUT);

describe('imports between layers', { timeout: TIMEOUT }, () => {
  it.each([
    ['src/domain/madeUp.ts', 'vue'],
    ['src/domain/madeUp.ts', 'pinia'],
    ['src/domain/madeUp.ts', '../providers'],
    ['src/domain/madeUp.ts', '../providers/index'],
    ['src/domain/madeUp.ts', '../storage/folder'],
    ['src/domain/madeUp.ts', '../stores/project'],
    ['src/domain/madeUp.ts', '../features/agent/limits'],
    ['src/domain/madeUp.ts', '../ui/providerNames'],
    ['src/domain/madeUp.ts', '../desktop/ipc'],
    ['src/domain/madeUp.ts', '../media/probeDuration'],
    ['src/domain/corpus/madeUp.ts', '../../desktop/ipc'],
    ['src/features/madeUp.ts', '../providers'],
    ['src/features/madeUp.ts', '../providers/llm/claude'],
    ['src/features/agent/madeUp.ts', '../../providers/llm/foundry/client'],
    ['src/features/madeUp.ts', '../desktop/ipc'],
    ['src/features/madeUp.ts', '../media/probeDuration'],
    ...['providers', 'features', 'media', 'desktop'].flatMap((layer) =>
      [
        'vue',
        'pinia',
        '@vue/reactivity',
        './Made.vue',
        '../stores/project',
        '../storage/folder',
        '../ui/x',
      ].map((from) => [`src/${layer}/madeUp.ts`, from]),
    ),
    ['src/providers/llm/madeUp.ts', '../transcription/local/bridge'],
    ['src/providers/llm/madeUp.ts', '../../stores/project'],
    ['src/providers/llm/local/madeUp.ts', '../../transcription/local/limits'],
    ['src/providers/llm/foundry/client.ts', '../../transcription/local/bridge'],
    ['src/storage/madeUp.ts', 'vue'],
    ['src/storage/madeUp.ts', 'pinia'],
    ['src/storage/madeUp.ts', '../stores/project'],
    ['src/storage/madeUp.ts', '../ui/providerNames'],
    ['src/stores/madeUp.ts', '../ui/providerNames'],
    ['src/stores/project/madeUp.ts', '../../ui/components/Made.vue'],
    // The models' records: models.ts makes the lists from them.
    ['src/stores/madeUp.ts', '../providers/llm/modelFacts'],
    ['src/stores/settings/madeUp.ts', '../../providers/llm/modelFacts'],
    ['src/features/madeUp.ts', '../providers/llm/modelFacts'],
    ['src/ui/madeUp.ts', '../providers/llm/modelFacts'],
    ['src/ui/components/MadeUp.vue', '../../providers/llm/modelFacts'],
    ['src/ui/madeUp.ts', '../storage/secrets'],
    ['src/ui/components/MadeUp.vue', '../../storage/folder'],
    ['src/ui/editor/madeUp.ts', '../../storage/folder'],
    ['src/App.vue', './storage/folder'],
    ['src/main.ts', './storage/folder'],
    ['src/ui/madeUp.ts', '../providers'],
    ['src/ui/madeUp.ts', '../providers/llm/claude'],
    ['src/ui/components/MadeUp.vue', '../../providers/llm/claude'],
    ['src/ui/editor/madeUp.ts', '../../providers/llm/claude'],
    ['src/App.vue', './providers'],
    ...['vue', '../stores/project', '../storage/folder', '../ui/x', '../domain/transcript'].map(
      (from) => ['src/lib/madeUp.ts', from],
    ),
    ['src/lib/zod.ts', '../stores/project'],
    // However the path is written: nothing resolves these today, but an alias would.
    ['src/domain/madeUp.ts', '@/storage/folder'],
    ['src/domain/madeUp.ts', 'src/storage/folder'],
    ['src/domain/madeUp.ts', '/src/storage/folder'],
    ['src/features/madeUp.ts', '@/providers/llm/claude'],
    ['src/providers/llm/madeUp.ts', '@/providers/transcription/local/bridge'],
    ['src/ui/madeUp.ts', '@/storage/folder'],
    // Specs that keep their layer's restrictions.
    ['src/features/madeUp.spec.ts', '../stores/project'],
    ['src/storage/madeUp.spec.ts', '../stores/project'],
    ['src/ui/editor/madeUp.spec.ts', '../../storage/folder'],
    // The files with an exception keep the rest of their layer's restrictions.
    ['src/desktop/ipc.ts', '../stores/project'],
    ['src/providers/llm/foundry/client.ts', '../../../stores/project'],
  ])('%s may not import %s', async (file, from) => {
    expect(await rejectedBy(file, `import '${from}';`)).toEqual([IMPORTS]);
  });

  it('counts type-only imports and re-exports', async () => {
    const file = 'src/domain/madeUp.ts';
    expect(await rejectedBy(file, "export type { A } from '../providers';")).toEqual([IMPORTS]);
    expect(await rejectedBy(file, "export * from '../providers';")).toEqual([IMPORTS]);
    const type = "import type { A } from '../providers';\nexport const a: A = 1;";
    expect(await rejectedBy(file, type)).toEqual([IMPORTS]);
  });

  it.each([
    ['src/domain/corpus/madeUp.ts', '../transcript'],
    ['src/domain/madeUp.spec.ts', '../providers/transcription/elevenlabs/mapper'],
    ['src/features/agent/madeUp.ts', '../../domain/transcript'],
    ['src/features/agent/madeUp.ts', '../../providers/errors'],
    ['src/features/agent/madeUp.ts', '../../providers/llm/types'],
    ['src/features/agent/madeUp.ts', '../../providers/transcription/types'],
    ['src/features/agent/madeUp.ts', '../../providers/llm/models'],
    ['src/features/agent/madeUp.spec.ts', '../../providers/llm/claude'],
    ['src/providers/madeUp.ts', '../desktop/ipc'],
    ['src/providers/llm/madeUp.ts', '../transcription/types'],
    ['src/providers/llm/local/madeUp.ts', '../../packs/bridge'],
    ['src/storage/madeUp.ts', '../desktop/keys'],
    ['src/providers/llm/madeUp.ts', './modelFacts'],
    ['src/testing/madeUp.ts', '../providers/llm/modelFacts'],
    ['src/stores/madeUp.ts', '../providers'],
    ['src/stores/madeUp.ts', '../providers/llm/models'],
    ['src/stores/madeUp.ts', '../storage/folder'],
    ['src/stores/madeUp.ts', 'vue'],
    ['src/ui/components/MadeUp.vue', '../../stores/project'],
    ['src/ui/components/MadeUp.vue', '../../providers/errors'],
    ['src/ui/components/MadeUp.vue', '../../providers/llm/types'],
    ['src/ui/components/MadeUp.vue', '../../providers/llm/models'],
    ['src/ui/madeUp.ts', './providerNames'],
    ['src/ui/components/MadeUp.spec.ts', '../../storage/folder'],
  ])('%s may import %s', async (file, from) => {
    expect(await rejectedBy(file, `import '${from}';`)).toEqual([]);
  });
});

describe('packages with one home', { timeout: TIMEOUT }, () => {
  const homes: Record<string, string> = {
    zod: 'src/lib/zod.ts',
    'zod/mini': 'src/lib/zod.ts',
    '@tauri-apps/api/core': 'src/desktop/ipc.ts',
    '@anthropic-ai/foundry-sdk': 'src/providers/llm/foundry/client.ts',
    '@tiptap/core': 'src/ui/editor/madeUp.ts',
    'prosemirror-model': 'nowhere',
  };
  const files = [
    ...['domain', 'providers', 'features', 'media', 'desktop', 'storage', 'stores', 'ui'].map(
      (layer) => `src/${layer}/madeUp.ts`,
    ),
    'src/lib/madeUp.ts',
    'src/ui/components/MadeUp.vue',
    'src/ui/madeUp.spec.ts',
    'src/domain/madeUp.spec.ts',
    'src/App.vue',
    'src/main.ts',
    ...new Set(Object.values(homes).filter((home) => home !== 'nowhere')),
  ];

  it.each(files)('%s', async (file) => {
    for (const [name, home] of Object.entries(homes)) {
      const expected = file === home ? [] : [IMPORTS];
      expect(await rejectedBy(file, `import '${name}';`), name).toEqual(expected);
    }
  });
});

describe('src/testing', { timeout: TIMEOUT }, () => {
  it.each([
    ['src/domain/madeUp.ts', "import '../testing/corpus';"],
    ['src/lib/madeUp.ts', "import '../testing/corpus';"],
    ['src/stores/madeUp.ts', "export { a } from '../testing/corpus';"],
    ['src/stores/madeUp.ts', "export * from '../testing';"],
    ['src/ui/components/MadeUp.vue', "import '../../testing/corpus';"],
    ['src/main.ts', "import './testing/corpus';"],
  ])('%s rejects %s', async (file, code) => {
    expect(await rejectedBy(file, code)).toEqual([SYNTAX]);
  });

  it.each([
    ['src/domain/madeUp.spec.ts', '../testing/corpus'],
    ['src/domain/corpus/madeUp.bench.ts', '../../testing/corpus'],
    ['src/testing/madeUp.ts', '../testing/corpus'],
    ['src/stores/madeUp.ts', './testingTools'],
  ])('%s may import %s', async (file, from) => {
    expect(await rejectedBy(file, `import '${from}';`)).toEqual([]);
  });
});

describe('import()', { timeout: TIMEOUT }, () => {
  it.each([
    ['src/domain/madeUp.ts', "export const a = import('../providers');"],
    ['src/domain/madeUp.ts', "export type A = import('../providers').B;"],
    ['src/domain/madeUp.ts', "export type A = typeof import('../providers');"],
    ['src/stores/madeUp.ts', "export const a = import('../ui/providerNames');"],
    ['src/ui/components/MadeUp.vue', "void import('../../storage/folder');"],
    ['src/main.ts', "void import('./storage/folder');"],
    [
      'src/ui/components/MadeUp.vue',
      `<template><p @click="() => import('../../storage/folder')" /></template>`,
    ],
    [
      'src/ui/components/MadeUp.vue',
      `<template><p>{{ import('../../storage/folder') }}</p></template>`,
    ],
    ['src/domain/madeUp.ts', "export const a = import.meta.glob('../storage/*.ts');"],
    ['src/domain/madeUp.ts', "export const a = import.meta['glob']('../storage/*.ts');"],
  ])('%s rejects %s', async (file, code) => {
    expect(await rejectedBy(file, code)).toEqual([SYNTAX]);
  });

  it.each(['src/stores/madeUp.spec.ts', 'src/testing/madeUp.ts'])('%s may use it', async (file) => {
    expect(await rejectedBy(file, "export const a = import('../storage/folder');")).toEqual([]);
  });
});
