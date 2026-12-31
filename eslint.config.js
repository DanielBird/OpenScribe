import { withVueTs, vueTsConfigs } from '@vue/eslint-config-typescript';
import prettierConfig from 'eslint-config-prettier/flat';
import { globalIgnores } from 'eslint/config';
import pluginVue from 'eslint-plugin-vue';

const LAYERING = 'See AGENTS.md hard rule 4 (layering).';
const DESKTOP_IPC = 'Use src/desktop/ipc.ts (AGENTS.md rule 4).';

// Packages that only one place in src/ may import. restrictImports() forbids them everywhere else.
const PACKAGES = {
  // zod must run in jitless mode under our CSP (DECISIONS.md T8).
  zod: {
    regex: '^zod(?:/|$)',
    message: "Import { z } from 'src/lib/zod' instead (DECISIONS.md T8).",
  },
  // Only src/desktop/ipc.ts talks to the desktop app's Rust side (DECISIONS.md D53).
  tauri: { regex: '^@tauri-apps/', message: DESKTOP_IPC },
  // Only the Foundry client (Phase 42, decision 11).
  foundrySdk: {
    regex: '^@anthropic-ai/foundry-sdk(?:/|$)',
    message: 'Use src/providers/llm/foundry/client.ts (DECISIONS.md D66).',
  },
  // Only the summary editor, which takes ProseMirror through @tiptap/pm (DECISIONS.md D76).
  tiptap: {
    regex: '^@tiptap/',
    message: 'Use src/ui/editor/ (AGENTS.md rule 4, DECISIONS.md D76).',
  },
  prosemirror: { regex: '^prosemirror-', message: 'Use @tiptap/pm (DECISIONS.md D76).' },
};

const VUE = { regex: '^(?:vue|pinia)(?:/|$)|^@vue/|\\.vue$', message: LAYERING };
const VUE_FILES = { regex: '\\.vue$', message: LAYERING };

// The folders below match however the path to them is written, so an alias such as @/ wouldn't get round them.

// The parts of src/providers/ that the features and the UI may use: the interfaces, the errors and the models' facts.
const PROVIDER_IMPLEMENTATIONS = {
  regex: '(?:^|/)providers(?:/(?!(?:errors|[^/]+/types|llm/models)$)|$)',
  message: `Features and the UI use only providers/errors, providers/*/types and providers/llm/models. ${LAYERING}`,
};

// The models' records, for the stores. PROVIDER_IMPLEMENTATIONS already keeps the features and the UI from them.
const MODEL_FACTS = {
  regex: '(?:^|/)modelFacts(?:\\.ts)?$',
  message: `Use providers/llm/models, which makes the lists from these records. ${LAYERING}`,
};

// Gemma shares providers/packs/ with the speech models, and takes nothing from them (DECISIONS.md D88).
const TRANSCRIPTION = {
  regex: '(?:^|/)transcription(?:/(?!types$)|$)',
  message: `Language models use only transcription/types. What both use goes in providers/packs/. ${LAYERING}`,
};

/** Imports from these folders of src/, whether of the folder itself or of a file in it. */
const layers = (...names) => ({
  regex: `(?:^|/)(?:${names.join('|')})(?:/|$)`,
  message: LAYERING,
});

/**
 * The no-restricted-imports rule for one block: `patterns`, and every package above but the one in `may`. ESLint replaces
 * a rule's options per file instead of merging them, so the last block that matches a file must restrict everything.
 * scripts/layering.spec.ts checks the result.
 */
const restrictImports = (patterns, { may } = {}) => {
  const packages = Object.keys(PACKAGES).filter((name) => name !== may);
  return {
    'no-restricted-imports': [
      'error',
      { patterns: [...patterns, ...packages.map((name) => PACKAGES[name])] },
    ],
  };
};

// What providers, features, media and desktop have in common.
const BELOW_STORES = [VUE, layers('stores', 'storage', 'ui')];
const UI = [layers('storage'), PROVIDER_IMPLEMENTATIONS];
// src/lib/ is below every layer.
const LIB = [
  VUE,
  layers('domain', 'providers', 'features', 'media', 'desktop', 'storage', 'stores', 'ui'),
];

const SPECS = 'src/**/*.spec.ts';

// no-restricted-imports sees only import and export statements, so app code has no other way to import. \u002F is a
// slash, which a selector's regex can't contain.
const NO_OTHER_IMPORTS = [
  'ImportExpression',
  'TSImportType',
  'MemberExpression[object.type="MetaProperty"][property.name="glob"]',
  'MemberExpression[object.type="MetaProperty"][property.value="glob"]',
].map((selector) => ({
  selector,
  message: `Use an import statement, so the layering rules apply. ${LAYERING}`,
}));
const NO_TESTING = {
  selector:
    ':matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration)[source.value=/(^|\\u002F)testing(\\u002F|$)/]',
  message: `Only specs, benchmarks and src/testing/ itself use src/testing/. ${LAYERING}`,
};

// Only src/storage/folder.ts calls the File System Access API (AGENTS.md rule 4).
const FOLDER_ACCESS = 'Use src/storage/folder.ts (AGENTS.md rule 4).';
const NO_FOLDER_PICKER = { name: 'showDirectoryPicker', message: FOLDER_ACCESS };
const NO_SAVE_PICKER = { name: 'showSaveFilePicker', message: FOLDER_ACCESS };

// Only src/desktop/ipc.ts touches Tauri's globals and WebView2's chrome.webview (AGENTS.md rule 4, DECISIONS.md D53).
const NO_TAURI_GLOBALS = ['__TAURI__', '__TAURI_INTERNALS__', 'chrome'].map((name) => ({
  name,
  message: DESKTOP_IPC,
}));

export default withVueTs(
  globalIgnores([
    'dist/**',
    'release/**',
    'test-results/**',
    'playwright-report/**',
    'coverage/**',
    // The desktop build and Tauri's generated files (gitignored).
    'dist-desktop/**',
    'src-tauri/target/**',
    'src-tauri/gen/**',
    'src-tauri/stt-runtime/**',
    '.speech-pack/**',
    '.speech-pack-test/**',
    '.stt-runtime-build/**',
    'src-tauri/llm-runtime/**',
    '.llm-runtime-build/**',
    '.llm-pack/**',
    // Local agent and design tooling (gitignored); ESLint doesn't read .gitignore.
    '.claude/**',
    '.impeccable/**',
    // Phase 33's spike: model files, the runtime's source, builds and results (gitignored).
    'scripts/spikes/local-stt/models/**',
    'scripts/spikes/local-stt/vendor/**',
    'scripts/spikes/local-stt/out/**',
    'scripts/spikes/local-stt/**/target/**',
    'scripts/spikes/local-stt/ipc-probe/gen/**',
  ]),
  pluginVue.configs['flat/recommended'],
  vueTsConfigs.recommended,
  {
    name: 'describe/general',
    rules: {
      'no-console': ['error', { allow: ['warn', 'error'] }],
      // Model text must never become HTML: the CSP allows inline script (PROJECTS.md §5.5).
      'vue/no-v-html': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    name: 'describe/packages',
    files: ['src/**/*.ts', 'src/**/*.vue'],
    rules: restrictImports([]),
  },
  {
    name: 'describe/layering-lib',
    files: ['src/lib/**/*.ts'],
    rules: restrictImports(LIB),
  },
  {
    // The one module that may import zod.
    name: 'describe/zod',
    files: ['src/lib/zod.ts'],
    rules: restrictImports(LIB, { may: 'zod' }),
  },
  {
    // Specs may wire layers together (e.g. a domain test feeding provider output into buildTranscriptDoc).
    name: 'describe/layering-domain',
    files: ['src/domain/**/*.ts'],
    ignores: [SPECS],
    rules: {
      ...restrictImports([
        VUE,
        layers('providers', 'features', 'media', 'desktop', 'storage', 'stores', 'ui'),
      ]),
      'no-restricted-globals': [
        'error',
        'window',
        'document',
        'navigator',
        'localStorage',
        'sessionStorage',
        'indexedDB',
        'fetch',
        'XMLHttpRequest',
        NO_FOLDER_PICKER,
        NO_SAVE_PICKER,
        ...NO_TAURI_GLOBALS,
      ],
    },
  },
  {
    name: 'describe/layering-providers-features-media-desktop',
    files: [
      'src/providers/**/*.ts',
      'src/features/**/*.ts',
      'src/media/**/*.ts',
      'src/desktop/**/*.ts',
    ],
    rules: restrictImports(BELOW_STORES),
  },
  {
    name: 'describe/layering-llm',
    files: ['src/providers/llm/**/*.ts'],
    rules: restrictImports([...BELOW_STORES, TRANSCRIPTION]),
  },
  {
    name: 'describe/layering-features',
    files: ['src/features/**/*.ts'],
    ignores: [SPECS],
    rules: restrictImports([...BELOW_STORES, layers('media', 'desktop'), PROVIDER_IMPLEMENTATIONS]),
  },
  {
    // The one module that may import the Foundry SDK.
    name: 'describe/foundry-client',
    files: ['src/providers/llm/foundry/client.ts'],
    rules: restrictImports([...BELOW_STORES, TRANSCRIPTION], { may: 'foundrySdk' }),
  },
  {
    name: 'describe/layering-storage',
    files: ['src/storage/**/*.ts'],
    rules: restrictImports([VUE, layers('stores', 'ui')]),
  },
  {
    name: 'describe/layering-stores',
    files: ['src/stores/**/*.ts'],
    rules: restrictImports([VUE_FILES, layers('ui'), MODEL_FACTS]),
  },
  {
    // Specs may set up storage and providers.
    name: 'describe/layering-ui',
    files: ['src/ui/**/*.ts', 'src/ui/**/*.vue', 'src/App.vue', 'src/main.ts'],
    ignores: [SPECS],
    rules: restrictImports(UI),
  },
  {
    // The one folder that may import Tiptap.
    name: 'describe/summary-editor',
    files: ['src/ui/editor/**/*.ts', 'src/ui/editor/**/*.vue'],
    rules: restrictImports(UI, { may: 'tiptap' }),
  },
  {
    // Specs need import() for their mocks. The core rule sees only a component's script, and Vue's only its template.
    name: 'describe/app-code',
    files: ['src/**/*.ts', 'src/**/*.vue'],
    ignores: [SPECS, 'src/**/*.bench.ts', 'src/testing/**'],
    rules: {
      'no-restricted-syntax': ['error', ...NO_OTHER_IMPORTS, NO_TESTING],
      'vue/no-restricted-syntax': ['error', ...NO_OTHER_IMPORTS],
    },
  },
  {
    // The domain block above repeats the global, because ESLint replaces rule options per file.
    name: 'describe/folder-access',
    files: ['src/**/*.ts', 'src/**/*.vue'],
    ignores: ['src/domain/**', 'src/storage/folder.ts', 'src/storage/folder.spec.ts'],
    rules: {
      'no-restricted-globals': ['error', NO_FOLDER_PICKER, NO_SAVE_PICKER, ...NO_TAURI_GLOBALS],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'showDirectoryPicker', message: FOLDER_ACCESS },
        { object: 'globalThis', property: 'showDirectoryPicker', message: FOLDER_ACCESS },
        { object: 'window', property: 'showSaveFilePicker', message: FOLDER_ACCESS },
        { object: 'globalThis', property: 'showSaveFilePicker', message: FOLDER_ACCESS },
      ],
    },
  },
  {
    // The one module that may use Tauri.
    name: 'describe/desktop-ipc',
    files: ['src/desktop/ipc.ts'],
    rules: {
      ...restrictImports(BELOW_STORES, { may: 'tauri' }),
      'no-restricted-globals': ['error', NO_FOLDER_PICKER, NO_SAVE_PICKER],
    },
  },
  {
    // Node CLI scripts print their results.
    name: 'describe/node-scripts',
    files: ['scripts/**/*.mjs'],
    rules: { 'no-console': 'off' },
  },
  prettierConfig,
);
