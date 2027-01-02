# DeScribe — Development Roadmap

*Written 2026-10-13. This is the master plan. Each phase has its own task file in [phases/](phases/). Release 2
(Projects, Phases 10–20) is designed in [PROJECTS.md](PROJECTS.md).*

## 1. Purpose

Colleagues need a simple, safe way to turn recorded interviews and meetings (English, German and French at first;
any language ElevenLabs transcribes well since Phase 26) into readable transcripts. Each transcript has speaker labels and timestamps, can be listened to from any point, can
be translated to English, and downloads as a Word document.

The tool must be **one HTML file** shared on SharePoint. It runs locally in the browser and needs no installation,
no server and no IT approval. The only network traffic is calls to AI APIs, made with the user's own API keys.

The same source also builds a **Windows desktop app**, DeScribe from the Microsoft Store (D35, Phase 24): Tauri 2
with WebView2, packed as MSIX. The HTML file stays.

## 2. Scope

### In scope for v1
- Transcription via ElevenLabs Speech-to-Text (`scribe_v2`), with speaker diarization and word timestamps
- Setup: API key, file selection, language (auto/EN/DE/FR; 36 languages since Phase 26), optional number of
  speakers, zero-retention toggle
- A glossary of project terms, sent as ElevenLabs `keyterms` (saved locally at first; the project's own since Phase 51, D97)
- Output view: speaker turns with timestamps, renameable speaker labels, autosave of the latest transcript
- `.docx` export (original or English)
- On-demand English translation via Claude or Gemini
- Click a turn to play the audio from that point
- In the desktop app: transcribing on the computer with NVIDIA's speech models, downloaded from Hugging Face when
  asked (D50, D55, D56; Phases 33–36), on the processor or a graphics card the user chooses (D58; Phase 37)
- In the desktop app: translation, session summaries and the project chat with Google's Gemma 4 on the computer's
  graphics card, downloaded from Hugging Face when asked (D63, D64; Phase 40)
- Transcription with Microsoft's MAI-Transcribe-2.5, and translation, summaries and the chat with Claude, both in the
  user's own Microsoft Foundry resource: in the desktop app (D66; Phase 42) and in the HTML file, which sends a recording
  as it is (D70; Phase 44)
- One transcript from several recordings of a session (D92; Phase 48)
- Naming a session with `@` in the project chat (D94; Phase 49)
- Find and replace names in a transcript (Phase 38)
- Correct a session summary by hand (Phase 39), as one document with formatting and undo (Phase 46)

### Out of scope for v1 (see [phases/future.md](phases/future.md))
- AI audit / auto-correction of transcripts
- Other transcription providers
- Splitting, merging or reassigning turns
- Batch processing of several files (one transcript each), saving/opening transcript files, other export formats

## 3. User workflow

```
┌──────────── 1. Setup ────────────┐   ┌──────── 2. Glossary ────────┐   ┌────────────── 3. Output ───────────────┐
│ ElevenLabs API key [remember ☐]  │   │ Paste terms → [Add]         │   │ Uploading 45% → Transcribing 01:12      │
│ (Translation keys, optional)     │──▶│ term list: edit / delete    │──▶│ File · duration · language · speakers   │
│ Audio/video file(s)  [Choose…]   │   │ [Clear all]  [Copy list]    │   │ Speakers: Speaker 1 → "Interviewer"…    │
│ ElevenLabs ◉ Foundry ○           │
│ (Desktop: This PC ○)             │
│ Language: Auto ▾  Speakers: Auto │   │                             │   │ [00:00:03] Interviewer: …  (click=play) │
│ ☐ Zero retention (Enterprise)    │   │                             │   │ [Translate to English] [Original|English]│
│                         [Next ▶] │   │ [◀ Back]           [Run ▶]  │   │ [Download .docx]     ▶ audio bar        │
└──────────────────────────────────┘   └─────────────────────────────┘   └─────────────────────────────────────────┘
```

## 4. Constraints

| Constraint | Consequence |
|---|---|
| Shared as one `.html` file, opened from `file://` | `vite-plugin-singlefile`. Everything is inlined. Page origin is `null`, so every API must allow CORS (verified, see reference docs). |
| Runs locally, apart from AI API calls | No backend. Keys live in the browser, or, in the desktop app, in Windows Credential Manager (D67). A CSP limits `connect-src` to the 3 API hosts and the two Azure wildcards for the user's Foundry resource (D66, D70). |
| Mostly TypeScript; npm and Vite available | Vue 3 + TS + Vite toolchain |
| Edge/Chrome on Windows | Target Chromium only. Firefox is best-effort. |
| Single maintainer | Keep it simple: no router, no UI kit, few dependencies, strong tests |
| A desktop app from the Store as well (D35) | A second build, `vite build --mode desktop`, embedded by Tauri in `src-tauri/`. Its own CSP in `tauri.conf.json`, with the same five hosts. `__DESKTOP__` is the only switch in `src/`. |

## 5. Architecture

### Folder layout

```
index.html                      Vite entry (CSP injected at build time only)
vite.config.ts                  a function of mode: vue() + viteSingleFile() + csp plugin + defines; `desktop` mode
                                drops the single file and the CSP meta and writes dist-desktop/
src-tauri/                      the desktop app (D35): tauri.conf.json (window, CSP), capabilities/ (the app's own
                                commands only), src/ (the app, its launch splash, the close guard), icons/ (from
                                source.svg), msix/ (Package.appxmanifest + Assets, for winapp)
  src/stt/                      transcribing on the computer (D50, D51, D53): the commands, and the worker
                                (`describe.exe --stt-worker`): NeMo-Speech.cpp's C API, the 30 s pieces, the graphics
                                cards' probe (`--devices`, D58)
  src/foundry/                  a recording converted for Microsoft Foundry (D66): the commands, the conversion and its
                                worker (`describe.exe --convert-worker`), the copies in `foundry-uploads\` and their clean-up
  src/keys/                     the API keys in Windows Credential Manager (D67): the commands, the entries' names and the
                                thread that does the work in order (mod.rs), the rules (vault.rs), the calls to Windows
                                (credentials.rs)
  src/shared/                   what the features share, knowing none of them (D80): worker processes (worker.rs, ask.rs,
                                events.rs), run places (runs.rs), the recordings chosen and handed to the page
                                (recording.rs), Media Foundation decoding (decode.rs, mp4.rs), the cards' types (gpu.rs),
                                small Windows services
  src/app_folder.rs             the app's own folder: the model packs and those copies
  src/packs/                    both model packs (D54, D64): the shared check, receipt and clean-up (files.rs), the
                                download over WinHTTP (download.rs), the place a download or removal holds (place.rs),
                                what their commands do (lifecycle.rs, D88), each pack's list and folder (speech.rs, llm.rs)
  src/llm/                      Gemma on the computer (D63, D64): the commands and the queue (commands.rs, host.rs,
                                worker.rs), and the worker (`describe.exe --llm-worker`): llama.cpp's C API (llama.rs),
                                the file's header (gguf.rs), placement, tokens, prefix reuse with checkpoints,
                                generate.rs, the fake worker for debug builds (fake.rs)
  src/launch.rs                 from the splash to the window: waits for the page and its theme (T20)
  src/window_theme.rs           the window's theme: the title bar and the colour behind the page (D99)
  src/dll.rs                    loading an engine's DLLs from its folder (both workers)
  speech-pack/pack.json         the model files this build works with: pinned URLs, sizes, SHA-256, licences
  llm-pack/pack.json            Gemma's file, the same way, with its context and reply caps
  llm-runtime.json              llama.cpp's tag, commit, build flags, Vulkan SDK and DLLs (built into llm-runtime/,
                                shipped in `llm\`)
  stt-runtime.json              the two engines' version, commit, build flags, Vulkan SDK and DLLs (built into
                                stt-runtime/ for the processor and stt-runtime/vulkan/ for the graphics card, D58)
src/
  main.ts, App.vue              shell: AppHeader (top row), current view, footer (Settings, and the steps' buttons)
  env.d.ts                      types for the build-time defines (__APP_VERSION__, __BUILD_DATE__, __DESKTOP__)
  stores/                       Pinia stores (orchestration; the only place that wires providers ↔ UI)
    nav.ts                      mode (Home · Transcribe · Project · Settings), Transcribe's step + guards
    desktopRecording.ts         the desktop app's Choose file (Windows' dialog) and native drops (D53)
    settings.ts                 the saved choices: engine and language rules, Foundry's setup, chat limits, chat author. Put
                                together from settings/ (D87): keys.ts (API keys, via storage/secrets, + Verify key),
                                devices.ts (graphics cards, desktop), prefs.ts (every preference: load, save, reset),
                                theme.ts (the theme on the page, D99)
    recording.ts                the chosen recordings, the session's name, the number of speakers, what Setup still needs
                                (one run, not saved). recording/probedRecordings.ts: a list that reads each file's
                                length and checks it (D92)
    projectChoice.ts            the project chosen on Setup, or none; opening it (D97). Not saved
    glossary.ts                 the glossary in use: the chosen project's, or a blank one that isn't saved (D97)
    finishedFiles.ts            the files of an unfinished session that are transcribed, by File and what was asked (D92)
    localRun.ts                 how long the last run on this computer took
    transcriptionRequest.ts     each engine's setup from Settings, or what it still needs before a run
    llmRequest.ts               the same for each language model provider
    modelReady.ts               whether a model can be chosen now, for every list of models (D83)
    foundryCheck.ts             Verify for Microsoft Foundry: the last check's results
    job.ts                      transcription job state machine; the last local run's timings
    transcript.ts               current TranscriptDoc (shallowRef), view version, speaker renames, text edits,
                                autosave; its project link: saving back to the folder with the change check (D25)
    folderSave.ts               saving an edited document to its project file: the delay, one write at a time, conflict,
                                Keep mine, the notice; used by transcript.ts and summaryEdit.ts
    translation.ts              translation job state machine
    playback.ts                 attached files + source match, current time on the running clock, active turn, follow.
                                playback/player.ts: the <audio> element with one file: src, play, pause and its events
    export.ts                   builds the .docx (busy + error state) and starts the download
    savedData.ts                "Clear saved data" (About): prefs, last transcript, project folder + text cache
    modelPack.ts                what the next two share (D88): a pack's status, download, Cancel, Remove
    speechPack.ts               the speech models (desktop): status, Download with progress, Cancel, Remove (D54)
    localModel.ts               Gemma (desktop): status, Download, Cancel, Remove, the last request's timings (D63)
    project.ts                  project folder: connect / reconnect, the recent projects (D49), project file + brief,
                                sessions (cached text) and their summaries, the saved chats, rescan on focus, keyword
                                search, Copy text, the session-file and chat-file writes
    pipeline.ts                 Add to project / Summarise / Regenerate: a queue of save → translate → summarise,
                                Resume, Cancel, the statuses it adds (queued, running, failed)
    sessionDocs.ts              a session's transcript read and changed in one way, open on Output or only in its file
    sessionWork.ts              who is working on a session's summary, so the pipeline and the summary editor keep apart
    chat.ts                     the project chat: the conversation, its frozen snapshot, streaming (parsed once a
                                frame), Stop, Try again, New chat, the notices; saving it to chats/, opening a saved
                                one and resuming it, a copy of a colleague's (D29); /compact (D33). Its parts are in chat/
    unloadGuard.ts              the "Leave site?" confirmation while a job, translation or pipeline runs (one each);
                                in the desktop app, closing the window asks first (D53)
  domain/                       PURE TS — no Vue, no DOM, no I/O
    transcript.ts               canonical types + formatTimestamp, formatDateTime, normalizeLanguage, languageName,
                                defaultSpeakerLabel, cleanTurnText / joinLines (edited turn text), isoDate
    turnText.ts                 withTurns, withTurnText: every change to what turns say (D86)
    transcriptReplace.ts        find and replace in a transcript (D59), on replace.ts
    text.ts                     plural, oneLine
    tokens.ts                   NormalizedToken / NormalizedTranscription (provider output, re-exported by providers)
    segmentation.ts             normalized tokens → speakers + turns
    buildTranscriptDoc.ts       assembles TranscriptDoc from provider result + source + request info
    joinTranscripts.ts          several recordings' results → one TranscriptDoc on one clock (D92)
    sessionSource.ts            fileIndexAt, clockTime, sourceBaseName, sessionNameFor, withoutExtension, byName
    fileMatching.ts             matchFiles: which of a session's recordings the attached files are (D92)
    transcriptRows.ts           withFileBreaks: Output's rows, the turns with a break before each file's first (D92)
    speakerMatching.ts          who is who across a session's recordings: whom to ask about, and what the answers come to (D92)
    speakerSamples.ts           a few lines of a speaker, to recognise them by
    glossary.ts                 parse / merge / validate terms
    projectGlossary.ts          a project's shared terms: ids, edit times, deletions, merging two versions (D97)
    filecheck.ts                size / duration validation against provider limits
    playback.ts                 findActiveTurnIndex (binary search)
    hash.ts                     hashText / hashParts (cyrb53, change detection only)
    corpus/                     sessionText.ts (doc → SessionText, transcriptHash), normalize.ts, query.ts,
                                search.ts (+ search.bench.ts), quoteCheck.ts, sessionKeys.ts (s1…sN), citation.ts
    summary.ts                  SessionSummary, SessionSummaryFile, NOT_DISCUSSED
    project.ts                  ProjectBrief, EMPTY_BRIEF, briefHash, ProjectFile, cleanLines
    sessionFiles.ts             project file names: sessionBaseName, classifySessionFile, SessionTranscriptFile
    chat.ts                     ChatFile (a saved chat, D29), its file name, chatTitle, historyOf, parseChatCommand,
                                randomAuthorName
    mentions.ts                 sessions named with `@` in a question: labels, finding them, the list's rows (D94)
  providers/
    index.ts                    getTranscriptionProvider, getLlmProvider(setup), getAgentProvider(setup) (+ test overrides);
                                EngineSetups and LlmSetups (what each engine or provider alone needs), transcribeWith
    errors.ts                   ProviderError (kind, status, userMessage, retryable), redactSecret, withoutSecret
    foundry/                    the user's Foundry resource (D66, D70): resource.ts (its name and the two addresses),
                                auth.ts (how both halves sign in), types.ts, errors.ts
    transcription/types.ts      TranscriptionEngine, TranscriptionProvider<Setup>, TranscriptionInput, NormalizedTranscription
    transcription/xhr.ts        one request with upload progress, for both services below
    transcription/elevenlabs/   limits.ts, types.ts, request.ts, transport.ts (XHR), mapper.ts, errors.ts, provider.ts
    transcription/foundry/      MAI-Transcribe (D66, D70): provider.ts, the same in both builds; route.ts (SpeechRoute, how
                                a recording gets there); send.ts, request.ts, transport.ts, mapper.ts, wholeFile.ts (one
                                file in one request), verify.ts (Settings' Verify).
                                The desktop app's route: convertedRoute.ts, bridge.ts and audio.ts (the converted
                                recording), parts.ts and stitch.ts (long recordings).
                                The HTML file's: wholeFileRoute.ts, format.ts (what a file is, from its first bytes)
    packs/                      what the speech models and Gemma share, desktop only (D88): bridge.ts (status schema,
                                download, removal, PackError), errors.ts (their messages), credits.ts (About)
    transcription/local/        on the computer, desktop only (D53): bridge.ts (the commands, zod schemas), mapper.ts
                                (words + speaker segments → tokens, the clean-up), limits.ts (from pack.json),
                                errors.ts, wording.ts, provider.ts
    llm/types.ts                LlmProvider.generateStructured; the agent contract (AgentProvider, AgentTool, …)
    llm/modelFacts.ts           one record of facts per model: provider, label, prices, chat limits (D83), and OFFERED, the
                                models each provider has (D95). LOCAL_MODEL is Gemma's record, with its caps
    llm/models.ts               the lists made from them, with their defaults: TRANSLATION_MODELS, PROJECT_MODELS (Gemma in
                                the desktop build only), FOUNDRY_CLAUDE_MODELS; RETIRED_MODELS. Also projectProviderOf,
                                projectModelLabel, and how much each model thinks
    llm/claude.ts, llm/gemini.ts  both stream generateStructured
    llm/claudeService.ts        what differs between Claude on Anthropic's API and in Foundry: the client, the model's
                                name, the fallback, the errors
    llm/agentLoop.ts            the project agent's loop, shared by both providers: conversation, streamed text,
                                re-sends, tools
    llm/claudeAgent.ts          the project agent with Claude: its streamed request and the checks of its reply
    llm/geminiAgent.ts          the same with Gemini: a streamed function-calling request (Phase 20)
    llm/foundry/                Claude in Foundry (D66, D70): client.ts (the only importer of the Foundry SDK),
                                errors.ts, service.ts
    llm/local/                  Gemma, desktop only (D63, D64): bridge.ts (the llm_* commands, zod schemas),
                                format.ts (the template's turns as segments), grammar.ts (JSON Schema → GBNF, the
                                tool-call grammar), reply.ts, errors.ts, provider.ts, agent.ts (with the room guard),
                                credit.ts, wording.ts
  features/
    translation/                batching.ts, prompt.ts, translate.ts
    export/                     docxModel.ts (pure), docxRender.ts, download.ts, fileName.ts
    summary/                    schema.ts, prompt.ts, check.ts, themes.ts, summarise.ts (session summaries)
    agent/                      limits.ts, corpus.ts, context.ts, instructions.ts, tools.ts, answer.ts, ask.ts,
                                compact.ts, question.ts (the project agent: caps, session cards, tools, checked answers,
                                askProject, compactChat, a question's note of the sessions it names)
  desktop/                      the desktop app's Rust side, behind __DESKTOP__ (D53): ipc.ts (the only importer of
                                @tauri-apps/api), recordings.ts (files handed over by Rust), closeGuard.ts, keys.ts (the
                                commands for the API keys, D67; only secrets.ts uses it), windowTheme.ts (the window's
                                theme, D99)
  lib/
    zod.ts                      the only `zod` import: jitless config for the CSP + re-export (DECISIONS T8)
  media/
    probeDuration.ts            read duration via a temporary <audio> element
  storage/
    local.ts                    namespaced JSON read/write for localStorage/sessionStorage (try/catch)
    secrets.ts                  get/set/forget API keys, remember flag; the only module the stores use for keys
    desktopKeys.ts              the desktop app's keys (D67): the copy in memory, the writes, failures, moving old keys
    keyCopies.ts                what the desktop app has in localStorage about its keys
    idb.ts                      last transcript autosave and its project link (idb-keyval), the `describe-v1` store
    schemas.ts                  TranscriptDocSchema, SessionTextSchema
    folder.ts                   File System Access (the only code that calls it): ProjectFolder, FolderError,
                                picker, permission, the remembered handle and the recent ones (+ fileSystemAccess.d.ts)
    projectFiles.ts             describe-project.json and sessions/*.transcript.json: schemas, read, write, list
    corpusCache.ts              SessionText cache per file (IndexedDB `describe-v1-corpus`)
    chatFiles.ts                chats/*.chat.json: schema, list, read, write with the change check
    glossaryFile.ts             describe-glossary.json and its conflict copies: schema, read, write (D97)
  ui/
    styles/tokens.css           colours (light and dark, D99), spacing, typography, speaker palette
    styles/base.css             global styles + shared classes (.button, .control, .hint, .visually-hidden, …)
    views/                      HomeView, SetupView, GlossaryView, OutputView, ProjectView, SettingsView
    components/                 AppHeader, StepFooter, ProjectField (Setup, D97), ApiKeyField, FileDrop, LastTranscriptBanner, GlossaryEditor,
                                SetupRecordings (what Setup shows of them), RecordingOrderDialog and MatchSpeakersDialog (D92),
                                ConfirmDialog, JobStatus, TranscriptHeader, SpeakerPanel, TurnList, TurnItem,
                                VersionToggle, TranslateButton, TranslateDialog, ExportButton, ExportDialog, AudioBar,
                                AddToProjectButton, AddToProjectDialog, PipelineStatus, FolderNotice;
                                FoundrySection (Settings); SpeechPackSection, LocalModelSection (Settings, desktop only);
                                ModelPackSection, RunOnChoice, RunTimings (what the first two share, D88),
                                AboutSection (Settings),
                                OpenSettingsButton, ProjectModelSelect;
                                Analyse mode: ProjectHeader, BriefDialog, SessionList, SessionSummary, QuoteCard,
                                SummariseDialog, KeyDialog; the chat: ChatPane (Chat | Search),
                                ChatMessage, ChatCompaction, AnswerBlocks, ChatActivity, ChatInput, MentionList (the
                                sessions offered for `@`, D94), SessionSearch (its Search mode), SearchHit (one hit
                                in it, D89), ChatList (the saved chats)
    composables/useConfirm.ts   promise-based confirmation, rendered by ConfirmDialog
    composables/useModalDialog.ts  native <dialog> open/close, Escape and focus return, for every modal
                                dialog; and isDialogOpen
    composables/useFileChooser.ts  choosing recordings in both builds, whole or not at all (FileDrop, the order window)
    composables/useReorder.ts   dragging a list's rows with pointer events (the order window, D92)
    composables/useProjectUi.ts the Brief dialog, the Change chooser, the selected session, the sidebar's tab and the
                                chat pane's mode, shared by the Analyse mode components
    composables/useRovingListbox.ts  one Tab stop and arrow keys for a listbox (SessionList, ChatList)
    composables/useCopy.ts      Copy with the copied icon and the Ctrl+C fallback: one thing (QuoteCard), or one of a
                                list (useCopies: SessionSearch)
    composables/useOpenQuote.ts which search hit shows its whole turn, and the motion of opening and closing it (D89)
    composables/useMentionList.ts  when the `@` list is open, its keys, and the choice put in the question box (D94)
    composables/useLightCopy.ts  text copied from a dark page gets the light colours (D99)
    insertText.ts               text put in a box as if typed, so Ctrl+Z works (TurnItem, useMentionList)
    motion.ts                   animations measured by hand (useOpenQuote, SessionSearch's Show all)
    clipboard.ts                writeClipboard (Copy buttons)
    providerNames.ts            each LLM provider's name, company and key label, in the order the UI lists them
    recordingLength.ts          a chosen recording's length, and the total, as text
    speakerColor.ts             speaker index → `var(--speaker-N)`, cycling after 10 (D15)
  testing/
    transcriptDoc.ts            test only: makeDoc, makeLargeDoc, withTranslation (docs built from the fixtures)
    corpus.ts                   test only: makeCorpus (a seeded project corpus with planted phrases)
    claudeSse.ts                test only: a Claude response as the SSE stream the SDK reads
    geminiSse.ts                test only: a Gemini response as the SSE stream the SDK reads
    geminiAgent.ts              test only: the scripted fake fetch for the Gemini agent + builders (parts, usage, errors)
    summary.ts                  test only: makeSummaryReply (a valid summary reply quoting real turns)
    memoryFolder.ts             test only: an in-memory ProjectFolder (seed, failures, colleagues' changes, held reads)
    folderMocks.ts              test only: storage/folder.ts's browser side for store specs (picker, permission, handle)
    projectSeed.ts              test only: project folder files (project file, transcript, summary and chat files)
    projectSessions.ts          test only: small SessionTexts and ProjectSessions for component specs
    agent.ts                    test only: a scripted fake fetch for the agent (request n → reply n) + builders
    keyBridge.ts                test only: a stand-in for the desktop app's key commands (follows vault.rs)
    agentCorpus.ts              test only: a three-session corpus (English, German translated, French untranslated)
    localLlmBridge.ts           test only: a scriptable fake of Gemma's bridge
    foundry.ts                  test only: sets Microsoft Foundry up
    modelRoles.ts               test only: the cloud models by role (DEFAULT_CLAUDE, STRONG_GEMINI, …), for e2e specs too (D95)
    retireModel.ts              test only: a made-up Claude model, retired everywhere or at Anthropic only
    foundrySpeech.ts            test only: conversations as MAI-Transcribe replies
    gbnf.ts                     test only: a small GBNF matcher, to check what Gemma's grammars accept
fixtures/
  elevenlabs/                   ElevenLabs responses and errors (from scripts/make-elevenlabs-fixtures.mjs)
  foundry/                      MAI-Transcribe's replies and errors (from scripts/make-foundry-fixtures.mjs)
  audio/                        short test recordings (from scripts/make-test-audio.mjs)
  large/                        3-hour response for test:perf (from scripts/make-large-fixture.mjs; gitignored)
  local-llm/                    Gemma's chat template, the fake worker's scripts, golden/ (from
                                scripts/make-gemma-fixtures.mjs) and grammars/ (what grammar.ts writes)
tests/e2e/                      Playwright specs (file:// + route mocks): *.e2e.ts, *.perf.ts, helpers.ts,
                                projectFolder.ts (the fake project folder)
scripts/                        postbuild.mjs, verify-single-file.mjs, release.mjs, live-check-elevenlabs.mjs,
                                releaseChecks.mjs (the rules release.mjs and pack-desktop.mjs share, D84), layering.spec.ts (AGENTS.md rule 4, D85),
                                modelNames.spec.ts (no model versions in specs, D95),
                                rustConstants.spec.ts (the values Rust and the page both have),
                                make-elevenlabs-fixtures.mjs, make-foundry-fixtures.mjs, make-test-audio.mjs,
                                make-large-fixture.mjs,
                                pack-desktop.mjs (the MSIX), speech-pack-test-server.mjs (a stand-in for Hugging
                                Face, for debug builds, serving both packs), build-stt-runtime.ps1 and
                                build-llm-runtime.ps1 (the engines), fetch-speech-pack.mjs (desktop:fetch-models),
                                make-gemma-fixtures.mjs; notices/ (licence texts; speechModels.mjs, the Speech models
                                and Language model parts)
  spikes/                       fsa-probe.html, make-probe-files.mjs (Phase 10: the project folder on file://);
                                local-stt/ (Phase 33: the local speech harness, probes and emulation scripts)
```

### Dependency direction

```mermaid
graph TD
  UI[ui/ views + components] --> Stores[stores/]
  Stores --> Features[features/ translation, export]
  Stores --> Providers[providers/]
  Stores --> Storage[storage/]
  Stores --> Media[media/]
  Features --> Domain[domain/]
  Features --> ProvIf[provider interfaces]
  Providers --> Domain
  Stores --> Domain
```

### Data flow of a run

1. `GlossaryView` "Run" → `job.start()`.
2. `job` reads settings (key, File, language, speakers, zero retention) and the valid terms of the glossary in use (D97). It then calls
   `ElevenLabsProvider.transcribe()` with an `AbortSignal` and an `onProgress` callback.
3. The provider POSTs multipart to ElevenLabs via XHR (for upload progress), maps the response, and returns a
   `NormalizedTranscription`.
4. `buildTranscriptDoc()` segments the tokens into turns and adds source and request metadata, producing a
   `TranscriptDoc`.
   On the computer (desktop app, D53), the local provider calls `stt_start` with the recording's token instead; Rust
   runs the worker, which decodes the file and runs both models, and `local/mapper.ts` joins words and speakers into
   the same tokens.
   With Microsoft Foundry (D66, D70), the provider's route differs. In the desktop app, Rust first converts the recording
   (`foundry_prepare`). The provider reads the copy, sends it in parts of at most an hour, and `stitch.ts` joins the
   replies into the same tokens. The HTML file checks the file's first bytes and sends it as it is, in one request.
5. `transcript` store holds the doc (`shallowRef`) and autosaves it to IndexedDB. `OutputView` renders it.
6. Optional steps: translation adds `doc.translations.en`, the export builds a `.docx` from the doc, and playback
   seeks an `<audio>` element.

## 6. Canonical data model

This model is the contract between all phases. It lives in `src/domain/transcript.ts` and is created in Phase 0
(types only).

```ts
export const TRANSCRIPT_SCHEMA_VERSION = 1 as const;

export type LanguageHint = 'auto' | 'en' | 'de' | 'fr';
export type TranscriptVersion = 'original' | 'en';
export type CloudLlmProviderId = 'claude' | 'gemini' | 'foundry';
export type LlmProviderId = CloudLlmProviderId | 'local';

export interface SourceInfo {
  fileName: string;
  fileSize: number;            // bytes
  mimeType: string;            // '' if the browser does not know
  lastModified: number;        // File.lastModified (ms epoch)
  durationSec: number | null;  // probed in the browser; null if unknown
  files?: SourceFile[];        // two or more, in order; absent for a single recording (D92)
}

export interface SourceFile {  // one recording of several; `source.fileName` is then the session's name
  fileName: string;
  fileSize: number;
  mimeType: string;
  lastModified: number;
  start: number;               // where it starts on the transcript's clock, in seconds
  durationSec: number;         // how much of the clock it takes
  providerTranscriptId: string | null;
}

export type TranscriptionProviderId = 'elevenlabs' | 'local' | 'foundry';

export interface TranscriptionRequestInfo {
  provider: TranscriptionProviderId | (string & {}); // any non-empty string a newer build wrote (D52)
  model: string;               // 'scribe_v2', 'MAI-Transcribe-2.5', or the speech pack's id for 'local'
  languageHint: LanguageHint;
  numSpeakers: number | null;  // null = auto
  zeroRetention: boolean;
  keyterms: string[];          // exactly what was sent
}

export interface TranscriptionResultInfo {
  providerTranscriptId: string | null;
  languageCode: string;        // as returned by the provider, e.g. 'deu'
  languageProbability: number | null;
  audioDurationSec: number | null;
}

export interface Speaker {
  id: string;                  // provider speaker id, e.g. 'speaker_0'
  label: string;               // user-editable; default 'Speaker 1', 'Speaker 2', …
  number?: number;             // 1-based position when the transcript was made, once a merge has changed it (D72)
}

export interface Word {
  text: string;
  start: number;               // seconds
  end: number;
  logprob: number | null;      // kept for the future AI audit
}

export interface Turn {
  id: string;                  // 't1', 't2', … stable within a doc
  speakerId: string;
  start: number;               // seconds
  end: number;
  text: string;
  words: Word[];
}

export interface Translation {
  provider: LlmProviderId | (string & {}); // any non-empty string a newer build wrote (D63)
  model: string;
  createdAt: string;           // ISO
  texts: Record<string, string>; // turnId → translated text (complete for all turns)
}

export interface TranscriptDoc {
  schemaVersion: typeof TRANSCRIPT_SCHEMA_VERSION;
  id: string;                  // uuid
  createdAt: string;           // ISO
  source: SourceInfo;
  request: TranscriptionRequestInfo;
  translationTerms?: string[]; // the glossary's terms, if the engine takes none (D98)
  result: TranscriptionResultInfo;
  speakers: Speaker[];         // in order of first appearance
  turns: Turn[];               // chronological
  translations: { en?: Translation };
}
```

**Segmentation rules** (implemented in Phase 1, `domain/segmentation.ts`):
- A new turn starts when the speaker changes. Spacing tokens never trigger a change.
- If a turn has run longer than **90 s**, it is split after the next word that ends a sentence (`.?!…`). If no
  sentence ends before **120 s**, it is split at the next word.
- A missing `speaker_id` becomes `speaker_0`. Tokens with missing timestamps take the times of their neighbours.
- Speakers are labelled `Speaker 1…N` in order of first appearance.
- Timestamps are displayed as `HH:MM:SS`.
- Several recordings of one session are segmented one by one, then joined (`domain/joinTranscripts.ts`, D92).

## 7. Phases

MVP = Phases 0–5. Each phase is sized for one agent session (or a few) and ends in a working, tested build.

| # | Phase | Hard dependencies | Can run in parallel with | Status |
|---|---|---|---|---|
| 0 | [Scaffold & single-file build](phases/00-scaffold.md) | – | – | ☑ Done |
| 1 | [Domain model & ElevenLabs provider](phases/01-domain-elevenlabs.md) | 0 | 3 | ☑ Done (live checks V1–V3, V5 done; V4 open) |
| 2 | [Setup tab](phases/02-setup-tab.md) | 1 | 3, 5-core, 6-core | ☑ Done |
| 3 | [Glossary tab](phases/03-glossary-tab.md) | 0 | 1, 2 | ☑ Done |
| 4 | [Output tab: job, transcript view, speakers, autosave](phases/04-output-tab.md) | 1, 2, 3 | 5-core, 6-core | ☑ Done (live EN/DE/FR check + V4 timing open) |
| 5 | [DOCX export](phases/05-docx-export.md) | 1 (core) · 4 (UI) | 6-core, 7 | ☑ Done |
| 6 | [English translation (Claude / Gemini)](phases/06-translation.md) | 1 (core) · 4, 5 (UI) | 7 | ☑ Done (live L3 check open) |
| 7 | [Audio playback](phases/07-audio-playback.md) | 4 | 5, 6 | ☑ Done |
| 8 | [Hardening & release](phases/08-hardening-release.md) | 0–7 | – | ☑ Done (manual Edge/Chrome checklist, V4 and L3 open) |
| 9 | [Edit transcript text](phases/09-edit-text.md) | 8 | – | ☑ Done |
| 10 | [Spike: project folder on `file://` and OneDrive](phases/10-folder-spike.md) | – | 11, 12, 13, 16 | ☑ Done (go; a check on a Demant-managed laptop is open) |
| 11 | [Home page and modes](phases/11-home-modes.md) | – | 10, 12, 13, 16 | ☑ Done |
| 12 | [Corpus core: session text, keyword search, quote check](phases/12-corpus-core.md) | – | 10, 11 | ☑ Done |
| 13 | [Summary core: schema, prompt, check, streaming](phases/13-summary-core.md) | 12 | 10, 11 | ☑ Done (live checks S1–S3 open) |
| 14 | [Project folder: connect, brief, sessions, search box](phases/14-project-folder.md) | 10–13 | 16 | ☑ Done (manual OneDrive and Demant-laptop checks open) |
| 15 | [Add to project and session summaries](phases/15-add-to-project.md) | 14 | 16 | ☑ Done (live checks S1–S3 and manual row 17 open) |
| 16 | [Project agent core](phases/16-agent-core.md) | 12, 13 | 10, 11, 14, 15 | ☑ Done (live checks A1–A4 open) |
| 17 | [Project chat](phases/17-project-chat.md) | 15, 16 | – | ☑ Done (live check A1 and manual row 18 open) |
| 18 | [Hardening release 2](phases/18-release-2.md) | 10–17, 19–22 | – | ☐ Not started (release 2 is in 1.1.0, not yet given to colleagues: D40) |
| 19 | [Gemini for the pipeline and summaries](phases/19-gemini-summaries.md) | 15 | 16, 17 | ☑ Done (live checks G1–G3 and manual row 19 open) |
| 20 | [Gemini for the project agent](phases/20-gemini-agent.md) | 16, 17, 19 | – | ☑ Done (live checks A1–A4 with Gemini, and manual row 20, open) |
| 21 | [Chat history in the project folder](phases/21-chat-history.md) | 14, 16, 17, 20 | – | ☑ Done (live checks H1–H3 open) |
| 22 | [Compacting a chat with `/compact`](phases/22-chat-compaction.md) | 17, 20, 21 | – | ☑ Done (live check C1 open) |
| 24 | [Desktop shell and the Store pipeline](phases/24-desktop-shell.md) | – | 23 | ☑ Done (Task 8, the Store submission, and the work-laptop checklist W1–W15 open) |
| 26 | [Recordings in more languages](phases/26-more-languages.md) | – | 23, 25 | ☑ Done (live check V7 and manual row 21 open) |
| 27 | [Rescan the project every two minutes](phases/27-background-rescan.md) | 14 | 23, 25 | ☑ Done (manual row 15's two-minute step open) |
| 28 | [The agent sees its budget left](phases/28-budget-left.md) | 16, 20 | 23, 25 | ☑ Done (live checks A1–A3 open) |
| 29 | [Follow-up questions start from the text](phases/29-follow-ups-from-text.md) | 17, 21, 22 | 23, 25 | ☑ Done (live checks A2, H1 and H2 open) |
| 30 | [Chat settings: effort, tool calls and reading](phases/30-chat-settings.md) | 16, 20, 28, 29 | 23, 25 | ☑ Done (live check A3 open) |
| 31 | [Choose the project in Add to project](phases/31-choose-project.md) | 14, 15 | 23, 25 | ☑ Done (manual row 22 open) |
| 32 | [Launch splash and hidden start](phases/32-launch-splash.md) | 24 | 23, 25 | ☑ Done (manual check W16 open) |
| 33 | [Spike: local speech models, and downloading them](phases/33-local-stt-spike.md) | 24 | 23, 25 | ☑ Done: provisional go at the target (D51); D8's network and sleep steps open, and the real check on the work laptop is Phase 36's |
| 34 | [Local transcription engine](phases/34-local-stt-engine.md) | 33 | – | ☑ Done (Translate on Output with a local transcript by hand, and a local transcript's language for Phase 36, open) |
| 35 | [The speech pack: downloading the models](phases/35-speech-pack.md) | 33, 34 | – | ◐ Built; the maintainer's checks open (S1–S10 on the PC, S2, S5, S6 and S8 on the work laptop from the Store, the licence reading). S1 passes on the work laptop (1.3.0, 2026-11-17) |
| 36 | [Transcribe on this computer: the choice, progress and About](phases/36-local-stt-ui.md) | 34, 35 | – | ◐ Built; the maintainer's checks open (the rest of L9 on the work laptop, L3's network off, L4, L5's screen reader, L7 and L10 with the real models). L9's first runs: 7.4× plugged in, at the target (2026-11-17) |
| 37 | [Transcribing on the graphics card](phases/37-local-stt-gpu.md) | 34, 35, 36 | – | ◐ Built (2026-11-20); the maintainer's checks open (G1, G2, G4 and G9 on the work laptop from the Store; G2 and G4 in the app and G5's screen reader on the PC). G10 passes: the certification kit passed with both engines. An hour in 25.8 s on the RTX 2070 SUPER, 335.2 s on the UHD 770 and 201.9 s on the processor; the MSIX is 21.1 MB with both engines |
| 38 | [Find and replace names](phases/38-replace-names.md) | 9 | – | ☑ Done (2026-11-21; manual row 23 open, and not yet committed on its own branch) |
| 39 | [Edit a summary by hand](phases/39-edit-summaries.md) | 14, 15, 21 | – | ☑ Done (2026-11-22, D60; manual row 24 open, not yet committed) |
| 40 | [Gemma on this computer: translation, summaries and the chat](phases/40-local-llm.md) | 19, 20, 35, 37 | – | ◐ Built (2026-11-29, D63, D64); the maintainer's checks open (LM3, LM4, LM5's questions, LM6 near the full context, LM7 in the app, LM8, LM9, the certification kit for LM12, and LM13 on the work laptop from the Store). The MSIX is 37.7 MB with Gemma's engine |
| 41 | [Gemini 4 Hydrogen and Carbon in place of Gemini 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite and Argon](phases/41-gemini-hydrogen.md) | 19, 20, 40 | – | ☑ Done (2026-12-02, D65; live checks HY1 and CB1, and G2, A1–A4, H2 and C1 with Hydrogen and Carbon, open) |
| 42 | [Microsoft Foundry: transcription with MAI-Transcribe-2.5 and Claude in Foundry (desktop app)](phases/42-foundry.md) | 6, 19, 20, 24, 34, 36, 40, 41 | – | ◐ Built (2026-12-15, D66). Verify passes on a real resource from the app's own origin (FY1 in part). The rest of live checks FY1–FY8 and the manual rows MF1–MF8 open; colleagues get it once FY1–FY4 pass |
| 43 | [API keys in Windows Credential Manager (desktop app)](phases/43-credential-manager.md) | 24, 34, 42 | – | ◐ In progress (Tasks 1 to 8 done 2026-12-16, D67; live checks left) |
| 44 | [Microsoft Foundry in the HTML file](phases/44-foundry-html.md) | 42 | – | ◐ Built (2026-12-28, D70): the probe passed (FH1 in Chrome and Edge, FH2; 2026-12-28). FH3–FH5 open. The HTML file goes to colleagues with Foundry once FH3, FH4 and Phase 42's FY2 and FY4 pass |
| 45 | [Merge speakers with the same name](phases/45-merge-speakers.md) | 4, 9 | – | ☑ Done (2026-12-17, D72) |
| 46 | [A real editor for summaries](phases/46-summary-editor.md) | 39 | – | ☑ Done (2026-12-18, D76; manual rows 25 to 29 open, not yet committed) |
| 47 | [Delete turns](phases/47-delete-turns.md) | 4, 9, 45 | – | ☑ Done (2026-12-18, D77; manual row 30 open, not yet committed) |
| 48 | [One session from several recordings](phases/48-multi-file-session.md) | 34, 42, 44, 45 | – | ◐ Built (2026-12-28, D92); the maintainer's checks MS1–MS4 open |
| 49 | [Name a session with `@` in the chat](phases/49-session-mentions.md) | 17, 21, 22, 29 | – | ◐ Built (2026-12-29, D94); the maintainer's checks SM1–SM3 and manual row 33 open |
| 50 | [Make a model update routine](phases/50-model-updates.md) | 41, 42, 44 | – | ◐ Built (2026-12-31, D95). Checked with mocks only: nothing has run against a real API |
| 51 | [A shared project glossary](phases/51-project-glossary.md) | 3, 14, 15 | – | ◐ Built (2027-01-01, D97); manual row 34, two computers on one OneDrive project, open |
| 52 | [A dark theme](phases/52-dark-theme.md) | 0, 24, 32, 43 | – | ◐ Built (2027-01-01, D99); the maintainer's checks DT1 and DT3 open, and DT2's start after a reboot |

Status values: ☐ Not started · ◐ In progress · ☑ Done.

Phases 33–36 add transcription on the computer to the desktop app (D50). Phase 33 is a spike, and its go/no-go gated
the other three. The work laptop's own speed gates nothing (D55): it is measured when the maintainer can.

Phases 0–9 are release 1. Phases 10–22 are release 2 (Projects). Their dependency
graph is in [PROJECTS.md](PROJECTS.md) §8, and the graph below covers release 1 only. Release 2 is in 1.1.0, with
Phases 9, 24 and 26, but 1.1.0 hasn't been given to colleagues. Phase 18 hardens it for the next release (D40).

```mermaid
graph LR
  P0[0 Scaffold] --> P1[1 Domain + ElevenLabs]
  P0 --> P3[3 Glossary tab]
  P1 --> P2[2 Setup tab]
  P1 --> P4[4 Output tab]
  P2 --> P4
  P3 --> P4
  P1 --> P5c[5 DOCX core]
  P1 --> P6c[6 Translation core]
  P4 --> P5u[5 DOCX UI]
  P5c --> P5u
  P4 --> P6u[6 Translation UI]
  P5u --> P6u
  P6c --> P6u
  P4 --> P7[7 Playback]
  P5u --> P8[8 Hardening & release]
  P6u --> P8
  P7 --> P8
  P8 --> P9[9 Edit text]
```

"Core" means the pure, UI-free part of a phase: modules under `features/` and `providers/` with their unit tests.
An agent may build a phase's core as soon as its core dependency is done, and do the UI part once the UI
dependency is merged.

### Milestones

| Milestone | Phases | Outcome |
|---|---|---|
| M1 — MVP | 0–5 | Transcribe, view, rename speakers, download `.docx`. Can be shared with first pilot users. |
| M2 — Translation | 6 | English output for German/French recordings |
| M3 — Playback | 7 | Click a turn to listen |
| M4 — Release 1.0 | 8 | Polished, documented, released on SharePoint |
| M5 — Release 2 | 10–22 | Projects: a shared OneDrive folder of sessions, summaries and a project chat with checked quotes (Claude or Gemini), and keyword search. In 1.1.0; Phase 18's release is the first colleagues get (D40). |

## 8. How agents should work

1. Read [AGENTS.md](../AGENTS.md), this file, your phase file, and the reference docs it lists. For Phases 10–22,
   also read [PROJECTS.md](PROJECTS.md).
2. Branch `phase-N-<slug>`. Set the phase status to ◐ in the table above.
3. Implement the tasks. Keep to the contracts in the phase files. Do not change the canonical model without
   recording the change in [DECISIONS.md](DECISIONS.md) and in this file.
4. Meet the Definition of Done in AGENTS.md. Set the status to ☑ and fill in the phase file's *Handoff* section.

## 9. Reference

- [DECISIONS.md](DECISIONS.md) — what was decided and why
- [PROJECTS.md](PROJECTS.md) — release 2 (Projects): architecture and phase plan
- [AGENTIC_SEARCH.md](AGENTIC_SEARCH.md) — how the Project chat's agent searches, reads and quotes: its tools and caps
- [reference/elevenlabs-stt.md](reference/elevenlabs-stt.md) — ElevenLabs API facts, limits, open checks
- [reference/llm-providers.md](reference/llm-providers.md) — Claude and Gemini usage from the browser
- [reference/model-updates.md](reference/model-updates.md) — the checklist for replacing or adding a model
- [reference/file-system-access.md](reference/file-system-access.md) — the project folder on `file://` and OneDrive
- [reference/desktop.md](reference/desktop.md) — the desktop app: build, MSIX, the Store, the W1–W15 checklist
- [reference/local-stt.md](reference/local-stt.md) — local speech models: NeMo-Speech.cpp, the models, the emulated laptop, downloads
- [USER_GUIDE.md](USER_GUIDE.md), [RELEASING.md](RELEASING.md), [TESTING.md](TESTING.md) and
  [../CHANGELOG.md](../CHANGELOG.md) — for colleagues, releases and testing
