// What a release needs, for both release scripts: release.mjs (the HTML file) and pack-desktop.mjs (the Store package).
// Only code that is committed, dated in the CHANGELOG and passes every check is released, and never twice under one
// version (docs/RELEASING.md, DECISIONS.md D84). Each function throws an Error that says what to do.
// Not in a folder named release/: .gitignore leaves those out.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

/** The full hash of the commit checked out in `root`. Throws if anything there isn't committed. */
export function requireCleanTree(root) {
  const dirty = git(root, 'status', '--porcelain');
  if (dirty) {
    throw new Error(
      `the working tree has uncommitted changes. Commit or stash them first:\n${dirty}`,
    );
  }
  return git(root, 'rev-parse', 'HEAD');
}

/** The checks and the build take minutes: throws unless `root` is still exactly `commit`. */
export function requireSameCommit(root, commit) {
  const now = requireCleanTree(root);
  if (now !== commit) {
    throw new Error(`the commit changed during the checks, from ${commit} to ${now}. Start again.`);
  }
}

/** The changelog says what this version is and when it was released. */
export function requireDatedEntry(changelog, version) {
  const dated = new RegExp(
    `^## \\[${version.replaceAll('.', '\\.')}\\] - \\d{4}-\\d{2}-\\d{2}\\r?$`,
    'm',
  );
  if (!dated.test(changelog)) {
    throw new Error(
      `CHANGELOG.md has no dated entry "## [${version}] - YYYY-MM-DD". Add one and commit it.`,
    );
  }
}

/** A released version is never replaced: people may already have that file. */
export function requireUnreleased(file) {
  if (existsSync(file)) {
    throw new Error(
      `${basename(file)} already exists. Bump "version" in package.json for a new release.`,
    );
  }
}

/**
 * Every check, in the order of the Definition of Done. The desktop app shares the page's code, so its package needs all
 * of the HTML file's checks (verify:single-file also checks the desktop CSP), then its own. The HTML file's need no Rust
 * toolchain.
 */
export function checkCommands({ desktop = false } = {}) {
  return [
    'npm run typecheck',
    'npm run lint',
    'npm test',
    `node scripts/make-notices.mjs --check${desktop ? '' : ' --web'}`,
    'npm run build',
    'npm run verify:single-file',
    'npx playwright test --project=chromium',
    ...(desktop ? ['npm run desktop:test'] : []),
  ];
}

/** A .sha256 file: the usual `sha256sum` line, then the commit as a comment, which `sha256sum -c` skips. */
export function checksumText(sha256, fileName, commit) {
  return `${sha256}  ${fileName}\n# commit ${commit}\n`;
}
