import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vue from '@vitejs/plugin-vue';
import type { Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { configDefaults, defineConfig } from 'vitest/config';

/**
 * The only hosts the page may contact, in both builds (AGENTS.md rule 2). Adding one also means updating
 * scripts/verify-single-file.mjs (which checks the lists agree), connect-src in src-tauri/tauri.conf.json,
 * docs/DECISIONS.md and the About panel. The last two are for the user's own Microsoft Foundry resource, whose name is
 * part of the host (D66, D70).
 */
const API_HOSTS = [
  'https://api.elevenlabs.io',
  'https://api.anthropic.com',
  'https://generativelanguage.googleapis.com',
  'https://*.cognitiveservices.azure.com',
  'https://*.services.ai.azure.com',
];

/** Stands for the app script's SHA-256 until the script is inlined, and its final text known. */
const SCRIPT_HASH = 'sha256-APP_SCRIPT';

/** DECISIONS.md T1. Only the app's own inlined script may run: never add `'unsafe-inline'` or `'unsafe-eval'` to it. */
const CSP = [
  "default-src 'none'",
  `script-src '${SCRIPT_HASH}'`,
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src blob:',
  'font-src data:',
  `connect-src ${API_HOSTS.join(' ')}`,
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** The CSP source for an inline script: a browser hashes its text after turning every line ending into LF. */
const scriptHash = (code: string) =>
  `sha256-${createHash('sha256').update(code.replace(/\r\n?/g, '\n')).digest('base64')}`;

/**
 * Injects the CSP meta as the first child of <head>, then puts the inlined script's hash in it. Build only: the dev
 * server needs HMR and inline modules. Must come after viteSingleFile(), which inlines the script in the same hook.
 */
function cspPlugin(): Plugin {
  return {
    name: 'describe-csp',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
          injectTo: 'head-prepend',
        },
      ];
    },
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const page = bundle['index.html'];
        if (page?.type !== 'asset') return this.error('index.html is missing from the build');
        const html = String(page.source);
        const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
        const code = scripts[0]?.[1];
        if (scripts.length !== 1 || !code) {
          return this.error(`expected one inlined script in index.html, found ${scripts.length}`);
        }
        if (!html.includes(SCRIPT_HASH)) return this.error('the CSP is missing from index.html');
        page.source = html.replace(SCRIPT_HASH, scriptHash(code));
      },
    },
  };
}

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export default defineConfig(({ mode }) => {
  const desktop = mode === 'desktop';
  return {
    base: './',
    clearScreen: false,
    plugins: desktop ? [vue()] : [vue(), viteSingleFile(), cspPlugin()],
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
      __DESKTOP__: JSON.stringify(desktop),
    },
    server: {
      port: 5173,
      strictPort: true,
      // Rust, and the gitignored folders that builds and tests fill. Watching scripts/spikes/ alone (the Phase 33 spike:
      // the engine's sources and builds, ~40,000 files) held up the first page load by over 20 seconds.
      watch: {
        ignored: [
          '**/src-tauri/**',
          '**/scripts/spikes/**',
          '**/.speech-pack/**',
          '**/.stt-runtime-build/**',
          '**/.llm-pack/**',
          '**/.llm-runtime-build/**',
          '**/test-results/**',
          '**/playwright-report/**',
          '**/release/**',
        ],
      },
    },
    build: {
      target: 'es2022',
      outDir: desktop ? 'dist-desktop' : 'dist',
      cssCodeSplit: false,
      assetsInlineLimit: 100_000_000,
      chunkSizeWarningLimit: 5000,
    },
    test: {
      environment: 'happy-dom',
      include: ['src/**/*.spec.ts', 'scripts/**/*.spec.ts'],
      // Phase 33's spike keeps other projects' sources (and their specs) under scripts/spikes/ (gitignored).
      exclude: [...configDefaults.exclude, 'scripts/spikes/**'],
      // Vitest blanks CSS by default; tokens.spec.ts reads the real tokens file.
      css: { include: [/tokens\.css/] },
    },
  };
});
