// Asserts that the build is one self-contained HTML file whose script parses, with the expected CSP and no desktop-only
// code, and that the three lists of API hosts agree (AGENTS.md rules 1 and 2). It knows the desktop-only code by pieces
// of it (the markers below), and fails if DeScribe's source no longer has one of them.
// Usage: node scripts/verify-single-file.mjs [--dist <dir>]   (defaults to ./dist)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Must match API_HOSTS in vite.config.ts and, with DESKTOP_ONLY_HOSTS, connect-src in src-tauri/tauri.conf.json (checked
 * below). Changing either list needs a DECISIONS.md entry.
 */
const ALLOWED_HOSTS = [
  'https://api.elevenlabs.io',
  'https://api.anthropic.com',
  'https://generativelanguage.googleapis.com',
];
/** The user's own Microsoft Foundry resource, whose name is part of the host: the desktop app only (DECISIONS.md D66). */
const DESKTOP_ONLY_HOSTS = [
  'https://*.cognitiveservices.azure.com',
  'https://*.services.ai.azure.com',
];
/** Tauri's own IPC sources in the desktop CSP, which aren't API hosts. */
const TAURI_IPC_SOURCES = ['ipc:', 'http://ipc.localhost'];
/** Strings that only Tauri's JavaScript contains, its globals and IPC host: the web build must never include it. */
const TAURI_MARKERS = [
  '__TAURI__',
  '__TAURI_INTERNALS__',
  'ipc.localhost',
  'postMessageWithAdditionalObjects',
];
/** Strings that only DeScribe's own desktop code contains. */
// The desktop app's local transcription (DECISIONS.md D53), and the speech models' download and its Settings band (D54).
// The pack's id isn't one: both builds name a local transcript's models from it (Phase 36). The pack list itself is, by a
// model's file name. Gemma's commands, its pack's file and its Settings band (D63) too; its labels "Gemma 4" and "Gemma 4
// on this computer" aren't markers, since both builds name it.
// The API keys in Windows Credential Manager (D67): the command that reads them, what Settings says when Windows refuses,
// and About's words.
const DESKTOP_MARKERS = [
  'stt_start',
  'stt_download',
  'stt_devices',
  'Try on the processor',
  'parakeet-tdt-0.6b-v3.q8_0.gguf',
  'Download speech models',
  'llm_generate',
  'llm_download',
  'gemma-4-26B_q4_0-it.gguf',
  'Download Gemma',
  'keys_load',
  'protect your saved keys',
  'organisation blocks Windows Credential Manager',
  'Remembered API keys are in',
];
/** Strings that only the Foundry code contains: its hosts, its SDK, its Settings band, Verify and transcription (D66). */
const FOUNDRY_MARKERS = [
  ...DESKTOP_ONLY_HOSTS.map((h) => h.replace('https://*.', '')),
  'AnthropicFoundry',
  'Keys and Endpoint',
  'foundryCheck',
  'foundry_prepare',
  'transcribeStyle',
];
const EXPECTED_FILE = 'describe.html';
const WARN_BYTES = 3 * 1024 * 1024;
const SRC = fileURLToPath(new URL('../src', import.meta.url));
/** The page imports these, so their text is in the desktop build too. */
const PACK_LISTS = ['speech-pack', 'llm-pack'].map((pack) =>
  fileURLToPath(new URL(`../src-tauri/${pack}/pack.json`, import.meta.url)),
);
const VITE_CONFIG = fileURLToPath(new URL('../vite.config.ts', import.meta.url));
const TAURI_CONFIG = fileURLToPath(new URL('../src-tauri/tauri.conf.json', import.meta.url));

const distArg = process.argv.indexOf('--dist');
const distDir =
  distArg !== -1 && process.argv[distArg + 1]
    ? resolve(process.argv[distArg + 1])
    : fileURLToPath(new URL('../dist', import.meta.url));

const failures = [];
const fail = (msg) => failures.push(msg);

const decodeEntities = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&');

/** CSP text → Map of lower-case directive name → its values. */
const parseCsp = (content) =>
  new Map(
    content
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((parts) => parts[0])
      .map(([name, ...values]) => [name.toLowerCase(), values]),
  );

/** Fails with the missing and extra hosts when `hosts` isn't the same set as `allowed`. */
function checkHosts(where, hosts, allowed) {
  const missing = allowed.filter((h) => !hosts.includes(h));
  const extra = hosts.filter((h) => !allowed.includes(h));
  if (missing.length > 0) fail(`${where} is missing ${missing.join(', ')}`);
  if (extra.length > 0) fail(`${where} has hosts that aren't allowed: ${extra.join(', ')}`);
}

/** Why `code` isn't valid JavaScript, or null. Node (V8, as in Edge and Chrome) only parses it: nothing runs. */
function syntaxError(code, isModule) {
  const { error, status, stderr } = spawnSync(
    process.execPath,
    [`--input-type=${isModule ? 'module' : 'commonjs'}`, '--check', '-'],
    { input: code, encoding: 'utf8' },
  );
  if (error) return `could not check it: ${error.message}`;
  // Not the rest of stderr: it quotes the minified line.
  return status === 0 ? null : (stderr.match(/^\w*Error: .*$/m)?.[0] ?? `exit code ${status}`);
}

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [relative(distDir, full).replaceAll('\\', '/')];
  });
}

let files;
try {
  files = listFiles(distDir);
} catch {
  console.error(`verify-single-file: cannot read ${distDir}. Run "npm run build" first.`);
  process.exit(1);
}

if (files.length !== 1 || files[0] !== EXPECTED_FILE) {
  fail(`dist/ must contain exactly "${EXPECTED_FILE}", found: ${files.join(', ') || '(nothing)'}`);
}

const htmlPath = join(distDir, EXPECTED_FILE);
let html = '';
try {
  html = readFileSync(htmlPath, 'utf8');
} catch {
  fail(`${EXPECTED_FILE} is missing`);
}

if (html) {
  // Drop inline script bodies so strings inside the bundled JS cannot trigger false matches.
  const markup = html.replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, '$1</script>');

  if (/<script\b[^>]*\ssrc\s*=/i.test(markup)) fail('found an external <script src=…>');
  if (/<link\b[^>]*\brel\s*=\s*["']?stylesheet/i.test(markup))
    fail('found <link rel="stylesheet">');
  if (/<link\b[^>]*\bhref\s*=\s*["']?\s*(https?:)?\/\//i.test(markup)) {
    fail('found a <link href> pointing to the network');
  }

  // The app never starts if its script doesn't parse, e.g. after an update of Vite or vite-plugin-singlefile.
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  if (!scripts.some(([, , code]) => code.trim()))
    fail('found no inline script: the app is missing');
  for (const [, attrs, code] of scripts) {
    const problem = syntaxError(code, /\btype\s*=\s*["']?module\b/i.test(attrs));
    if (problem) fail(`an inline script doesn't parse, so the app can't start (${problem})`);
  }

  const styles = [...markup.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
  for (const css of styles) {
    if (/@import\b/i.test(css)) fail('found @import in a <style> block');
    if (/url\(\s*["']?\s*(https?:)?\/\//i.test(css)) fail('found url(http…) in a <style> block');
  }

  const cspMatch = markup.match(
    /<meta\b[^>]*http-equiv\s*=\s*["']Content-Security-Policy["'][^>]*>/i,
  );
  if (!cspMatch) {
    fail('CSP <meta> is missing');
  } else {
    // Vite writes the quotes in the attribute as entities (&#39;none&#39;), so decode before parsing.
    const content = decodeEntities(cspMatch[0].match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? '');
    const directives = parseCsp(content);
    const connect = directives.get('connect-src') ?? [];
    const sameSet =
      connect.length === ALLOWED_HOSTS.length && ALLOWED_HOSTS.every((h) => connect.includes(h));
    if (!sameSet) {
      fail(
        `CSP connect-src must be exactly [${ALLOWED_HOSTS.join(' ')}], got [${connect.join(' ')}]`,
      );
    }
    // Only the scripts in this file may run, each by the hash of its text as a browser reads it (DECISIONS.md T1).
    const hashes = scripts.map(
      ([, , code]) =>
        `'sha256-${createHash('sha256').update(code.replace(/\r\n?/g, '\n')).digest('base64')}'`,
    );
    const scriptSrc = directives.get('script-src') ?? [];
    if (scriptSrc.join(' ') !== hashes.join(' ')) {
      fail(
        `CSP script-src must be exactly the inlined script's hash [${hashes.join(' ')}], got [${scriptSrc.join(' ')}]`,
      );
    }
    if (content.includes("'unsafe-eval'")) fail("CSP must never contain 'unsafe-eval'");
    if (directives.get('default-src')?.join(' ') !== "'none'")
      fail("CSP default-src must be 'none'");

    const firstScript = markup.search(/<script\b/i);
    if (firstScript !== -1 && cspMatch.index > firstScript) {
      fail('CSP <meta> must come before the first <script>');
    }
  }

  // The whole file, script bodies included: this code only belongs in the desktop build.
  for (const marker of TAURI_MARKERS) {
    if (html.includes(marker)) fail(`found Tauri code ("${marker}") in the web build`);
  }
  for (const marker of DESKTOP_MARKERS) {
    if (html.includes(marker)) fail(`found desktop-only code ("${marker}") in the web build`);
  }
  for (const marker of FOUNDRY_MARKERS) {
    if (html.includes(marker)) fail(`found Foundry code ("${marker}") in the web build`);
  }
}

// A marker whose text has been changed in the source would match nothing, and the checks above would pass unnoticed.
const source = [
  ...readdirSync(SRC, { recursive: true })
    .filter((file) => /\.(ts|vue)$/.test(file) && !file.endsWith('.spec.ts'))
    .map((file) => join(SRC, file)),
  ...PACK_LISTS,
]
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');
for (const marker of [...DESKTOP_MARKERS, ...FOUNDRY_MARKERS]) {
  if (!source.includes(marker)) {
    fail(`the marker "${marker}" isn't in the source any more: change it here too`);
  }
}

// The same hosts in all three places, and Foundry's in the desktop CSP only (AGENTS.md rule 2), whichever build was
// checked above.
try {
  const viteConfig = readFileSync(VITE_CONFIG, 'utf8');
  const list = viteConfig.match(/const API_HOSTS = \[([\s\S]*?)\]/)?.[1];
  if (list === undefined) {
    fail('vite.config.ts: API_HOSTS not found');
  } else {
    const hosts = [...list.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    checkHosts('API_HOSTS in vite.config.ts', hosts, ALLOWED_HOSTS);
  }
} catch {
  fail('cannot read vite.config.ts');
}

try {
  const csp = JSON.parse(readFileSync(TAURI_CONFIG, 'utf8')).app?.security?.csp;
  if (typeof csp !== 'string') {
    fail('src-tauri/tauri.conf.json: app.security.csp must be a string');
  } else {
    const directives = parseCsp(csp);
    const connect = (directives.get('connect-src') ?? []).filter(
      (h) => !TAURI_IPC_SOURCES.includes(h),
    );
    checkHosts('connect-src in src-tauri/tauri.conf.json', connect, [
      ...ALLOWED_HOSTS,
      ...DESKTOP_ONLY_HOSTS,
    ]);
    if (csp.includes("'unsafe-eval'")) fail("the desktop CSP must never contain 'unsafe-eval'");
    if (directives.get('default-src')?.join(' ') !== "'none'")
      fail("the desktop CSP's default-src must be 'none'");
  }
} catch {
  fail('cannot read or parse src-tauri/tauri.conf.json');
}

if (failures.length > 0) {
  console.error('verify-single-file: FAILED');
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}

const bytes = statSync(htmlPath).size;
const size = `${(bytes / 1024).toFixed(1)} KB`;
console.log(`verify-single-file: OK (${EXPECTED_FILE}, ${size}; the three host lists agree)`);
if (bytes > WARN_BYTES) {
  console.warn(`verify-single-file: warning: ${EXPECTED_FILE} is larger than 3 MB (${size})`);
}
