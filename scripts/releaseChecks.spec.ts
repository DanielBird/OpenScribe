// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkCommands,
  checksumText,
  requireCleanTree,
  requireDatedEntry,
  requireSameCommit,
  requireUnreleased,
} from './releaseChecks.mjs';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'describe-release-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// Each test starts several git processes, which are slow on a busy computer.
describe('the working tree', { timeout: 30_000 }, () => {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
  const write = (text: string, file = 'a.txt') => writeFileSync(join(dir, file), text);
  const commit = () => {
    git('add', '.');
    git('commit', '--quiet', '-m', 'test');
    return git('rev-parse', 'HEAD');
  };

  beforeEach(() => {
    git('init', '--quiet');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.com');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.autocrlf', 'false');
    write('one');
  }, 30_000);

  it('gives the commit of a clean tree', () => {
    const hash = commit();
    expect(requireCleanTree(dir)).toBe(hash);
    expect(() => requireSameCommit(dir, hash)).not.toThrow();
  });

  it('refuses a changed file, and names it', () => {
    const hash = commit();
    write('two');
    expect(() => requireCleanTree(dir)).toThrow(/uncommitted changes[^]*a\.txt/);
    expect(() => requireSameCommit(dir, hash)).toThrow(/uncommitted changes/);
  });

  it('refuses a file git does not know', () => {
    commit();
    write('new', 'b.txt');
    expect(() => requireCleanTree(dir)).toThrow(/b\.txt/);
  });

  it('refuses a commit made during the checks', () => {
    const hash = commit();
    write('two');
    commit();
    expect(() => requireSameCommit(dir, hash)).toThrow(/the commit changed/);
  });
});

describe('requireDatedEntry', () => {
  it.each(['# Changelog\n\n## [2.6.0] - 2026-12-26\n', '## [2.6.0] - 2026-12-26\r\n\r\nText\r\n'])(
    'accepts a dated entry',
    (changelog) => {
      expect(() => requireDatedEntry(changelog, '2.6.0')).not.toThrow();
    },
  );

  it.each([
    ['no entry', '## [Unreleased]\n'],
    ['no date', '## [2.6.0]\n'],
    ['a longer version', '## [2.6.01] - 2026-12-26\n'],
    ['a version the dots would match', '## [2x6x0] - 2026-12-26\n'],
  ])('refuses %s', (_, changelog) => {
    expect(() => requireDatedEntry(changelog, '2.6.0')).toThrow(/no dated entry "## \[2\.6\.0\]/);
  });
});

it('refuses to replace a released file', () => {
  const file = join(dir, 'DeScribe-v1.0.0.html');
  expect(() => requireUnreleased(file)).not.toThrow();
  writeFileSync(file, 'released');
  expect(() => requireUnreleased(file)).toThrow(/^DeScribe-v1\.0\.0\.html already exists/);
});

describe('checkCommands', () => {
  const notices = 'node scripts/make-notices.mjs --check';

  it('checks the HTML file without Rust', () => {
    expect(checkCommands()).toContain(`${notices} --web`);
    expect(checkCommands()).not.toContain('npm run desktop:test');
  });

  it("gives the Store package every check of the HTML file, all the notices and the app's own tests", () => {
    const web = checkCommands().map((command) => command.replace(' --web', ''));
    expect(checkCommands({ desktop: true })).toEqual([...web, 'npm run desktop:test']);
    expect(web).toEqual(expect.arrayContaining(['npm run lint', 'npm test', notices]));
    expect(web.indexOf('npm run build')).toBeLessThan(web.indexOf('npm run verify:single-file'));
  });
});

it('writes the checksum first, then the commit', () => {
  expect(checksumText('abc', 'x.msix', 'def')).toBe('abc  x.msix\n# commit def\n');
});
