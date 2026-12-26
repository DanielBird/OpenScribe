# DeScribe — maintainability audit, 26 December 2026

A read-only review of the whole codebase for problems that make it harder or riskier to change. Minor issues were left
out on purpose. Nothing in the code was changed while auditing. Every finding below is written down, not fixed.

Line numbers are those of `53b7133` (branch `Refactoring`). The working tree had uncommitted security fixes at the time.
In the files cited here, they have since moved lines only in `settings.ts`, by two from line 383 on.

The findings are numbered from MNT-1, so they can't be confused with those of the earlier audits.

## 1. Scope and method

- **Read closely:** the stores for settings, the transcript, the pipeline, translation, jobs, summary editing, the project,
  the speech models and Gemma; `folderSave.ts`; `providers/index.ts` and `providers/llm/models.ts`; the scripts of
  `SessionSearch.vue` and of the two model sections in Settings; `stt/commands.rs`, `llm/commands.rs`, `shared/runs.rs` and
  `lib.rs`; `eslint.config.js`, `vite.config.ts`, `release.mjs` and `pack-desktop.mjs`.
- **Sampled:** the rest, by size, by how often each file changed in the last 150 commits, by imports between layers, and with
  a throwaway script that looked for repeated blocks of code.
- **Reproduced:** MNT-2, by linting short snippets under made-up file names, with two forbidden imports that ESLint does
  reject as a control. The other findings come from reading the code.
- **Not done:** no test suite was run, and neither app was started. The specs, the CSS and the summary editor
  (`src/ui/editor/`) were not reviewed in depth.

| Severity | Meaning |
|---|---|
| **High** | A release can go out with a fault that the project's own checks would have caught. |
| **Medium** | A design flaw that makes a likely change error-prone, or needs the same change in several places. |

## 2. Summary

| ID | Severity | Area | Finding |
|---|---|---|---|
| MNT-1 | High | Release | A desktop package can be built without running any tests |
| MNT-2 | Medium | Architecture | ESLint doesn't enforce all the layering rules that AGENTS.md says it does |
| MNT-3 | Medium | Transcript store | Every edit handles its own saving, and two repeat a rule about stale English |
| MNT-4 | Medium | Settings store | One store has too many responsibilities, and a preference is defined in about five places |
| MNT-5 | Medium | Models on this computer | Download and removal are written twice, in each layer |
| MNT-6 | Medium | Search UI | `SessionSearch.vue` mixes the search with an animation engine |

## 3. Findings

### MNT-1 — A desktop package can be built without running any tests (High)

- **Where:** [pack-desktop.mjs](../scripts/pack-desktop.mjs), compared with [release.mjs](../scripts/release.mjs).
- **What:**
  - `npm run release` (the HTML file) refuses uncommitted changes, and runs typecheck, lint, the unit tests, the notices
    check, the build, `verify:single-file` and the e2e specs.
  - `npm run desktop:pack` (the MSIX for the Store) checks the engines' files and the notices, then builds. The build
    includes a type check. It doesn't run lint, the unit tests or `cargo test`, and it accepts uncommitted changes.
  - No script runs `cargo test` as part of a release, and the repository has no CI workflow.
  - Playwright opens only the HTML file. What the desktop app adds is covered by unit tests, `cargo test` and the manual
    checklists in [reference/desktop.md](reference/desktop.md).
- **Impact:** whether the package was tested depends on the maintainer remembering to. The package also can't be traced to
  a commit.
- **Suggestion:** move the clean-tree check and the shared checks into one module that both scripts use, and add
  `cargo test` for the desktop package. Keep a way to pack without them for local trials (`--sign`), clearly marked as not
  for the Store. A CI workflow that runs the same checks could follow.

### MNT-2 — ESLint doesn't enforce all the layering rules (Medium)

- **Where:** [eslint.config.js](../eslint.config.js); [AGENTS.md](../AGENTS.md), hard rule 4, which says that ESLint enforces
  the import side of the rules.
- **What:** each of these forbidden imports passes:

  | From | Import | Why it passes |
  |---|---|---|
  | `src/ui/` | `'../../storage/folder'` | No block restricts the UI's imports from storage |
  | `src/domain/` | `'../desktop/ipc'` | The domain block doesn't list `desktop` |
  | `src/domain/` | `'../providers'` | The pattern `**/providers/**` doesn't match the bare folder |

  - `'../providers/index'` is rejected, so the third gap depends only on how the import is written. Three stores already
    use the short form, where it is allowed.
  - `src/storage/` may also import from `src/stores/`. No written rule forbids that, but it would reverse the layers.
  - ESLint replaces a rule's options for each file instead of merging them, so seven blocks repeat the same restrictions
    by hand. A restriction left out of one block is lost without a warning.
- **Impact:** contributors, coding agents included, are told that a check protects the layers when it doesn't. Little has
  slipped through so far: the only imports found are two type-only ones, of `FileStat`, in `BriefDialog.vue` and
  `BriefVersionsDialog.vue`.
- **Suggestion:** build the blocks with one helper that always adds the common restrictions, and match bare folders too. Add
  the UI and storage blocks. Add a spec that lints a list of forbidden imports, as `src-tauri/tests/layering.rs` does for
  the Rust side. Export `FileStat` from a store, or move it, for the two dialogs.

### MNT-3 — Every transcript edit handles its own saving (Medium)

- **Where:** [transcript.ts](../src/stores/transcript.ts).
- **What:**
  - **Saving:** eight functions replace the document: `setTranslation`, `renameSpeaker`, `setTurnSpeaker`, `mergeSpeakers`,
    `undoMergeSpeakers`, `editTurnText`, `replaceMatches` and `deleteTurns`. Each must then call `scheduleSave`, or set
    `folderUnsaved` itself and call `saveNow`. Nothing makes them do so.
  - **Stale English:** a translation from before D39 must be given its `sourceHashes` before a turn's text changes. That
    rule is written twice, at [line 286](../src/stores/transcript.ts#L286) and
    [line 377](../src/stores/transcript.ts#L377).
  - **Text logic in the store:** [`replaceMatches`](../src/stores/transcript.ts#L305) is about 80 lines, nearly all of it
    pure. The same job for a summary is in `src/domain/summaryReplace.ts`, and deleting turns and merging speakers are in
    `src/domain/` too.
- **Impact:** a new edit that misses a step may not reach the project folder. One that changes text without the
  `sourceHashes` step can show outdated English as current. Neither would fail a type check.
- **Suggestion:** one private `commit(next, { save: 'now' | 'later' })` that replaces the document, marks it unsaved and saves
  it. Move the replacement, and a `withTurnText` that keeps the `sourceHashes` rule, to `src/domain/`. The store's public
  functions stay as they are, so the existing specs cover the change.

### MNT-4 — The settings store has too many responsibilities (Medium)

- **Where:** [settings.ts](../src/stores/settings.ts), 901 lines. 27 files other than specs name it, and it changed more
  often than any other source file in the last 150 commits.
- **What:**
  - It holds the API keys and their checks, the preferences, the graphics cards for two engines, the Foundry setup, the
    language rules, the chat author, the selected recording with its duration check, and Setup's validation.
  - The recording and the number of speakers belong to one run. They aren't settings, and aren't saved.
  - A preference is defined in about five places: [`PrefsSchema`](../src/stores/settings.ts#L79), its ref, the watcher that
    saves it, [`resetPrefs`](../src/stores/settings.ts#L722) and the returned object.
- **Impact:** unrelated changes meet in one file. A preference left out of `resetPrefs` keeps its old value after **Clear
  saved data** until the app is reloaded, and the types don't catch it.
- **Suggestion:** in steps, each on its own:
  1. Move the recording, the number of speakers and Setup's validation to a store of their own.
  2. Move the keys and their checks to a module that the store puts together, as `stores/project/` does.
  3. Do the same for the graphics cards.
  4. Define the simple preferences in one table that loads, saves and resets them.

### MNT-5 — Downloading and removing models is written twice (Medium)

- **Where and what:** the speech models and Gemma have the same life cycle (status, download, progress, cancel, removal),
  with its own copy in each layer:

  | Layer | Speech models | Gemma |
  |---|---|---|
  | Settings | [SpeechPackSection.vue](../src/ui/components/SpeechPackSection.vue) | [LocalModelSection.vue](../src/ui/components/LocalModelSection.vue) (about 200 lines the same) |
  | Store | [speechPack.ts](../src/stores/speechPack.ts) | [localModel.ts](../src/stores/localModel.ts) (about 97 lines the same) |
  | Bridge | [transcription/local/bridge.ts](../src/providers/transcription/local/bridge.ts) | [llm/local/bridge.ts](../src/providers/llm/local/bridge.ts) |
  | Rust | `DownloadHeld`, `begin_download` in [stt/mod.rs](../src-tauri/src/stt/mod.rs), `status_now` in [stt/commands.rs](../src-tauri/src/stt/commands.rs) | `LlmDownloadHeld`, `begin_download` and `status_now` in [llm/commands.rs](../src-tauri/src/llm/commands.rs) |

  Gemma's TypeScript also takes its download errors, and its credits, from the speech provider
  (`providers/transcription/local/`). DES-1 of [AUDIT-2026-12-21.md](AUDIT-2026-12-21.md) removed that kind of link between
  the features on the Rust side.
- **Impact:** a fix to downloading above the shared Rust code in `packs/` has to be made twice, and a third model would
  mean a third copy.
- **Suggestion:** one factory for the pack stores, one component for the section, with slots for what differs, and one
  holder for a download's place in `packs/`. Put the TypeScript code both use in a neutral folder. Keep the real
  differences as options: Gemma's check of the finished file, ending its worker first, its need for a graphics card, and
  the speech models' wait for a cancelled run.

### MNT-6 — `SessionSearch.vue` mixes the search with an animation engine (Medium)

- **Where:** [SessionSearch.vue](../src/ui/components/SessionSearch.vue), 897 lines, 486 of them script.
- **What:**
  - One component does the search and its delay, paging, outdated results, snippets, copying, opening a transcript, and
    animations measured by hand.
  - [`toggle`](../src/ui/components/SessionSearch.vue#L281) and [`showAll`](../src/ui/components/SessionSearch.vue#L373)
    depend on the exact order of measuring, changing state and waiting for the page to update.
  - [`copy`](../src/ui/components/SessionSearch.vue#L444) repeats [useCopy.ts](../src/ui/composables/useCopy.ts), its messages
    included. `QuoteCard.vue` already uses that composable.
- **Impact:** a change to the results' markup can break the animation, and the reverse. A change to how copying works has
  to be made twice.
- **Suggestion:** a `SearchHit.vue` for one hit, using `useCopy`, and a composable for opening and closing a quote. The search,
  paging and outdated results stay in `SessionSearch.vue`.

## 4. Checked and found sound

- **The earlier splits have held:** the project store is still put together from `stores/project/`, the chat store from
  `stores/chat/`, and the Rust features don't name each other (`src-tauri/tests/layering.rs`).
- **A new provider can't be half added:** the compiler asks for its setup and its factories (`providers/index.ts`), and each
  model's facts are in one record (`models.ts`).
- **The pipeline and the Translate dialog** each manage their own run, but share the translation itself and how a request is
  set up. What is left in common is small, and their states differ.
- **The desktop commands** are listed in three places, and a test checks that they agree (`lib.rs`).

## 5. Suggested order

1. **MNT-1** and **MNT-2:** both are small, touch little app code, and make the rest safer.
2. **MNT-3:** a mistake there can lose a user's edits.
3. **MNT-4**, starting with the recording, which is the easiest part to separate.
4. **MNT-5:** before the next change to downloading, or a third model.
5. **MNT-6:** with the next change to the search results.
