# DeScribe — code audit of the Projects system, 21 December 2026

A read-only review of Projects: the shared folder, synced by OneDrive or SharePoint, that holds a team's transcripts,
summaries, brief and chats, and the pipeline that saves, translates and summarises each session. It looks for bugs,
design flaws and serious violations of the SOLID principles. Minor issues were left out on purpose. Nothing in the code
was changed while auditing. Every finding below is written down, not fixed.

It covers the working tree on top of `86ddbe4` (main), with its uncommitted changes to the project, transcript and folder
code. Line numbers are those of the working tree when this file was written, so they can differ from the commit's.

**Verified the same day** against the same working tree. All eight findings hold, with their severities, and the line
numbers are right. BUG-1 to BUG-6 were reproduced with a new throwaway spec, since deleted; DES-1 and DES-2 were checked
by reading. What changed:

- **BUG-4:** a colleague's newer summary isn't hidden. It is shown, but under the old error and as failed.
- **BUG-5:** the wrong entry in the recent list, until now only read from the code, is reproduced. It is also saved.
- **BUG-6** is now reproduced.
- **DES-2:** the type does tell "there is no file" from "I didn't look" for transcripts and chats, but not for summaries.
- **BUG-1, BUG-2 and BUG-3** have more detail on when they happen.

**Fixed on 22 December 2026:** all eight findings, each with regression tests. Their **Status** lines say how. Line
numbers here are still those from before the fixes.

Two other parts were audited the same day: the desktop runtime ([AUDIT-2026-12-21.md](AUDIT-2026-12-21.md)) and the
search and research agent ([AUDIT-2026-12-21-search-agent.md](AUDIT-2026-12-21-search-agent.md)). All three files number
their findings from BUG-1, so name the file when referring to one.

## 1. Scope and method

- **Read:**
  - the stores `project.ts`, `pipeline.ts`, `transcript.ts`, `summaryEdit.ts` and `folderSave.ts`, and the saving and
    opening parts of `chat.ts`;
  - `storage/folder.ts`, `projectFiles.ts`, `chatFiles.ts`, `corpusCache.ts` and `schemas.ts`;
  - the domain and feature code they use for session files, session text, translation and summaries;
  - the parts of the UI that start this work or limit it: `SessionSummary.vue`, `SessionList.vue`, `FolderNotice.vue`,
    `OutputView.vue` and `useOpenTranscript.ts`;
  - PROJECTS.md §5, the decisions behind it, and reference/file-system-access.md. Where a finding is about behaviour
    they describe, it says so.
- **Reproduced:** BUG-1 to BUG-6 and the open finding in section 4, with throwaway specs that ran the real stores on the
  in-memory test folder and a fake model. The specs were deleted. DES-1 and DES-2 come from reading the code.
- **Ran:** the existing specs of the project, pipeline, transcript link and summary edit stores, and of `src/storage`:
  12 files, all pass (442 tests in the audit, 449 when verifying). So none of them catches these findings.
- **Changed meanwhile:** the session-text cache was being edited while this audit was made. The changes were read and
  don't touch the code behind any finding. The reproductions were run again after them, when verifying.
- **Not done:** the other quality gates, the e2e specs, the app itself, a real OneDrive folder, two computers, and any
  real model.

Severity is on the same scale as the other audits:

| Severity | Meaning |
|---|---|
| **High** | Breaks a quality gate, or loses user data in a likely situation. |
| **Medium** | Wrong results or silent data loss in a realistic but narrower situation, or a design flaw that will cause one. |
| **Low** | A minor correctness, robustness, UX or maintainability issue. |
| **Nit** | Cosmetic. |

## 2. Summary

| ID | Severity | Area | Finding |
|---|---|---|---|
| BUG-1 | Medium · **Fixed** | Conflicts | **Reload** doesn't load a colleague's conflict copy, and the next edit hides their version |
| BUG-2 | Medium · **Fixed** | Summaries | A summary that can't be read counts as missing, and **Summarise all** overwrites it |
| BUG-3 | Medium · **Fixed** | Summary editing | Leaving a summary discards edits that couldn't be saved, without a message |
| BUG-4 | Medium · **Fixed** | Pipeline | A retry repeats an outdated plan: a session can get stuck, and one with a colleague's newer summary still counts as failed |
| BUG-5 | Medium · **Fixed** | Switching projects | A file can be written into the project being opened instead of the one it belongs to |
| BUG-6 | Medium · **Fixed** | Brief | A conflict copy of the brief is ignored without a message |
| DES-1 | Medium · **Fixed** | Architecture | The project store has too many responsibilities, and no single "open project" |
| DES-2 | Medium · **Fixed** | Architecture | Every caller decides for itself how to write safely and where a session's current text is |

BUG-1 to BUG-3 matter most: each can lose or hide somebody's edits without a warning.

## 3. Findings

### 3.1 Bugs

#### BUG-1 — Reload doesn't load a colleague's conflict copy (Medium)

- **Where:** [transcript.ts:473](../src/stores/transcript.ts#L473) (`resolveConflict`) and
  [:513](../src/stores/transcript.ts#L513) (`syncLink`).
- **What:**
  - Of a session's copies, the project uses the one with the newest `savedAt`. When a colleague's conflict copy wins,
    `syncLink` sees that its text differs from the open transcript and stops for a choice.
  - **Reload** then reads `link.fileName`, the file the open transcript was already linked to, not the copy that won.
- **Reproduced:** a session was open on Output when a newer conflict copy with a colleague's edit arrived. After
  **Reload**, the notice was gone and the transcript still had the old text. After the next rename, the linked file was
  the newest and won, so the project didn't show the colleague's edit either.
- **Until that edit:** the link still names the old file, so the next check of the link (after a restart, or when the
  session list changes) asks again. A rescan that finds nothing new doesn't.
- **Impact:** the user believes they have the colleague's version and carries on from their own. The colleague's file
  stays in the folder, but it is only listed as "an older copy".
- **Suggestion:** reload the file that represents the session now (`session.transcriptFile`), and link to it. Test it
  with a copy under another name: the existing Reload tests change the linked file itself.
- **Status:** Fixed on 22 December 2026 as suggested. Covered in `transcriptLink.spec.ts`.

#### BUG-2 — A summary that can't be read is overwritten (Medium)

- **Where:** [project.ts:281](../src/stores/project.ts#L281) (`groupSessions`),
  [pipeline.ts:184](../src/stores/pipeline.ts#L184) (`summariseAllIds`) and
  [project.ts:1089](../src/stores/project.ts#L1089) (`saveSessionSummary`).
- **What:**
  - A summary file that can't be read is listed under "couldn't be read", but its session gets the status `none`, the
    same as a session that never had a summary.
  - The session then shows "No summary yet." and **Summarise**, and is counted in **Summarise all**.
  - `saveSessionSummary` writes to the usual file name with no check, so it replaces the file that couldn't be read.
- **Reproduced:** twice, with a summary edited by hand: one was offline when the project loaded and readable again
  later, the other had a newer `schemaVersion`. **Summarise all** replaced both.
- **How long it lasts:** the next rescan that can read an offline file puts its summary back, so the risk is in the time
  before that. A summary already shown is also dropped if its file changes and the new version can't be read. A file with
  a newer `schemaVersion` stays at risk until the app is updated.
- **Impact:** hand edits are lost for the whole team. An older build can also replace what a newer one wrote. D60 lets
  **Regenerate** replace edits without a warning, but there the user can see the summary. Here they are told there is
  none.
- **Suggestion:** give such a session a status of its own (`unreadable`), leave it out of **Summarise all**, and refuse to
  write over a summary file that is there but hasn't been read.
- **Status:** Fixed on 22 December 2026 as suggested. The check runs before the request is paid for, and again before the
  save (`checkSummaryTarget`). It also covers a colleague's file that arrived since the last rescan. A
  refused attempt is forgotten once that file has been read (BUG-4's fix), so it doesn't lead to replacing it later.
  Covered in `pipeline.spec.ts` and `SessionSummary.spec.ts`.

#### BUG-3 — Leaving a summary discards edits that couldn't be saved (Medium)

- **Where:** [summaryEdit.ts:213](../src/stores/summaryEdit.ts#L213) (`stop`), called from
  [SessionSummary.vue:149](../src/ui/components/SessionSummary.vue#L149) and
  [:194](../src/ui/components/SessionSummary.vue#L194), and from `start`
  ([summaryEdit.ts:157](../src/stores/summaryEdit.ts#L157)) when another session's summary is edited.
- **What:**
  - `stop` tries to save the draft, then clears it whatever the result. `done` does check the result, and keeps the
    draft.
  - The notice with **Reload** and **Keep mine**, or **Reconnect**, goes with the draft. Unlike a transcript, a draft has
    no copy in the browser.
- **Reproduced:** a summary was edited, a colleague's version arrived, and `stop` was called before the autosave. The save
  was refused, the draft was gone, there was no notice, and the file didn't have the edit.
- **Impact:** if the conflict or the lost access is only found by that last save, the user never learns that their edits
  weren't saved. If the notice was already showing, leaving drops the edits without asking.
- **By design in part:** Phase 39 says the draft is kept "until it's saved or the user leaves", and a spec pins that `stop`
  ends editing even when it can't save. Neither says that the user isn't told.
- **Suggestion:** keep the draft when the save fails and show its notice, or ask before leaving, as **Open transcript**
  does for a transcript with unsaved changes. Then update Phase 39's text and that spec.
- **Status:** Fixed on 22 December 2026 with the first suggestion. `stop` keeps the draft, and a notice on every page
  (`UnsavedSummaryNotice`) offers **Open summary** and **Discard changes**. The draft also survives opening another
  project, and **Reconnect**, whose reload closed the summary and could drop it in the same way. It is only in memory:
  the page asks before it closes. Covered in `summaryEdit.spec.ts`, `UnsavedSummaryNotice.spec.ts` and
  `summary-edit.e2e.ts`.

#### BUG-4 — A retry repeats an outdated plan (Medium)

- **Where:** [pipeline.ts:492](../src/stores/pipeline.ts#L492) (`fromFailure`) and
  [:210](../src/stores/pipeline.ts#L210) (`statusOf`).
- **What:** a failure keeps the steps planned when the job was queued, and every later start replays them. It is only
  forgotten when a retry succeeds, another project opens or the app restarts. Neither a changed transcript nor a new
  summary file is taken into account.
- **Reproduced:**
  - **Stuck:** a summary failed because the model was busy, and a turn's original text was then edited. The retry had no
    translate step, so it failed with "Translate this session to English before summarising it." So did the two after
    it, without sending a request. It is the same when the plan had a translate step that was already done: the retry
    starts at the step that failed.
  - **Still failed:** a summary failed here, and a colleague's up-to-date summary then arrived. The project store had
    it as up to date, and the summary pane shows it, but under the old error with **Try again**. The session still
    counted as failed, and **Summarise all** replaced the colleague's summary.
- **Impact:** **Try again** can't work until the user updates the English on Output, opens another project or restarts the
  app. The message says that a translation is needed, but not that **Try again** won't make one. In the second case, the
  colleague's summary is paid for again and replaced.
- **Suggestion:** keep only what a retry can't work out again: the error, and the turns already translated. Plan the steps
  from the session as it is at each start, and drop a failure once the session has a newer summary.
- **Status:** Fixed on 22 December 2026 as suggested. `planSteps` works out the steps when a job is queued and again when
  it starts, so an edit made while it waits counts too. A failure is dropped when the session gets a summary with another
  `createdAt` than the one it had. Fixed with it: a retry used the failed translation's texts before the transcript's
  own, so it could replace English corrected since (`resumeTexts`). Covered in `pipeline.spec.ts` and
  `translation.spec.ts`.

#### BUG-5 — A file can be written into the wrong project (Medium)

- **Where:** [project.ts:795](../src/stores/project.ts#L795) (`adopt`) and
  [:979](../src/stores/project.ts#L979) (`readyFolder`).
- **What:**
  - `adopt` sets the new folder at once, then waits for IndexedDB to save its handle. Only after that does `load` change
    the status and make older work stale.
  - Until then the status is still `ready` and `project` is still the old project, so `readyFolder` gives the new folder
    together with the old project.
  - A rescan that rereads the old project's file in that time also stores the new folder's handle under the old project
    in the recent list (`rememberRecent`).
- **Reproduced:** with the IndexedDB save held open, a summary of project A that finished as project B was being opened
  was written to B's `sessions/`. A never got it. With a rescan of A running at the same time, the saved recent list
  ended with A's name on B's folder, so choosing A there opens B, and A has to be opened with **Open project…**.
- **Impact:** a summary, a new session or a new chat can end up in a folder shared with other people. An autosaved
  transcript is protected by its change check, which gives a false conflict instead. The time is normally very short,
  which makes this rare, but the content is confidential. The uncommitted `isOpen` check doesn't prevent it: it only
  controls what is remembered after the write.
- **Suggestion:** change the folder, the project and the status in one step, and bump `seq` before the first `await`.
  DES-1 suggests a structure that rules this out.
- **Status:** Fixed on 22 December 2026. `adopt` starts `load` in the same step as it changes the folder, and saves the
  handle beside it. `load` sets the status and bumps `seq` before its first `await`, so a late write is refused and a
  running rescan is stale, which also keeps the recent list right. A summary that finishes in that time is not saved in
  either project, as when the pipeline is cancelled by the switch. `saveBrief` refuses while a project loads. DES-1 is
  fixed since, so `project` and `folder` no longer differ until the new project file is read.
  Covered in `pipeline.spec.ts`.

#### BUG-6 — A conflict copy of the brief is ignored (Medium)

- **Where:** [projectFiles.ts:109](../src/storage/projectFiles.ts#L109) (`readProject`).
- **What:** only `describe-project.json` is read. Conflict copies are recognised for transcripts, summaries and chats, but
  nothing looks for one of the project file. Of two versions, OneDrive keeps the online one under the original name and
  renames the one on this computer (reference/file-system-access.md, F10).
- **Reproduced:** a brief was saved, and the folder was then changed as F10 describes: a colleague's version under the
  original name, this computer's as `describe-project-LAPTOP.json`. After a rescan the colleague's brief was shown, with
  no notice, and the copy was listed nowhere. The copy's name follows F10's pattern; F10 itself tested a summary file.
- **Impact:** when two people change the brief before their computers have synced, one of them later sees their brief go
  back to the other's, with no message. Summaries made with the lost brief become out of date.
- **Suggestion:** look for copies of the project file during a rescan, and offer the choice **Reload** and **Keep mine**
  give elsewhere. Listing the copy with the other conflict copies would be a first step.
- **Status:** Fixed on 22 December 2026. The maintainer chose to offer the choice (DECISIONS.md D78). A load and every rescan
  look for copies, and Analyse offers **Compare…** when one differs. The choice is noted in the project file, so
  colleagues aren't asked again, and the copy stays in the folder. Covered in `project.spec.ts`,
  `BriefVersionsDialog.spec.ts` and `project.e2e.ts`. A real OneDrive conflict on this file hasn't been tried.

### 3.2 Design

#### DES-1 — The project store has too many responsibilities (Medium)

- **Where:** [project.ts](../src/stores/project.ts), 1,337 lines.
- **What:**
  - This goes against single responsibility. The store handles folder access, recent projects, scanning, the text cache,
    choosing between copies, the brief, transcript, summary and chat files, search, citations and dismissed notices.
    CQ-1 of 3 November reported its size as Low, at 1,100 lines.
  - The open project isn't one value. `handle`, `folder`, `project` and `status`
    ([:341–378](../src/stores/project.ts#L341)) are set separately, and `seq`, `writes` and `isOpen` are there to notice
    when they no longer belong together.
  - The stores that use it depend on all of it, though each needs a small part (interface segregation).
- **Impact:** BUG-5 comes directly from those separate values. Each new asynchronous operation has to repeat the right
  checks, and the uncommitted changes add several.
- **Suggestion:** first, one immutable "open project" value (handle, folder, project file) that is replaced as a whole and
  that every read and write captures. Then a session repository for the scan, the cache and the files. Search, citations
  and dismissed notices can follow.
- **Status:** Fixed on 22 December 2026 as suggested, in all three steps.
  - **One value:** the folder and the project file read from it are one immutable value (`stores/project/openProject.ts`),
    replaced as a whole. Opening a project changes the folder, the project and the status in one step. Every read and
    write keeps the value it started with, and `isCurrent` compares the folders, not the project ids.
  - **Modules:** the sessions with their scan, cache and files, the chats, the brief and the recent list are in
    `stores/project/`. Each gets only the few functions it needs from the store (`ProjectAccess`). `project.ts` keeps
    connecting, loading and rescanning.
  - **Own stores:** search and citations (`projectSearch.ts`), and the dismissed notices (`staleNotice.ts`).
  - **Not done:** the transcript and the summary editor still use the whole project store. So does the pipeline, for the
    session list, the brief and the summaries; since DES-2's fix it reads and changes transcripts through `sessionDocs.ts`.
  - Covered in `project.spec.ts` ("switching projects") and `transcriptLink.spec.ts`.

#### DES-2 — Rules for writing and for a session's current text are scattered (Medium)

- **Where:** [projectFiles.ts:208](../src/storage/projectFiles.ts#L208) and
  [:251](../src/storage/projectFiles.ts#L251) (`expected`), and [pipeline.ts:276](../src/stores/pipeline.ts#L276)
  (`isOpenOnOutput`), used in three places.
- **What:**
  - **Writing:** for transcripts and summaries the change check is optional, and leaving `expected` out means overwrite,
    so the unsafe choice is the default. A transcript write can at least say "there must be no file" (`null`). A summary
    write can't, so its type doesn't tell "there is no file" from "I didn't look". Chats and the project file always
    need `expected`, which is the better pattern.
  - **Reading:** a session's current text is in the transcript store when it is open on Output, and in its file
    otherwise. The pipeline has separate paths for the two and knows how the transcript store saves, its conflicts
    included.
  - **A circle:** the pipeline store asks the summary editor whether a session is being edited, and the editor asks the
    pipeline whether it is being summarised. The pipeline can only fetch the editor when it needs it, not at setup.
- **Impact:** BUG-2 is a write that didn't say what it expected. BUG-3 of 3 November was in one
  of the two paths only, the one for a session that isn't open.
- **Suggestion:** make each write say what it means: create, replace this version, or overwrite. Put "read this session"
  and "update this session" behind one interface that knows whether it is open. Keep who is working on a session in a
  small module that both stores use.
- **Status:** Fixed on 22 December 2026 as suggested, in all three parts.
  - **Writing:** a transcript or summary write must say what it expects: `'new'`, the stat the file must still have, or
    `'overwrite'`, which only **Keep mine** passes. One check (`checkExpected`) serves transcripts, summaries, chats and the
    project file.
  - **Regenerate** used to replace a summary even if it had changed since DeScribe read it. It now refuses, before the
    request and again before the save, and rereads the file (the maintainer's choice, DECISIONS.md D79).
  - **Reading:** `stores/sessionDocs.ts` reads and changes a session's transcript wherever it is. Only the transcript store
    knows how it saves (`saveToFolder`).
  - **The circle:** `stores/sessionWork.ts` answers who is working on a session. The pipeline and the summary editor no
    longer import each other.
  - **Found with it, and fixed:** a session can be in two projects. With project A's transcript on Output and B open,
    summarising the session in B sent A's text, wrote the summary of it into B, and never gave B's file the translation.
    **Open transcript** in B showed A's. Output now counts only when it is linked to the open project (`isOpenHere`).
  - Covered in `projectFiles.spec.ts`, `sessionDocs.spec.ts`, `sessionWork.spec.ts`, `pipeline.spec.ts` and
    `useOpenTranscript.spec.ts`.

## 4. Known before, and still open

The audit of 3 November is no longer in `docs/`. Read it with `git show 86ddbe4:docs/AUDIT-2026-11-03.md`.

Its DES-4 (Low) still applies: a copied project folder keeps its project id, so DeScribe can't tell the two
apart. Output's link to a transcript in the original can then save into the copy. Reproduced when verifying: with the copy
open, a rename went into the copy's file, with no notice, and the original didn't get it. The uncommitted `isOpen` check
compares project ids too, so it can't tell them apart either. Since DES-1's fix, a save that ends after the copy was opened
is no longer taken for one in the copy. The link itself still names only the project id: it would have to keep the folder's
handle, to compare with `isSameEntry`.

## 5. Suggested order

1. ~~BUG-1, BUG-2 and BUG-3: they lose or hide people's edits, and each fix is small.~~ Fixed.
2. ~~BUG-5: a small fix on its own. It needn't wait for DES-1.~~ Fixed.
3. ~~BUG-4.~~ Fixed.
4. ~~BUG-6: it needs a decision on what the user is offered.~~ Fixed (D78).
5. ~~DES-2, starting with the explicit writes, which fit well with BUG-2's fix. Then DES-1 in steps.~~ Both fixed.

A fix for BUG-2 or BUG-6 changes what PROJECTS.md §5.2–5.3 describe, so update that page too.
