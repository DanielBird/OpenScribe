// Makes a release: release/DeScribe-v<version>.html plus its SHA-256 (docs/RELEASING.md).
// Refuses to run with uncommitted changes, without a dated CHANGELOG entry for the version, or when the
// version has already been released. Runs every check first (typecheck, lint, unit tests, third-party notices,
// build, single-file check, e2e) and stops at the first failure. The rules are in releaseChecks.mjs, shared with
// pack-desktop.mjs.
// Usage: npm run release
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  checkCommands,
  checksumText,
  requireCleanTree,
  requireDatedEntry,
  requireSameCommit,
  requireUnreleased,
} from './releaseChecks.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const name = `DeScribe-v${version}`;
const releaseDir = fileURLToPath(new URL('../release/', import.meta.url));
const target = `${releaseDir}${name}.html`;

function stop(message) {
  console.error(`\nrelease: ${message}`);
  process.exit(1);
}

/** Runs `check`, and stops with what it says if it throws. */
function need(check) {
  try {
    return check();
  } catch (error) {
    stop(error.message);
  }
}

// 1. What needs no build: a clean tree, a version not released yet, and its CHANGELOG entry.
const commit = need(() => requireCleanTree(root));
need(() => requireUnreleased(target));
const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
need(() => requireDatedEntry(changelog, version));

// 2. Every check, the build included.
try {
  for (const command of checkCommands()) {
    console.log(`\nrelease: ${command}`);
    execSync(command, { cwd: root, stdio: 'inherit' });
  }
} catch {
  stop('a check failed (see above). Nothing was released.');
}
need(() => requireSameCommit(root, commit));

// 3. Copy the build, and write its checksum and commit.
const source = fileURLToPath(new URL('../dist/describe.html', import.meta.url));
mkdirSync(releaseDir, { recursive: true });
copyFileSync(source, target);
const sha256 = createHash('sha256').update(readFileSync(target)).digest('hex');
writeFileSync(`${releaseDir}${name}.sha256`, checksumText(sha256, `${name}.html`, commit));

console.log(`
release: ${name} built from ${commit.slice(0, 7)}
  file:    release/${name}.html
  sha256:  ${sha256}  (also in release/${name}.sha256)

Before you share it (docs/RELEASING.md):
  [ ] Run the manual checklist in docs/TESTING.md on Edge and Chrome with release/${name}.html
  [ ] Tag the commit: git tag -a v${version} -m "DeScribe ${version}" && git push origin v${version}
  [ ] Upload ${name}.html to SharePoint and keep the previous version's file
  [ ] Optionally replace the stable DeScribe.html copy on SharePoint with this file
`);
