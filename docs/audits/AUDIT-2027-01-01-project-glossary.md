# DeScribe — audit of Phase 51 (a shared project glossary), 1 January 2027

A read-only review of [Phase 51](../phases/51-project-glossary.md) (DECISIONS.md D97 and D98) for bugs and design flaws. Nothing in the
code was changed while auditing. Every finding below is written down, not fixed.

Line numbers are those of `c4816d8` (branch `phase-51-project-glossary`) **with the uncommitted changes for D98** that were in the
working tree.

The findings are numbered from GLO-1, so they can't be confused with those of the earlier audits.

**In short:** one finding worth fixing before the merge (GLO-1: a term can be shown as shared while the project's file doesn't have it,
and then get lost), and ten small ones. Merging itself holds: no order of edits was found in which two versions merge differently on two
computers. The weak spots are around it: what is written back, what the user is told, and what happens when a project is opened, closed or
gone. No bug was found in D98.

**Verified** the same day, in a second pass on the same working tree: all eleven findings are confirmed, each by running it again with a new
spec, and all keep their severity. Six were corrected:
- **GLO-1** also happens when the file is deleted. Its suggested fix would also undo a file that someone restored or deleted on purpose.
- **GLO-2** is rarer than it said where access ends, but a folder that disappears does the same.
- **GLO-7** has a second way in, which the suggested fix wouldn't close.
- **GLO-8** also follows from a colleague's correction or deletion, not only from a new term.
- **GLO-9** doesn't stop those who already have the list open. They aren't told that the file is damaged.
- **GLO-11** is wider: the term can't be deleted either, and some valid dates do the same. The suggested fix wasn't enough.

Section 7 says what was run.

**Fixed on 1 January 2027:** all eleven findings. Their **Status** lines say how. Line numbers, and what the findings say of the code,
are still those from before the fixes. GLO-12 was found during the fixes, and is fixed too.

## 1. Scope and method

- **Read closely:** the phase file, D97 and D98; `domain/projectGlossary.ts`, `storage/glossaryFile.ts`, `stores/project/glossary.ts`,
  `stores/projectChoice.ts`, `stores/glossary.ts`, `GlossaryEditor.vue`, `ProjectField.vue`, `GlossaryView.vue` and `SetupView.vue`; the
  phase's changes to the other stores and components; and the uncommitted changes for D98.
- **Read in part:** the code these use (`folderSave`, `folder`, `projectFiles`, `project`, `recent`, `brief`, `job`, `finishedFiles`,
  `summaryEdit`, translation), the phase's specs, and its changes to the documents.
- **Reproduced:** every finding, with a throwaway Vitest spec on the real stores and views, and the in-memory folder. Nothing was
  reproduced in a browser or in a real OneDrive folder. Each finding says what was seen.
- **Run:** typecheck, lint, 4,901 unit tests, the build, `verify:single-file` and 292 e2e tests. All passed.
- **Not done:** `cargo test`, since the phase doesn't touch `src-tauri/`; `test:perf`; the desktop app itself; real APIs; and manual row 34
  (two computers on one OneDrive project), which is still open and matters most for GLO-1.

| Severity | Meaning |
|---|---|
| **Medium** | A bug that a user can meet in normal use, or a design that makes a likely change error-prone. |
| **Low** | A bug that needs unusual steps or does little harm, or a small upkeep problem. |

## 2. Summary

| ID | Severity | Area | Finding | Verified |
|---|---|---|---|---|
| GLO-1 | Medium | Merging | Terms the file lacks are shown as shared, but not written back, and can be lost | Confirmed; also when the file is deleted |
| GLO-2 | Low | Run | A run confirmed after the project was closed sends no terms, and doesn't say so | Confirmed; also when the folder disappears |
| GLO-3 | Low | Editing | "A colleague deleted …" when a colleague added the same term, and the edit is lost | Confirmed |
| GLO-4 | Low | Opening | When the chosen project is gone, the reason isn't shown, or the button does nothing | Confirmed, both cases |
| GLO-5 | Low | Saving | Closing DeScribe doesn't ask while a change is waiting or being written | Confirmed |
| GLO-6 | Low | Saving | A change can stay behind when another project is opened, and nothing on screen says so | Confirmed; also once the delay is over |
| GLO-7 | Low | Saving | A waiting change goes to a copy of the project folder, with the whole list | Confirmed; also for changes kept from before |
| GLO-8 | Low | Several files | A colleague's change to the list has finished files sent, and paid for, again | Confirmed; also for a correction or a deletion |
| GLO-9 | Low | Errors | An unreadable glossary stops a run, and the message doesn't name the file or a way out | Confirmed, except for those who have the list open |
| GLO-10 | Low | Opening | The glossary and the sessions wait for a listing that can be slow, now made twice | Confirmed |
| GLO-11 | Low | File format | A term whose edit time isn't written as DeScribe does can't be changed or deleted, and nothing says so | Confirmed; wider, and needs another fix |

## 3. Design flaw

### GLO-1 — Terms the file lacks are shown as shared, but not written back, and can be lost (Medium)

- **Where:** `scan` in [project/glossary.ts:158](../../src/stores/project/glossary.ts#L158), above all line 206.
- **What:** a scan merges the file, its conflict copies and what is in memory, and shows the result. If the file lacks some of those terms,
  nothing is marked as unsaved. They reach the file only when somebody next changes the list on a computer that has them.
- **Reproduced:**

  | Steps | Shown | In the file | After a restart |
  |---|---|---|---|
  | "Demant" is only in a conflict copy. The copy is deleted before anyone edits the list. | Oticon, Demant | Oticon | Oticon |
  | "mine" was saved. Then an older version of the file takes its place. | Oticon, mine | Oticon | Oticon |
  | The file is deleted. | Oticon | (no file) | (empty) |

  In all three, there is no notice, and closing doesn't ask. The next change on a computer that still has the terms writes them all back.
- **Why it matters:** the phase promises that both people's terms survive.
  - After a real conflict, one person's terms are **only** in the copy, `describe-glossary-LAPTOP.json`. It looks like clutter, and nothing
    tells people to leave it: Analyse lists a glossary's copy only if it can't be read, and the User Guide doesn't mention them.
  - DeScribe never removes a copy, and OneDrive keeps at most 5 conflict versions
    ([file-system-access.md](../reference/file-system-access.md)). What it does with a sixth isn't known here.
  - Two windows on one computer can also write over each other: the last `close()` wins (F12), and the check before the write doesn't
    cover the write itself. The window that lost goes on showing its term.
- **Partly meant:** PROJECTS.md §5.2 says that copies are merged on every read and stay in the folder, and a spec checks that a merged copy
  is saved "with the next edit". That a term can be lost before then isn't written down.
- **Suggestion:** when a scan finds that the file lacks an edit, mark it as unsaved and save it, as is done for `kept` changes.
  - **Take care:** two computers that both write after one conflict could cause the next one. Wait a random time first, read again, and
    write only if something is still missing. `writeMerged` now writes even if the version it has just read has everything.
  - **A file restored or deleted on purpose** looks the same as a lost term. Any computer with the project open would put back what was
    taken out. Today the next change there does so already (checked), but with this fix it would happen by itself. It
    follows from merging (D97), but GLO-9 suggests restoring an earlier version, so the User Guide should say that terms are removed in
    DeScribe, not by restoring the file.
  - Add a spec for all three rows, and add deleting the copy to manual row 34.
- **Status:** Fixed on 1 January 2027. After a scan that finds the file lacking an edit, DeScribe waits a random 30 to 150 seconds, reads the
  file again and writes what is still missing. It isn't marked as unsaved, as first suggested here: closing would then ask about
  something the user didn't do. Accepted: an edit that only one window still has is lost if the project is closed during the wait (D97).

## 4. Bugs

### GLO-2 — A run confirmed after the project was closed sends no terms, and doesn't say so (Low)

- **Where:** `run` in [GlossaryView.vue:60](../../src/ui/views/GlossaryView.vue#L60), and `start` in
  [job.ts:359](../../src/stores/job.ts#L359).
- **What:** **Run** is disabled while the project's terms aren't known. But with a transcript already on Output, it first asks "Start a new
  transcription?". The glossary isn't checked again after the answer, nor in `start`, which does check the recording and the key.
- **Reproduced:** click **Run**, lose access to the folder while the question is open (a rescan finds out), and confirm. One request was
  sent, with no terms. With access kept, the same steps sent "Oticon".
  The same happened when the folder itself disappeared (status `error`).
- **Impact:** a paid transcript without the glossary. It breaks the criterion "When the chosen project isn't open, **Run** waits". It is
  rare: the folder has to become unusable while the question is open. Chrome's documentation says that a tab left in the background can lose
  access, but on `file://` that wasn't seen: access lasted at least 10 minutes there, and otherwise until the browser closed
  ([file-system-access.md](../reference/file-system-access.md), F4 and F5). A folder that is moved or unmounted is at least as likely.
- **Suggestion:** check `glossary.missingRequirements` in `start`, as is done for the key, and `canRun` again after the question.
- **Status:** Fixed on 1 January 2027. After the question, **Run** checks everything again, and stays on Glossary with the reason. `start` refuses too,
  as a safeguard. It looks at the glossary's `state`, since `missingRequirements` is empty when no project is chosen.

### GLO-3 — "A colleague deleted …" when a colleague added the same term, and the edit is lost (Low)

- **Where:** the `watch` in [GlossaryEditor.vue:165](../../src/ui/components/GlossaryEditor.vue#L165), and `termsOf` in
  [projectGlossary.ts](../../src/domain/projectGlossary.ts).
- **What:** when two people have added the same term, only the one edited last is shown. If a colleague's newer one arrives while the term
  is being edited, the id being edited is no longer in the list. The editor takes that for a deletion.
- **Reproduced:** while "Oticon" was being changed to "Oticon A/S", a colleague's own "Oticon" arrived. The field closed, the typed text was
  gone, and the page said "A colleague deleted Oticon." The list still showed "Oticon".
- **Impact:** small, but likeliest at the start: the CHANGELOG asks everyone to paste their old list into the project's glossary, so the
  same terms will be added on several computers. It needs both to add it before OneDrive has synced: after that, the second is skipped as a
  duplicate.
- **Suggestion:** if a term with the same text is still shown, go on editing under its id. Say "deleted" only if there is none.
- **Status:** Fixed on 1 January 2027 as suggested. The edited row also keeps its key: with a new one, the browser would make a new field, and the
  old one's blur would save half-typed text.

### GLO-4 — When the chosen project is gone, the reason isn't shown, or the button does nothing (Low)

- **Where:** [GlossaryView.vue:101](../../src/ui/views/GlossaryView.vue#L101), `openRecent` in
  [project.ts:477](../../src/stores/project.ts#L477), and `choice` in [projectChoice.ts](../../src/stores/projectChoice.ts).
- **Reproduced,** in two cases:
  1. **Another project is open,** and the chosen one's folder was moved. **Open "…"** on Glossary takes it off the recent list, so nothing is
     chosen any more. The message "DeScribe can't find …" is only drawn while the state is `closed`, so it never shows. The step is empty,
     apart from "Choose a project, or No project."
  2. **The chosen project is the open one,** and its folder disappears. The first click gives the message. But the project stays chosen, as it
     is still the open one, and is off the recent list. Each later click clears the message and does nothing. On Setup, **Next** is enabled,
     does nothing and gives no reason.
- **Impact:** the user isn't told what happened, or seems stuck. **Open project…** on Setup is the way out in both cases. In the second,
  **Next** goes on doing nothing even when the folder is back. **Try again** in Analyse then works.
- **Suggestion:** show `project.notice` on Glossary in every state. Let `openRecent` give a message when the project isn't in the list, or try
  the open connection's own folder again.
- **Status:** Fixed on 1 January 2027. Glossary shows the message in every state. The open project now stays in the recent list when its folder is
  gone, so each click tries the folder again and says what happened (D49).

### GLO-5 — Closing DeScribe doesn't ask while a change is waiting or being written (Low)

- **Where:** `atRisk` in [project/glossary.ts:141](../../src/stores/project/glossary.ts#L141).
- **What:** the "Leave site?" question is only held once a save has **failed**. A summary's editor holds it as soon as there is something
  unsaved ([summaryEdit.ts:124](../../src/stores/summaryEdit.ts#L124)).
- **Reproduced:** with a new term waiting for its delay, and again while the file was being written, no guard was held.
- **Impact:** a term added just before closing can be lost. The save that starts when the page closes is best effort, as `folderSave.ts` says,
  and a glossary's save has several steps (look, read, look again, write). The time is normally short: half a second, plus the write. How often
  that save still finishes wasn't tried in a browser or in the desktop app. In the spec it did finish after `pagehide`, but nothing was closing
  there. If the file is already being written, `pagehide` starts nothing.
- **Also:** **Clear saved data** uses the same `atRisk`, so its question doesn't mention such a change either. From the code, the change is
  still saved then, unless an earlier one is being written at that moment: as in GLO-6, it is then dropped, and here for good.
- **Suggestion:** hold the guard while `save.unsaved` is true, as the summary's editor does. Also release it when the store ends
  (`onScopeDispose`), as the other stores do. In the audit's spec, a guard that was left held leaked into the next test.
- **Status:** Fixed on 1 January 2027 as suggested. **Try again** also ends the delay, or the question would stay for the rest of it.

### GLO-6 — A change can stay behind when another project is opened, and nothing on screen says so (Low)

- **Where:** `clear` in [project/glossary.ts:217](../../src/stores/project/glossary.ts#L217).
- **What:** `clear` saves a waiting change "at once". If an earlier save is still running, the new one only joins its queue, and
  `save.reset()` two steps later empties that queue.
- **Reproduced:** add "a", and while it is being written, add "b" and open another project. The first project's file got "a" only. "b" was
  kept in memory, and the guard was held. Nothing had failed. It was the same when the delay for "b" was over, so that its save was already
  queued. Opening the first project again saved "b".
- **Known in part:** the Handoff says that changes whose save **failed** wait until the project is open again, and that only the questions on
  leaving and on **Clear saved data** mention them. This case needs no failure. A summary in the same position has a notice on every page
  (`UnsavedSummaryNotice.vue`).
- **Impact:** colleagues don't get the term, and the user doesn't know. It is lost if they choose to leave anyway.
- **Suggestion:** let `clear` write what is left to the old folder after the running save, whether or not it is still waiting for its delay.
  Leaving out `save.reset()` isn't enough, since `next` writes only for the open project. For a save that failed, show a notice that names
  the project.
- **Status:** Fixed on 1 January 2027. What is left is written to its own folder, after any write that is running. If that fails, a notice on every
  page names the project (`UnsavedGlossaryNotice.vue`).

### GLO-7 — A waiting change goes to a copy of the project folder, with the whole list (Low)

- **Where:** the start of `scan` in [project/glossary.ts:159](../../src/stores/project/glossary.ts#L159), and `kept` in
  [line 61](../../src/stores/project/glossary.ts#L61), which goes by the project's id alone.
- **What:** a copied project folder has the same project id. When one is opened while the original has an unsaved change, the list in memory
  is kept, and is then saved in the copy. That is right for the same folder opened again, but the two aren't told apart.
- **Reproduced:** the original had "Oticon" and a waiting "mine", and the copy had "Philips". After opening the copy, its file had all three.
  The original never got "mine", and no guard was held. The same happened by way of `kept`: the save in the original failed, another project
  was opened, and then the copy.
- **Why the tests miss it:** "doesn't mix the lists of two folders with the same project id" has nothing unsaved.
- **Impact:** one project's terms end up in another, for everyone. It needs a copied folder, and a change from the last half second or a save
  that failed.
- **Suggestion:** compare the folders with the handles' `isSameEntry()`, through `storage/folder.ts`. For another folder, save the change to
  the one it was made in, as for another project. `kept` needs the folder too, not only the project's id, or the second way stays open.
- **Status:** Fixed on 1 January 2027 as suggested, for both ways in. `isSameEntry()` hasn't been tried on `file://` in a real browser. If it fails
  there, nothing is lost: the change is still written to its own folder.

### GLO-8 — A colleague's change to the list has finished files sent, and paid for, again (Low)

- **Where:** `isSame` in [finishedFiles.ts:14](../../src/stores/finishedFiles.ts#L14), with the terms from
  [job.ts:213](../../src/stores/job.ts#L213).
- **What:** in a session of several files, a finished one is used again only if its terms are the same (D92). Until now only the user could
  change them, and the User Guide says what it costs: "If you change the language, the glossary or another option, all of them are sent
  again." Now a colleague's term does the same.
- **Reproduced:** two files, of which the second failed. A colleague's term arrived, and **Run** on Glossary sent the first file again. With no
  new term, only the second was sent. A colleague's correction or deletion did the same as a new term. The same term added again did not.
- **Not affected:** **Try again** and **Continue** on Output, which repeat the run with its own terms, and runs on this computer (D98).
- **Impact:** up to 19 recordings can be billed twice, without a word.
- **Suggestion:** say on Glossary that the finished files will be sent again, and why. Or go on with the terms the run started with, unless
  the user has changed the list here.
- **Status:** Fixed on 1 January 2027 with the first suggestion: Glossary says beside **Run** how many finished recordings will be transcribed again,
  and that they are billed. The same terms in another order no longer count as a change.

### GLO-9 — An unreadable glossary stops a run, and the message doesn't name the file or a way out (Low)

- **Where:** [GlossaryView.vue:105](../../src/ui/views/GlossaryView.vue#L105), and `unreadableFiles` in
  [SessionList.vue:86](../../src/ui/components/SessionList.vue#L86).
- **What:** if `describe-glossary.json` is damaged, or comes from a newer version, **Run** waits for everyone who opens the project after
  that. Never writing over it is right (D18). But the page says only "This file isn't one DeScribe can read.", with **Try again**, which can't
  help until somebody has repaired the file.
- **Reproduced:** that was all the step said, with "The project's glossary can't be read." beside **Run**. The list of unreadable files in
  Analyse has the glossary's **copies**, but not the glossary itself. A damaged file and one from a newer version gave the same text.
- **Those who have the list open** aren't stopped: they go on with the terms as last read, and **Run** works. Nothing says that the file is
  damaged until they change a term. Then the same sentence appears with **Try again**, and the change stays on their computer.
- **Impact:** nobody can tell which file is wrong, or that **No project** still works, without the terms. AGENTS.md asks that an error says
  what to do next. The User Guide has no advice either.
- **Suggestion:** name the file, and say to restore an earlier version in OneDrive or to update DeScribe. List it in Analyse too, also
  while the list is open. Telling the two cases apart means looking at `schemaVersion` before the rest: today both are `invalid`.
- **Status:** Fixed on 1 January 2027 as suggested. The message names the file and says to restore it or to update DeScribe, the text beside **Run**
  offers **No project**, and Analyse lists the file, also while the list is open.

### GLO-10 — The glossary and the sessions wait for a listing that can be slow, now made twice (Low)

- **Where:** `scan` in [project/glossary.ts:184](../../src/stores/project/glossary.ts#L184), called in
  [project.ts:199](../../src/stores/project.ts#L199) and [project.ts:254](../../src/stores/project.ts#L254).
- **What:** the glossary counts as read only once the project's root folder has been listed and every copy read. The sessions are read after
  that. The brief's own search for copies then lists the same folder again.
- **Reproduced:** with the listing held, the glossary's file had been read, but the step still said "Reading the glossary…", and no session had
  been looked for. Opening a project and each rescan listed the root folder twice.
- **Impact:** a listing can take about 11 s while OneDrive catches up after being offline (Rule 7; seen twice, in Chrome). **Run** then waits
  that long, and so does Analyse, which didn't wait for a glossary before. The Handoff says "once", which is true of the glossary alone.
- **Suggestion:** list the folder once per scan, and give both searches the result. In Analyse, don't let the sessions wait for the glossary.
  If Glossary shows the file's terms before the copies are in, **Run** should still wait for them, or a colleague's terms could be left out.
- **Status:** Fixed on 1 January 2027. The folder is listed once for both searches, and the sessions are read beside the glossary. Glossary still
  waits for the copies, and shows nothing earlier.

### GLO-11 — A term whose edit time isn't written as DeScribe does can't be changed or deleted, and nothing says so (Low)

- **Where:** the schema in [glossaryFile.ts:21](../../src/storage/glossaryFile.ts#L21), and `editTime` in
  [projectGlossary.ts:92](../../src/domain/projectGlossary.ts#L92).
- **What:** `at` can be any text, and versions are compared as text. `editTime` handles a time that isn't a date by using the current one, but
  "yesterday" still sorts after "2027-…", so the old version wins. The change then counts as saved already, so nothing is written.
- **Reproduced:** with `"at": "yesterday"`, correcting "Oticn" to "Oticon" worked on screen. The file kept "Oticn", and no error was shown. The
  next rescan put "Oticn" back on screen. Deleting the term did the same.
- **Valid dates too:** `Jan 1 2026`, a time with an offset such as `+05:00`, and a future time without milliseconds (`2099-01-01T00:00:00Z`) gave
  the same result. A past time in UTC without milliseconds works.
- **Impact:** only for a file that somebody edited by hand, or another tool wrote: DeScribe itself always writes `toISOString()`. The file is
  indented because "people may open it".
- **Suggestion:** in `wins`, compare the times as dates, not as text, and let one that isn't a date lose to one that is. Only the second part,
  as first suggested here, would leave the valid dates above. If two times are equal, go on to `removed` and `text` as now, so that every
  computer still gets the same answer. `termsOf` compares `at` as text as well. Or accept only the form that `toISOString()` writes in the
  schema, but then one bad entry makes the whole file unreadable (GLO-9).
- **Status:** Fixed on 1 January 2027. Times are compared as instants. One that isn't a full ISO time with its zone loses to any other, as computers
  would read it differently. Equal times are settled by the whole entry, so unknown fields can't make two computers differ.

### GLO-12 — After a failed save, the error can stay although the file has everything (Low)

- **Found** while GLO-5 was fixed, and reproduced with a throwaway spec.
- **Where:** `saveOnce` in [folderSave.ts](../../src/stores/folderSave.ts), which doesn't clear `error` when `next()` says `'saved'`.
- **What:** a change to a term fails to save. Then a colleague's later edit of the same term arrives, which wins. The list is right, but the
  error stays, and **Try again** does nothing until the next change is written or the project is closed.
- **Impact:** confusing, but nothing is lost, and closing doesn't ask.
- **Suggestion:** clear `error` there. The transcript and summary share this code and also put other errors there, such as a failed
  **Reload**, so check those first.
- **Status:** Fixed on 1 January 2027 as suggested. The transcript and summary put other errors there only during a conflict, and
  `saveOnce` stops before this then.

## 5. Looked at, and accepted

Not counted as findings: each is decided, documented, or the price of the design.

- **The same term added on two computers before they sync,** then corrected or deleted on one: the other's stays, since the two have
  different ids. Checked: "Oticn" came back beside "Oticon". Deleting it once both are there removes both.
- **"Latest" goes by each computer's clock** (D97).
- **Names in the glossary.** With D98, a transcript made on this computer holds the project's whole list, and sends it when it is translated
  in the cloud. **Replace a name** doesn't change it, and Output's details don't count these terms. D59, D98, PRIVACY.md and the User Guide's
  privacy section say so. The User Guide's **Replace a name** doesn't name the glossary among what keeps the name, and could.
- **The old list** isn't carried over, and the app itself doesn't mention it (decided with the maintainer; in the CHANGELOG).
- **A chosen project stays chosen** for the next recording, until DeScribe closes.

## 6. What held up

- **Merging:** the same result in either order and when repeated, for edits, deletions and equal times.
- **An unreadable file** is never written over, also if a change is made meanwhile.
- **A save that meets a colleague's change** reads again, merges and keeps both, and gives up with a message after five tries.
- **No other list is used:** with another project open in Analyse, or none, Glossary shows no terms and **Run** waits, apart from GLO-2.
- **Clear saved data** leaves the project's file alone.
- **Another project's id:** a waiting change is saved in the project it was made in, apart from GLO-6.
- **D98:** the terms are saved only for an engine that takes none, `request.keyterms` stays what was sent, translation reads the right one,
  old transcripts still read, and a new term doesn't have finished files transcribed again on this computer.

## 7. Verification

Done on 1 January 2027 on the same working tree, with a new throwaway spec on the real stores and views and the in-memory folder. The first
audit's spec wasn't available, so nothing was taken over from it. The new one is deleted again, and no code was changed.

| | What was checked | Result |
|---|---|---|
| GLO-1 | Both first rows, the file deleted, and the next change after the first two | Confirmed; the third row is new |
| GLO-2 | The question open while access ends, while the folder disappears, and with access kept | Confirmed: no terms, no terms, "Oticon" |
| GLO-3 | A colleague's own "Oticon", and a real deletion | Confirmed; the message is right for the deletion |
| GLO-4 | Both cases, three clicks, **Next** on Setup, and the folder coming back | Confirmed |
| GLO-5 | The guard while waiting, while writing, and after the store has ended | Confirmed: not held, not held, still held |
| GLO-6 | "b" still waiting for its delay, and already queued | Confirmed for both |
| GLO-7 | The copy opened at once, and after another project | Confirmed for both |
| GLO-8 | No change, a new term, a correction, a deletion, the same term again; **Try again** on Output | Confirmed; **Try again** sends only the second file |
| GLO-9 | A damaged file, one with `schemaVersion` 2, and one damaged while it is open; the list in Analyse | Confirmed, apart from who is stopped |
| GLO-10 | The root listing held; the listings on opening and on a rescan | Confirmed: root, `sessions`, root, `chats` both times |
| GLO-11 | Five ways to write the time; correcting and deleting | Confirmed; four of the five fail |
| Section 5 | "Oticn" beside "Oticon" from a copy; where the terms are read, by searching the code; the User Guide's **Replace a name** | Holds |
| Section 6 | The unreadable file after a change. The rest only by reading, and by the phase's specs, which pass | Holds |

- **Run again:** typecheck, lint, 4,901 unit tests, the build and `verify:single-file`: all passed. Of the 292 e2e tests, 291 passed.
  - The one that failed, "a long list scrolls while a file is held at its edge" (`multi-file.e2e.ts`), passed all 34 times when it was
    repeated, 10 of them alone and 24 in parallel. It is about ordering recordings, not the glossary, so it counts as unreliable here, not as
    a finding. Why it failed wasn't looked into.
  - An earlier e2e run was discarded: the computer went to sleep during it, and the 12 tests under way failed when it woke up.
- **Still not done:** a real browser, the desktop app, a real OneDrive folder and manual row 34, `cargo test`, `test:perf` and real APIs.
