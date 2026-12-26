// Packs the desktop app as an x64 MSIX for the Microsoft Store (DECISIONS.md D35, docs/reference/desktop.md).
// Builds the release exe, stages it with the speech engines' DLLs (src-tauri/stt-runtime/, from npm run
// desktop:stt-runtime; DECISIONS.md D53, D58: the processor's beside the exe, the Vulkan one in vulkan\), the language
// model engine's (src-tauri/llm-runtime/, from npm run desktop:llm-runtime; D63: in llm\) and src-tauri/msix/ (the
// manifest, with package.json's version written in, and its assets), then packs the stage with Microsoft's winapp CLI.
// Usage: npm run desktop:pack [-- --sign]
//   (none)  the package for the Store: release/DeScribe-v<version>-x64.msix plus its SHA-256, unsigned, since the Store
//           signs MSIX itself. As release.mjs, it refuses uncommitted changes, a version without a dated CHANGELOG
//           entry and one already packed, and runs every check first (releaseChecks.mjs, DECISIONS.md D84).
//   --sign  a trial for this PC, never for the Store: release/DeScribe-v<version>-x64-trial.msix, from the files as
//           they are, without those checks, replacing the last trial. Signed with a development certificate,
//           devcert.pfx (made on first use by scripts/dev-cert.ps1, never committed), so the MSIX installs on this
//           PC. Trust it once, as administrator:
//           winapp cert install devcert.cer
//           After the manifest's Publisher changes, delete devcert.pfx so a matching one is made.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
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
const path = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const { version } = JSON.parse(readFileSync(path('package.json'), 'utf8'));
const args = process.argv.slice(2);
/** A trial for this PC, signed and unchecked. Otherwise the package is for the Store. */
const trial = args.includes('--sign');

const exe = path('src-tauri/target/release/describe.exe');
// No trailing separator: in a quoted Windows argument, "…\" would escape the closing quote.
const stage = path('src-tauri/target/msix');
// Beside the stage, not in it: winapp packs every file in the stage and writes the manifest in as AppxManifest.xml.
const stagedManifest = path('src-tauri/target/msix-manifest/Package.appxmanifest');
const baseName = `DeScribe-v${version}-x64${trial ? '-trial' : ''}`;
const name = `${baseName}.msix`;
const output = path(`release/${name}`);
// winapp sends anonymous usage data unless this is set (Phase 24, Task 1).
const winappEnv = { ...process.env, WINAPP_CLI_TELEMETRY_OPTOUT: '1' };

function stop(message) {
  console.error(`\npack-desktop: ${message}`);
  process.exit(1);
}

function run(command, env = process.env) {
  console.log(`\npack-desktop: ${command}`);
  execSync(command, { cwd: root, env, stdio: 'inherit' });
}

/** Runs `check`, and stops with what it says if it throws. */
function need(check) {
  try {
    return check();
  } catch (error) {
    stop(`${error.message}\nNothing was packed.`);
  }
}

// A mistyped --sign must not start a package for the Store.
const unknown = args.filter((arg) => arg !== '--sign');
if (unknown.length > 0) stop(`unknown argument: ${unknown.join(' ')}. The only one is --sign.`);

// 1. The Store reserves an MSIX version's fourth number, which must be 0. The other three are 0–65535, and the
//    first can't be 0 (Microsoft Learn, "App package requirements for MSIX app").
const parts = version.split('.');
const valid =
  parts.length === 3 &&
  parts.every((p) => /^\d+$/.test(p) && Number(p) <= 65535) &&
  Number(parts[0]) > 0;
if (!valid) {
  stop(
    `package.json's version "${version}" can't be an MSIX version: it must be x.y.z, each 0–65535, x not 0.`,
  );
}
const msixVersion = `${version}.0`;

// 1b. For the Store: a clean tree, the version's CHANGELOG entry, and a version not packed yet.
let commit = null;
if (!trial) {
  commit = need(() => requireCleanTree(root));
  need(() => requireDatedEntry(readFileSync(path('CHANGELOG.md'), 'utf8'), version));
  need(() => requireUnreleased(output));
}

// 2. A development certificate that can't sign the package (made for another Publisher, or with winapp's publicly known
// password): say so before the build.
const manifest = readFileSync(path('src-tauri/msix/Package.appxmanifest'), 'utf8');
const publisher = manifest.match(/<Identity\b[^>]*?\bPublisher="([^"]*)"/)?.[1];
const devCert = `pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/dev-cert.ps1 -Publisher "${publisher}"`;
if (trial) {
  if (!publisher) stop('src-tauri/msix/Package.appxmanifest has no <Identity Publisher>.');
  try {
    run(devCert);
  } catch {
    stop("the development certificate can't be used (see above). Nothing was packed.");
  }
}

// 2b. The engines' DLLs, exactly as npm run desktop:stt-runtime and desktop:llm-runtime built and listed them (each
// runtime definition names the files; each built.json their sizes and hashes). All three always ship: the speech
// engines (DECISIONS.md D58), the processor's beside the exe and the Vulkan one in its folder, and the language model
// engine (D63) in its own folder, since its ggml*.dll are not the speech engines'.
const runtimeDefinition = JSON.parse(readFileSync(path('src-tauri/stt-runtime.json'), 'utf8'));
const { vulkan } = runtimeDefinition;
const msvcFiles = runtimeDefinition.msvcRuntime.files;
const llmDefinition = JSON.parse(readFileSync(path('src-tauri/llm-runtime.json'), 'utf8'));

/**
 * Stops unless `folder` under `base` holds the engine `definition` (the JSON file `definitionName`) describes,
 * unchanged.
 */
function checkEngine({
  base,
  definition,
  definitionName,
  folder,
  files,
  backend,
  vulkanSdk,
  rebuild,
}) {
  const label = `${base}/${folder ? `${folder}/` : ''}`;
  const dir = path(label);
  if (!existsSync(`${dir}/built.json`)) {
    stop(`${label} has no engine. Run ${rebuild} first. Nothing was packed.`);
  }
  const built = JSON.parse(readFileSync(`${dir}/built.json`, 'utf8').replace(/^\uFEFF/, ''));
  if (built.version !== definition.version) {
    stop(
      `${label} holds ${built.name} ${built.version}, but ${definitionName} names ` +
        `${definition.version}. Run ${rebuild} again. Nothing was packed.`,
    );
  }
  // The processor engine's built.json from Phase 33 predates `backend`.
  if ((built.backend ?? 'cpu') !== backend) {
    stop(
      `${label} holds a ${built.backend} engine, not ${backend}. Run ${rebuild}. Nothing was packed.`,
    );
  }
  if (vulkanSdk && built.vulkanSdk !== vulkanSdk) {
    stop(
      `${label} was built with Vulkan SDK ${built.vulkanSdk}, but ${definitionName} names ${vulkanSdk}. ` +
        `Run ${rebuild} again. Nothing was packed.`,
    );
  }
  for (const name of files) {
    const file = `${dir}/${name}`;
    const listed = built.files.find((f) => f.name === name);
    if (!existsSync(file) || !listed) stop(`${label}${name} is missing. Nothing was packed.`);
    const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
    if (sha256 !== listed.sha256 || statSync(file).size !== listed.bytes) {
      stop(`${label}${name} has changed since it was built. Nothing was packed.`);
    }
  }
  return { dir, files };
}

const speech = {
  base: 'src-tauri/stt-runtime',
  definition: runtimeDefinition,
  definitionName: 'stt-runtime.json',
};
const engines = [
  {
    // Beside the exe, which loads it from its own folder (src-tauri/src/stt/nemo.rs).
    to: '',
    ...checkEngine({
      ...speech,
      folder: '',
      files: [...runtimeDefinition.engineFiles, ...msvcFiles],
      backend: 'cpu',
      rebuild: 'npm run desktop:stt-runtime -- -Only cpu',
    }),
  },
  {
    // The folder name is VULKAN_FOLDER in src-tauri/src/stt/commands.rs.
    to: `${vulkan.folder}/`,
    ...checkEngine({
      ...speech,
      folder: vulkan.folder,
      files: [...vulkan.engineFiles, ...msvcFiles],
      backend: 'vulkan',
      vulkanSdk: vulkan.vulkanSdk,
      rebuild: 'npm run desktop:stt-runtime -- -Only vulkan',
    }),
  },
  {
    // The folder name is ENGINE_FOLDER in src-tauri/src/llm/commands.rs.
    to: `${llmDefinition.folder}/`,
    ...checkEngine({
      base: 'src-tauri/llm-runtime',
      definition: llmDefinition,
      definitionName: 'llm-runtime.json',
      folder: '',
      files: [...llmDefinition.engineFiles, ...llmDefinition.msvcRuntime.files],
      backend: 'vulkan',
      vulkanSdk: llmDefinition.vulkanSdk,
      rebuild: 'npm run desktop:llm-runtime',
    }),
  },
];

// 3. For the Store, every check. Always, the licences Settings shows must list what this build includes.
try {
  const checks = trial
    ? ['node scripts/make-notices.mjs --check']
    : checkCommands({ desktop: true });
  for (const command of checks) run(command);
} catch {
  stop('a check failed (see above). Nothing was packed.');
}

// 4. The release exe, built from this tree (`tauri build --no-bundle` runs build:desktop first).
try {
  run('npm run desktop:build');
} catch {
  stop('the desktop build failed (see above). Nothing was packed.');
}

if (!trial) need(() => requireSameCommit(root, commit));

// 5. The stage holds exactly what goes in the package. The committed manifest keeps its version.
const identityVersion = /(<Identity\b[^>]*?\bVersion=")[^"]*(")/;
if (!identityVersion.test(manifest))
  stop('src-tauri/msix/Package.appxmanifest has no <Identity Version>.');
for (const dir of [stage, dirname(stagedManifest)]) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}
cpSync(exe, `${stage}/describe.exe`);
for (const engine of engines) {
  mkdirSync(`${stage}/${engine.to}`, { recursive: true });
  for (const name of engine.files) cpSync(`${engine.dir}/${name}`, `${stage}/${engine.to}${name}`);
}
cpSync(path('src-tauri/msix/Assets'), `${stage}/Assets`, { recursive: true });
writeFileSync(stagedManifest, manifest.replace(identityVersion, `$1${msixVersion}$2`));

// 6. Pack, signed only for this PC. Only a trial replaces the one before it.
mkdirSync(path('release'), { recursive: true });
if (trial) rmSync(output, { force: true });
else need(() => requireUnreleased(output));
try {
  run(
    `winapp pack "${stage}" --manifest "${stagedManifest}" --output "${output}" --no-sign`,
    winappEnv,
  );
  if (trial) run(`${devCert} -Sign "${output}"`);
} catch {
  // Never leave an unsigned package where a signed one was asked for.
  rmSync(output, { force: true });
  stop('packing or signing failed (see above). Nothing was packed.');
}

const sha256 = createHash('sha256').update(readFileSync(output)).digest('hex');
if (!trial) writeFileSync(path(`release/${baseName}.sha256`), checksumText(sha256, name, commit));

/** The bytes of every file under `dir`. */
function treeBytes(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0);
}

const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1);
console.log(`
pack-desktop: done.
  File:     release/${name} (${mb(statSync(output).size)} MB; installed ${mb(treeBytes(stage))} MB)
  Version:  ${msixVersion}
  Signed:   ${trial ? 'with devcert.pfx, for this PC only' : 'no: for the Store, which signs it'}`);
if (trial) {
  console.log(`
  A trial, not for the Store: the checks were not run.
  To install it here: trust the certificate once (as administrator: winapp cert install devcert.cer),
  then double-click the MSIX, or: Add-AppxPackage release\\${name}`);
} else {
  console.log(`  Commit:   ${commit}
  SHA-256:  ${sha256}  (also in release/${baseName}.sha256)

Before you submit it (docs/RELEASING.md):
  [ ] Run the desktop checklist in docs/reference/desktop.md on a trial made from the same commit
  [ ] Run the Windows App Certification Kit on release/${name}
  [ ] Tag the commit, unless the HTML file's release did: git tag -a v${version} -m "DeScribe ${version}" && git push origin v${version}
  [ ] Upload it to Partner Center, and record the submission in docs/reference/desktop.md
`);
}
