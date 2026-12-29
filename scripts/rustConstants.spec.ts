// @vitest-environment node
// Values that both the page and Rust write out, compared (audit MUL-7 of 29 December 2026).
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { KNOWN_MEDIA_EXTENSIONS } from '../src/domain/filecheck';
import { MAX_SESSION_FILES } from '../src/domain/sessionSource';

const FILE = 'src-tauri/src/shared/recording.rs';
const rust = readFileSync(new URL(`../${FILE}`, import.meta.url), 'utf8');

/** What Rust sets a top-level `const` to, as written. */
function rustConst(name: string): string {
  const found = [...rust.matchAll(new RegExp(`^(?:pub )?const ${name}: [^=]+=([^;]+);`, 'gm'))];
  if (found.length !== 1) throw new Error(`${FILE}: found ${found.length} of const ${name}, not 1`);
  return found[0]![1]!.trim();
}

it('takes as many files at once in Rust as on the page', () => {
  const limit = Number(rustConst('MAX_CHOSEN'));
  expect(limit, 'MAX_CHOSEN (recording.rs) and MAX_SESSION_FILES').toBe(MAX_SESSION_FILES);
});

it('knows the same media extensions in Rust as on the page, and amr', () => {
  // Without the `&`, and the comma rustfmt puts after the last of several lines, the list is JSON.
  const list = rustConst('MEDIA_EXTENSIONS')
    .replace(/^&/, '')
    .replace(/,\s*\]$/, ']');
  // Only Rust has amr: Media Foundation reads it.
  expect(
    (JSON.parse(list) as string[]).sort(),
    'MEDIA_EXTENSIONS (recording.rs) and KNOWN_MEDIA_EXTENSIONS, plus amr',
  ).toEqual([...KNOWN_MEDIA_EXTENSIONS, 'amr'].sort());
});

it('fails if a constant is gone', () => {
  expect(() => rustConst('MAX_GONE')).toThrow('found 0 of const MAX_GONE');
});
