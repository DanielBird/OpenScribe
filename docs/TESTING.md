# Testing DeScribe

## Automated tests

| Command | What it runs |
|---|---|
| `npm test` | Vitest unit and component tests (`src/**/*.spec.ts`, happy-dom). |
| `npm run bench` | Vitest benchmarks (`src/**/*.bench.ts`, Node): keyword search on a generated 300-hour corpus. Kept out of `npm test`, because timings depend on the machine. |
| `npm run test:e2e` | Builds, then runs Playwright (`chromium` project) against `dist/describe.html` over `file://`. API calls are mocked with `page.route()`, and every spec fails on a console error, page error or CSP violation. |
| `npm run test:perf` | Builds, generates a 3-hour transcript (`scripts/make-large-fixture.mjs`) and times it, then times a generated 300-hour project and the chat's `@` list with 300 sessions (`perf` project). Kept out of `test:e2e` and the release run, because timings depend on the machine. |

The e2e specs in `tests/e2e/`:

| Spec | Covers |
|---|---|
| `shell` | Loads from `file://` with no network requests; the CSP is first in `<head>`, allows exactly the five API hosts, and blocks other hosts and other inline scripts. Opens on Home; **Transcribe** returns to the step left, and **Home** leads back. |
| `setup`, `glossary` | The Setup and Glossary steps, including keyboard use. A language chosen from the list goes to ElevenLabs as its ISO 639-3 code (Phase 26). Both engines are offered (Phase 44). |
| `project-glossary` | Phase 51 (D97), on the fake folder: the chosen project's terms sent, and a new one saved in its file; a colleague's term arriving while another is edited, and their own version of the edited one; a conflict copy merged; **No project** blank; access asked for by **Next**, and **Open “…”** when access ends, with **Run** waiting. |
| `transcribe` | Run, progress, errors (401, 429), Cancel, rename, reload and autosave. A run carries on while Home is shown. |
| `export` | `.docx` downloads (Original, English, renamed speakers). |
| `edit` | Edit text: nothing moves when it turns on or off (1280 and 375 px), saved across a reload, Enter then Tab, Escape, a multi-line paste and Ctrl+Z, the `.docx`, and an English translation left unchanged. |
| `speaker` | Giving a turn to another speaker, by mouse and keyboard; a speaker's circle; merging speakers with the same name, its undo, the `.docx` and a reload; the merge icon moves no field (1280 to 320 px). |
| `delete-turns` | Deleting turns (D77): a range with Shift by mouse and keyboard, the confirmation and its Cancel, one turn that must stay, a speaker left without turns, the `.docx` and a reload; no text moves when the checkboxes appear (1280 and 375 px); in a project, none of the turn's German or English left in the file. Select Fillers ticking only the filler turns, left of **Cancel**. |
| `replace` | Phase 38, Find and replace on Output (a fixture with *Anna* in three turns and *Annabel* in a fourth): a selection filling **Find**, the list, **Next** and **Replace** (a skipped match stays), **Replace all** and its Cancel, the text and words saved and still there after a reload, and the `.docx`; the keyboard (Enter is Next, the list one Tab stop, Escape back to the button); the English view changing only the English, and the Original marking those turns *Changed since translation*; in a project, the session file's text and words without the name, and the summary out of date. |
| `translate` | Claude and Gemini translation (Gemini streamed, Phase 19), batches, Resume, Cancel, reload. A Spanish transcript named in the header, the prompt, the version toggle and the file name (Phase 26). An interview in English and German, detected as English (D68). |
| `localTranscript` | A transcript made on this computer, seeded as the desktop app saves it: its engine on Output, in the `.docx` and in a project (D52); translated with its saved terms, which the header doesn't count as sent (D98). |
| `playback` | Click to play, highlight, Follow, re-attach after reload, unplayable formats. |
| `project` | Project mode on the fake folder: New project (the Brief opens), Open project and a folder that isn't one, Change, Reconnect after the browser session ends, a colleague's session on focus and after two minutes with the window in front (`page.clock`), the text cache, unreadable files and conflict copies, a colleague's brief (Reload), the model across a reload, search (the chat pane's **Search**) in English and the original, Copy, a bad query, and back to **Chat** and Search with the search kept. A rescan keeps the results, and **Update results** searches again; a search with no matches runs again at once. |
| `summary-edit` | Phases 39 and 46: a summary edited in place, as one document (the e2e row of *Editing a summary* below). |
| `project-add` | Phase 15: **Add to project** on a new transcript (New project, the Brief, the key; saved, translated, summarised; the list shows the summary; Copy a quote); an interview in English and German with German chosen and English reported, translated before its summary (D68); **Summarise** a German session that is only in the folder; an edit on Output reaching the file, the summary going out of date and **Regenerate**; **Dismiss** hiding the out-of-date notice across a reload until the next edit (D73); a file changed behind DeScribe's back and **Keep mine**; **Summarise all** past a failure; the link kept across a reload, with **Reconnect** and no false conflict; a session whose files are deleted offered **Add to project…** again on focus, and added again. Phase 19: a German session summarised with Gemini 4 Carbon (the Gemini key, the data line naming Google, both requests streamed to Gemini and none to Claude, `provider: 'gemini'` in both files, the model in the details, Copy a quote); from Output, a switch to Gemini 4 Hydrogen in the Add to project dialog (the Gemini key, no Claude request, the same setting in the Analyse header).; after it, **Open summary** (focused when the work ends) showing the summary in Analyse mode, and Escape back to the chat. |
| `chat` | Phase 17: a question streamed through a tool call to an answer, its details (activity and cost) and a checked quote with **Copy**; an invented quote marked, and a quote whose omission could change it (D44), HTML-like text shown as text; a follow-up carrying the earlier turns, and **New chat**; **Stop** mid-answer and the next question; a session added during the chat (the notice and its **New chat**); a 429 and **Try again**; a missing key and the key dialog. Phase 20: the same question with Gemini 4 Hydrogen (the Gemini key, a function call whose thought signature goes back with the next request, the details and cost, a checked quote and **Copy**, nothing sent to Claude). Phase 49 (D94): a session named with `@` by keyboard and by mouse, with its key in the request; Ctrl+Z after a choice; Escape; the list and the placeholder in a wide, a narrow and a low window; a sent name opening the summary, by keyboard then Escape, by mouse then the browser's Back, and at 375 px with the Chats tab open; a long title inside the question. |
| `chat-history` | Saved chats (Phases 21 and 22): saved, listed, opened again after a reload and continued in the same file; a colleague's chat, and the copy that asking in it saves; what a colleague added since; a compacted chat. Phase 49: a session named with `@`, after a reload: its button, and its note in the follow-up. |
| `settings` | Settings from Home and the footer, and Back to Home, a Transcribe step and Analyse; Setup's **Open Settings** while the key is missing; keys kept across a reload or a new tab (remembered or not); a key planted by another local file, in either storage, which is neither used nor exposes an unticked one (SEC-1); remembered keys that a tab doesn't show, kept when the box is ticked and deleted by Forget all keys; Verify key; Forget all keys; Clear saved data (including the project and its text cache, never the folder's files). |
| `multi-file` | Phase 48 (D92), one session from several recordings: the order window (dragging, its scrolling, Escape, the name, a cancelled picker, a drop on it); the files sent one at a time and joined, with a line where each starts; **Try again** and **Continue** from the file that stopped; playback across the break, attaching in any order after a reload, and a file that can't be played; **Match speakers across files**, its samples, and **Undo matching**; the `.docx`; in a project, the saved `source.files`, a summary, and a search hit and a quote opened at a turn of the second file. |
| `a11y` | axe-core (WCAG 2.2 A/AA rules) on Home (idle, transcribing, with a project), every step, Setup with Microsoft Foundry (not set up, set up, and a file it can't take; Phase 44), every dialog, Output with Edit text on, selecting turns to delete and its confirmation (D77), the Find and replace dialog and its Replace all confirmation (Phase 38), every Analyse state (unsupported, none, loading, ready, Search empty and with results, a bad query, Change, error, reconnect), the Brief dialog, and Phase 15's: the Add to project dialog (no project; open, key missing), the actions row adding and failed, the folder notice, a summary with its details open, the same summary being edited, as one document, with a quote's line open (Phases 39 and 46), Find and replace in it (D74), and the Summarise all confirmation; and the chat: empty, the key dialog, answering, an answer with quotes, an error, and the notices; with a Gemini model (Phases 19 and 20), the grouped select, the chat's key dialog and the Summarise dialog asking for the Gemini key. Serious or critical violations fail. Phase 48's: the order window, Setup with several recordings, and **Match speakers across files**. Phase 49's: the chat with the `@` list open, and with a session named in a sent question. Each state's colours are checked in dark as well (Phase 52). |
| `theme` | Phase 52 (D99): with Windows light and dark, Light at first, and only **System** follows Windows, also while the page is open; the choice after a reload, and **Clear saved data** back to Light; a dark page printed as in light; text copied in dark (a colour that fades, a summary, inside the summary editor). Don't run it headed: it would use your own clipboard. |
| `keyboard` | The whole flow with the keyboard only, with a visible focus indicator at every Tab stop, and focus returning to dialog triggers and moving to the view heading on a step or mode change. Home's two buttons and **Home**. The engine on Setup, also while Foundry is chosen and not set up (Phase 44). Analyse: open, the Brief, the model (the arrow keys across its Claude and Gemini groups), **Search** under the chat's box (focus moves into its box), Copy and Change; the summaries list (one Tab stop, arrow keys, Enter), a summary, Summarise all and Open transcript. Add to project: the dialog (Escape returns focus), and focus kept in the actions row while it works and after. The chat: Enter and Shift+Enter, **Stop** (focus stays on it as it turns back into **Send**), the details, **Copy**, and Escape from a summary back to the question box. Several recordings ordered, removed and named, and **Match speakers…** (Phase 48). |
| `robustness` | A 50 ms recording, silence, one speaker, 32 speakers, a long unicode file name, blocked `localStorage`/`sessionStorage`, IndexedDB full, offline (ElevenLabs and Claude). |

**Slow `a11y` tests (diagnosed 28 December 2026).** Three long tests went over Playwright's 30-second limit, or near it, now
and then: *Project: every state…*, *Output with a playing transcript…* and *Add to project, its progress…*.

- **Cause:** nothing hung. Each has 9 to 13 axe checks, 12 workers share the CPU, and a build, `cargo test` or another
  agent session beside them slows them further. Axe also opened a second page for every check.
- **Fix:** all three have `test.slow()` (90 s), and `expectAccessible` uses axe's legacy mode, which stays in the page.
  Legacy mode can't check cross-origin iframes: if the app ever gets one, take it out.
- **Dark (Phase 52)** adds a second, smaller check to each of the 82 states: only axe's two rules about colour, about 0.2 s each. In
  the full suite the longest test takes 30 to 40 of its 90 s. Axe checks text only and can't judge some backgrounds, so look at
  borders, shadows and tints yourself.
- **Don't run e2e tests while something else builds in the same folder:** `dist/describe.html` is missing for a moment, and
  the specs may not match the build.

**The project folder in e2e specs** (`tests/e2e/projectFolder.ts`, re-exported by `helpers.ts`):
`useProjectFolder(page, { '<folder name>': files }, { permission })` replaces `showDirectoryPicker` with in-memory
handles. The files live in the spec's Node process: `files(name)` returns what the app wrote, `put()` and `remove()`
change a file as a colleague would, `pickNext(name | 'cancel')` chooses what the next picker returns,
`setPermission('prompt')` ends access as a new browser session does, and `holdReads(prefix)` holds reading files to
show the loading state. `withoutFolderAccess(page)` takes the API away. Seed files come from
`src/testing/projectSeed.ts` (`projectFiles(docs)`, `summaryFileText(doc)`), `makeCorpus`, and the short German
sessions in `tests/e2e/sessionDocs.ts`. `mockAnthropic(page, projectAnswer)` answers translation batches with
`englishFor` and summary requests (`isSummaryCall`) with a valid summary of the turns they sent (`summaryFor`).
`mockAgent(page, (n, call) => reply)` answers the project agent's requests (those with `tools`; others fall through
to `mockAnthropic`) with streamed messages built by `src/testing/agent.ts`, an HTTP error (sent with
`x-should-retry: false`, so the SDK doesn't retry), or a reply held on a promise. Playwright sends a reply's body all
at once, so a partial answer for **Stop** comes from an earlier, complete request of the same question.
`mockGeminiAgent(page, (n, call) => reply)` does the same for the agent with Gemini (Phase 20): requests to
`generativelanguage.googleapis.com` with `tools` get a model turn built by `src/testing/geminiAgent.ts`, streamed by
`geminiSse`; others fall through to `mockGemini`.

### Corpus

The corpus core (`src/domain/corpus/`, Phase 12) is pure TypeScript with unit specs:

| Spec | Covers |
|---|---|
| `sessionText` | The text-only view of a transcript (English and German, with and without a translation), and what changes `transcriptHash`. |
| `normalize` | Case, accents (Latin, Greek, Cyrillic, Arabic and Hebrew points, Japanese voicing marks), `ß`, typographic quotes and dashes, words split at apostrophes and hyphens, and offsets into the original text. Vowel signs kept (Thai, Hindi, Kannada, Malayalam); Japanese and Thai segmented into words (Phase 26). |
| `query` | Words (AND), `"phrases"`, `prefix*`, `OR` (binds tighter than AND), `-exclusions`, and each error. A Japanese term split into its words. |
| `search` | The query semantics, the English, original and both fields, session filter, order, paging, snippets and marks, every planted phrase in a generated corpus, and one word found and marked inside a Japanese or Thai sentence. |
| `quoteCheck` | Changed case, punctuation and accents verify; a changed or added word doesn't; omissions marked `…`, `...` or `[…]`. |
| `sessionKeys`, `citation` | `s1…sN` keys and refs; the **Copy** text with and without a translation. |

`makeCorpus({ hours, seed })` in `src/testing/corpus.ts` generates the test corpus. It is seeded, so it is the same on
every run:
- sessions of 1–3 hours, at about 8,300 words an hour, with 2–5 speakers;
- half English, the rest German and French, each with a full English translation;
- planted phrases at known turns ("charger by the bed", "Ladegerät neben dem Bett", "das Hörgerät nachts", "le
  chargeur près du lit"), listed in its `planted` result. Their words are in no vocabulary, so a search finds only
  the planted turns.

`withWords: true` adds word timings, for realistic file sizes.

### Project folder

The project folder (Phase 14) has unit specs against fakes; happy-dom has no File System Access:

| Spec | Covers |
|---|---|
| `storage/folder` | Paths, `writeText` creating folders and aborting a failed write, the error mapping for each kind (`NotReadableError` is `offline` only when offline, never `permission`), the picker and permission calls, and the remembered handle. |
| `domain/sessionFiles` | Base-name slugs (accents, other scripts, long and empty names) and file classification (conflict copies, swap and other files). |
| `storage/projectFiles` | Create, open, invalid and changed project files; the transcript-file round trip, and what each write expects of its file (`'new'`, a stat, `'overwrite'`). Runs on `src/testing/memoryFolder.ts`. |
| `storage/corpusCache` | Hit, miss on a changed stat, prune, a bad entry ignored, and no IndexedDB. |
| `stores/project` | The statuses, load with progress, duplicates and unreadable files, the cache on a second load, refresh reading only what changed, the rescan every two minutes while visible (not while hidden), the brief and its conflict, switching projects in one step (also to a copy of the folder, or to the same project again), and Clear saved data. |
| `stores/projectSearch` | Search over the open project's sessions, its pages, and Copy text. |
| `ui/composables/useCopy` | "Copied" on one item of a list at a time and for its full time, the one text the clipboard refused, and the same for one thing to copy (D89). |
| `stores/staleNotice` | Dismissing the out-of-date notice (D73): until the next edit, across restarts and windows. |
| Components | `ProjectView` (each state, Change), `ProjectHeader`, `BriefDialog`, `SessionList`, `SessionSearch` (debounce, Enter, Escape, paging, Copy and its fallback, the count announced, a hit opening to its turn, Show all and Show fewer, the results kept on a rescan with **Update results**), `ChatPane`'s Chat | Search (the mode shown, focus, a search kept, an answer announced during a search). |

### Add to project and summaries

Phase 15's specs run the stores against `memoryFolder` behind `src/testing/folderMocks.ts` (the browser side of
`storage/folder.ts`, shared with `stores/project.spec.ts`) and a fake Claude (`setLlmProviderFactoryForTests`):

| Spec | Covers |
|---|---|
| `storage/projectFiles`, `storage/idb` | The summary-file round trip and invalid summary files; the remembered project link (D25) and a damaged one; the transcript's save committed at once, so one made on `pagehide` isn't dropped. |
| `stores/project` | Summaries loaded with their sessions, conflict copies, statuses (out of date by transcript and by brief), the theme vocabulary with and without a session, and the writes and reads the pipeline and Output make, without reading a file back. The recent projects (D49): order, the cap, renames, a folder remembered before the list existed, and `openRecent` when access is refused or the folder is gone, also the open project's, which stays in the list. |
| `stores/pipeline` | Every step order (English skips translation), the files written with their hashes and model, Resume after each step (a translation from its finished batches), Cancel and a late reply, the queue (one at a time, Add to project first, stop on `auth` or `quota`, carry on past others), `beforeunload`, the session open on Output, and the Output transcript replaced mid-translation; a summary changed since it was read left alone, before and during the request (D79); a session that is in two projects. |
| `stores/sessionDocs` | A session's text and translation, only in its file and open on Output: changes saved first, a conflict or a failed save thrown, the transcript replaced during the save, one not added yet, and one linked to another project. |
| `stores/sessionWork` | Who is working on a session: nobody there, each store asked about its own work, one that is gone. |
| `stores/folderSave` | What the transcript and the summary editor share when saving to the project folder: the delay, one write at a time, a change during a write, a conflict, a failed save, **Keep mine**, a document replaced meanwhile, `pagehide` |
| `stores/transcriptLink` | The link set, dropped and remembered; saves debounced and in order; a conflict with Reload and Keep mine; lost access and Reconnect; after a reload: Reconnect without a false conflict, missed changes saved, a colleague's change, the same text with a new stat, relinking by id; the link dropped when its file is deleted (on a rescan and after a reload), and kept for a file that is there but unreadable; changes, another transcript and **Add to project** while a save is still being written; a change while **Keep mine** writes; a save that failed, and Try again; a file or project that was renamed. |
| `ui/composables/useOpenTranscript` | When **Open transcript** asks before it replaces the one on Output, and Cancel; a session that is open already, or open from another project; one that can't be read. |
| Components | `OutputView` (**Open summary**: shown with a summary in the open project, opening it in Analyse mode), `AddToProjectDialog` (each project state, the key, the data line, the model select: its groups, a switch to Gemini asking for that key or not; choosing the project: one known or two, **Add** opening the choice, **Cancel**, refused and missing folders, locked while work runs, no choice for a linked or failed transcript), `ProjectView` (the recent projects under **Change**), `PipelineStatus`, `FolderNotice`, `SessionList` (selection, arrow keys, status marks, Summarise all), `SessionSummary` (each status, every section, quotes checked again, Copy all, Open transcript), `QuoteCard`, `SummariseDialog`. |

### The project's glossary

Phase 51 (D97):

| Spec | Covers |
|---|---|
| `domain/projectGlossary` | Merging in any order gives the same list; adding, editing and deleting the same term on two computers; a slow clock; times that DeScribe did not write; the same word added twice. |
| `storage/glossaryFile` | Reading, unknown fields kept, conflict copies, the change check; what to do about a damaged file, and about one from a newer version. |
| `stores/projectGlossary` | A file that can't be read is never written over, is named with what to do, and is listed in Analyse, also if it's damaged while the list is open; a save that meets a colleague's change keeps both; a save that fails, and is tried again after **Reconnect**; the question before leaving, from a change until it is saved; another project opened with terms unsaved, also during a save: they are written to their own folder, one write at a time, and never to a copy of it with the same project id; what the file lacks (a copy's term, one that an older version lost, a deleted file) written back after a random wait, silently, and never for ever between two computers (GLO-1); a slow listing holds up only the glossary, not the sessions (GLO-10); **Clear saved data** leaves the file alone. |
| `UnsavedGlossaryNotice` | Names the project whose terms couldn't be saved; **Try again** and **Discard changes**. |
| `stores/glossary`, `ui/projectGlossaryFlow` | Which list is in use, and what **Next** and **Run** wait for; **No project** offered when the glossary can't be read; Setup's **Project** and the Glossary step's states, with the real stores. The reason when the chosen project's folder is gone, at every click, and opening it once it is back. A term being edited when a colleague's own version of it arrives, or they delete it. **Run** checks again after its question, in case access to the folder ended, the folder disappeared, or a colleague's term that has finished files sent again came meanwhile. |
| `stores/job`, `features/translation/translate` | The terms kept for translation when the engine takes none, and used (D98); a term added between two tries doesn't have a finished file transcribed again. No run starts without its project's glossary (D97). How many finished files **Run** would send again after a change to the terms or an option, and none if only the terms' order changed (`stores/finishedFiles`). |

E2e specs that aren't about projects choose **No project**: `goToGlossary` and `goToGlossaryWithFiles` do so unless something is chosen.
Use `projectField(page)` to choose, and `chooseNoProject(page)` before clicking **Next** yourself.

### Gemini for projects

Phase 19's specs (`src/testing/geminiSse.ts` builds the stream the SDK reads, one network read per event):

| Spec | Covers |
|---|---|
| `providers/llm/gemini` | The streamed request (`:streamGenerateContent?alt=sse`, the thinking level, the schema, the key in a header); a reply in several chunks with thought parts left out; every refusal finish reason, a blocked prompt, any other finish reason than `STOP` and none, unreadable JSON and an unreadable event; HTTP 402 and 429 (a daily quota against a rate limit), and a 429 inside the stream, without the key; an abort before and during the stream; a failed fetch, a connection lost part-way and any `TypeError` while offline (`network`) against another `TypeError` (`unknown`); the summary schema with no `$ref`/`$defs` and its nullable field as a type array. |
| `providers/llm/models` | Which models are offered, with their labels, prices and defaults; an unknown id (Claude, labelled with the id); retired models, at one provider or everywhere (D95). |
| `stores/pipeline`, `stores/settings`, `storage/projectFiles` | A Gemini job with the Gemini key, `provider: 'gemini'` in the translation and the summary; the missing Gemini key; a Gemini rate limit stopping the queue and a Claude one not; `projectProvider` following the model; summary files with, without and with an unknown provider. |
| Components | `ProjectHeader` (the two groups), `AddToProjectDialog` and `SummariseDialog` (the Gemini key and the data line naming Google), `SessionSummary` (the Gemini label). |

Phase 20's specs, for the chat with Gemini (`src/testing/geminiAgent.ts`: a scripted fake `fetch`, request n → reply
n, each request kept, and builders for model turns, text, thought and function-call parts, usage and Google errors):

| Spec | Covers |
|---|---|
| `providers/llm/geminiAgent` | The request (instructions then context, the declarations in order, the thinking level, the output limit), unchanged on every request and on a follow-up; search → read → answer with streamed text, tool events and usage (cached tokens taken out of the input, thinking added to the output); a follow-up sending the earlier turns unchanged with their thought signatures; thought parts never in the text; parallel calls answered in one turn, in order, with their ids; a tool that throws, bad arguments, an unknown tool; `maxIterations`; `MAX_TOKENS` with and without a call; a malformed or unexpected call sent again once, its text taken back by `retry` (with the line break after a function turn), then `bad_output`; `TOO_MANY_TOOL_CALLS`, any other or unknown finish reason and none, as text and as a call that never runs; every refusal finish reason and a blocked prompt; an abort mid-stream and mid-tool; HTTP 400 (`API_KEY_INVALID` and another), 401, 402, 403, 429, 5xx, a failed fetch (`network`, another `TypeError` being `unknown`) and an error inside the stream, without the key; a conversation from another model, another provider or nowhere. |
| `providers/llm/gemini`, `providers/llm/models` | The exclusive bounds of the agent's tool schemas written as inclusive ones; the Gemini prices. |
| `stores/chat`, `ChatPane` | A Gemini model asks Gemini with the Gemini key; a chat keeps its provider when the model changes, until **New chat**; `needsKey` follows the provider; the key dialog with the Gemini label and naming Google. |

### Models in specs

A spec that needs a cloud model asks for its role in `src/testing/modelRoles.ts`: `DEFAULT_CLAUDE`, `STRONG_GEMINI`,
`DEFAULT_FOUNDRY` and so on (D95). E2e specs use the same roles.
- **Old saved data** uses `SAVED_MODEL` in `src/testing/projectSeed.ts`, which is never updated.
- **A version is written out** only where it is what is tested. `scripts/modelNames.spec.ts` fails for any other file, and
  lists the ones that may, with the reason.

### Microsoft Foundry

In both builds (D66, D70). Every reply is faked.

Phase 42, task 5: the screens for Claude in Foundry (`src/testing/foundry.ts` sets Foundry up).

| Spec | Covers |
|---|---|
| `stores/foundryCheck` | Verify's results, one for each deployed model, kept, cleared by any change to what it tested, a running check stopped and its late answer dropped, the newest of two checks. |
| `FoundrySection` | A pasted address becomes the resource's name; a refused one keeps the name saved before; a key typed as the endpoint or a deployment's name is never saved; a name box for each ticked model; nothing ticked at first; when Verify is offered and what it shows; with only a deployment of a model this version doesn't know, it checks transcription. |
| `TranslateDialog`, `ProjectModelSelect` | Both models listed, each greyed out until it has a deployment; in the dialog, the way to Settings until Foundry is set up, no key field (also after a refusal) and Microsoft named; a saved Foundry that isn't set up stays chosen. |
| `SettingsView` | The band's place, and About's words and links in both builds: what goes to Microsoft, the temporary copy, where the key is. |
| `foundry-web` (e2e, Phase 44) | The built HTML file, on a made-up resource. It fails if a page asks any host but the resource's two and ElevenLabs. Settings and Verify; a WAV transcribed, with the form that was sent; an M4A and a video refused on Setup and taken with ElevenLabs, and a renamed M4A refused before anything is sent; a 403, then **Try again** with another key; translation, **Add to project** and the chat; a Foundry that isn't set up stays chosen and leads to Settings; the key with and without **Remember keys**, across a reload and in a new tab; the resource's name on Setup at 375 and 320 px; a summary made with Foundry opens. |

Task 6, the recording converted for it, is all in `npm run desktop:test` (`src-tauri/src/foundry/`): the WAV and its header, reading a
range of it, a stereo recording at another rate, Ogg Opus, a full disk, releasing, the start-up sweep, cancelling, an unknown
token and the command lists. `shared/decode.rs` and `shared/mp4.rs` cover audio that starts late (`fixtures/audio/late-2s.*`) and a gap inside it (`gap-2s.*`). `src-tauri/tests/convert_worker.rs` converts and cancels with the real `describe.exe`,
and `src-tauri/tests/stt_worker.rs` plays scripted transcriptions with it, among them workers that don't exit.
`packs/lock.rs`, `packs/download_tests.rs` and `src-tauri/tests/llm_worker.rs` cover the lock between two open copies of the app.

Task 7, the transcription provider (`src/providers/transcription/foundry/`). Nothing has run against MAI. The replies are
`fixtures/foundry/` (written from Microsoft's documentation) and conversations from `src/testing/foundrySpeech.ts`.

| Spec | Covers |
|---|---|
| `request`, `languages`, `limits` | What is sent for each choice in Setup, the neutral file name, MAI's 65 codes, `no` ↔ `nb`. |
| `mapper` | Words with and without punctuation, Japanese, a reply without speakers or phrases, the main language. |
| `parts`, `stitch` | Equal parts inside 1 h and 250 MB, clips of quiet speakers, the WAV's bytes; the cut, matching speakers, doubt giving a new speaker; a 3-hour conversation cut, relabelled, shifted and joined again. |
| `bridge`, `transport`, `send`, `errors` | Reading in 16 MiB pieces, a cancel at each moment, releasing; progress; which failures are sent again and when; each error's words, without the key. |
| `provider` | What both builds share: the route's limits, its words as a transcript, progress, errors and a cancel. |
| `convertedRoute` | The desktop app's route: the phases in order, the copy released after success, failure and cancel, halving down to 10 min, Ogg Opus sent whole. |
| `wholeFileRoute` (Phase 44) | The HTML file's route: each format's name, type and bytes; the file never read past its first 4 kB; a wrong format, an empty file and one that is gone refused with no request; a 503 sent again twice; a cancel; no key in an error. |
| `format` (Phase 44) | What a file is, from its first bytes: the four formats, and what isn't one of them (M4A, MP4, WebM, AAC, Vorbis, a RIFF that isn't WAVE, a file that is too short). |

Task 8, the run from Setup to the transcript, with a fake provider:

| Spec | Covers |
|---|---|
| `ui/transcriptionRun` | Every engine from Settings to what leaves the page, with the real stores and providers and fakes only for XHR and the Tauri commands: each engine gets its own key, resource or card and no other's; **Try again** and **Try on the processor**; the buttons after each refusal. It names nothing of the provider contract, so it should pass unchanged when that is refactored. |
| `stores/transcriptionRequest`, `stores/recording` | What each engine needs before it can run, and its setup made from Settings; Next waits for Foundry's setup and never asks for the ElevenLabs key. The file is checked again when the engine changes, with that build's limits. |
| `stores/job` | The connection sent and never saved; converting, then each part uploaded and processed, with its own timer; cancelling and the leave-page question in each phase; **Try again** with the key and resource as they are now. |
| `JobStatus`, `SetupView` | The line of each phase, with its part, in one live region; **Try again** after a 403, and after an error fixed in Settings once Foundry is set up; Foundry disabled, offered, and chosen without its key, in both builds; the options it takes; in the HTML file, the resource's name and an M4A refused. |
| `stores/glossary`, `GlossaryEditor` | Limits that follow the engine, and the limit on the list's words. |

Task 9, Verify's speech half, with fake replies:

| Spec | Covers |
|---|---|
| `verify` | The request and its second of silence; any 200 passes; each failure's words, after one request and without the key; a cancel. |
| `providers/index` | Both halves checked, whatever the other one finds, and each ended after 30 s without an answer. `stores/foundryCheck` and `FoundrySection` (above) show the two. |

`npm run verify:single-file` fails if the HTML file contains the desktop app's conversion for Foundry (`foundry_prepare`), or if the
HTML file's CSP, the desktop app's CSP and its own list aren't the same five hosts.

### API keys in Windows Credential Manager

Phase 43, the desktop app only. Every key is fake. The specs use `src/testing/keyBridge.ts`, a stand-in for Rust that follows
`src-tauri/src/keys/vault.rs`: change the two together. A spec that turns `__DESKTOP__` on and sets keys calls
`resetKeysForTests()` beside `sessionStorage.clear()`.

| Spec | Covers |
|---|---|
| `storage/secrets` | The HTML file's keys: a tab with keys of its own reads no others (SEC-1). In the desktop app: edits in order, ticking and unticking, F5 and a restart; a key that couldn't be read, which only the user replaces or deletes; each failed write; moving 2.0.0's keys; everything where Credential Manager is blocked. |
| `desktop/keys` | The commands' arguments and replies, an unreadable one, each error, and no key in an error or the console. |
| `main` | The app is created after the keys are read in the desktop app, and at once in the HTML file. |
| `stores/settings` | Which line is shown when there are several failures or a block, when **Forget all keys** is offered, and a start after a failed read. |
| `SettingsView` | Which sections start open, and that each opens on its own. Each line under the checkbox, none when all is well, **Forget all keys** with only an unread key and what is announced after it, a delete tried again when the window gets focus, and About in both builds. |
| `settings` (e2e) | The HTML file never mentions Credential Manager. |

`npm run desktop:test` covers `src-tauri/src/keys/`: the commands and their order, closing while a save runs, the entry names and the
rules with a fake store, and real entries under a random `Dtype.DeScribe.test/…` name, deleted at the end.
`npm run verify:single-file` fails if the HTML file contains any of it, or if a text it looks for is no longer in the source.

### The theme

Phase 52 (D99). A spec that changes the theme removes `data-theme` from `<html>` afterwards.

| Spec | Covers |
|---|---|
| `ui/styles/tokens` | The contrast checks in both themes; in dark also text and outlines on grey panels, and the speaker colours; the order of the `color-scheme` rules. |
| `stores/settings/theme`, `main` | The saved theme applied before the keys are read, without creating the settings store; Light when nothing is saved or storage is blocked; the desktop app's window told, and nothing told in the HTML file. |
| `stores/settings`, `stores/settings/prefs`, `SettingsView` | The default, a bad value, saving and resetting; the **Appearance** radios. |
| `ui/composables/useLightCopy` | A dark page made light for a copy or a cut and put back, with its fades ended; what it leaves alone. |
| `desktop/windowTheme` | One command at a time, the last choice winning, and a failure logged. |

`npm run desktop:test` covers the three choices and wrong ones, the background colours against `tokens.css` and `tauri.conf.json`
(`window_theme.rs`), and the window waiting for both the page and its theme (`launch.rs`).

### Project chat

Phase 17's specs run the chat store against a fake `AgentProvider` (`setAgentProviderFactoryForTests`), with
`requestAnimationFrame` run by hand:

| Spec | Covers |
|---|---|
| `stores/chat` | The provider made for the chat's model; the snapshot made once and the context unchanged for a follow-up; the parse throttled to one per frame; success, the backstop (`limit`), an error (the conversation kept) and **Try again**; **Stop** (the partial answer kept, the next question going on from before it); a request sent again (`retry`), whose text is shown and saved once; a question while one runs; **New chat** and a new snapshot; the three notices and `needsKey`; another project; no storage written. Phase 49: a question's named sessions, live, reopened, copied and after **Try again**, and with one missing from the snapshot. |
| `domain/mentions`, `useMentionList`, `features/agent/question` | Phase 49 (D94): unique labels; finding the names in a text; the list's rows and their order; when it opens and closes, its keys, and input methods; the note word for word. |
| `stores/chat/*` | Each part alone: which messages a file keeps; the snapshot's keys and the change count; one copy when the file changed elsewhere, also with a save waiting or after a failed copy; a run's Stop, cancel and late results; the draft's one publish per frame. |
| `providers/llm/agentLoop` | The loop both agent providers share (audit CQ-2), with a scripted adapter: a blank line before each reply's text but the first, an empty piece of text ignored, a re-sent request's text taken back with its break and the break streamed again, `bad_output` after the re-sends, the usage of every request, `again` without running its calls, parallel calls answered in one turn in their order, an unknown tool, an invalid input and a tool that throws, an abort while tools run, `maxIterations`, every error through `toError`; conversations continued unchanged, and refused from another provider module or model before any request. |
| Components | `AnswerBlocks` (every block kind, HTML-like text, both quote variants), `ChatActivity` (the summary line, costs, nothing to show), `ChatInput` (Enter, Shift+Enter, IME, Send and Stop, the `@` list), `ChatPane` (the status for screen readers, Stop, Try again, the key dialog, the notices, following the answer), `QuoteCard` (the Copy button's name, an unknown turn), `ProjectView` (summary and chat, Escape). |

### Find and replace

Phase 38 (DECISIONS.md D59).

| Spec | Covers |
|---|---|
| `domain/replace` | `findMatches`: case, accents and `ß`, whole words (*Annabel* not, *Anna's* and *Anna-Lena* yes), names of two words and not across a comma, punctuation only, several matches in a turn, order, a Japanese name. `replaceInText`, `replaceInWords` (one word, two merged, punctuation kept, one occurrence or all, the fallback when the counts differ), `snippet` and `shiftMatches`. |
| `domain/fillerTurns` | Select Fillers (D77): what counts as a filler turn in English and German and what doesn't (more words, a question, a no), in the original or the translation. |
| `domain/deleteTurns`, `ui/composables/useTurnSelection` | Deleting turns (D77): text, words, English and hashes gone, the other turns the same objects, speakers removed or kept, unknown ids, never every turn; ticking one or a range either way, and turns that go meanwhile. |
| `domain/turnText`, `domain/transcriptReplace` | Changing what turns say (D86): the hashes a translation from before D39 gets, those it has kept, one or all, words only, the English, and the same object back when nothing changes. |
| `stores/transcriptLink` | Each of the eight edits counts as unsaved until the project file has it (D86). |
| `stores/settings/prefs` | Every preference (D87): saved without the others (the translation's provider and model together), loaded again, and back to its default after a reset, also after the next change and a restart. |
| `stores/recording` | The file's check, a newer choice winning over a slower one, and that nothing of it is saved or cleared with the preferences (D87). |
| `stores/transcript` | `replaceMatches`: only the changed turns are new objects; the Original's text and words, the English's texts with its `sourceHashes` kept; those turns stale for the English; nothing for an empty replacement or no matches; the save debounced. |
| Components | `ReplaceDialog` (the debounced list and count, Next wrapping, Replace and a skipped match, a row clicked, Enter, the inline confirmation and Cancel, the disabled buttons, the English line, the live region, nothing left once closed), `OutputView` (when **Find and replace…** is offered, the version passed on, a selection filling **Find**). |
| `domain/summaryReplace`, `stores/summaryEdit` | In a summary (D74): the texts searched and those left out, one match or all, a stale match skipped, `isNew`; `replaceMatches` saved without editing on, its draft closing once saved, a conflict with **Keep mine** and **Reload**, **Edit** going on from it, and another session's draft left alone. |
| `SessionSummary`, e2e `summary-edit` | **Find and replace…** after **Edit** and when it's hidden, a selection filling **Find**, **Replace** and **Replace all** on the page and in the file, and the notice when a save stops. |

### Editing a summary

Phase 39 (DECISIONS.md D60), and Phase 46's editor (D76).

| Spec | Covers |
|---|---|
| `domain/richText` | Line breaks (two spaces and a newline) and bold italic, in paragraphs and items; a heading's level; `formatText` then `parseText` on a few hundred generated texts (seeded `prng`); spaces at the edges of bold and italic; `tidyLines` twice changing nothing. |
| `domain/summaryEdit` | What find and replace, the title and **Done** use: `setBlockText` returning a new summary only when something changes, keeping the other entries and unknown fields, and a list's lines (D75); the rules when the title or a block is left (title restored, finding *Not discussed*, theme name restored, synopsis may be empty); the overview's paragraphs; `isNew` against the other sessions' themes; the tidy on **Done**. |
| `domain/corpus/quoteCheck` | `findQuoteTurn`: the first verifying turn, the transcript's words, omissions, a translated session, none. |
| `ui/editor/summaryDoc` | There and back for every fixture giving the same object; one changed field leaving the rest identical; unknown fields; `NOT_DISCUSSED`; an unchanged text keeping its string, also after an undo; `isNew` after a rename and after renaming back; themes and rows added and emptied; the schema. |
| `ui/editor/acrossFields` | The guard (D76): every pair of fields as the two ends of a selection, at their start, middle and end, both ways round, deleted and typed over, keeping the questions and respondents and a valid document; whole and partial themes, rows and quotes; `AllSelection`; `keepsEntries` refusing a removed question or respondent; the extension in an editor. |
| `ui/editor/summaryKeys`, `summaryFormat`, `quoteDrafts`, `summaryPaste`, `summaryCaret` | Return, Backspace, the arrows and Tab in each kind of field, and the hints; bold, italic and lists from commands and keys, refused across fields and in one-line fields; **Add quote**'s line, found or not, and its undo; paste from a web page, plain text with a list, Word, a one-line field, a copy from the summary, a quote, a script, `onerror` and `onclick`, and a drop; each field's announced name and the tint. |
| `storage/projectFiles`, `stores/project` | what `writeSummaryFile` expects of its file; unknown fields surviving read and write; `saveEditedSummary` (no rescan, the conflict copy that won, `changed` and Keep mine), `readSessionSummary`, and two copies with the same `createdAt` (the one written last wins). |
| `stores/summaryEdit` | The debounced save with every other field kept, saves in order, **Done** (tidied, then ended), `pagehide`, a conflict, **Reload** and **Keep mine**, a rescan not replacing the draft, a lost folder, no start while the pipeline works on the session, and the pipeline leaving an edited session alone; changes during a save or **Keep mine**; a save that failed, **Try again** and **Reconnect**; another session or project; the "Leave site?" warning. |
| `stores/chat`, `ChatPane` | An edited summary counted in the notice; a summary read again unchanged not counted. |
| Components | `SessionSummary` (*Edit (Phase 46)*: the document and the title, typing saved, Done, a new `generation` replacing the document and its undo, the toolbar, **Add theme**, **Remove theme** and **Remove quote**, the field named; the buttons hidden while editing or working; the reading tests unchanged), `EditorToolbar` (each button's state, the arrow keys, `aria-pressed`, **Add quote**), `FolderNotice` (the summary's notice), `ProjectView` (Escape in an editable field). |
| e2e `summary-edit` | Typed edits in the file (other fields and an unknown one kept), the summaries list, **Done**, a reload; Return and Shift+Return, the keys across fields and the title, Escape to **Done**; a selection across sections with the mouse, cut and typed over, and an input method through CDP, each taken back by one undo; the buttons and keys, `1. `, a removed theme undone and redone with its quotes and turn ids, a new history after **Done**; a quote selected with ↓ and removed, and one added from the toolbar by pasting its words; the field named and tinted; pasted HTML keeping bold and lists and losing a script, and a drop on a theme's name; a file changed behind the page and **Keep mine**; nothing moving when **Edit** is pressed at 375 and 1280 px; line breaks and bold italic kept; Find and replace and the pinned actions. |

## Performance

`npm run test:perf` on a synthetic 3-hour meeting: 4 speakers, 25,001 words, 2,209 turns. It asserts the targets at
normal speed, and repeats the run at 4× CPU throttling (a slow laptop) for information. Since Phase 48 it also runs the same transcript as a session of
three files.

Results for 1.0.0 (2026-10-14, the maintainer's Windows PC, Playwright Chromium):

| Measure | Target | 1× CPU | 4× CPU |
|---|---|---|---|
| Render after transcription (response → painted) | < 1 s | 198 ms | 979 ms |
| Startup with a saved transcript (to the Setup banner) | – | 123 ms | 348 ms |
| Render on **Open** | < 1 s | 113 ms | 544 ms |
| Scroll through the whole transcript | – | p95 frame 17 ms | p95 frame 33 ms |
| Rename, per keystroke (typing a 24-character name) | < 100 ms | mean 19, max 28 ms | mean 113, max 190 ms |
| Export `.docx` | < 5 s | 186 ms | 818 ms |
| Autosave (IndexedDB write) | – | 31 ms | 70 ms |

Renames were 58–100 ms per keystroke (300–420 ms at 4×) until the speaker column got a fixed width (DECISIONS D17).

Edit text, added in Phase 9 (2026-10-14, same PC):

| Measure | Target | 1× CPU | 4× CPU |
|---|---|---|---|
| **Edit text** on (click → every turn painted as a box) | < 1 s | 312 ms | 1,747 ms |
| Edit, per keystroke (typing 48 characters into a turn mid-list) | < 100 ms | mean 17, max 24 ms | mean 74, max 129 ms |

The PC was slower that day: the Phase 8 measures came out higher on the branch and on `main` alike (render 335 ms,
Open 233 ms, rename mean 49 / max 67 ms on `main` at 1×), so the table above is not comparable line by line.

Find and replace, added in Phase 38 (2026-11-21, same PC). The fixture now has the name *Anna,* in place of the first
word of 7 utterances in 10, so it's in 1,545 places in most turns; the word count, the timings and the other words are
as before.

| Measure | Target | 1× CPU | 4× CPU |
|---|---|---|---|
| **Find**: typing *Anna* → the list of 1,545 matches painted, less the 150 ms wait for the typing to stop | < 100 ms | 67–80 ms | 302 ms |
| **Replace all** of those 1,545 → the transcript painted | < 1 s | 177–187 ms | 218 ms |

Searching is a small part of it: `findMatches` takes about 3 ms for the 1,545 matches and their snippets 1.5 ms (in
Node). The rest is the list: 139 ms at 1× until its rows got `content-visibility: auto`, so rows out of view aren't
laid out until they're scrolled to.

Merging speakers, added in Phase 45 (2026-12-17, the same PC, in Edge):

| Measure | Target | 1× CPU | 4× CPU |
|---|---|---|---|
| Merge two of the four speakers (click → their turns painted) | < 300 ms | 103–130 ms | 785 ms |

The PC was slow that day, with `main` as with this phase: on both, the slowest rename was mostly over 100 ms, the slowest edit
keystroke 120 ms or more, and Find's list took about 250 ms. So `test:perf` failed on those targets on both.

Deleting turns, added in Phase 47 (2026-12-18, the same PC, Playwright Chromium; five runs at 1×, one at 4×):

| Measure | Target | 1× CPU | 4× CPU |
|---|---|---|---|
| **Delete turns…** on (click → a checkbox beside every turn) | < 1 s | 124–318 ms | 920 ms |
| Tick one turn; a range of 200 with Shift | < 100 ms | 13–30 ms; 20–42 ms | 76 ms; 138 ms |
| Delete 200 turns (confirm → painted without them) | < 1 s | 237–514 ms | 1,439 ms |

Deleting repaints every turn, as each loses its checkbox, so its target is that of **Edit text**. Nearly all of the time is the
browser's style recalculation. The other measures were the same as on `phase-46-editor` in three alternating runs of each. Two
checks in `test:perf` fail on both branches: Find's list (113–124 ms, up to 245 ms when the PC is busy), and `project.perf.ts`,
which finds no **Reconnect** button after its reload.

The turn list without `v-memo` (2026-12-29, multi-file audit MUL-4; the same PC, Playwright Chromium; three alternating runs of each at 4×).
Vue skips a turn whose props haven't changed by itself, so the times are about the same:

| Measure | 4× CPU, before | 4× CPU, after |
|---|---|---|
| Rename, per keystroke | mean 120–134, max 177–190 ms | mean 121, max 174–192 ms |
| Tick one turn | 52–54 ms | 59–107 ms |
| Merge two of the four speakers | 199–218 ms | 216–234 ms |

At 1×, renames were the same too (mean about 26 ms, in four alternating runs of each). Find's list misses its target before and after.

With Playwright's default 12 workers on this PC, the long `a11y` tests can run into the 30 s limit (they take about 9 s alone, up to 12 s since Phase 52).
`npx playwright test --project=chromium --workers=6` passes.

### Corpus search

`npm run bench` searches a generated 300-hour corpus (`makeCorpus({ hours: 300, seed: 20261019 })`): 148 sessions,
147,000 turns and 2.5 million words. 67 sessions are German or French with an English translation. Each query runs
on English and original text (`field: 'both'`, 5 hits listed per session). The budget is 200 ms per query (DECISIONS T12). The browser measure is in Phase 14's `test:perf`.

Results (Phase 12, 2026-10-19, the maintainer's Windows PC, Node 22.19):

| Query | Mean | p99 |
|---|---|---|
| `battery` (a word) | 40 ms | 44 ms |
| `charg*` (a prefix) | 33 ms | 43 ms |
| `"charger by the bed"` (a phrase) | 41 ms | 48 ms |
| `night OR evening` | 65 ms | 75 ms |
| `battery -app` (an exclusion) | 45 ms | 52 ms |
| `charg* night OR evening` | 53 ms | 66 ms |
| `the` (in most turns; for information) | 38 ms | 45 ms |

It's a plain scan: every turn's text is normalised once (`prepareCorpus`), then each query is a few `includes`
calls per turn. Preparing the 300 hours took 405 ms, plus 42 ms to turn the transcripts into session text. Vitest
warns that its module runner slows the prepare figure, so in the app it's at most that.

### Project load and search

`npm run test:perf` also opens a generated 300-hour project in the browser: the `npm run bench` corpus with word
timings (148 sessions, 147,034 turns, 188 MB of transcript files), through the fake folder. Files are moved into
the page before each timed load, so the times are the app's own: reading, checking, converting and caching.

Results (Phase 14, 2026-10-20, the maintainer's Windows PC, Playwright Chromium):

| Measure | Budget | 1× CPU |
|---|---|---|
| First load (nothing cached): **Open project** → every session listed | – | 1,462 ms |
| Load from the text cache: **Reconnect** → every session listed | – | 206 ms |
| Search, Enter → results painted, each of the 7 bench queries | < 200 ms | 49–60 ms |

**Phase 15 (2026-10-20):** this test fails before it measures the load from the cache, on the Phase 14 commit as well
as on Phase 15. After the reload, the page shows the no-project state instead of **Reconnect** within the expect
timeout (5 s). The 3-hour transcript still meets every target: render 308 ms, rename mean 28 / max 55 ms, Edit text
on 152 ms. Summary files aren't part of the generated 300-hour project, so its load path is unchanged.

**2026-10-28 (D30):** the search moved into the chat pane, so clearing it no longer re-renders the summaries list. The
"Summaries list (148) after clearing the search box" measure (12 ms) was dropped; the test now switches the pane to
**Search** before it times the queries.

The first query used to take 370 ms, because it prepared the corpus for search (normalising 300 hours). The store
now does that in an idle callback once the list is painted. On a real OneDrive folder whose files are only in the
cloud, the first load also waits for the downloads: about a minute for 210 MB (reference doc, F8).

**Phase 49 (2026-12-29):** the chat's `@` list opens in 17–19 ms with 300 sessions (budget 50 ms).

## Manual checklist (before every release)

Run it with the **release file, downloaded from SharePoint** (so it carries the *Mark of the Web*), in **Edge and
Chrome** on Windows. Use your own recordings and keys, and never commit either. Mark each cell ✔, or ✘ with a note
below the table.

| # | Scenario | Edge | Chrome |
|---|---|---|---|
| 1 | Open the file from Downloads (with Mark of the Web): no warnings or blocked features | ☐ | ☐ |
| 2 | 5 min English interview, 2 speakers, auto language, no glossary | ☐ | ☐ |
| 3 | 15 min German meeting, 4 speakers, language = German, glossary of 30 terms | ☐ | ☐ |
| 4 | 10 min French recording, speakers = Auto | ☐ | ☐ |
| 5 | 60+ min file: completes, the timer runs, the result is correct (records **V4**) | ☐ | ☐ |
| 6 | Rename speakers → export Original `.docx` → opens cleanly in Word | ☐ | ☐ |
| 7 | Translate the German transcript with Claude, then with Gemini → export English `.docx` (records **L3**) | ☐ | ☐ |
| 8 | Click turns → playback is in sync; Follow works; Space plays and pauses | ☐ | ☐ |
| 9 | Reload mid-way → Setup offers the last transcript; re-attach the audio → playback | ☐ | ☐ |
| 10 | Wrong key → a clear error; Cancel mid-upload → a clean state | ☐ | ☐ |
| 11 | Zero retention on (an Enterprise key if available; otherwise the expected error) | ☐ | ☐ |
| 12 | Remember key on and off, across a reload and a browser restart | ☐ | ☐ |
| 13 | **Edit text** → correct a turn → reload → **Open** → the edit is there → export Original `.docx` → it has the edit | ☐ | ☐ |
| 14 | Start a run → **Home** → Home shows *Transcribing…* → it finishes → **Transcribe** → Output shows the transcript | ☐ | ☐ |
| 15 | A real OneDrive project: **New project…** in a synced folder → Brief → close the browser → **Reconnect** → a colleague's new session appears on focus, and within two minutes with the window left in front → search → **Copy** pastes the turn with its citation | ☐ | ☐ |
| 16 | On a Demant-managed laptop with `OneDrive - Demant`: run F1–F4 of [reference/file-system-access.md](reference/file-system-access.md#how-to-run-the-checklist), and note any `FileSystem` policies in `edge://policy` / `chrome://policy` | ☐ | ☐ |
| 17 | A real German session and a real English one → **Add to project** in a OneDrive project → the German one is translated, both are summarised → read each summary, **Copy** a quote → rename a speaker on Output → the session is out of date → **Regenerate** → close the browser, reopen, edit → **Reconnect** saves it (records **S1**–**S3**) | ☐ | ☐ |
| 18 | A real OneDrive project with summaries → ask a question you know the answer to → the activity and cost look right, the quotes are checked and **Copy** pastes with the citation → a follow-up, then a third heavy question, one asked after more than 5 minutes: each costs about what the first did (D47) → **Stop** mid-answer → **New chat** → with Opus too (records **A1** and **A2**, run in Phase 18) | ☐ | ☐ |
| 19 | With **Gemini 4 Carbon** selected in Analyse mode: **Add to project** on a real German session → the dialog asks for the Gemini key and names Google → it is translated and summarised → the summary's details say "Made with Gemini 4 Carbon" → **Copy** a quote (records **G1**–**G3**) | ☐ | ☐ |
| 20 | Row 18 with **Gemini 4 Hydrogen**, then **Gemini 4 Carbon**: the same questions, the activity and cost, the quotes checked, a follow-up, **Stop**, **New chat** (records **A1**–**A4** for Gemini) | ☐ | ☐ |
| 21 | A short Spanish recording with language = Spanish, and a Japanese one with Auto-detect → each header names the language → **Translate to English** → export both versions → add both to a project → search a word of each original (records **V7**) | ☐ | ☐ |
| 22 | Two real project folders, each opened once, then restart the browser → **Add to project…** on a new transcript → choose the project that isn't first → **Add** → the browser's own prompt appears → allow it → the project loads and the transcript goes there, and only there → **Change** in Analyse → click the other project → it opens (D49; the e2e harness fakes the prompt) | ☐ | ☐ |
| 23 | A real German transcript with a translation: select a name in a turn → **Find and replace…** → step through with **Next** and **Replace**, then **Replace all** the rest → **English** → replace it there too → reload → **Open** → both changes are there → export both `.docx` → each has the replacement → **Add to project** → open the session's `.transcript.json` in a text editor: the name is in neither the text nor the words (D59) | ☐ | ☐ |
| 24 | Two computers on one OneDrive project, the same summary open on both → **Edit** on each → move through it with the arrow keys, Enter and Backspace, paste a quote from Word → type on one, then on the other once OneDrive has synced → the second says the summary changed → **Keep mine** → both show it after OneDrive syncs → **Regenerate** replaces it (D60) | ☐ | ☐ |
| 25 | Phase 46 (D76), and in the desktop app too: **Edit** a summary → select from the overview into a theme with the mouse → **Delete** → every research question and respondent is still there → **Ctrl+Z** brings it all back → Return and Shift+Return in a finding, **Bold** and a list from the buttons → **Done** → reload → all of it is there | ☐ | ☐ |
| 26 | Copy a bulleted list with a bold word from Word → paste it into a finding: the list stays a list (its bold may go) → paste it into a theme's name: one line | ☐ | ☐ |
| 27 | With NVDA or Narrator, go through a summary while editing: the text box is named *Summary*, each part is named as the caret enters it, quotes are read, the toolbar's buttons say whether they are on, Escape reaches **Done** | ☐ | ☐ |
| 28 | Select from the overview into a finding → type over it with the Windows emoji panel (Win+.), then with a Japanese IME → the questions stay, the text goes in, one **Ctrl+Z** takes it back | ☐ | ☐ |
| 29 | A researcher edits a real summary for 30 minutes and notes anything that surprises them | ☐ | ☐ |
| 30 | A translated session in a OneDrive project → **Open transcript** → **Delete turns…** → tick a turn, play it from its time, Shift+click a later one → **Delete** → confirm → reload → the turns are gone from both versions → open the session's `.transcript.json` in a text editor: none of their text is there → the summary is out of date (D77) | ☐ | ☐ |
| 31 | Phase 44, with a real Microsoft Foundry resource: set it up in Settings and **Verify** → on Setup, **Resource** names it → transcribe a WAV or MP3 interview of 30 min, one of 1 h and one of just under 2 h with **Microsoft Foundry**: the speakers are right (FH3) → translate it, **Add to project** with a summary, and ask a question and a follow-up with Claude in Foundry (FH4) → choose an M4A: Setup refuses it | ☐ | ☐ |
| 32 | Phase 48 (D92), with a real interview in two files: choose both with ElevenLabs → the turns at the break are right, and nothing is lost there → the samples played in **Match speakers across files** are enough to recognise each person (**MS1**) → an M4A and an MP3 as one session → playback runs on from one to the other (**MS4**) | ☐ | ☐ |
| 33 | Phase 49 (D94), and in the desktop app too, where the list hasn't been tried: in a real project, type `@` in the chat → the list opens right above the box → choose a session with **Enter** → **Ctrl+Z** takes it back → type `@` with a Japanese input method on: the list opens → "What did @… say about …?": the activity shows that session first (**SM1**) → "Compare @… and @… on …": both sides are given (**SM2**) → "Is @… unusual in this?": others are read too (**SM3**) → click a name in a sent question: its summary opens, and **Esc** goes back. SM1 to SM3 with Claude and Gemini, and SM1 with Gemma | ☐ | ☐ |
| 34 | Phase 51 (D97), with two computers on one OneDrive project: on both, **Setup** → choose the project → **Next** → add a different term on each at the same moment → once OneDrive has synced, both terms are on both → take one offline, add a term on each and edit the same third term on both → back online, both new terms are there, and the later edit of the third → delete a term on one: it goes on the other and doesn't come back → a `describe-glossary-….json` copy, if OneDrive made one, changes nothing → after five minutes with the project open and OneDrive synced, delete the copy and restart DeScribe on both: every term is still there, and no new copies keep appearing → then **Run**: a name from the list is spelled right | ☐ | ☐ |
| 35 | Phase 52 (D99): with Windows light, then dark, choose **System**, **Light** and **Dark** in Settings: the page follows, and **System** changes with Windows while DeScribe is open → close and open it in **Dark**: note any white flash → in **Dark**, copy a passage from a summary into Word, and look at the print preview: both are dark on white (**DT1**) → the same in the installed desktop app, also as the first start after a reboot: the title bar matches the page, with no flash between the splash and the page (**DT2**) → an hour of real work in **Dark**: read a transcript, edit a summary, use the chat, open Settings, and note anything hard to see (**DT3**) | ☐ | ☐ |

Where results go:
- **Scenario 31:** how long each length took, and whether it worked, go into the FH3 and FH4 rows of
  [reference/foundry.md](reference/foundry.md#from-file).
- **Scenario 5:** processing time ÷ audio length (shown on Output) goes into the V4 row of
  [reference/elevenlabs-stt.md](reference/elevenlabs-stt.md).
- **Scenario 7:** rough tokens, cost, duration and quality notes for each provider go into the L3 row of
  [reference/llm-providers.md](reference/llm-providers.md). It's also the first proof that the real APIs accept the
  browser's CORS preflight.
- **Scenarios 2–4:** the processing times go into the V4 row too.
- **Scenario 16:** the results go into the checklist and verification log of
  [reference/file-system-access.md](reference/file-system-access.md). A policy that blocks folder access is a
  no-go for projects on those laptops (PROJECTS.md §9 Q4).

**The desktop app:** `npm run desktop:test` runs the Rust tests (`cargo test`). Some tests are opt-in, since they need
the real engines and models (`npm run desktop:stt-runtime`, `npm run desktop:fetch-models`). One process can't load
both engines (their DLLs share names), so run them in two commands: `cd src-tauri; cargo test --lib -- --ignored
on_the_processor`, then `cargo test --lib -- --ignored on_a_card` (on the first card; `DESCRIBE_STT_TEST_GPU=1` for the
second). They load both models from a folder named with ø and ü, and list the cards (none on the processor engine). Run
them after any change to an engine. Gemma's opt-in tests need the real file (`npm run desktop:fetch-models -- --llm`,
14.4 GB, into `.llm-pack/`, where they look for it) and its engine (`npm run desktop:llm-runtime`): `cargo test -- --ignored gguf::tests::the_real_files_header`, `cargo test -- --ignored llm::llama`,
`cargo test -- --ignored the_pages_grammars` (the vocabulary only, no card needed) and `cargo test -- --ignored
on_the_real_file --test-threads 1` (the default card; `DESCRIBE_LLM_TEST_GPU=<n>` picks one by its place), listed in
[reference/local-llm.md](reference/local-llm.md#debug-switches-and-commands). For each desktop release, also run E1–E9
(transcribing on this computer), S1–S10 (the speech models' download, [reference/local-stt.md](reference/local-stt.md#the-download-as-built-phase-35)),
L1–L10 (the choice on Setup, [reference/desktop.md](reference/desktop.md#transcribe-on-this-computer-the-choice-phase-36)),
G1–G10 (the graphics card, [reference/desktop.md](reference/desktop.md#on-the-graphics-card-phase-37)),
LM1–LM13 (Gemma, [reference/desktop.md](reference/desktop.md#gemma-on-this-computer-phase-40)),
MF1–MF8 (Microsoft Foundry, [reference/desktop.md](reference/desktop.md#microsoft-foundry-phase-42)),
MS2 and MS3 (several recordings, [reference/desktop.md](reference/desktop.md#several-recordings-in-one-session-phase-48)),
CM1–CM9 (the API keys, [reference/desktop.md](reference/desktop.md#api-keys-in-windows-credential-manager-phase-43))
and W1–W16 in [reference/desktop.md](reference/desktop.md#checklist), on the maintainer's PC and on the work laptop.

**Before the first desktop release with Microsoft Foundry,** live checks FY1–FY4 must pass with a real resource
([reference/foundry.md](reference/foundry.md#live-checks)).

**Before the first HTML release with Microsoft Foundry,** FH3, FH4, FY2 and FY4 must pass (FH1 and FH2 have). Nothing switches
Foundry off in a build, so there is no HTML release until then.

### Results for 1.0.0

*Not run yet.* Fill in the table above, copied here with the date and the browser versions.
