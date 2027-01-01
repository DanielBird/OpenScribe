# Releasing DeScribe

A release is one file, `DeScribe-v<version>.html`, shared on SharePoint. The desktop app is released separately, as an
MSIX in the Microsoft Store ([below](#the-desktop-app)). This page is for the maintainer.

## Versions

- `version` in `package.json` is the release number ([Semantic Versioning](https://semver.org)). The footer shows
  it, along with the build date.
  - **Patch** (1.0.1): fixes.
  - **Minor** (1.1.0): new features.
  - **Major** (2.0.0): changes that drop support for something colleagues rely on.
- It's the only place to change the number. The `version` values in `src-tauri/Cargo.toml` and
  `src-tauri/msix/Package.appxmanifest` are placeholders, because `tauri.conf.json` and `pack-desktop.mjs` read
  `package.json`.
- Every release has a dated entry in [CHANGELOG.md](../CHANGELOG.md).

## Before a release with Microsoft Foundry

The HTML file has Microsoft Foundry since Phase 44, and nothing switches it off in a build. So there is **no HTML release
until its live checks pass**: FH3, FH4, FY2 and FY4 ([TESTING.md](TESTING.md#manual-checklist-before-every-release),
[reference/foundry.md](reference/foundry.md#live-checks)). Publish [PRIVACY.md](PRIVACY.md) with that release, not before:
it already says that the HTML file can send recordings and text to Foundry.

## Steps

1. **Prepare a commit on `main`:**
   - `npm version <x.y.z> --no-git-tag-version`
   - Move the *Unreleased* notes into `## [x.y.z] - YYYY-MM-DD` in CHANGELOG.md.
   - Commit.
2. **Run `npm run release`** from that commit. The script:
   - refuses to run with uncommitted changes, without a dated CHANGELOG entry for the version, or when
     `release/DeScribe-v<version>.html` already exists (a released file is never replaced);
   - runs typecheck, lint, the unit tests, a check that `THIRD-PARTY-NOTICES.txt` is up to date (`npm run notices`
     fixes it), the build, `verify:single-file` and the e2e tests, and stops at the first failure;
   - checks that nothing was changed or committed meanwhile;
   - writes `release/DeScribe-v<version>.html` and `release/DeScribe-v<version>.sha256`, which also names the commit
     (`release/` is gitignored);
   - prints the checklist for the steps below.
3. **Run the manual checklist** in [TESTING.md](TESTING.md) on Edge and Chrome with the release file. If a scenario
   fails, fix it, bump the patch version and start again. A file that has failed is never shared.
4. **Tag the commit:** `git tag -a v<x.y.z> -m "DeScribe <x.y.z>"` then `git push origin v<x.y.z>`.
5. **Upload to SharePoint** (below).

Optional: `npm run test:perf` measures a 3-hour transcript (see TESTING.md). Run it when a change touches the
transcript view, export or autosave.

### Check a downloaded file

The `.sha256` file holds the checksum of the release. In PowerShell:

```powershell
Get-FileHash .\DeScribe-v2.0.0.html -Algorithm SHA256
```

The hash must match the first word of `DeScribe-v2.0.0.sha256`. The comparison ignores case.

## The desktop app

The package for the Store follows the same rules as the HTML file (DECISIONS.md D84). It needs the tools in
[reference/desktop.md](reference/desktop.md#prerequisites), and the speech and Gemma engines built.

1. **Prepare a commit on `main`** with the version and its dated CHANGELOG entry, as in step 1 above. If the HTML file is
   released too, use the same commit.
2. **Try it:** `npm run desktop:pack -- --sign` makes `release/DeScribe-v<version>-x64-trial.msix`. Install it, and run the
   [desktop checklist](reference/desktop.md#checklist). If something fails, fix it and commit again.
3. **Run `npm run desktop:pack`** from that commit. It refuses to run in the same cases as `npm run release`, and runs the
   same checks, then `cargo test`. It writes `release/DeScribe-v<version>-x64.msix`, unsigned, and its `.sha256`.
4. **Run the Windows App Certification Kit** on that file
   ([what to expect](reference/desktop.md#the-certification-kit)).
5. **Tag the commit** as in step 4 above, unless the HTML file's release already did.
6. **Upload to Partner Center,** and record the submission in [reference/desktop.md](reference/desktop.md#the-store).

**If a problem turns up after step 3,** fix it, bump the patch version and start again. A package is never replaced by the
script. Only delete one by hand to reuse its version if it was never uploaded.

**The trial is never uploaded.** It's packed without the checks, from whatever files are there.

## The desktop app's model packs

`src-tauri/speech-pack/pack.json` (the speech models) and `src-tauri/llm-pack/pack.json` (Gemma) are the only lists of
model files the app downloads (DECISIONS.md D50, D54, D63). Changing either is a change to the app:

- **Each file's `bytes` and `sha256`** come from Hugging Face's own listing at the pinned commit, never from a file
  downloaded through a network you don't trust. `cargo test` checks every URL is pinned.
- **The notices:** a model under a licence not yet in `scripts/notices/models/` needs its full text there (with
  `Name:`, `URL:`, `Text:` and `Retrieved:` lines at the top). Then `npm run notices`, and commit the result.
- **Colleagues download again.** The old files stay usable only by the old version; the new one shows *outdated* and
  deletes them once the new ones are in. Say so in CHANGELOG.md, with the new size.
- Change `version` in `pack.json` whenever its files change.

**A new Gemma file** (another quantisation, or Google's update of this one):
- It is a **new pack id** (`google-gemma-4-26b-a4b-it-q4_0-<n>`), so every colleague who has Gemma downloads another
  14.4 GB. Say so in CHANGELOG.md.
- **The model id stays `gemma-4-26b-a4b`** (`LOCAL_MODEL.id` in `src/providers/llm/modelFacts.ts`), so saved choices of
  Gemma survive. A different model is a new id and a new entry, never the same one.
- **Check its chat template:** print it with `describe.exe --llm-worker --template <gguf>`. If it differs from
  `fixtures/local-llm/chat-template.jinja`, replace the fixture, update its hash in `scripts/make-gemma-fixtures.mjs`,
  run the script, and fix `format.ts` until `format.spec.ts` passes. Then `cargo test -- --ignored the_pages_grammars`.
- `contextTokens` and `replyTokens` are in `pack.json` and repeated in `LOCAL_MODEL`; a spec fails if they differ.

**A new llama.cpp tag** (`src-tauri/llm-runtime.json`): read that tag's `llama.h` again and update
[reference/local-llm.md](reference/local-llm.md#the-pinned-api-b12840) and `llama.rs`'s structs, whose sizes and
offsets the tests check. Rebuild with `npm run desktop:llm-runtime`, run the opt-in tests on the real file, and check
the notices (`make-notices.mjs` stops until `NATIVE_LLM` names the new tag).

## SharePoint

- Upload `DeScribe-v<version>.html` and **keep the previous version's file**, so colleagues can go back if the new
  one has a problem.
- Optionally, keep a stable `DeScribe.html` that is overwritten with each release. Links and bookmarks then always
  get the latest version, and SharePoint's version history keeps the old ones.
- Tell colleagues what changed. The CHANGELOG entry is written for that.

## Saved data across versions

Chromium gives every HTML file opened from disk (`file://`) the same storage. Every version of DeScribe therefore
reads and writes the same saved data:

| What | Where |
|---|---|
| API keys | `localStorage` (remembered) or `sessionStorage` (this tab): `describe.v1.key.elevenlabs`, `describe.v1.key.claude`, `describe.v1.key.gemini`, `describe.v1.key.foundry`. In the desktop app: see below |
| Glossary (versions before Phase 51 only; D97) | `localStorage`: `describe.v1.glossary` |
| Settings | `localStorage`: `describe.v1.prefs` |
| Last transcript | IndexedDB database `describe-v1`, store `keyval`, key `describe.v1.lastTranscript` |

So colleagues' settings and remembered keys carry over to a new version, but not a glossary from before Phase 51, which new versions
don't show. It stays for the older version until **Clear saved data**. They also stay visible to an
older version that someone opens again.

Two consequences:
- Two open tabs share this data, and the last one to save wins. Nothing locks it; the User Guide tells colleagues
  to use one tab.
- Any other HTML file opened from disk can read and change this storage, and use the saved link to the project folder while
  DeScribe has access to it (DECISIONS D3). That's why remembering a key is opt-in, and why the desktop app is the one for
  sensitive interviews. Publish [PRIVACY.md](PRIVACY.md) with the first release that says so.

**The desktop app** has storage of its own, with the same names, except for its keys (DECISIONS D67):
- **Remembered keys** are in Windows Credential Manager, as `Dtype.DeScribe/<provider>`. An update keeps them, and so does
  uninstalling. Unticked ones are in memory only.
- **Version 2.0.0 and earlier** used `localStorage`, as above and with `describe.v1.key.foundry`. A newer version moves those
  keys when it first starts. Going back to 2.0.0 means entering them again.
- **Where an organisation blocks Credential Manager,** remembered keys stay under those `localStorage` names.
- Two more `localStorage` entries hold no key: `describe.v1.rememberKeys` (the checkbox's last choice) and
  `describe.v1.keysUnencrypted` (the keys in `localStorage` are newer than Credential Manager's).
- **Publish [PRIVACY.md](PRIVACY.md)** together with the first release that keeps keys this way.

### Storage migration policy (DECISIONS D18)

Any change to the **shape** of stored data needs one of these:
- a **new namespace**: `describe.v2.*` keys and a `describe-v2` database, so old and new versions don't read each
  other's data; or
- a **migration function** in `src/storage/` that upgrades the old shape when it's read, and leaves data that older
  versions can still read, or is safe for them to ignore.

It also needs a DECISIONS entry. Readers already validate what they load (zod) and fall back to defaults; they never
try to repair it. Adding a new optional preference with a default doesn't count as a shape change.

Data that DeScribe writes back (the project file, transcripts, chats) keeps the fields a build doesn't know, so a new
optional field survives an older build's save (DECISIONS D38). Versions 1.1.0 and earlier still drop such fields.

Project folders are shared too, by colleagues who may run different versions. The same policy applies to their
files (`describe-project.json`, `sessions/`, `chats/`), with each file's `schemaVersion` in place of a namespace
(DECISIONS D40).
