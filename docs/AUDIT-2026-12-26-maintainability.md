# DeScribe — maintainability audit, 26 December 2026

A read-only review of the whole codebase for problems that make it harder or riskier to change. Minor issues were left
out on purpose. Nothing in the code was changed while auditing. Every finding below is written down, not fixed.

Line numbers are those of `53b7133` (branch `Refactoring`). The working tree had uncommitted security fixes at the time.
They are now committed (`f454381`). In the files cited here, they moved lines only in `settings.ts`, by two from line 383
on.

The findings are numbered from MNT-1, so they can't be confused with those of the earlier audits.

**Verified the same day:** each finding was checked again against the code. All six stand, with the same severities. Each
has a **Verified** line saying how it was checked. What changed:
- **MNT-1** is wider: `desktop:pack` also skips the check of the desktop app's content security policy, and replaces a
  package of the same version.
- **MNT-2:** more forbidden imports pass than the three first listed, and one of those three isn't named by the written rule.
- **MNT-3:** the impact is narrower. A later edit, a restart or a changed project often saves what was missed, and only
  translations from before D39 can go wrong.
- **MNT-4:** a forgotten preference can also come back after a restart. The repository had 86 commits, not 150.
- **MNT-5:** the download commands in Rust are also written twice, and Gemma also gets its list of graphics cards through
  the speech provider.
- **MNT-6:** tests cover the opening and closing, so a break there would probably be caught. It is the weakest of the six.

## 1. Scope and method

- **Read closely:** the stores for settings, the transcript, the pipeline, translation, jobs, summary editing, the project,
  the speech models and Gemma; `folderSave.ts`; `providers/index.ts` and `providers/llm/models.ts`; the scripts of
  `SessionSearch.vue` and of the two model sections in Settings; `stt/commands.rs`, `llm/commands.rs`, `shared/runs.rs` and
  `lib.rs`; `eslint.config.js`, `vite.config.ts`, `release.mjs` and `pack-desktop.mjs`.
- **Sampled:** the rest, by size, by how often each file changed in the repository's 86 commits, by imports between
  layers, and with a throwaway script that looked for repeated blocks of code.
- **Reproduced:** MNT-2, by linting short snippets under made-up file names, with two forbidden imports that ESLint does
  reject as a control. The other findings come from reading the code.
- **Run when verifying:** ESLint on 23 snippets (MNT-2); a line-by-line comparison of the copies in MNT-5; `cargo test` for
  the layering test only; and the specs of the settings and transcript stores and of `SessionSearch.vue` (276 passed).
- **Not done:** no full test suite was run, no package was made, and neither app was started. The specs, the CSS and the
  summary editor (`src/ui/editor/`) were not reviewed in depth.

| Severity | Meaning |
|---|---|
| **High** | A release can go out with a fault that the project's own checks would have caught. |
| **Medium** | A design flaw that makes a likely change error-prone, or needs the same change in several places. |

## 2. Summary

| ID | Severity | Area | Finding |
|---|---|---|---|
| MNT-1 | High · **Fixed** | Release | A desktop package can be built without running any tests |
| MNT-2 | Medium · **Fixed** | Architecture | ESLint doesn't enforce all the layering rules that AGENTS.md says it does |
| MNT-3 | Medium · **Fixed** | Transcript store | Every edit handles its own saving, and two repeat a rule about stale English |
| MNT-4 | Medium · **Fixed** | Settings store | One store has too many responsibilities, and a preference is defined in about five places |
| MNT-5 | Medium · **Fixed** | Models on this computer | Download and removal are written twice, in each layer |
| MNT-6 | Medium · **Fixed** | Search UI | `SessionSearch.vue` mixes the search with an animation engine |

## 3. Findings

### MNT-1 — A desktop package can be built without running any tests (High)

- **Where:** [pack-desktop.mjs](../scripts/pack-desktop.mjs), compared with [release.mjs](../scripts/release.mjs).
- **What:**
  - `npm run release` (the HTML file) refuses uncommitted changes, and runs typecheck, lint, the unit tests, the notices
    check, the build, `verify:single-file` and the e2e specs.
  - `npm run desktop:pack` (the MSIX for the Store) checks the engines' files and the notices, then builds. The build
    includes a type check. It doesn't run lint, the unit tests or `cargo test`, and it accepts uncommitted changes.
  - It doesn't run `verify:single-file` either. That script is the only check that the desktop app's content security policy
    (`tauri.conf.json`) allows just the agreed hosts and no `unsafe-eval` (AGENTS.md, hard rule 2).
  - `npm run release` also needs a dated CHANGELOG entry, and never replaces a released file. `desktop:pack` asks for no
    entry, and replaces a package of the same version.
  - No script runs `cargo test` as part of a release, and the repository has no CI workflow.
  - Playwright opens only the HTML file. What the desktop app adds is covered by unit tests, `cargo test` and the manual
    checklists in [reference/desktop.md](reference/desktop.md).
  - [RELEASING.md](RELEASING.md) has no steps for releasing the desktop package.
- **Impact:** whether the package was tested depends on the maintainer remembering to. The package also can't be traced to
  a commit.
- **Suggestion:** move the clean-tree check and the shared checks into one module that both scripts use, and add
  `cargo test` and the policy check for the desktop package. Refuse to replace a package meant for the Store. Keep a way to
  pack without them for local trials (`--sign`), clearly marked as not for the Store. Add the desktop steps to
  RELEASING.md. A CI workflow that runs the same checks could follow.
- **Verified:** by reading both scripts, `package.json`, `verify-single-file.mjs`, the Playwright configuration and
  RELEASING.md. There is no `.github/` folder or other CI configuration.
- **Status:** Fixed on 26 December 2026 as suggested (DECISIONS.md D84). Both scripts use `scripts/releaseChecks.mjs`, covered in
  `releaseChecks.spec.ts`. A `--sign` package now has `-trial` in its name, so it can't replace one for the Store. The
  `.sha256` names the commit. There is still no CI workflow.

### MNT-2 — ESLint doesn't enforce all the layering rules (Medium)

- **Where:** [eslint.config.js](../eslint.config.js); [AGENTS.md](../AGENTS.md), hard rule 4, which says that ESLint enforces
  the import side of the rules.
- **What:** each of these imports passes:

  | From | Import | Why it passes |
  |---|---|---|
  | `src/ui/` | `'../../storage/folder'`, `'../../storage/secrets'` | No block restricts the UI's imports from storage |
  | `src/domain/` | `'../providers'` | The pattern `**/providers/**` doesn't match the bare folder |
  | `src/features/` | `'../providers/llm/claude'` | The rule allows only provider interfaces, but the block doesn't mention providers |
  | `src/domain/` | `'../desktop/ipc'`, `'../media/probeDuration'` | The domain block lists neither folder |
  | any layer | `await import('…')`, `import('…').SomeType` | `no-restricted-imports` checks only import and export statements |

  - The first three go against the rule as written. Rule 4 calls the domain "pure TypeScript", but names neither
    `desktop` nor `media`, so the fourth is a gap in the rule too.
  - `'../providers/index'` is rejected, so the gap for `'../providers'` depends only on how the import is written. Three stores already
    use the short form, where it is allowed. `providers/` is the only one of these folders with an `index.ts`, so the others
    can't be imported this way.
  - `src/storage/` may also import from `src/stores/`, `src/ui/` and `vue`. No written rule forbids that, but it would
    reverse the layers.
  - ESLint replaces a rule's options for each file instead of merging them, so seven blocks repeat the same restrictions
    by hand. A restriction left out of one block is lost without a warning.
- **Impact:** contributors, coding agents included, are told that a check protects the layers when it doesn't. Little has
  slipped through so far: the only imports found are two type-only ones, of `FileStat`, in `BriefDialog.vue` and
  `BriefVersionsDialog.vue`. In `src/features/`, only specs import a provider itself, and app code has no `import()`.
- **Suggestion:** build the blocks with one helper that always adds the common restrictions, and match bare folders too.
  Add the UI and storage blocks, limit the features to the provider files they may use, and add the missing folders to
  rule 4 as well. Forbid `import()` between layers with `no-restricted-syntax`. Add a spec that lints a list of
  forbidden imports, as `src-tauri/tests/layering.rs` does for the Rust side. Export `FileStat` from a store, or move
  it, for the two dialogs.
- **Verified:** by linting each import above with the project's configuration, and `'../providers/index'` and
  `'../storage/folder'` from the domain as controls, which are rejected. The existing imports were searched for by layer.
- **Status:** Fixed on 26 December 2026 as suggested (DECISIONS.md D85). `import()` is forbidden in all app code, not only
  between layers. The two dialogs take `FileStat` from the project store. Covered in `scripts/layering.spec.ts`.
  A review the same day closed four more gaps: providers from the UI, paths that aren't relative, `src/lib/` and
  `src/testing/`, and `import()` in templates.

### MNT-3 — Every transcript edit handles its own saving (Medium)

- **Where:** [transcript.ts](../src/stores/transcript.ts).
- **What:**
  - **Saving:** eight functions replace the document: `setTranslation`, `renameSpeaker`, `setTurnSpeaker`, `mergeSpeakers`,
    `undoMergeSpeakers`, `editTurnText`, `replaceMatches` and `deleteTurns`. Each must then call `scheduleSave`, or set
    `folderUnsaved` itself and call `saveNow`. Nothing makes them do so.
  - **Stale English:** a translation from before D39 must be given its `sourceHashes` before a turn's text changes. That
    rule is written twice, in `editTurnText` at [line 286](../src/stores/transcript.ts#L286) and
    `replaceMatches` at [line 377](../src/stores/transcript.ts#L377).
  - **Text logic in the store:** [`replaceMatches`](../src/stores/transcript.ts#L305) is about 80 lines, nearly all of it
    pure. The same job for a summary is in `src/domain/summaryReplace.ts`, and deleting turns and merging speakers are in
    `src/domain/` too.
- **Impact:** neither mistake would fail a type check.
  - **A new edit that misses the saving step** stays unsaved, and `unsavedInProject` doesn't warn about it. It isn't always
    lost: every save writes the whole transcript, so the next edit saves it too, and `syncLink` saves a transcript whose text
    differs from its file when the project's sessions change or the app restarts. It is lost if the user opens another
    transcript first, or closes the app before the browser has a copy.
  - **One that changes text without the `sourceHashes` step** shows outdated English as current, but only for a translation
    from before D39. Newer ones always have their hashes.
- **Suggestion:** one private `commit(next, { save: 'now' | 'later' })` that replaces the document, marks it unsaved and
  saves it. Move the replacement, and a `withTurnText` that keeps the `sourceHashes` rule, to `src/domain/`. The store's
  public functions stay as they are, so the existing specs cover the change. `commit` is for edits only: `setDoc`,
  `loadAutosave`, `clear` and **Reload** also replace the document, but must not mark it unsaved.
- **Verified:** by reading the store, `folderSave.ts` and `domain/translation.ts`. Six of the eight functions call
  `scheduleSave`; `setTranslation` and `deleteTurns` set `folderUnsaved` themselves. The specs test the `sourceHashes` step
  in both places.
- **Status:** Fixed on 26 December 2026 as suggested (DECISIONS.md D86), with two functions, `commit` and `commitNow`, in
  place of the `save` option. The text logic is in `domain/turnText.ts` and `domain/transcriptReplace.ts`.
  `transcriptLink.spec.ts` checks for each of the eight edits that it counts as unsaved until the file has it. The store's
  own specs didn't change.

### MNT-4 — The settings store has too many responsibilities (Medium)

- **Where:** [settings.ts](../src/stores/settings.ts), 901 lines. 27 files other than specs name it, and it changed more
  often than any other source file: in 19 of the repository's 86 commits.
- **What:**
  - It holds the API keys and their checks, the preferences, the graphics cards for two engines, the Foundry setup, the
    language rules, the chat author, the selected recording with its duration check, and Setup's validation.
  - The recording and the number of speakers belong to one run. They aren't settings, and aren't saved.
  - A preference is defined in about five places: [`PrefsSchema`](../src/stores/settings.ts#L79), its ref, the watcher that
    saves it, [`resetPrefs`](../src/stores/settings.ts#L722) and the returned object.
- **Impact:** unrelated changes meet in one file. A preference left out of `resetPrefs` keeps its old value after **Clear
  saved data** until the app is reloaded, and the types don't catch it. Nor does the spec of `resetPrefs`, which lists the
  preferences by hand. If the preference shares its watcher with others, as `zeroRetention` does with the language, the next
  change to one of those saves the old value again, and it survives a restart. None is left out today.
- **Suggestion:** in steps, each on its own:
  1. Move the recording, the number of speakers and Setup's validation to a store of their own. It reads the settings
     store, which must then also return `engineChecking`. Only `job.ts`, `SetupView.vue` and `GlossaryView.vue` use this
     part.
  2. Move the keys and their checks to a module that the store puts together, as `stores/project/` does.
  3. Do the same for the graphics cards.
  4. Define the simple preferences in one table that loads, saves and resets them.
- **Verified:** by reading the store and its spec, and by counting its uses and commits with `grep` and `git log`.
- **Status:** Fixed on 26 December 2026 in the four steps suggested (DECISIONS.md D87): `stores/recording.ts`, and `keys.ts`,
  `devices.ts` and `prefs.ts` in `stores/settings/`. The table has every preference, not only the simple ones, so that none can
  be left out of the reset. `prefs.spec.ts` checks each one. `settings.ts` went from 903 lines to 313. Foundry's setup, the
  language rules and the chat author are still in it. A review the same day found two faults in how the new table saved, both
  fixed: a first translation with Opus in Foundry came back as Sonnet after a restart, and a language changed by the rules at
  start wasn't stored.

### MNT-5 — Downloading and removing models is written twice (Medium)

- **Where and what:** the speech models and Gemma have the same life cycle (status, download, progress, cancel, removal),
  with its own copy in each layer:

  | Layer | Speech models | Gemma |
  |---|---|---|
  | Settings | [SpeechPackSection.vue](../src/ui/components/SpeechPackSection.vue) | [LocalModelSection.vue](../src/ui/components/LocalModelSection.vue) (about 210 lines the same, styles included) |
  | Store | [speechPack.ts](../src/stores/speechPack.ts) | [localModel.ts](../src/stores/localModel.ts) (about 97 lines the same) |
  | Bridge | [transcription/local/bridge.ts](../src/providers/transcription/local/bridge.ts) | [llm/local/bridge.ts](../src/providers/llm/local/bridge.ts) (about 86 lines the same) |
  | Rust | `DownloadHeld`, `begin_download` in [stt/mod.rs](../src-tauri/src/stt/mod.rs), `status_now` and the download and removal commands in [stt/commands.rs](../src-tauri/src/stt/commands.rs) | `LlmDownloadHeld`, `begin_download`, `status_now` and the same commands in [llm/commands.rs](../src-tauri/src/llm/commands.rs) |

  Gemma's TypeScript also takes its download errors, and its credits, from the speech provider
  (`providers/transcription/local/`). Its list of graphics cards comes from there too: `refreshDevices` in `settings.ts` asks
  the speech bridge for both. DES-1 of [AUDIT-2026-12-21.md](AUDIT-2026-12-21.md) removed that kind of link between
  the features on the Rust side.
- **Impact:** a fix to downloading above the shared Rust code in `packs/` has to be made twice, and a third model would
  mean a third copy.
- **Suggestion:** one factory for the pack stores, one component for the section, with slots for what differs, and one
  holder for a download's place in `packs/`. Put the TypeScript code both use in a neutral folder. Keep the real
  differences as options: Gemma's check of the finished file, ending its worker first, its need for a graphics card, and
  the speech models' wait for a cancelled run. Two things to watch:
  - The speech models' `begin_download` takes the download's place while it holds the lock on runs, so that a run can't start
    in between. A shared holder must keep that.
  - The shared TypeScript code must do no work at import (AGENTS.md, hard rule 1), or it ends up in the web build.
- **Verified:** by comparing the three pairs of TypeScript files line by line, blank lines left out, and by reading both
  sides in Rust.
- **Status:** Fixed on 26 December 2026 as suggested (DECISIONS.md D88). The TypeScript code both use is in `providers/packs/`,
  and ESLint keeps `providers/llm/` from importing the speech provider. The list of graphics cards still comes from the speech
  bridge, because the speech engine's worker is what finds them.

### MNT-6 — `SessionSearch.vue` mixes the search with an animation engine (Medium)

- **Where:** [SessionSearch.vue](../src/ui/components/SessionSearch.vue), 897 lines, 486 of them script.
- **What:**
  - One component does the search and its delay, paging, outdated results, snippets, copying, opening a transcript, and
    animations measured by hand.
  - [`toggle`](../src/ui/components/SessionSearch.vue#L281) and [`showAll`](../src/ui/components/SessionSearch.vue#L373)
    depend on the exact order of measuring, changing state and waiting for the page to update.
  - [`copy`](../src/ui/components/SessionSearch.vue#L444) repeats [useCopy.ts](../src/ui/composables/useCopy.ts), its
    messages and its delay included. `QuoteCard.vue` already uses that composable.
- **Impact:** a change to the results' markup can break the animation, and the reverse. `SessionSearch.spec.ts` and
  `project.e2e.ts` cover opening, closing and **Show all**, so a break would probably be noticed: the cost is mostly in
  understanding the file. A change to how copying works has to be made twice.
- **Suggestion:** a `SearchHit.vue` for one hit, using `useCopy`, and a composable for opening and closing a quote. The
  search, paging and outdated results stay in `SessionSearch.vue`. So must which quote is open, since opening one closes
  another. With one `useCopy` for each hit, several could show the text to copy by hand at once, and each would need its
  own status line for screen readers. Today there is one of each.
- **Verified:** by reading the component, `useCopy.ts`, `QuoteCard.vue` and the tests.
- **Status:** Fixed on 26 December 2026 (DECISIONS.md D89): `SearchHit.vue` shows one hit, `useOpenQuote.ts` opens and closes
  a quote, `motion.ts` has the animation of **Show all**, and `useCopies` in `useCopy.ts` does the copying for a list.
  `SessionSearch.vue` went from 897 lines to 465. A fault was found and fixed on the way: a hit left open stayed as tall
  when a new search found it again, with empty lines under its snippet.

## 4. Checked and found sound

Checked again when verifying, by reading; for the Rust features, by running their layering test.

- **The earlier splits have held:** the project store is still put together from `stores/project/`, the chat store from
  `stores/chat/`, and the Rust features don't name each other (`src-tauri/tests/layering.rs`).
- **A new provider can't be half added:** the compiler asks for its setup and its factories (`providers/index.ts`), and each
  model's facts are in one record (`models.ts`).
- **The pipeline and the Translate dialog** each manage their own run, but share the translation itself and how a request is
  set up. What is left in common is small, and their states differ.
- **The desktop commands** are listed in three places, and a test checks that they agree (`lib.rs`).

## 5. Suggested order

1. ~~MNT-1~~ (fixed) and ~~MNT-2~~ (fixed): both are small, touch little app code, and make the rest safer.
2. ~~MNT-3~~ (fixed): a mistake there could lose a user's edits.
3. ~~MNT-4~~ (fixed): a forgotten preference could survive **Clear saved data**.
4. ~~MNT-5~~ (fixed): before the next change to downloading, or a third model.
5. ~~MNT-6~~ (fixed): with the next change to the search results.
