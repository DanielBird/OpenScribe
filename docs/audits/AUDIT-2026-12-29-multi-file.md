# DeScribe — audit of Phase 48 (one session from several recordings), 29 December 2026

A read-only review of [Phase 48](phases/48-multi-file-session.md) (DECISIONS.md D92) for bugs and for problems that make it
harder to change. Nothing in the code was changed while auditing. Every finding below is written down, not fixed.

Line numbers are those of `ff41f64` (branch `phase-48-multi-file-transcribe`), with a clean working tree.

The findings are numbered from MUL-1, so they can't be confused with those of the earlier audits.

**Fixed on 29 December 2026:** all eight findings. Their **Status** lines say how. Line numbers are still those from before
the fixes.

**In short:** three bugs, one of them worth fixing soon (MUL-1), and five maintainability points. No way was found in which a joined
transcript comes out wrong, or in which a finished file is sent twice when it shouldn't be.

## 1. Scope and method

- **Read closely:** the phase file and D92; the domain modules (`joinTranscripts`, `sessionSource`, `speakerMatching`,
  `speakerSamples`, `speakers`); the stores (`job`, `finishedFiles`, `recording`, `probedRecordings`, `playback`,
  `desktopRecording`); the scripts and templates of the components for choosing, ordering, progress, playback and matching;
  `desktop/recordings.ts`; and `shared/recording.rs` without its tests.
- **Read as a diff:** storage, export, the specs' helpers, and the changes to other views.
- **Reproduced:** MUL-1 and MUL-3, with throwaway Playwright specs against the built `dist/describe.html` in Chromium. The suggested
  fix for MUL-1 was emulated in the page, not made in the source. The other findings come from reading the code.
- **Run:** typecheck, lint, the unit tests (4575 passed), the build and `verify:single-file`, `cargo test` (all passed) and the e2e
  specs (273 passed).
- **Verified afterwards,** the same day: every finding was checked against the code again, MUL-1 and MUL-3 were reproduced again, and the
  checks above were rerun with the same results. All eight findings stand. Details of MUL-1 to MUL-4, MUL-7 and MUL-8 were corrected.
- **Not done:** `test:perf`; the desktop app itself; Edge; real recordings or real APIs. The specs and the CSS weren't reviewed in
  depth. The maintainer's checks MS1 to MS4 are still open. MS3 (choosing, dropping and dragging in the desktop app) matters most, as
  no automated test covers it in the real app.

| Severity | Meaning |
|---|---|
| **Medium** | A bug that a user can meet in normal use, or a design that makes a likely change error-prone. |
| **Low** | A bug that needs unusual steps or does little harm, or a small upkeep problem. |

## 2. Summary

| ID | Severity | Area | Finding |
|---|---|---|---|
| MUL-1 | Medium · **Fixed** | Playback | A file can start at the time meant for the file before it |
| MUL-2 | Low · **Fixed** | Desktop app | Files the page refuses can push out the recordings on Setup |
| MUL-3 | Low · **Fixed** | Setup | "Choose up to 20 files." stays after it no longer applies |
| MUL-4 | Medium · **Fixed** | Transcript list | What a row shows is listed by hand for `v-memo`, and nothing checks the list |
| MUL-5 | Low · **Fixed** | Playback store | The state is spread over flags that depend on the order of browser events |
| MUL-6 | Low · **Fixed** | Domain | `sessionSource.ts` has several unrelated jobs |
| MUL-7 | Low · **Fixed** | Rust and the page | The limit of 20 files is written twice, and only comments keep the two in step |
| MUL-8 | Low · **Fixed** | Repository | The phase's commit has unrelated UI work, and one comment is out of date |

## 3. Bugs

### MUL-1 — A file can start at the time meant for the file before it (Medium)

- **Where:** `fillElement` in [playback.ts:130](../src/stores/playback.ts#L130).
- **What:** the store sets the player's `src` and then its time, but the time only if it is above 0. A time set before a file has
  loaded is kept by the browser until one does, and a new `src` doesn't clear it. So if a file never loads, or is replaced before
  it has, the next one starts at the old time.
- **Reproduced,** with a 12-second file 1. The player should start at 0 each time:

  | Steps | Result |
  |---|---|
  | Click a turn 3 s into file 2, which can't be played. Then choose file 1 in the menu | File 1 is at 3 s |
  | The same click. Then replace file 2 with a copy that can be played | The copy is at 3 s |
  | Click a turn 3 s into file 2, and at once the first turn of file 1 | File 1 plays from 3 s, and the turn at 3 s is highlighted |

- **Impact:** the user hears the wrong place. The transcript isn't affected.
- **Why the tests miss it:** in `multi-file.e2e.ts`, playback runs on into the file that can't be played, so it gets there at 0 s and there
  is no old time to keep. In `playback.spec.ts`, the stand-in for the player (`FakeAudio`) sets its time to 0 whenever `src` is set. A browser
  doesn't, so the stand-in hides the bug.
- **Suggestion:** always set `el.currentTime = offset`, also when it is 0. Emulated in the page, this put all three cases right. Add the
  first and the third to the e2e specs. Let `FakeAudio` keep a time set before its file has loaded, as a browser does: then the unit tests
  can catch this too.
- **Status:** Fixed as suggested: the time is always set together with `src`. `FakeAudio` keeps a time as a browser does, and all three cases are
  in the e2e specs. They fail without the fix.

### MUL-2 — Files the page refuses can push out the recordings on Setup (Low)

- **Where:** `Recordings::remember` in [recording.rs:108](../src-tauri/src/shared/recording.rs#L108), with `take` in
  [useFileChooser.ts](../src/ui/composables/useFileChooser.ts) and the drop listener in [FileDrop.vue](../src/ui/components/FileDrop.vue#L88).
- **What:** Rust remembers a choice once WebView2 has taken it, and keeps the latest 64 files. The page can still refuse or ignore it
  afterwards: **Add files…** would go over 20 in all, or the files were dropped beside the zone or while a dialog is open. Those files
  count towards the 64 all the same. So do those of a choice whose order window is then cancelled.
- **Example:** 20 files on Setup and three refused choices of 20 make 80, so the first 16 files on Setup are forgotten.
- **Impact:** desktop app only, with This computer or Microsoft Foundry. The run fails on such a file with "DeScribe can't find this recording
  any more. Choose it again on Setup." ElevenLabs isn't affected, since it is sent the `File` itself. D92 accepts that choosing again and again
  can push out the files of an *earlier run*. It protects those on Setup only from one choice or drop of more than 20 files, which Rust
  refuses before it remembers any, not from several smaller ones.
- **Suggestion:** let the page tell Rust which files it took, and count only those. That needs a new command, with its permission.
  Raising `MAX_KEPT` well above 64 is simpler and makes it unlikely, as an entry is only a token and a path.
- **Not reproduced:** found by reading.
- **Status:** Fixed without either suggestion: Rust no longer limits how many recordings it remembers, so none can be pushed out. They are
  forgotten after 24 hours, as before (D92). Covered in `recording.rs`; not tried in the desktop app.

### MUL-3 — "Choose up to 20 files." stays after it no longer applies (Low)

- **Where:** `failure` in [useFileChooser.ts:26](../src/ui/composables/useFileChooser.ts#L26), shown by `FileDrop.vue`.
- **What:** the message is cleared only by clicking **Choose other files…** (or **Choose files…**), also if nothing is then chosen, or by a
  drop that is taken. `SetupRecordings.vue` owns the recordings, and its **Remove** and
  **Edit order…** don't reach it.
- **Reproduced:** choose one file, then 21, then click **Remove**. The error is still there with nothing chosen. With several
  files on Setup, **Edit order…** followed by **Done** leaves it too.
- **Impact:** an error that is about nothing on the screen.
- **Suggestion:** have `FileDrop` expose a way to clear it, and call that from **Remove** and **Done**. The order window's own
  **Remove** already clears its message.
- **Status:** Fixed. `FileDrop` exposes `clearFailure`, called by **Remove** and by **Edit order…** rather than **Done**, so that **Cancel** is
  covered too. Covered in `SetupRecordings.spec.ts`. Fixed with it: with two pickers in the player's bar,
  one's message stayed after the other had attached files (`AudioBar.spec.ts`).

## 4. Maintainability

### MUL-4 — What a row shows is listed by hand for `v-memo` (Medium)

- **Where:** `memoOf` in [TurnList.vue:94](../src/ui/components/TurnList.vue#L94).
- **What:** a row is rendered again only if something in `memoOf` changes, so everything a row shows must also be in that list. The list
  and the template are apart, and neither the compiler nor ESLint compares them. The phase's Handoff says so too. Two suppressed checks (one
  for `vue-tsc`, one for ESLint) are needed for `v-memo` on a `<template>`. The list by hand is older than this phase, but it was on the
  `TurnItem` itself, right above the props. The phase moved it into a function.
- **Impact:** someone who adds a prop to `TurnItem` and forgets the list gets rows that don't update, with no error. `TurnList.spec.ts`
  covers today's modes only.
- **Suggestion:** make one function return the row's props, bind them with `v-bind`, and use their values as the memo. Then a new prop
  is in both. Check with `test:perf` that a rename stays under its 100 ms.
- **Status:** Fixed by removing `v-memo` and `memoOf`, instead of the suggestion: Vue already skips a `TurnItem` whose props haven't changed. Both
  suppressed checks are gone. `TurnList.spec.ts` checks which turns each change renders. Renames take as long as before at 4×
  (TESTING.md).

### MUL-5 — The playback store's state is spread over flags (Low)

- **Where:** [playback.ts](../src/stores/playback.ts), 429 lines.
- **What:** `playing`, `started`, `stopAt`, `followPaused`, `fileIndex` and `audioUrl` together say what the player is doing, and
  the audio element has a state of its own. Which combinations are valid depends on the order in which the browser fires `pause`,
  `ended` and `error`, and on what it keeps when `src` changes. The comments explain this well, but the code can't enforce it.
- **Impact:** it is the riskiest part of the phase to change. MUL-1 comes from one such assumption.
- **Suggestion:** fix MUL-1 first. If the store grows again, move the element (`src`, time, play, and its events) into a module of its
  own with a few operations, and leave attaching files and following the transcript in the store.
- **Status:** Fixed as suggested. `stores/playback/player.ts` has the element, and one value says whether it is stopped, starting or playing, and
  where it is to stop. `playback.spec.ts` passes unchanged. A stretch in a file longer than its length on the clock now stops on time.

### MUL-6 — `sessionSource.ts` has several unrelated jobs (Low)

- **Where:** [sessionSource.ts](../src/domain/sessionSource.ts).
- **What:** it has the session's name, the limits, the running clock, recognising attached files, the rows of Output's list, and sorting by
  name. They share only that they concern several recordings.
- **Suggestion:** move `matchFiles` and `withFileBreaks`, with their types, to modules of their own. The rest can stay.
- **Status:** Fixed as suggested: `matchFiles` is in `fileMatching.ts` and `withFileBreaks` in `transcriptRows.ts`, unchanged.

### MUL-7 — The limit of 20 files is written twice (Low)

- **Where:** `MAX_SESSION_FILES` in [sessionSource.ts:17](../src/domain/sessionSource.ts#L17) and `MAX_CHOSEN` in
  [recording.rs:39](../src-tauri/src/shared/recording.rs#L39).
- **What:** only a comment beside each says to keep them in step. The same goes for the lists of media extensions in `filecheck.ts` and
  `recording.rs`, which are older than this phase.
- **Impact:** if only the page's limit is raised, the desktop app refuses the larger choice, and the message names the page's limit.
- **Suggestion:** a small spec that reads both files and compares the values. The extension lists differ on purpose by `amr`, which only
  Rust has.
- **Status:** Fixed as suggested. `scripts/rustConstants.spec.ts` compares the limit and the extensions, with `amr` as the one difference, and fails
  if it can't find a constant.

### MUL-8 — Unrelated UI work in the phase's commit, and an outdated comment (Low)

- **What:**
  - `ff41f64` also changes the footer and its Settings button (`App.vue`, `SettingsButton.vue`, `StepFooter.vue`,
    `useFooterSteps.ts`, `HomeView.vue`), the look of the project page (`ProjectView.vue`, `SessionList.vue`, `ChatList.vue`, `ChatPane.vue`), and Foundry's
    choice on Setup. AGENTS.md hard rule 10 asks for one phase at a time. The Handoff mentions none of it. D91 records
    the footer's button and the step buttons beside it, but not the project page's new look.
  - On Setup, **Set up in Settings** was a button that opened Settings. It is now a tooltip on the greyed-out choice, so that direct way
    is gone. USER_GUIDE.md describes the tooltip, so it looks deliberate, but no decision records it. It also
    departs from Phases 42 and 44, whose acceptance criteria say that Setup links or leads to Settings.
  - [useModalDialog.ts:7](../src/ui/composables/useModalDialog.ts#L7) says it is for ConfirmDialog and BriefDialog. `BriefVersionsDialog`
    and `ReplaceDialog` used it before this phase, and now the order window and the matching dialog do too.
- **Impact:** the history is harder to follow, and the unrelated changes can't be reverted alone.
- **Suggestion:** name the unrelated changes in the Handoff, record the tooltip in DECISIONS.md, and correct the comment.
- **Status:** Fixed as suggested: the Handoff names the unrelated changes, D93 records the tooltip, and the comment is corrected. The reason for the
  tooltip isn't recorded anywhere.

## 5. Suggested order

1. MUL-1, with its e2e tests.
2. MUL-3 and MUL-7, which are small.
3. MUL-2, before the desktop app is released with this phase.
4. MUL-4 the next time `TurnList.vue` or `TurnItem.vue` changes. MUL-5 and MUL-6 when that code is next worked on.
5. MUL-8: a few lines of text.
