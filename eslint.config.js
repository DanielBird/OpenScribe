import { withVueTs, vueTsConfigs } from '@vue/eslint-config-typescript';
import prettierConfig from 'eslint-config-prettier/flat';
import { globalIgnores } from 'eslint/config';
import pluginVue from 'eslint-plugin-vue';

const LAYERING = 'See AGENTS.md hard rule 4 (layering).';
const NO_VUE_OR_PINIA = [
  { name: 'vue', message: LAYERING },
  { name: 'pinia', message: LAYERING },
];

// zod must run in jitless mode under our CSP, so it is only imported via src/lib/zod.ts (DECISIONS.md T8).
// ESLint replaces (does not merge) rule options per file, so every no-restricted-imports block repeats this.
const ZOD_MESSAGE = "Import { z } from 'src/lib/zod' instead (DECISIONS.md T8).";
const NO_DIRECT_ZOD = { name: 'zod', message: ZOD_MESSAGE };
const NO_ZOD_SUBPATHS = { group: ['zod/*'], message: ZOD_MESSAGE };

// Only the Foundry client imports the Foundry SDK (Phase 42, decision 11), so the web build can leave it out. Every
// no-restricted-imports block repeats this too.
const NO_FOUNDRY_SDK = {
  group: ['@anthropic-ai/foundry-sdk', '@anthropic-ai/foundry-sdk/*'],
  message: 'Use src/providers/llm/foundry/client.ts (DECISIONS.md D66).',
};

// Only the summary editor imports Tiptap, and ProseMirror only through @tiptap/pm (DECISIONS.md D76). Every
// no-restricted-imports block repeats these too.
const NO_PROSEMIRROR = { group: ['prosemirror-*'], message: 'Use @tiptap/pm (DECISIONS.md D76).' };
const NO_TIPTAP = {
  group: ['@tiptap/*'],
  message: 'Use src/ui/editor/ (AGENTS.md rule 4, DECISIONS.md D76).',
};

// Only src/storage/folder.ts calls the File System Access API (AGENTS.md rule 4).
const FOLDER_ACCESS = 'Use src/storage/folder.ts (AGENTS.md rule 4).';
const NO_FOLDER_PICKER = { name: 'showDirectoryPicker', message: FOLDER_ACCESS };
const NO_SAVE_PICKER = { name: 'showSaveFilePicker', message: FOLDER_ACCESS };

// Only src/desktop/ipc.ts talks to the desktop app's Rust side (AGENTS.md rule 4, DECISIONS.md D53): it alone imports
// @tauri-apps/api and touches WebView2's chrome.webview. Every no-restricted-imports block repeats the pattern.
const DESKTOP_IPC = 'Use src/desktop/ipc.ts (AGENTS.md rule 4).';
const NO_TAURI = { group: ['@tauri-apps/*'], message: DESKTOP_IPC };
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
    name: 'describe/zod-via-lib',
    files: ['src/**/*.ts', 'src/**/*.vue'],
    ignores: ['src/lib/zod.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [NO_DIRECT_ZOD],
          patterns: [NO_ZOD_SUBPATHS, NO_TAURI, NO_FOUNDRY_SDK, NO_TIPTAP, NO_PROSEMIRROR],
        },
      ],
    },
  },
  {
    // The one folder that may import Tiptap. Everything else the block above restricts still is.
    name: 'describe/summary-editor',
    files: ['src/ui/editor/**/*.ts', 'src/ui/editor/**/*.vue'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [NO_DIRECT_ZOD],
          patterns: [NO_ZOD_SUBPATHS, NO_TAURI, NO_FOUNDRY_SDK, NO_PROSEMIRROR],
        },
      ],
    },
  },
  {
    // Specs may wire layers together (e.g. a domain test feeding provider output into buildTranscriptDoc).
    name: 'describe/layering-domain',
    files: ['src/domain/**/*.ts'],
    ignores: ['src/domain/**/*.spec.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...NO_VUE_OR_PINIA, NO_DIRECT_ZOD],
          patterns: [
            {
              group: [
                '@vue/*',
                '**/providers/**',
                '**/storage/**',
                '**/stores/**',
                '**/features/**',
                '**/ui/**',
              ],
              message: `src/domain is pure TypeScript. ${LAYERING}`,
            },
            NO_ZOD_SUBPATHS,
            NO_TIPTAP,
            NO_PROSEMIRROR,
            NO_FOUNDRY_SDK,
            NO_TAURI,
          ],
        },
      ],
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
    name: 'describe/layering-providers-features-media',
    files: [
      'src/providers/**/*.ts',
      'src/features/**/*.ts',
      'src/media/**/*.ts',
      'src/desktop/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...NO_VUE_OR_PINIA, NO_DIRECT_ZOD],
          patterns: [
            {
              group: ['@vue/*', '**/stores/**', '**/storage/**', '**/ui/**', '*.vue'],
              message: LAYERING,
            },
            NO_ZOD_SUBPATHS,
            NO_TIPTAP,
            NO_PROSEMIRROR,
            NO_FOUNDRY_SDK,
            NO_TAURI,
          ],
        },
      ],
    },
  },
  {
    name: 'describe/layering-stores',
    files: ['src/stores/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [NO_DIRECT_ZOD],
          patterns: [
            { group: ['**/ui/**', '*.vue'], message: `Stores don't import the UI. ${LAYERING}` },
            NO_ZOD_SUBPATHS,
            NO_TIPTAP,
            NO_PROSEMIRROR,
            NO_FOUNDRY_SDK,
            NO_TAURI,
          ],
        },
      ],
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
    // The one module that may: the blocks above restrict @tauri-apps/* for every other file.
    name: 'describe/desktop-ipc',
    files: ['src/desktop/ipc.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...NO_VUE_OR_PINIA, NO_DIRECT_ZOD],
          patterns: [
            {
              group: ['@vue/*', '**/stores/**', '**/storage/**', '**/ui/**', '*.vue'],
              message: LAYERING,
            },
            NO_ZOD_SUBPATHS,
            NO_TIPTAP,
            NO_PROSEMIRROR,
            NO_FOUNDRY_SDK,
          ],
        },
      ],
      'no-restricted-globals': ['error', NO_FOLDER_PICKER, NO_SAVE_PICKER],
    },
  },
  {
    // The one module that may import the Foundry SDK. Everything else the providers block restricts still is.
    name: 'describe/foundry-client',
    files: ['src/providers/llm/foundry/client.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [...NO_VUE_OR_PINIA, NO_DIRECT_ZOD],
          patterns: [
            {
              group: ['@vue/*', '**/stores/**', '**/storage/**', '**/ui/**', '*.vue'],
              message: LAYERING,
            },
            NO_ZOD_SUBPATHS,
            NO_TIPTAP,
            NO_PROSEMIRROR,
            NO_TAURI,
          ],
        },
      ],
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
