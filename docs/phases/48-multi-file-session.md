# Phase 48 — One session from several recordings

**Goal:** an interview is sometimes recorded in several files. On Setup, a colleague chooses one file, as today, or several. With
several, a window asks for their order and the session's name. DeScribe transcribes the files one after another and joins the
results into one transcript, which can then be played, edited, translated, exported and added to a project like any other. Both
builds get it, with all three engines.

A run with one file doesn't change.

**Status of the plan:** planned on 2026-12-28 from the maintainer's request and their answers to eight questions (below).
All nine tasks are built; the maintainer's checks MS1 to MS4 are open (see Handoff). Where D92 differs from this file, D92 counts. The decisions after those answers are the planner's, and the maintainer can change them. They become
DECISIONS.md **D92** (the last one taken is D91). All UI text here is a draft (D13).

**Depends on:** Phases 34 (the recording from Rust), 42 and 44 (Foundry's two routes), 45 (merging speakers). Branch
`phase-48-multi-file-transcribe`, which exists and starts from the tip of `Refactoring`: on 2026-12-28 `main` is 27 commits behind it, so
`Refactoring` goes into `main` first.

**Size:** large. Tasks 1 to 3 have no UI and are covered by unit tests. Tasks 4 to 8 each leave a working app. Good places to
stop between sessions are after tasks 3 and 6.

**Coding best practices:** follow the SOLID principles. Don't commit: the maintainer does.

**Read first:**
- AGENTS.md, rules 1, 4, 5, 7, 8 and 9;
- DECISIONS.md **D10** (one file per run, which this replaces in part), D13, D17, D18, D38, **D53** (the recording from Rust), D69,
  **D72** (merging speakers), D77, D86 (`commit`), D87 (the recording's store), T3, T4;
- `src/domain/`: `transcript.ts`, `buildTranscriptDoc.ts`, `segmentation.ts`, `speakers.ts`, `playback.ts`, `sessionFiles.ts`;
- `src/stores/`: `recording.ts`, `job.ts`, `playback.ts`, `transcript.ts`, `desktopRecording.ts`, `savedData.ts`;
- `src/ui/`: `views/SetupView.vue`, `views/OutputView.vue`, `components/FileDrop.vue`, `AudioBar.vue`, `JobStatus.vue`,
  `SpeakerPanel.vue`, `TurnList.vue`, `BriefDialog.vue` with `composables/useModalDialog.ts`;
- `src/desktop/recordings.ts`, `src-tauri/src/shared/recording.rs`.

## What the maintainer decided (2026-12-28)

1. **The transcripts are joined, not the audio.** One request per file, in both builds and with every engine.
2. **A "who is who" dialog after transcribing.** Each file's speakers are identified on their own, so "Speaker 1" of file 2 may not be
   file 1's. Speakers start apart. The dialog shows a few lines from each and asks who is the same person.
3. **It opens by itself when the run ends, and can be skipped.** Skipping leaves the speakers apart. A button in the **Speakers**
   panel opens it again.
4. **One running clock.** File 2 goes on where file 1 ended.
5. **File breaks show on screen only.** Output has a divider with the file's name. The Word document reads as one session.
6. **A failed file doesn't lose the others.** Finished files are kept while the app is open, and **Try again** goes on from the one
   that failed. There is no transcript until all are done.
7. **The session's name is typed in the order window,** filled in from the first file's name. It is the transcript's title, and the
   name of its Word and project files.
8. **Number of speakers is hidden with several files,** and Auto is used for each.

### Why the audio isn't joined

| | Join the transcripts (chosen) | Join the audio |
|---|---|---|
| HTML file | Works as it is | Must decode every file. `decodeAudioData` took 7.9 GB for an hour, and WebCodecs needs a library for the containers, which the maintainer declined (Phase 44) |
| Desktop app | Works as it is | New Rust code to write one file, for ElevenLabs and This computer too |
| Mixed formats and sample rates | No matter | Must be converted to one |
| Limits | Count for each file | The whole session must fit one request: 2 hours and 249 MB with Foundry in the HTML file |
| A failure | Costs one file | Costs the whole session |
| Speakers across files | Not recognised: decision 2 | Recognised by the engine, mostly |

## Decided in this file (the maintainer can change them)

### Choosing and ordering

1. **One button for one or several.** Setup's **Choose files…** and its drop zone take any number. One file goes straight to Setup, as
   today. Two or more open the order window.
2. **The order window** ("Order the recordings") has:
   - **Name,** with the first file's name without its extension. It follows the order until the user types in it. Left empty, it is
     that name again. It is one line of at most 120 characters.
   - **The list,** numbered: name, length and size, with the file's errors or warnings under it, a handle to drag, **Move up**, **Move
     down** and **Remove**.
   - **Add files…**, **Cancel** and **Done**. New files go to the end.
3. **It starts sorted by name,** with numbers read as numbers (`part2` before `part10`): `Intl.Collator` with `numeric`. The order in which
   a dialog or a drop delivers files means nothing. Dates aren't used, since copying from a recorder or OneDrive can change them.
4. **The window edits a draft.** **Done** puts it on Setup. **Cancel** and Escape leave Setup as it was, so cancelling a first choice leaves
   no recording. **Done** with one file left makes it an ordinary single recording. With none, **Done** is disabled.
5. **Setup then shows** the name, the files in order with their lengths, the total length, and **Edit order…**, **Choose other files…** and
   **Remove**. It repeats the errors, and says which file each is about.
6. **Dragging uses pointer events, not HTML drag and drop.** The desktop window has `dragDropEnabled: true` (D53), and with it Tauri takes
   the drags on Windows, so the page's own `dragstart` and `drop` can't be relied on. One implementation serves both builds. The two **Move**
   buttons are the way for a keyboard and a screen reader, and each move is announced ("part2.mp3, 1 of 3").
7. **Up to 20 files in a session.** More are refused with "Choose up to 20 files." Rust remembers 8 recordings today (`MAX_KEPT`) and drops
   the oldest without a word, so a ninth file would make the first impossible to transcribe with This computer or Foundry. It becomes 64:
   three full choices.
8. **Each file is checked against the engine's limits by itself.** There is no limit on the total. The same file chosen twice is kept
   twice, since only the user knows whether that is a mistake.

### The run

9. **One file after another, never at once.** ElevenLabs limits how many requests an account has open, and long files already use up to four
   of those (reference/elevenlabs-stt.md). This computer and Foundry's conversion run one job at a time.
10. **Every file gets the same request:** language, glossary, zero retention, `numSpeakers: null`. A number typed on Setup is kept for when
    there is one file again, but isn't sent, and an invalid one doesn't block **Next**.
11. **Finished files are remembered by the `File` and what was asked:** engine, model, language, glossary, zero retention and, on this
    computer, the clean-up. The graphics card and the way of signing in aren't part of it. Any run uses a remembered result
    instead of sending the file again. That gives:
    - **Try again** and **Try on the processor** go on from the failed file;
    - a file that can't be transcribed at all can be removed on Setup, or the order changed, and only what is missing is sent;
    - changed options send every file again, so one transcript never mixes two requests.

    The results are in memory only. They go when a transcript is made, when their file leaves Setup, or with **Clear saved data**
    (not those of a run that is active: clearing leaves it alone, as today).
12. **Cancel keeps finished files too.** **Start again** then reads **Continue**, if there are any.
13. **Leaving the page asks first** while finished files are waiting, not only during the run: they have been paid for.
14. **Progress** names the file: "Uploading file 2 of 3: 44% (…)". For a recording that Foundry takes in parts: "Transcribing file 2 of 3,
    part 1 of 4…". The bar and the timer are the current file's. An error names the file it is about.

### The joined transcript

15. **Each file is segmented by itself, then joined.** `buildTurns` runs on each file's tokens, and the join moves the times and gives new ids.
    Joining the tokens first would be wrong: a token without a speaker becomes `speaker_0`, which would put people from different files
    under one speaker, and a missing time would be taken from the file before.
    - Turn ids run on: `t1`, `t2`, … Speaker ids get their file in front: `f2-speaker_0`. Default names run on, so file 2 can start at Speaker 3.
    - No turn spans two files.
16. **A file's length on the clock** is the longest of what the engine reports, or else what the browser read, and the end of its last
    word. It must be more than the start of its last turn, so that a time belongs to exactly one file. A last word of no
    length at the very end would make the two equal, so the length is then made slightly longer. It is stored, so the clock never
    changes later. A file with no speech still takes its time.
17. **What the doc records:**

    | Field | One file | Several files |
    |---|---|---|
    | `source.fileName` | the file's name | the session's name |
    | `source.fileSize` | its size | the sum |
    | `source.mimeType` | its type | `''` |
    | `source.lastModified` | its date | the first file's |
    | `source.durationSec`, `result.audioDurationSec` | as today | the running clock's length |
    | `source.files` | absent | one entry per file, in order |
    | `result.languageCode` | as today (D68) | the chosen language, or the one detected for the most audio |
    | `result.languageProbability` | as today | the lowest of the files, or `null` if their languages differ |
    | `result.providerTranscriptId` | as today | `null`; each file's is in `source.files` |

    `source.files` is an optional field, so there is no migration (D18), and builds from 1.2.0 on keep it when they save (D38). 1.0.0 and 1.1.0
    drop it: the turns stay right, but the breaks and the files' names are lost. Search, summaries, quotes and
    the chat read the same fields as before and need no change.
18. **A typed name isn't a file name.** Today everything after the last dot is cut off, so "Interview 12.3" would lose its ".3". With
    `source.files`, the name is used whole.

### Output

19. **The divider** is a line with "File 2 of 3 · part2.mp3" above the file's first turn, the first file's included, in both versions. A file
    with no turns, silent or with all of them deleted (D77), has its divider too, with "No speech".
20. **The details** under the title gain "3 files". The Word document has no breaks, but its details table lists **Source files** instead of
    **Source file**, so that a reader can tell what it was made from.
21. **Playback stays with the browser's own player,** which shows one file at a time. DeScribe puts the right file in it:
    - clicking a turn changes the file if needed, and plays from there. At the end of a file the next one starts;
    - beside the player are a menu of the files and the running time. The player's own time is the file's, so without the running time it
      would seem to contradict the turns;
    - the highlight, **Follow playback** and Space work on the running clock. If a file is longer than its length on the clock, the clock
      stops just before the next file.
    - A file that the browser can't play shows today's message, and the others still play.
22. **After a reload** the recordings are attached again, one or several at a time ("Attach the recordings to listen along. 1 of 3 attached.").
    Each is recognised by name and size, whatever the order, and by date if two have the same. A turn whose file is missing can't be played yet. A
    file that isn't part of the transcript is named and not attached. For one recording, everything stays as it is (**Use this recording?**).

### Who is who

23. **When it opens:** once, when a run with several files ends and at least two of the files have speakers. If the user is on
    another page then, it opens when they come to Output. A reload or a transcript opened from a project never opens it.
    **Match speakers…** in the **Speakers** panel does, for any transcript with `source.files` and two or more speakers.
24. **What it shows:** the first file's speakers, then each later file's, under the file's name. Each has their name, up to three lines and, if
    the file is attached, a button to hear the first of them. The lines are the speaker's first turns of at least eight words, or their
    longest if there are none, cut to about 160 characters.
25. **The question** is a menu for each speaker who isn't in the first file with speech: **Someone new** (the default) or anyone listed before them. Nothing is
    guessed: two people under one name are slow to separate, and one person under two names is easy to join (as in `foundry/stitch.ts`).
    - Two speakers of one file can be the same earlier person: engines do split one person in two.
    - Someone matched to an earlier speaker leaves the later menus, so there are no chains.
26. **Done** merges them all in one edit. **Skip** and Escape change nothing. The earlier speaker stays, with their id, number and
    colour. If only the later one has a name that somebody typed, that name is kept. The others keep their numbers, as after any merge
    (D72), so there can be a Speaker 4 and no Speaker 3.
27. **It can be undone** with **Undo matching** in the panel, for as long as a merge can today: until the next merge, a deletion or
    leaving Output.

### Not chosen

- **Joining the audio,** in both builds or only on the desktop (the table above).
- **Matching speakers by their number,** or by voice. Voices would need the audio joined, or a model of our own.
- **Suggesting matches with a language model.** It would send text to a second company before the user asked for that.
- **Our own player** with one bar for the whole session. The native one brings its keyboard, volume and speed controls. Could follow if
  colleagues find the menu awkward.
- **Going on without a failed file.** The user can remove it on Setup, and the rest is reused (decision 11).
- **Sending files at the same time.** Faster with ElevenLabs, but it meets the plan's limit (decision 9).

## Contracts introduced

```ts
// src/domain/transcript.ts
/** One recording of a session made from several (DECISIONS.md D92). */
export interface SourceFile {
  fileName: string;
  fileSize: number;
  mimeType: string;
  lastModified: number;
  /** Where it starts on the transcript's clock, and how much of it it takes, in seconds. */
  start: number;
  durationSec: number;
  providerTranscriptId: string | null;
}
export interface SourceInfo {
  // …as today
  /** The recordings in order, two or more. Absent for a single one. */
  files?: SourceFile[];
}

// src/domain/joinTranscripts.ts
export interface TranscribedFile {
  source: SourceInfo;
  result: NormalizedTranscription;
}
export function buildJoinedTranscriptDoc(
  name: string,
  files: readonly TranscribedFile[],
  request: TranscriptionRequestInfo,
  deps?: { now?: () => Date; uuid?: () => string },
): TranscriptDoc;

// src/domain/sessionSource.ts
/** The index of the file that is on the clock at `sec`: 0 before the first, the last one after the end. */
export function fileIndexAt(files: readonly SourceFile[], sec: number): number;
/** The session's name without a file extension. A name that was typed is kept whole. */
export function sourceBaseName(source: SourceInfo): string;
/** The order the window starts with. */
export function byName<T extends { name: string }>(files: readonly T[]): T[];

// src/domain/speakers.ts
/** `matches`: a speaker's id → the earlier speaker they are. `null` if there is nothing to merge. */
export function mergeMatched(
  doc: TranscriptDoc,
  matches: ReadonlyMap<string, string>,
): { doc: TranscriptDoc; undo: MergeUndo } | null;

// src/stores/recording.ts
export interface ChosenRecording {
  id: string;
  file: File;
  durationSec: number | null;
  probing: boolean;
}
// recordings: ChosenRecording[]; sessionName: string; setRecordings(next, name); clear()
// checks: ReadonlyMap<id, FileCheck>, which follows the engine; takesNumSpeakers: boolean
```

Rust and the page:

- `stt_choose_recording` takes `multiple: bool` and returns a list of tokens, empty if the user cancelled.
- One message per choice or drop, `{ kind: "describe.recording", tokens: […], via, x?, y? }`, with the file handles as its additional objects **in the
  same order**. WebView2 takes a collection of them. One message, so the page knows which files belong together. If WebView2
  refuses one file, the whole choice fails, as one file does today.

## Tasks

1. **Domain** (no UI)
   - `transcript.ts`, `joinTranscripts.ts`, `sessionSource.ts` (decisions 3, 15 to 18). `buildTranscriptDoc` stays as it is for one file.
   - `speakers.ts`: `mergeSameName` and `mergeMatched` share one function that gives turns to others. `MergeUndo` has one `keptId` today:
     it needs who was merged into whom. `undoMerge` keeps its promise to keep whatever changed since.
   - `storage/schemas.ts`: `source.files`, optional, each entry a `z.looseObject` (D38).
   - `sourceBaseName` in `features/export/fileName.ts` and `docxModel.ts`, and for `sessionBaseName` in `storage/projectFiles.ts`. The latter cuts
     the extension itself, so move that to its caller. `testing/projectSeed.ts` calls it too.
   - `docxModel.ts`: **Source files** (decision 20).
   - DECISIONS.md: D92, and a note at D10. ROADMAP.md: Phase 48 to ◐.

2. **The recordings' store:** `recording.ts` holds a list, and each file has its probe and its check. Probe one after another, and stop a
   probe whose file is gone. `isReady` and the missing requirements cover all of them. `speakersValid` is true with several files.

3. **The run:** `job.ts`
   - A snapshot has a list of inputs. The loop over the files goes around `transcribeWith`; the providers don't change.
   - The finished results in a module of their own, `stores/finishedFiles.ts`, keyed by `File` (decision 11).
   - `file: PartProgress | null` beside `part`. Reset `progress`, `part`, `audioProgress` and the timer for each file.
   - The guard (decision 13), `savedData.ts`, and `lastLocalRun`: the last file's run, since it is only a measure of speed.
   - `status` must still leave `idle` before `start()` returns, since the nav guard opens Output only then. `run()` sets it itself, not a
     provider's event: when every file is already finished, no event comes at all.
   - Everything stale after a cancel is ignored, as today, including between two files.

4. **Choosing several files in the desktop app**
   - `shared/recording.rs`: `FOS_ALLOWMULTISELECT` and `GetResults`, only when `multiple`; every usable path of a drop; `MAX_KEPT` 64; the message above.
     `DESCRIBE_STT_PICK` takes several paths separated by `;` (`std::env::split_paths`).
   - `desktop/recordings.ts` and `stores/desktopRecording.ts` pass on lists.
   - No new command, so `build.rs` and the capabilities stay.

5. **Setup and the order window**
   - `FileDrop.vue` emits a list. `multiple` is a prop: `AudioBar` attaches one file for a transcript of one recording.
   - `RecordingOrderDialog.vue`, a native `<dialog>` with `useModalDialog`, and `composables/useReorder.ts` for the dragging: pointer capture, a line where the
     file will land, scrolling at the list's edges, Escape to put it back without closing the window. No library. It respects `prefers-reduced-motion`.
   - **The desktop's drops ignore the dialog:** `FileDrop` only compares where a file landed with its own rectangle, so one dropped on the open
     window would go to the zone behind it. Ignore drops while a dialog is open, in both builds.
   - `SetupView.vue`: decision 5, and **Number of speakers** hidden, in the summary line too.

6. **Progress and Output**
   - `JobStatus.vue`: decisions 12 and 14.
   - `TurnList.vue`: the dividers, as list items that aren't turns. They mustn't break `v-memo`, the range selection of **Delete turns**, or
     what looks turns up by `data-turn-id`.
   - `TranscriptHeader.vue`: "3 files".

7. **Playback**
   - `stores/playback.ts`: attached files by index, one object URL at a time, `currentTime` on the running clock everywhere outside the store.
     A seek into another file waits for `loadedmetadata`. A second seek meanwhile replaces the first.
   - `registerAudioElement` puts the element back at its place in the file, not on the running clock.
   - A new `src` stops the element **without** a `pause` event (only `abort` and `emptied`; tried in Chromium 156), so the store must reset
     `playing` and its frames itself, as `attach` does. A `play()` still waiting can be rejected with `AbortError`, which isn't an error to show.
   - A file that plays to its end fires `pause` and then `ended`. That `pause` isn't the user's: the next file must still start.
   - `playable` becomes a question about a turn. Pass the list a set of files, not a function, so that `v-memo` still works.
   - `AudioBar.vue`: decisions 21 and 22.

8. **Who is who**
   - `domain/speakerSamples.ts`: the lines of decision 24. `MatchSpeakersDialog.vue`. `matchSpeakers` in `stores/transcript.ts`, through `commit` (D86).
   - `SpeakerPanel.vue`: **Match speakers…** and **Undo matching**. The icon in a row stays for a merge made there.
   - The job store says that a run with several files has ended, and Output opens the dialog once.

9. **Docs:** USER_GUIDE.md (a section on several files, and what to do when one fails), PRIVACY.md (finished files are kept in memory until the transcript is made),
   `reference/desktop.md` (the command, the message, `DESCRIBE_STT_PICK`), TESTING.md (a manual row), ROADMAP.md (workflow and scope),
   CHANGELOG.md. F4's "several files in a queue (one transcript each)" in future.md is a different feature and stays.

## Acceptance criteria

- [x] One file: Setup, the run, the saved transcript, playback and the export are as before. The saved doc has no `source.files`.
- [ ] Several files can be chosen or dropped in both builds. The order window opens, sorted by name with `part2` before `part10`.
      *Tested in the HTML file. Desktop app: MS3.*
- [ ] The order can be changed by dragging, in both builds, and by keyboard alone. Each move is announced.
      *Tested in the HTML file. Desktop app: MS3.*
- [x] **Cancel** leaves Setup as it was. The name follows the first file until it is typed in.
- [x] A file that breaks the engine's limits is named, and blocks **Next**. Changing the engine checks every file again.
- [x] The files are sent one at a time, in the user's order, each with the same options and no number of speakers.
- [x] With file 2 of 3 failing, **Try again** sends files 2 and 3 only. With file 2 removed on Setup instead, only file 3 is sent. With another
      language, all are sent.
- [x] Turn times run on across the files, and every turn belongs to the right file, also where a file is silent, has no known length, or has words
      without a speaker.
- [x] Speakers of different files are never merged without the user saying so.
- [x] The dialog opens once after the run, can be skipped, and can be opened again from the panel. Matching can be undone.
- [x] Clicking a turn plays the right file at the right place, and playback runs on into the next file. After a reload, attached files
      are recognised in any order.
- [x] Dividers show in Original and English, and not in the `.docx`, which lists the source files.
- [x] A name with a dot is kept whole in the title, the `.docx` and the project's file name (there, as ever, with a hyphen for the dot).
- [x] Add to project, a summary, search and a quote's **Open** work on a joined transcript.
- [x] A build without this phase (1.2.0 or later, D38) opens, edits and saves a joined transcript without losing `source.files`.
- [ ] The Definition of Done, `cargo test` included. *The checks pass. Open: the two criteria above, and the commit, which is the
      maintainer's.*

## Required tests

- **Unit**
  - `joinTranscripts.spec.ts`: two and three files; the same speaker id in both; words without a speaker; missing times; a silent file, first and in the middle; no length from
    the engine, or from anywhere; words past the reported length; a last word of no length at the very end; languages that agree and differ; ids that are unique.
  - `sessionSource.spec.ts`: each edge of `fileIndexAt`; names with dots; the order by name.
  - `speakers.spec.ts`: today's cases unchanged; several matches at once; a typed name kept; undo after a rename, a reassignment and an edit.
  - `speakerSamples.spec.ts`; `docxModel.spec.ts`, `fileName.spec.ts`, `projectFiles.spec.ts`; `sessionFiles.spec.ts`, whose cases with an extension change when
    `sessionBaseName` stops cutting it; `schemas.spec.ts` with unknown fields in `source.files`.
  - `transcriptLink.spec.ts`: `matchSpeakers` in its list of edits (D86).
  - `recording.spec.ts`: probes of a changed list; readiness; the speakers' number ignored.
  - `job.spec.ts`: the order; one request at a time; failure and **Try again**; a reuse after reordering and removing; no reuse with other options; cancel between
    two files; **Try on the processor**; the guard after a failure; memory cleared after success.
  - `playback.spec.ts`: a seek within a file and across files; two quick seeks; running on; a file longer than its length; an unplayable file; attaching in any
    order; two files with the same name and size.
  - `recordings.spec.ts`, `desktopRecording.spec.ts`: several files in one message, in order; one that fails.
- **Components:** the order window (move, remove, add, cancel, name), Setup with several files, `JobStatus`, `TurnList` with dividers, `AudioBar`, the matching dialog.
- **Rust:** the message with several tokens; `MAX_KEPT`; `DESCRIBE_STT_PICK` with two paths.
- **E2E:** `multi-file.e2e.ts`, with `tone-5s.wav` and `tone-12s.wav` and a mocked reply for each. Choose both, drag, transcribe, match, play across the break, export, reload, attach.
  A second test fails one file and tries again. `a11y` and `keyboard` cover both dialogs.
- **Performance:** `test:perf` with a 3-hour transcript of three files. A rename still takes under 100 ms.

## Manual checks

| Id | Check |
|---|---|
| MS1 | A real interview in two files with ElevenLabs, with the maintainer's key: the turns at the break, the speakers and the matching |
| MS2 | The same on the desktop app with This computer and with Foundry |
| MS3 | Desktop: choose and drop several files at once, then drag them in the order window |
| MS4 | Files of different formats (an M4A and an MP3): playback runs on across them in Edge and Chrome |

## Out of scope

- Several files as several transcripts (a queue, future.md F4).
- Adding a file to a finished transcript, or changing the order after the run.
- Playing two recordings of the same conversation together, such as one microphone each.
- Keeping finished files after the app is closed.

## Risks and unknowns

- **The matching is up to the user.** With many files and speakers the dialog gets long: five files with three speakers ask twelve questions. MS1 shows
  whether the lines are enough to recognise someone.
- **Words at a break.** If a recorder split a file in the middle of a sentence, that sentence becomes two turns, and the word at the cut may be lost.
- **WebView2 and several handles in one message.** Its API takes a collection, but DeScribe has only ever sent one. Try this first in task 4. If it
  fails, send one message per file with the number of files in it, and collect them on the page.
- **Long sessions.** Nothing limits the total. `test:perf` covers 3 hours; a session of 8 hours also has to fit a summary's model.
- **An older build** plays only the file that is attached, against the running clock, so its turns after the first file play at the wrong place. The transcript
  itself is right.

## Handoff

### Task 1, the domain (2026-12-28)

Built, uncommitted, for the maintainer to commit.

**Decided while building** (in D92 too; the maintainer can change them):
- Decision 3: files are sorted by name without the extension, which counts only between equal names. By whole names,
  `Recording (2).m4a` comes before `Recording.m4a`.
- Decision 16: a file takes at least 1 ms after its last turn starts, or in all if it is silent and of unknown length. So
  `fileIndexAt(files[i].start)` is always `i`.
- Decision 17, language: only files with speech count, unless none has any.
- Decision 17, probability: also `null` if one of those files reports none.
- Decision 26: of several matched speakers with typed names, the first in the list gives theirs.

**For the next tasks:**
- `buildJoinedTranscriptDoc` throws with fewer than two files. The job store uses `buildTranscriptDoc` for one.
- Ask `source.files?.length`, not `source.files`: the schema accepts an empty list, which counts as one recording.
- A file ends where the next one starts, exactly: `start + durationSec` is the next `start`.
- `withoutExtension` and `byName` for the order window are in `domain/sessionSource.ts`.
- `MergeUndo` has `into` (who was merged into whom) instead of `keptId`. `SpeakerPanel.vue` shows its undo icon for everyone in it, so
  task 8 has to tell a matching's undo from a same-name merge's.
- `makeJoinedDoc()` in `testing/transcriptDoc.ts` is a two-file transcript for specs.

### Task 2, the recordings' store (2026-12-28)

Built, uncommitted. Setup and the run still take one file, through a bridge in `recording.ts`.

**Decided while building** (the first two in D92 too; the maintainer can change them):
- Decision 2: the first file's name is cut at 120 characters too when it names the session.
- Decision 4: a session brought back to one file loses its typed name.
- A file over the limits is reported on Setup as soon as it is known, without waiting for the other files' lengths.

**How it works:**
- An entry is known by its `id`, so the same `File` can be in the list twice. `newRecording(file)` makes one.
- `probing` means "length not known yet", so files waiting for their turn have it too.
- `checks` (by `id`) isn't on the entry, because it follows the engine. An entry that is still `probing` has none.
- `createProbedRecordings()` in `stores/recording/` is the list itself: lengths and checks. The store has one.
- `probedRecording(file, durationSec)` in `testing/recording.ts` seeds specs without reading a length.

**For the next tasks:**
- **Task 3:** use `recordings`, `sessionName` and `takesNumSpeakers` (send the number only if it is true), and stop reading `file` and
  `fileDurationSec`. With several files `file` is `null`, so `job.start()` refuses; a case in `job.spec.ts` says so and goes then.
  The same `File` chosen twice is sent once and its result used twice: test it.
- **Task 4:** `desktopRecording.ts` exports another type named `ChosenRecording`. Rename that one.
- **Task 5:**
  - The order window makes its own `createProbedRecordings()` in its setup, from the store's `recordings` or from new entries. Unmounting
    stops it. **Done** passes its entries to `setRecordings`, which keeps the lengths already read. While both lists are reading, two files
    can be read at once.
  - `sessionNameFor('', files)` is the name to fill in. A name equal to it still follows the first file.
  - The store doesn't enforce the limit of 20 files: refuse them where the message is shown.
  - Hide **Number of speakers** by `takesNumSpeakers`, and remove the bridge (`file` … `clearFile`) from `recording.ts`.

### Task 3, the run (2026-12-28)

Built, uncommitted. Nothing in the app can choose several files yet, so a user sees no change.

**Decided while building** (in D92 too; the maintainer can change them):
- **Decision 11, how long a result is kept, departs from the plan:** while its file is on Setup *or in the run that Output shows* (active,
  failed or cancelled). By the plan's rule, choosing the next recording on Setup during a run would make every **Try again** send, and
  bill, the finished files again.
- Decision 11, what was asked: the number of speakers counts too.
- **Try again** repeats the run as it was, whatever changed on Setup since. **Run** takes what is on Setup now, and reuses what it can.

**How it works:**
- `stores/finishedFiles.ts` holds the results, and `job.ts` says how long: two sync watches, one for what is still needed and one for
  the unload guard. No path has to forget a result or release the guard itself, except the end of the store.
- One file's result is never remembered. If no transcript can be made of several, all their results go, so **Try again** isn't stuck.
- `localRun.ts` was moved out of `job.ts` unchanged. It records each file that is really sent, so the last one stays.
- The desktop's engines can't refuse the next file as busy: Rust frees a run's place before `stt_start` or `foundry_prepare` answers.

**For the next tasks:**
- **Task 6:**
  - `job.file` is `{ index, of, name }`, and `null` for one recording. After a failure it is the file the error is about, or `null` if the
    error is about none (a missing key, for example). The name is the run's, whatever is on Setup now.
  - Say **Continue** if `job.canContinue`.
  - `job.dismiss()` doesn't forget finished files that are still on Setup.
- **Task 7:** after a run with several files nothing is attached (`run()` in `job.ts`), and `OutputView.vue` hides `AudioBar` for such a
  transcript. Both have a comment, and `OutputView.spec.ts` a case that goes then.
- **Task 8:** the store doesn't say yet that a run with several files has ended.

### Task 4, choosing several files in the desktop app (2026-12-28)

Built, uncommitted. Rust and the store can take several files. `FileDrop` still asks for one, so nothing in the app can choose several yet.

**Decided while building** (in D92 too; the maintainer can change them):
- All or none: a file that is gone fails its whole choice or drop. Folders are left out of a drop, and don't count towards the 20.
- Rust refuses more than 20 files at once and remembers none of them.
- **For now, both builds:** several files dropped on `FileDrop` are refused with "Choose one file." The HTML file used to take the first
  without a word.

**The risk about WebView2 is settled:** one message with several handles works. A scratch Tauri app with the real `recording.rs` and
`recordings.ts`, in a hidden window (WebView2 159), got 1, 3 and 20 files in order, each with the right token. The fallback isn't needed.
- WebView2 doesn't look at the files. One deleted after Rust's check fails in `getFile()`. One that another program has locked arrives
  as a `File` that can't be read, as a single one did before: its length is unknown, and the run fails on it.
- **Not tried:** several files in the real Open dialog, and a real drop with the mouse (MS3).

**How it works:**
- `chooseRecordings(multiple)` and `onDroppedRecordings` in `desktop/recordings.ts` give lists. The page rejects at once if tokens and
  handles don't match in number.
- Rust remembers a token only once WebView2 has taken the files, so a handover that fails pushes out nothing.
- `RecordingError` has a reason in Rust and on the page: `recording`, `recordings` (one of several failed) or `too-many`.

**For the next tasks:**
- **Task 5:**
  - `useDesktopRecordingStore().choose(multiple)` and `onDrop` give `ChosenFiles`: `{ files }`, `{ tooMany: true }` or `{ error }`. In
    `FileDrop.vue` everything goes through `take()`. With `multiple`, `tooMany` is "Choose up to 20 files." Without it, keep "Choose one
    file." for `AudioBar`. The hidden `<input>` needs `multiple` too.
  - The 20 are `MAX_SESSION_FILES` in `domain/sessionSource.ts`, in step with `MAX_CHOSEN` in Rust. Rust only sees one choice, so the order
    window must check the total (**Add files…**), and in the HTML file every choice.
  - The files come in no order that means anything: sort them with `byName`.
- **Task 9:** `reference/desktop.md` still describes the command and the message for one file. `describe.drop-failed` has a `reason` now, and
  `DESCRIBE_STT_PICK` takes paths separated by `;` (one with a `;` in it needs double quotes; empty is a cancel).

### Task 5, Setup and the order window (2026-12-28)

Built, uncommitted. Several files can be chosen, ordered, named and run in both builds.

**Decided while building** (in D92 too; the maintainer can change them):
- One file on Setup: only the texts of the picker changed (**Choose files…**, **Choose other files…**). It can't be added to: all files are
  chosen again.
- The order window hides **Name** with fewer than two files, and keeps what was typed.
- Setup shows the errors of several files, each with its file's name, and no warnings: those are in the window.

**How it works:**
- `SetupRecordings.vue` has what `SetupView` and `FileDrop` had of the recordings: the summary, the errors, and when the window opens.
  `FileDrop` is only the zone and the picker, and its slot shows what was chosen. It emits a list, also for one file.
- `RecordingOrderDialog.vue` is open for as long as it is mounted, and edits its own `createProbedRecordings()`.
- `useFileChooser` numbers choices and drops, so a slow handover from Rust can't replace a later choice, and does nothing once its owner
  is gone.
- `useReorder`: rows don't move while one is dragged. It ends on pointercancel, lost capture, the window's `blur`, Escape, a changed
  list and unmounting, always through `end()`.
- **A trap:** cancelling the browser's file picker fires a `cancel` that bubbles from the input to the dialog around it, and would
  close it. `useModalDialog` now ignores a `cancel` that isn't the dialog's own.
- The bridge in `recording.ts` (`file` … `clearFile`) is gone.

**Not tried:** the desktop app itself: the real Open dialog, a drop and a drag (MS3).

**For the next tasks:**
- **Tasks 7 and 8:** `isDialogOpen()` is in `useModalDialog.ts`. `FileDrop` ignores drops while any dialog is open.
- **Task 7:** `FileDrop`'s `multiple` takes up to 20 files. `AudioBar` leaves it out, and gets a list with one file.
- **Tasks 6 to 8:** `tests/e2e/multi-file.e2e.ts` has choosing and ordering. Add the run, playback and matching there.
- **Task 9:** USER_GUIDE.md still says **Choose file…**. The app has no dark theme (`tokens.css` is light only).

### Task 6, progress and Output (2026-12-28)

Built, uncommitted.

**Decided while building** (in D92 too; the maintainer can change them):
- **Decision 19, changed:** a file without turns says **No turns**, not "No speech", which would be untrue once its turns were deleted.
- If no file has turns, Output shows one sentence ("No speech was detected in these recordings.") and no list.
- Decision 14: progress gives the file's number ("Uploading file 2 of 3: 44%"), and an error its name too ("File 2 of 3, part2.mp3: …").

**How it works:**
- `withFileBreaks(turns, files)` in `domain/transcriptRows.ts` makes the list's rows: turns, and a `fileBreak` before each file's first.
- **Changed on 2026-12-29 (audit MUL-4): `TurnList` no longer uses `v-memo`,** so there is no list to keep in step (`memoOf`). It has one
  flat `<template v-for>`, and Vue renders a `TurnItem` again only when one of its props changes. **Give it plain values, or objects that
  stay the same:** one made in the template renders every turn each time. `TurnList.spec.ts` checks which turns each change renders.
- A break is an `li.file-break` with an `<h3>`, without `.turn` or `data-turn-id`. Count turns with `li.turn`, not `li`.

**For the next tasks:**
- **Task 7:** `playable` as a set of files: give `TurnItem` the answer for its turn, not the set (since 2026-12-29 as a prop
  only; audit MUL-4). `fileIndexAt(files, turn.start)` is the turn's file.
- **Tasks 7 and 8:** `goToGlossaryWithFiles` in `tests/e2e/helpers.ts` goes from Setup to Glossary with several files. In e2e a mocked upload
  stays at "Uploading" until its reply.
- **Task 9:** USER_GUIDE.md should say that a file which can't be transcribed can be removed on Setup, and the finished ones are kept: the
  error doesn't say so.
- `test:perf` has the 3-hour transcript in three files. Its tests no longer stop at the first that misses a target. On this PC,
  Find's list and the `.docx` export missed theirs before this task too.

### Task 7, playback (2026-12-28)

Built, uncommitted.

**Departs from the plan** (in D92 too; the maintainer can change them):
- **No wait for `loadedmetadata`.** The store sets `src`, `currentTime` and `play()` in one go, and the element keeps them until the file
  has loaded. A later seek or pause simply replaces them. A time set before that also outlives a new `src`, so the store sets one for
  every file, also 0 (MUL-1). Tried in Chromium 156 with WAV, MP4 and WebM, also WebM without a known length.
- **An unplayable file can be replaced** with any other, after **Use this recording?**: decision 22 would refuse a converted copy.

**Decided while building** (in D92 too):
- If the next file isn't attached, playback stops. If it can't be played, it is selected and the bar says so.
- Nothing is highlighted before a file's first turn.
- A renamed file isn't recognised.
- A file that can't be played, chosen again, is tried again. One that is attached already gets "Already attached."

**How it works:**
- `stores/playback/player.ts` has the `<audio>` element (MUL-5): its `src` and URL, time, play and pause, and what the order of its events
  means. It plays one file, in the file's own time. Whether it is stopped, starting or playing, and where it is to stop, is one value. The
  store has the attached files, the running clock, the highlight and following, and says which file comes next.
- The player sets the element's `src`, not AudioBar's template. A new `src` drops every event of the old file, so `load()` says what
  becomes of `playing`.
- **A known gap in the player:** if `pause()` is followed by `play()` before its `pause` event arrives, a stretch just started forgets
  where to stop. No way to do this on the page was found.
- `currentTime` and `seekTo` are on the running clock, for one recording too. `clockTime()` in `domain/sessionSource.ts` stops the clock
  0.5 ms before the next file.
- The player rounds times down to a microsecond, so the store ignores moves under 1 ms. Without that, a turn just clicked can lose its
  highlight to the one before.
- That a file can't be played is known only once it has been in the player. Until then its turns look playable.
- `TurnList` takes `playableFiles`, a set of places in the session. One recording is file 0.
- OutputView gives the list the player's height (`--player-height`) for a session of several, so Follow doesn't leave a turn behind it.

**Not tried:** WebView2, Edge, and MP3, or an M4A followed by an MP3 (MS4).

**For the next tasks:**
- **Task 8:** `playback.seekTo(turn.start)` plays a sample from any file, and does nothing if the file isn't in `playableFiles`. It needs
  AudioBar on the page. It keeps playing until paused, and Space does nothing while a dialog is open, so the dialog needs its own stop
  (`togglePlay()` while `playing`).
- **Task 9:** USER_GUIDE.md: attaching several after a reload, the menu, and that a renamed file isn't recognised.

### Task 8, who is who (2026-12-28)

Built, uncommitted.

**Departs from the plan** (in D92 too; confirmed by the maintainer, 2026-12-28):
- Decision 23: **Match speakers…** shows only when there is a question to ask, not for any session with two or more speakers.

**Decided while building** (in D92 too; the maintainer can change them):
- Decision 25: the menu also has the earlier speakers of the same file. A choice follows the person chosen if they are matched in turn.
- Decision 24: "their longest" is up to three turns. The lines are in the version on screen, with the original where a turn has no
  English.
- Decision 26: the button says **Skip** also when the dialog was opened from the panel.
- Speakers with the same name get their default name too: "Anna (Speaker 2)".

**How it works:**
- `domain/speakerMatching.ts` says who is asked about, whom they can be and what the answers come to. A speaker's file is that of their
  first turn, not the `f2-` in the id. `domain/speakerSamples.ts` has the lines.
- `mergeMatched` ignores a match that isn't earlier in `doc.speakers`. After turns were given to others by hand, the order by file can
  differ from that list, so only those earlier in both are offered. `speakerMatching.spec.ts` checks that each one offered is merged.
- `job.askToMatch` is the id of the transcript to ask about. Output opens the dialog, and it is cleared only once that is open
  (`matchAsked`), or when another transcript comes.
- `MergeUndo.by` tells a matching from a merge by name. There is one undo for both.
- `playback.playStretch(start, end)` plays a sample, and `pause()` stops it. At the end of a file it doesn't run on into the next.

**Not tried:** the desktop app, real recordings (MS1, MS2), and a screen reader.

**For the next tasks:**
- **Task 9:** USER_GUIDE.md: the dialog, **Match speakers…**, **Undo matching** and until when it can be undone.
- In e2e, a run with speakers in two or more files ends in the dialog: use `runAndSkipMatching` or `skipMatching` in `helpers.ts`.

### Task 9, the docs (2026-12-28)

Built, uncommitted. Changed: USER_GUIDE.md, PRIVACY.md, `reference/desktop.md`, TESTING.md, ROADMAP.md, CHANGELOG.md, README.md and D92.

**Departures from the plan, confirmed by the maintainer** (2026-12-28; reasons in D92):
- decision 11: a finished file is also kept while it is in the run that Output shows;
- decision 19: a file without turns says **No turns**, not "No speech";
- decision 22: a file that can't be played can be replaced with one that isn't part of the transcript;
- decision 23: **Match speakers…** shows only when there is someone to ask about.

**For the maintainer to try or decide:**
- **MS1 to MS4,** none of them run yet. The desktop app itself hasn't been tried with several files.
- **Performance:** on this PC, Find's list misses its target of 100 ms: 124 ms for a 3-hour transcript in one file, 112 ms in three. It missed
  before this phase too (TESTING.md, Phase 47). All other targets are met, a rename in three files with 36 ms at most.
- **Clear saved data?** doesn't say that the finished files of a failed session go too. The text is unchanged.

**Two tests added** to `multi-file.e2e.ts`: the `.docx`; and a project (the saved file, a summary, a search hit and a quote's **Open**).

**The older build was tried once,** without a spec: the committed code before this phase (`60bf763`, version 2.6.0), built as the HTML
file. It opened a project with a joined transcript, and a speaker's name and a turn were changed there. In the saved file only those two
and `savedAt` differ; `source.files` is the same. Today's build then opened it with both breaks. 1.2.0 itself wasn't tried.

### Also in this phase's commit (noted 2026-12-29; audit MUL-8)

`ff41f64` also holds UI work that isn't part of this phase (AGENTS.md rule 10). These changes can't be reverted on their own, since they
share the commit with the phase:

- **The footer** (D91): Settings is a small bar instead of a link, and the Transcribe steps' **Back**, **Next** and **Run** share its row.
  `App.vue`, `SettingsButton.vue` (new, also used by `HomeView.vue`), `StepFooter.vue`, `useFooterSteps.ts` (new), and
  `--sidebar-width` in `tokens.css`.
- **The project page's look** (styles only, no decision of its own): the sidebar has a fixed width, the same as the footer's Settings, and
  its tabs and **Summarise all** reach its edges. `ProjectView.vue`, `SessionList.vue`, `ChatList.vue`, `ChatPane.vue`.
- **Foundry's choice on Setup** (D93): **Set up in Settings** is a tooltip on the greyed-out choice, where it was a button.
  `SetupView.vue`, which this phase also changed.

### After the audit (2026-12-29)

All eight findings of [the audit](../AUDIT-2026-12-29-multi-file.md) are fixed; its **Status** lines say how. For the next agent:
- **`MAX_KEPT` is gone** (MUL-2). It replaces the 64 in decision 7: Rust remembers every recording for 24 hours, so files the page refuses
  can't push out those on Setup (D92). Worth adding to MS3: 20 files on Setup, three more choices of 20 refused in **Add files…**, then a
  run with This computer.
- **`scripts/rustConstants.spec.ts`** fails if the limit of 20 files or the media extensions differ between Rust and the page (MUL-7).
- `sessionSource.ts` was split (MUL-6): `matchFiles` is in `fileMatching.ts`, the list's rows are in `transcriptRows.ts`.
