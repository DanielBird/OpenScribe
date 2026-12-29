# Phase 44 — Microsoft Foundry in the HTML file

**Goal:** a colleague who uses the HTML file can do with Microsoft Foundry what the desktop app has done since Phase 42:
transcribe with MAI-Transcribe-2.5, and translate, summarise and ask about a project with Claude in Foundry, in their own
resource and with their own key. The choices, the words and what work records are the desktop app's.

One thing differs. The HTML file can't convert a recording, so it sends the file as it is: WAV, MP3, FLAC or Ogg Opus,
up to 2 hours and 249 MB. An M4A or a video needs converting first, or ElevenLabs, or the desktop app.

The desktop app doesn't change.

**Coding best practices:** follow the SOLID principles. Don't commit: the maintainer does.

**Status of the plan:** planned on 2026-12-17 from the maintainer's request ("add support for this in the html file version
of the app - for all the AI workflows") and their answers to four questions (below). Nothing is built. The decisions after
those answers are the planner's, and the maintainer can change them. They become DECISIONS.md **D70**, which is still free:
D69 and D71 to D91 are taken. All UI text here is a draft (D13).

**Updated on 2026-12-27** for the refactors and security fixes since (D80 to D88, and D3 and T1 as amended on 2026-12-26). The
maintainer's answers and the approach are the same, and `src/providers/transcription/foundry/` hasn't changed. What did is in
the *Handoff*.

**Updated on 2026-12-28:** tasks 1 to 5 are built, and D70 is in DECISIONS.md. Live checks FH3–FH5 are open, so the HTML file doesn't go
to colleagues with Foundry yet. What each task found is in the *Handoff*.

**Depends on:** Phase 42 (everything Foundry), including its refactor of 2026-12-16 (`EngineSetups`, `LlmSetups`). Branch
`phase-44-foundry-html` from `main`, once `Refactoring` is merged into it: on 2026-12-27 `main` is 25 commits behind, and has none
of the modules named below that D80 to D88 brought.

**Size:** small beside Phase 42. Most of it removes `__DESKTOP__` from code that works already. The new code is one way to
send a recording (task 3). **Task 1 gates the rest:** if a Foundry host refuses a page from `file://`, stop there.

**Read first:**
- AGENTS.md, rules 1 (single file), 2 (hosts), 3 (secrets) and 4 (layering);
- DECISIONS.md D2, D3 and T1 (both amended on 2026-12-26), D13, D66, D67, D83 (models), D85 (layering), D87 (preferences and the
  recording's store);
- [42-foundry.md](42-foundry.md): its decisions 2–5, 8, 9, 12 and 13, and the two last Handoff entries;
- [reference/foundry.md](../reference/foundry.md), above all *Limits*, *Audio*, *CORS* and *Live checks*;
- the `claude-api` skill, if anything under `src/providers/llm/` has to change beyond the gates (AGENTS.md);
- `src/providers/index.ts`, `src/providers/transcription/foundry/` (`provider.ts`, `bridge.ts`, `errors.ts`, `request.ts`),
  `src/domain/filecheck.ts`, `src/providers/llm/models.ts`, `src/stores/settings.ts` with `settings/prefs.ts` and
  `settings/keys.ts`, `src/stores/recording.ts`, `src/ui/views/SetupView.vue`, `src/ui/components/TranslateDialog.vue`,
  `scripts/verify-single-file.mjs`, `tests/e2e/foundry-web.e2e.ts`.

## What the maintainer decided (2026-12-17)

1. **All the AI workflows:** transcription, translation, summaries and the project chat.
2. **Recordings go as they are, only in formats that Microsoft accepts.** No conversion in the browser, no new library, and
   no cutting into parts. The planner had recommended converting in the browser (*Not chosen* below).
3. **Any Foundry resource:** the HTML file's CSP gains the desktop app's two wildcards.
4. **The Foundry key is kept like the other keys:** remembered only while **Remember keys on this computer** is ticked, which
   it isn't at first in the HTML file (D3). *Since 2026-12-26, D3 also says that an unticked key survives only a reload, and that a
   tab with any key of its own shows no remembered ones. `storage/secrets.ts` already does both for the Foundry key.*
5. **As visible as in the desktop app:** Setup, the Translate dialog and the model menus always list Foundry, greyed out
   until it is set up, with the way to Settings.

## What the planner found (2026-12-17)

### CORS from `file://`

A page opened from `file://` has the origin `null`. The desktop app's is `http://tauri.localhost`, so Phase 42's checks don't
cover it.

| Host | What is known for `Origin: null` |
|---|---|
| Speech, regional (`swedencentral` and `eastus.api.cognitive.microsoft.com`) | **Allowed.** `OPTIONS` without a key, asking for `ocp-apim-subscription-key`: 200, `access-control-allow-origin: *`. The same as for the desktop origin. |
| Speech, the user's resource (`<name>.cognitiveservices.azure.com`) | Not checked. It serves the same path, and allows the desktop origin. Likely. |
| Claude (`<name>.services.ai.azure.com`) | **Not checked, and the largest risk.** It allows the desktop origin for `count_tokens`. Whether it answers `*`, or repeats an origin it knows, isn't recorded. |

### Audio in the browser

Measured in Edge 159 on the maintainer's PC, from a `file://` page with a CSP like DeScribe's, with a generated hour of
stereo AAC (58 MB). For whoever picks conversion up later:

| How | Peak memory of the page | Time |
|---|---|---|
| `decodeAudioData`, the whole file at once | **7.9 GB** | 10 s |
| WebCodecs `AudioDecoder`, as a stream, to 16 kHz mono 16-bit | **123 MB** | 12 s |

- `file://` is a secure context, so `AudioDecoder` is there. Edge says it decodes AAC, MP3, Opus, FLAC, Vorbis, PCM and AC-3, but not
  ALAC. Chrome wasn't tried: it isn't on this PC.
- WebCodecs decodes, but doesn't open files: an M4A, MP4 or WebM needs a library to read its container.
- The 3-hour run didn't finish in the time allowed, so nothing is known above an hour.

### What already works in both builds

- The whole of Claude in Foundry (`llm/foundry/`), the settings, the stores, Verify and `FoundrySection.vue` use nothing from
  Tauri. `__DESKTOP__` alone keeps them out of the HTML file.
- The Foundry key is one of `KEY_PROVIDERS` in both builds, and the preferences keep a saved `foundry` in both.
- `useModelReady` (D83) is the one rule for greying a model out. It asks `settings.foundryRuns`, so it needs no change.
- `provider.ts` already sends one kind of file whole: Ogg Opus, which Windows can't read (`inOnePiece`).
- Only `bridge.ts` reaches Rust, but `provider.ts` imports `FoundryAudioError` from it as a value.

## Decided in this file (the maintainer can change them)

1. **One `SpeechRoute` per build** (Contracts). How a recording gets to MAI is what differs, so that becomes an object the
   provider is given, not a branch in it:
   - `convertedRoute(bridge)`, the desktop app's: Rust converts, then parts (Phase 42, decisions 6 and 15). It falls back to
     sending Ogg Opus whole, as now;
   - `wholeFileRoute()`, the HTML file's: the file as it is, in one request.

   Each route has its own limits and accepted formats. `providers/index.ts` picks one, and that is the only place in the
   transcription code where `__DESKTOP__` decides anything about Foundry. A route that converts in the browser could replace
   the second later without a change to the provider.
2. **What the HTML file accepts.** WAV, MP3, FLAC and Ogg Opus.
   - **On Setup, by the file's extension** (`wav`, `mp3`, `flac`, `ogg`, `opus`): another one is an error under the file, as a file
     that is too large is, and **Next** waits: "Microsoft Foundry can't take this format here. Convert the file to MP3, or choose
     ElevenLabs." Changing the engine checks the file again, since `fileCheck` (`stores/recording.ts`) is computed from the
     engine's limits. A file without an extension gets today's warning.
     *Amended 2026-12-29 (audit FND-2), confirmed by the maintainer: only an extension known to be another format is refused; an
     unknown one gets the warning. To reverse: in `checkFile`, refuse every extension that isn't accepted.*
   - **When it runs, by its first bytes,** since an extension can be wrong: an M4A renamed `.mp3`, or Vorbis in an `.ogg`. A
     mismatch fails before anything is sent, with the same words. The bytes also give the upload's name and type.
   - **The upload is called `audio.wav`, `.mp3`, `.flac` or `.ogg`,** never the recording's own name (Phase 42).
   - The file picker keeps offering all audio and video: the engine can be changed after the file is chosen.
3. **Its limits: 2 hours and 249 MB,** the strictest that Microsoft publishes (reference/foundry.md, *Limits*). Setup refuses
   more, with `checkFile`'s existing messages, which already say to use MP3 or to split the recording. MAI may fail on less when it
   identifies speakers, and nothing documents where, so Setup promises nothing. FH3 looks for the real limit.
4. **No preparing line.** A run starts with `uploading`, as with ElevenLabs. The file is sent from disk as a slice, so it is
   never read into memory, and no copy is written.
5. **Errors.** Phase 42's decision 13 holds, with three that a whole file needs:
   - refused for its length or size, or a 408 or 5xx after the repeats: "Microsoft Foundry couldn't transcribe this recording in
     one piece. Try again later, or split it into shorter files.";
   - 415, or a 400 with `InvalidAudioFormat`: "Microsoft Foundry couldn't read this file. Convert it to MP3 and try again." The
     desktop app's 415 asks the user to report a bug, which is wrong for a file DeScribe didn't make.
   - no reply after the whole upload (since 2026-12-29, audit FND-1): "The recording was uploaded, but Microsoft Foundry didn't
     reply. Check your connection and try again, or split a long recording into shorter files."

   Ogg Opus in the desktop app keeps its own words, except for the last of these.
6. **Stereo recordings are sent as they are.** Microsoft says that it merges stereo to mono, and also that it identifies speakers
   only in mono audio. Which of them holds for MAI isn't known, and interviews are often recorded in stereo. FH2 checks it before
   anything is built. **If stereo loses the speakers, stop and ask the maintainer:** decision 2 above rested on the files being
   usable as they are.
7. **Hosts.** `API_HOSTS` in `vite.config.ts` gains `https://*.cognitiveservices.azure.com` and `https://*.services.ai.azure.com`. Both
   builds then have the same five hosts, so `verify-single-file.mjs` has one list and no `DESKTOP_ONLY_HOSTS`.
   - **What this costs:** until now the CSP stopped injected code from sending anything anywhere but to three services.
     Anyone can make an Azure resource, so it no longer does. D70 records it. It costs less than when this was planned: since
     2026-12-26 `script-src` has only the hash of the app's own script (T1), so injected code doesn't run at all. The page also
     builds these addresses only from a checked resource name (`resource.ts`).
   - **What it doesn't cover:** the saved resource name can be planted, as a key can (*Risks*).
8. **`@anthropic-ai/foundry-sdk` is in both builds.** Still 0.6.x, for Phase 42's reason (its decision 11), and still imported only by
   `llm/foundry/client.ts`.
9. **`verify-single-file.mjs` still guards the desktop code.** `FOUNDRY_MARKERS` goes, and `foundry_prepare` moves to
   `DESKTOP_MARKERS`: the HTML file may now contain Foundry, but not the conversion.
10. **What was saved before.** The HTML file has never offered Foundry, so there is nothing to migrate. A saved `local` still reads
    as ElevenLabs (`settings.ts`) or Claude (`usable` in `settings/prefs.ts`) there.
11. **A chat made with Foundry** in a shared project shows as "Sonnet 5.5" in the HTML file today, and going on with it needs a
    Foundry that can't be set up there. It will read "Sonnet 5.5 in Foundry", and can go on once the colleague's own
    Foundry has that model.
12. **No Azure CLI or Entra sign-in in the HTML file.** A page can't run `az`. Phase 42's `FoundryAuth` stays as it is, so the desktop
    app can still get it.

### Not chosen

- **Converting in the browser** with WebCodecs and the library `mediabunny` (1.66.8, MPL-2.0, no runtime code of other packages).
  It would take M4A and video, cut long recordings into parts with Phase 42's `parts.ts` and `stitch.ts`, and always send mono. The
  maintainer preferred no new library. It is a third `SpeechRoute` if colleagues ask for it. Its size in the bundle wasn't measured.
- **`decodeAudioData`:** no library, but 7.9 GB of memory for an hour.
- **Cutting a WAV into parts** without a library. A mono 16-bit WAV is what `parts.ts` already works on. Left out, so that one rule
  covers every format.
- **Resource names fixed at build time:** a tighter CSP, but a build for each organisation.
- **Never remembering the Foundry key,** and **hiding Foundry until it is set up.**

## Tasks

1. **Before any code: the probe** (on the branch `phase-44-foundry-html`)
   - `scripts/spikes/foundry-probe.html`, like `fsa-probe.html`: one file with no build step, which the maintainer opens by
     double-clicking. They enter the resource, the key and a deployment's name, and choose a recording. Its CSP has only the
     two Azure wildcards in `connect-src`. It stores nothing, never shows the key, and prints results to paste into the reference.
   - It runs FH1 and FH2 (*Live checks*). The Claude request sends the SDK's headers, listed in reference/foundry.md (*Headers from a
     browser*), with `x-stainless-helper-method`.
   - **If a host refuses `null`,** the HTML file can't use that half, and no code here can change it. Stop and ask the maintainer
     whether the other half is worth having alone.
   - `docs/DECISIONS.md`: add D70 (below). `docs/ROADMAP.md`: Phase 44 to ◐.

   ```md
   ### D70 — Microsoft Foundry in the HTML file too (2026-12-17; Phase 44)
   - **Decision** (maintainer): the HTML file offers Microsoft Foundry as the desktop app does (D66), for transcription,
     translation, summaries and the chat. It sends a recording as it is, so only WAV, MP3, FLAC and Ogg Opus, up to 2 hours and
     249 MB. This replaces D66's "the HTML file has none".
   - **Why:** colleagues who use the HTML file have the same Azure agreements. Microsoft's model takes only those formats, and
     converting others in the browser needs a new library, which the maintainer didn't want.
   - **Consequences:**
     - The HTML file's CSP gains `https://*.cognitiveservices.azure.com` and `https://*.services.ai.azure.com`. `connect-src` no
       longer stops data from going to somebody else's Azure resource. `script-src` still stops injected code from running (T1).
     - The resource's name is saved in `localStorage` with the other settings. Another local HTML file can replace it, as it can a
       key (D3), and recordings and text would then go to that resource.
     - `@anthropic-ai/foundry-sdk` 0.6.x is a runtime dependency of both builds.
     - M4A and video are refused with Foundry in the HTML file. ElevenLabs and the desktop app take them.
     - No cutting into parts there, so a long recording that MAI can't do in one request fails. The desktop app cuts it.
     - A remembered Foundry key is unencrypted in the browser's storage, as the other keys are, and all of D3 applies to it.
     - Live checks FH1–FH5 (reference/foundry.md), besides Phase 42's.
   ```

2. **The hosts and the gates of Claude in Foundry**
   - `vite.config.ts`, `scripts/verify-single-file.mjs` (decisions 7 and 9) and AGENTS.md rule 2 together. Show the host check
     failing on a scratch copy with a sixth host, as Phase 42 did.
   - `providers/index.ts`: the `foundry` entry of `llmFactories` and `verifyFoundry` without their `__DESKTOP__` checks, and without
     `FOUNDRY_IS_DESKTOP_ONLY`. `FOUNDRY_SPEECH_IS_DESKTOP_ONLY` stays until task 3.
   - `models.ts`: `PROJECT_MODELS` spreads Foundry's two models and Gemma in one `__DESKTOP__` block. Foundry's move out of it, after
     Gemini's, and Gemma stays in it, last. `projectModelLabel` then gives decision 11's words by itself. The models have no records
     of their own to add (D83).
   - `settings.ts`: `setFoundryEndpoint` and `foundry` in both builds.
   - `settings/prefs.ts`: `usable` falls back to Claude only for a `local` in the HTML file. Not by `isCatalogProvider` any more, which
     is false for Foundry too. The comments on `PrefsSchema` and `usable` follow.
   - `TranslateDialog.vue`: `DESKTOP_PROVIDERS` becomes the providers that need setting up, with `local` in the desktop app only.
     `ProjectModelSelect.vue` follows `PROJECT_MODELS` by itself, and both take what is greyed out from `useModelReady`.
   - `SettingsView.vue`: `FoundrySection` in both builds. `foundryCheck.ts` needs no `/* @__PURE__ */` any more.
   - **Leave Setup's engine for task 4:** until then the HTML file would offer a transcription that can't run.
3. **The recording** (`src/providers/transcription/foundry/`)
   - `route.ts`: `SpeechRoute`, `SpeechRun`, `SpeechTranscript` (Contracts).
   - `convertedRoute.ts`: `prepare`, `inParts` and `sendPart` from `provider.ts`, with `converting` and the conversion's errors. The
     behaviour stays as it is: the existing specs move with it and pass unchanged but for how they build the provider.
   - `wholeFileRoute.ts`: decisions 2 to 5. It and the Ogg Opus fallback share one `sendWhole`.
   - `format.ts`: `audioFormatOf(head)` from the first 4 kB: `RIFF…WAVE`; `fLaC`; `OggS` with `OpusHead` in its first page; `ID3`, or
     an MPEG frame header of layer III. ADTS AAC starts almost like an MP3 frame, but its layer bits are 0.
   - `provider.ts` keeps what both share: the engine's facts, the language, the tokens, and the mapping of unexpected errors.
   - `bridge.ts`: `FoundryAudioError`, its kinds and the interfaces move to `audio.ts`, so nothing but `providers/index.ts` imports
     `bridge.ts`.
   - `request.ts`: `buildFormData` takes the four names. `errors.ts`: decision 5. `oggOpusError` becomes one function for a whole
     file, with the words passed in.
   - `domain/filecheck.ts`: `FileLimits` gains `accepts?`. `checkFile` knows the rule, and the route has the words: the domain never
     names Microsoft. `TranscriptionEngine.limits` gains the same field. `stores/recording.ts` passes `settings.limits` on, so it
     needs no change.
   - `providers/index.ts`: `createFoundryProvider(__DESKTOP__ ? convertedRoute(createTauriFoundryBridge()) : wholeFileRoute())`, without
     `FOUNDRY_SPEECH_IS_DESKTOP_ONLY`. `LOCAL_SPEECH_IS_DESKTOP_ONLY` stays.
   - No new layering rule (D85): every new file is in a folder that `eslint.config.js` already covers.
4. **Setup**
   - `SetupView.vue`: the band **Transcribe with** in both builds: ElevenLabs, Microsoft Foundry and, in the desktop app, This
     computer. `settings.transcriptionEngine` returns a chosen `foundry` in both builds, also while it isn't set up (D66: the
     recording must not go to ElevenLabs instead).
   - With Foundry chosen, the HTML file asks for no ElevenLabs key, and Setup hides the number of speakers and zero retention, as the
     desktop app does (`supports`).
   - `JobStatus.vue` and `job.ts` need no change but a comment: `job.ts` already starts every run as `uploading`. Its comment that a
     Foundry run is `converting` first becomes the desktop app's only.
5. **Words, docs and the notices**
   - `AboutSection.vue`: Microsoft (Foundry) among the services of both builds. **What is sent:** "Your recording and glossary
     are sent to the service you choose on Setup: ElevenLabs or Microsoft (your own Foundry resource)." The sentence on the
     temporary copy stays in the desktop app. `LLM_PROVIDERS` is one constant now.
   - `AGENTS.md`: the stack row, the allowed dependencies, rule 2 (one list of hosts for the page), and rule 4's bridge.
   - `DECISIONS.md`: T1 quotes the HTML file's CSP, so it gains the two hosts. D3 names the keys that the checkbox covers, so it gains
     Foundry's.
   - `docs/PRIVACY.md`: Foundry is in both versions; a file goes as it is from the HTML file, so it may hold more than the sound, such
     as an MP3's tags; the temporary copy is the desktop app's; *Security* has the two domains in both policies.
   - `docs/USER_GUIDE.md`: Foundry's two section headings lose "(Windows app)", and every link to them changes. This computer's and
     Gemma's keep it. What the HTML file accepts, how to
     convert an M4A or a video, and that the desktop app does it by itself. The table of errors.
   - `docs/reference/foundry.md` (both builds, *CORS* for `null`, FH1–FH5), `llm-providers.md`, `desktop.md` (the CSP paragraph),
     `TESTING.md`, `ROADMAP.md` (scope, constraints, the folder layout), `README.md`, `PRODUCT.md`, `CHANGELOG.md`, and
     `phases/future.md` (F2: converting in the browser).
   - `scripts/make-notices.mjs`: `@anthropic-ai/foundry-sdk` leaves `DESKTOP_ONLY_NPM`. `npm run notices`, both files.
   - Search for comments that say Foundry is desktop only: `domain/transcript.ts`, `resource.ts`, `providers/index.ts`, `provider.ts`,
     `verify.ts`, `models.ts`, `secrets.ts`, `settings.ts`, `settings/prefs.ts`, `foundryCheck.ts`, `testing/foundry.ts`,
     `FoundrySection.vue`, `ProjectModelSelect.vue`, `TranslateDialog.vue`, `SettingsView.vue`, `SetupView.vue`, `AboutSection.vue`,
     `providerNames.ts`, `transcriptionRun.spec.ts`, and in the root `vite.config.ts` and `eslint.config.js`.

## Contracts introduced

```ts
// src/domain/filecheck.ts
export interface AcceptedFormats {
  /** Lower case, without the dot. */
  extensions: readonly string[];
  /** What to say about any other file: what is wrong, and what to do. */
  error: string;
}
export interface FileLimits {
  // …as now
  /** Only for an engine that can't take every usual format. */
  accepts?: AcceptedFormats;
}

// src/providers/transcription/foundry/route.ts
/** What a run's requests share: the options, the clock, and `deliver`, which sends a file and reports its progress. */
export interface SpeechRun {
  options: RequestOptions;
  now: () => Date;
  signal: AbortSignal;
  onProgress(progress: TranscriptionProgress): void;
  deliver(form: FormData, bytes: number, opts: DeliverOptions): Promise<SendOutcome>;
}
export interface SpeechTranscript {
  words: StitchedWord[];
  durationSec: number;
}
/** How a recording gets to MAI-Transcribe, and which recordings can. One for each build. */
export interface SpeechRoute {
  readonly limits: Pick<TranscriptionEngine['limits'], 'maxFileBytes' | 'maxDurationSec' | 'accepts'>;
  transcribe(file: File, run: SpeechRun): Promise<SpeechTranscript>;
}

// src/providers/transcription/foundry/convertedRoute.ts, wholeFileRoute.ts
export function convertedRoute(bridge: FoundryAudioBridge): SpeechRoute;
export function wholeFileRoute(): SpeechRoute;

// src/providers/transcription/foundry/format.ts
export type SpeechFormat = 'wav' | 'mp3' | 'flac' | 'ogg';
/** The format of a file that MAI takes, from its first bytes; null for any other. */
export function audioFormatOf(head: Uint8Array): SpeechFormat | null;

// src/providers/transcription/foundry/provider.ts
export function createFoundryProvider(
  route: SpeechRoute,
  deps?: FoundryProviderDeps,
): TranscriptionProvider<FoundryConnection>;
```

`WHOLE_FILE_LIMITS` (2 h, 249,000,000 bytes) joins `PARTS` in `limits.ts`, so FH3 changes one place.

## Acceptance criteria

- [x] The HTML file, opened from `file://`, has the Microsoft Foundry band in Settings. It takes every form of endpoint that the
      desktop app takes, and Verify reports transcription and each Claude deployment.
- [x] With Foundry set up, an MP3, a WAV, a FLAC and an Ogg Opus file are each transcribed, with speakers, turns and word
      timings. The bytes sent are the file's own, under a fixed name. The transcript records what Phase 42's decision 8 says.
- [x] An M4A, a video, a file over 249 MB and one over 2 hours are refused on Setup with what to do, and accepted again
      once ElevenLabs is chosen. A renamed M4A is refused before anything is sent.
- [x] Translation, a summary in **Add to project** and a chat question run on Claude in Foundry, with the deployment's name as
      `model` and no `betas` or `fallbacks`.
- [x] Until Foundry is set up, every Foundry choice is greyed out, and Setup and the Translate dialog lead to Settings. A chosen
      Foundry stays chosen after the key is gone, and nothing goes to another provider instead.
      *Changed by D93: on Setup a tooltip names Settings, where there was a button.*
- [x] The Foundry key is remembered only with the box ticked, **Forget all keys** removes it, and no error or Technical details
      contain it. Unticked, it survives a reload but not a new tab, where the endpoint and the deployments are still there and
      Setup asks for Foundry's setup.
- [x] The HTML file's CSP has exactly the five hosts, and so has the desktop app's. `verify:single-file` passes, and fails for a
      sixth host and for `foundry_prepare`.
- [x] The desktop app behaves as before: the same formats, limits, words and requests.
- [x] The HTML file's size before and after is in the Handoff (2,167 kB on 2026-12-27, as Vite prints it; it
      was 1,727 kB when this was planned).
- [x] Task 5's documents, About and the notices are updated.
- [ ] The Definition of Done, `cargo test` included.

## Required tests

- **Unit**
  - `format.spec.ts`: each format; an MP3 with and without ID3; M4A, MP4, WebM, ADTS AAC, Vorbis in Ogg, a RIFF file that isn't WAVE, an
    empty file and one shorter than a header.
  - `wholeFileRoute.spec.ts`: the form's name, type and bytes for each format; progress from `uploading`, with no `converting`; a
    wrong format refused with no request; a 503 sent again twice, then decision 5's words; `AudioLengthLimitExceeded`, 413 and 415; a
    cancel; the speakers numbered as they appear; no key in any error.
  - `convertedRoute.spec.ts`: today's `provider.spec.ts` cases for the conversion, the parts and Ogg Opus.
  - `filecheck.spec.ts`: `accepts` with a listed extension, another, capitals and none; unchanged without `accepts`.
  - `providers/index.spec.ts`: each build's route and limits; Foundry's factories and Verify in the HTML file. "Not in the web
    build" stays for Gemma and This computer only.
  - `models.spec.ts`, `settings.spec.ts`, `llmProviders.spec.ts`: Phase 42's "nowhere in the web build" cases turned round; a saved
    `local` still falls back; the key in session storage, or local storage with the box ticked.
  - `settings/prefs.spec.ts`: a saved `foundry` translation provider is kept in the HTML file, with its model.
  - `recording.spec.ts`: the file is checked again when the engine changes, with the HTML file's route.
- **Components:** `SetupView.spec.ts` (two engines in the HTML file, three in the desktop app; the file's error when the engine
  changes), `TranslateDialog.spec.ts`, `ProjectModelSelect.spec.ts`, `ProjectHeader.spec.ts` and `AddToProjectDialog.spec.ts` (both
  list the web build's models), `SettingsView.spec.ts` (About in both builds too: `AboutSection` has no spec of its own).
- **E2E** (the built file over `file://`, every reply mocked, on a made-up resource):
  - `foundry-web.e2e.ts` is rewritten. Set up in Settings and Verify; transcribe a WAV, and read the form that was sent; an M4A
    refused on Setup, then accepted with ElevenLabs; translate, summarise and ask; a reload with and without **Remember keys**; a
    403 and then **Try again**. The saved transcript and summary still open.
  - A key seeded for a page that is opened, not reloaded, goes in `localStorage`: the app deletes the keys it finds in
    `sessionStorage` then (D3).
  - The mocks answer the preflight for `Origin: null` with `*`, as the regional speech hosts do. A request to any other host fails
    the spec.
  - `setup`, `transcribe`, `keyboard` and `a11y` meet the new band and radios. `shell` checks `connect-src` only as far as
    today's three hosts and would still pass, so it gains the two new ones. `gemma-web` still finds no Gemma, but its list of models gains Foundry's two.
- **`verify-single-file.mjs`:** shown failing for a sixth host and for a planted `foundry_prepare`.

## Live checks

With the maintainer's resource and key, which only they enter (AGENTS.md *External APIs*). FH1 and FH2 come first, in task 1's probe.
The results go into `reference/foundry.md`.

| Id | Check | If it fails |
|---|---|---|
| FH1 | From a page opened by double-clicking, in Edge **and Chrome**: a transcription of a short file; `count_tokens`; a streamed `/v1/messages`. Write down the `access-control-allow-origin` of each reply | That half can't be in the HTML file: stop (task 1) |
| FH2 | A **stereo** interview of some minutes, as MP3 and as WAV, and the same in mono: are the speakers found in each? Also a FLAC and an Ogg Opus file | Stop and ask (decision 6) |
| FH3 | How long a whole file can be with speakers: 30 min, 1 h, then just under 2 h; how long each takes. It also answers part (a) of Phase 42's FY3 | Lower `WHOLE_FILE_LIMITS`, and say so in USER_GUIDE |
| FH4 | In the built HTML file: translate, **Add to project** with a summary, a question and a follow-up with Claude in Foundry. It also answers most of Phase 42's FY4 | As Phase 42 |
| FH5 | On a work laptop on the company network: Verify and a transcription | Note in USER_GUIDE which addresses IT has to allow |

**The HTML file doesn't go to colleagues with Foundry in it until FH1–FH4 pass,** and Phase 42's FY2 and FY4. Nothing switches
Foundry off in a build, so don't merge the branch while an HTML release without it may still be needed.

## Out of scope

- Converting or cutting a recording in the browser (*Not chosen*). Phase 42's parts stay in the desktop app.
- Any change to the desktop app, its conversion included.
- Signing in with Microsoft Entra ID or the Azure CLI (decision 12).
- Encrypting remembered keys in the HTML file: the maintainer declined it on 2026-12-26 (D3).
- Gemma and This computer in the HTML file.
- What Phase 42 left out: other models, two resources, sovereign clouds, custom domains.

## Risks and unknowns

- **CORS for Claude from `file://`** (FH1). A server that lists its origins rather than answering `*` may leave `null` out. There is
  no way round it without a server.
- **Stereo** (FH2). If MAI doesn't separate speakers in stereo, sending files as they are isn't enough for many recorders.
- **Formats.** Phones and Teams record M4A and MP4, so many colleagues will meet decision 2's message first. If they ask, the third
  route is ready to be planned.
- **Long files** (FH3). Users report failures from 15 to 47 minutes with MAI-Transcribe-2 and speakers (reference/foundry.md). The desktop
  app answers by making its parts shorter. The HTML file can only say so, after the whole upload.
- **Repeats cost.** A 5xx after the upload sends up to 249 MB again, twice, as Ogg Opus does today.
- **The wildcard hosts** (decision 7).
- **A planted resource.** Another local HTML file can write to `localStorage` (security audit SEC-1), where the endpoint is saved with
  the settings. It could name its own resource there, and choose Foundry as the engine. The recording, the text and the user's key
  would go to that resource. D3 accepts the same risk for a planted key, but the maintainer hasn't been asked about the endpoint: ask
  before task 2. This follows from the code and the audit, and wasn't tried.
- **The refactor of `provider.ts`** touches the desktop app's transcription, whose own live checks aren't finished. Keep it a move: no
  change to `parts.ts`, `stitch.ts`, `send.ts` or `mapper.ts`.

## Handoff

*(What changed from the decisions above, the probe's results, any live check, the file's size, and the Definition of Done run.)*

**2026-12-17, planning:** the maintainer answered four questions (above) and took the planner's recommendation in three. On audio the
planner recommended converting in the browser, and the maintainer chose the formats that Microsoft accepts.
- **Run:** `OPTIONS` requests without a key to two of Microsoft's regional speech hosts, and the audio measurements in Edge, with a
  throwaway page that isn't in the repository. No Foundry resource was contacted, and no code was changed.
- **Read:** the code and the documents named above. Microsoft's pages weren't read again: the facts are Phase 42's, of 2026-12-15.

**2026-12-27, the plan brought up to date** with the code at `77b2737`. Nothing is built, and no decision has changed.
- **Still right, checked in the code:** `transcription/foundry/` is as it was on 2026-12-17, so task 3 and the contracts stand. So do
  `verify-single-file.mjs`'s `DESKTOP_ONLY_HOSTS` and `FOUNDRY_MARKERS`, `DESKTOP_PROVIDERS` in `TranslateDialog.vue`, and
  `DESKTOP_ONLY_NPM` in `make-notices.mjs`.
- **Moved:**
  - the preferences, with the fallback for a saved provider (`savedTranslationProvider`, now `usable`), to `settings/prefs.ts`, and the
    keys to `settings/keys.ts` (D87);
  - the chosen file and its check, to `stores/recording.ts` (D87);
  - the rule for what is greyed out, to `stores/modelReady.ts`, and `FOUNDRY_CLAUDE_MODELS`, to `models.ts` (D83).
- **New since the plan:** `script-src` is a hash (T1), which makes decision 7 cost less. D3's rules for keys changed, which the e2e
  specs have to follow. The planted resource under *Risks* is new, and is a question for the maintainer.
- **Added to the tasks:** T1 and D3 in DECISIONS.md, more comments to correct, and the specs `shell`, `gemma-web`, `ProjectHeader`,
  `AddToProjectDialog`, `prefs` and `recording`.
- **Run:** a web build, for its size. No spec was run, no Foundry host was contacted, and Microsoft's pages weren't read again.

**2026-12-28, task 1: the probe is ready,** and FH1 and FH2 wait for the maintainer. The steps are in
[reference/foundry.md](../reference/foundry.md#from-file). No Foundry host has been contacted.
- **Compared with the app:** against a local server, the probe's transcription and `count_tokens` were the same as the app's own code
  sends: URL, method, headers and body, preflights included. The streamed request differs only in its body: a short prompt, 1,024
  tokens and no output format. FH4 covers those.
- **Read differently from the text above:** a streamed request goes to `/v1/messages?beta=true`, and only it has
  `x-stainless-helper-method`. A page can't read `access-control-allow-origin`, so the maintainer reads it in the browser's tools.
- **For task 3:** the probe sends MP3 as `audio/mpeg` and FLAC as `audio/flac`. The route should send the types that FH2 passes with.
- **For e2e specs:** Playwright answers the preflight of a routed request itself and allows any origin, so `page.route` can't show a
  refused one. The mocks' own answer to `OPTIONS` isn't used.

**2026-12-28, the probe's results:** FH1 passes in Chrome 159 and FH2 passes, so tasks 2 to 5 go ahead
([results](../reference/foundry.md#from-file)). FH1 passes in Edge 159 too (the same day). Both hosts
answer `access-control-allow-origin: *`, on the preflights and the replies, so FH1 is done.
- **The planted resource** (*Risks*): the maintainer accepts it, as D3 does for a key. Added to task 4: Setup shows the name of the
  resource while Foundry is chosen, so that a change can be noticed.

**2026-12-28, task 2: Claude in Foundry works in the HTML file,** with mocked requests only. FH3 and FH4 wait for tasks 3 and 4.
- **Size:** 2,184 kB as Vite prints it (2,167 kB before), 629 kB gzipped. `verify:single-file` reads 2,133 KB.
- **Brought forward,** so that the build and the texts agree: AGENTS.md rule 2 and the dependency row, About's list of who can
  receive text, and the notices. The rest of task 5 is as planned: About's entry for Microsoft and all recordings, and the documents
  (T1's quoted CSP too).
- **The verifier** has one list of five hosts. `foundry_prepare` is the marker for the desktop app's conversion, so task 3's route
  must keep that command out of the web build.
- **Between tasks 2 and 4,** Verify in the HTML file also checks transcription, which Setup doesn't offer there yet.
- **Task 3:** `providers/index.ts` still refuses transcription in the web build (`FOUNDRY_SPEECH_IS_DESKTOP_ONLY`), and
  `index.spec.ts` has a test for it.
- **Task 4:** a saved engine `foundry` still reads as ElevenLabs (`settings.ts`, and the comment in `prefs.ts`). The tests that say so
  are in `settings.spec.ts` ("where the builds differ") and `foundry-web.e2e.ts` ("Setup offers no engine").
- **For e2e specs:** `foundry-web.e2e.ts` has its own `test`, which fails if a page asks any host but the resource's two and
  ElevenLabs. `mockAnthropic` and `mockAgent` take a URL pattern. The radio **Claude** needs `exact: true`, since **Claude in Foundry**
  is beside it.

**2026-12-28, task 3: the HTML file has a route for recordings,** which Setup can't choose until task 4. Tested with made-up replies
only: no Foundry host was contacted.
- **Size:** 2,194 kB as Vite prints it (2,184 kB after task 2), 632 kB gzipped. `verify:single-file` reads 2,142 KB.
- **The desktop app:** a move, as planned. `provider.spec.ts` is now `convertedRoute.spec.ts`, with only its imports and how it
  builds the provider changed. `parts.ts`, `stitch.ts`, `send.ts`, `mapper.ts` and their specs are untouched.
- **Beyond the contracts:** `wholeFile.ts` has `sendWhole`, and `CONVERTED_LIMITS` holds the two limits that differ. A recording that
  was moved or changed after it was chosen gets the desktop app's words, "DeScribe can't find this recording any more. Choose it
  again on Setup."
- **Formats:** an `ID3` tag alone makes a file an MP3, and what follows it isn't checked. AAC with such a tag, named `.mp3`, is
  therefore uploaded, and only Microsoft can refuse it. RF64 WAVs, and MP3s that start with empty bytes, are refused.
- **By the extension, as decision 2 says,** a good file with another one (an MP3 named `.m4a`, or `.oga`, `.wave`) is refused on Setup.
- **For task 4:** `providers/index.ts` keeps the first Foundry provider it makes, with that build's route. A spec that switches
  `__DESKTOP__` needs `vi.resetModules()`, or `setTranscriptionProviderForTests` as in `recording.spec.ts`. That spec chooses Foundry
  as the desktop app until `settings.ts` allows it in both builds.
- **For task 5:** Setup shows the size limit as **237.5 MB**, since `formatBytes` counts in units of 1,024, so the guide shouldn't
  promise 249 MB without saying so. reference/foundry.md still says that a file is called `audio.wav` or `audio.ogg` only. A comment in
  `verify.ts` still says that the web build leaves the module out.
- **For the maintainer:** a recording refused for its length or size reads "Try again later, or split it" (decision 5), but trying
  again can't help there, and the button isn't shown. In the desktop app, an Ogg Opus file answered with a 415 still asks the user to
  report how DeScribe prepared it, which it didn't. Both are as decided.
- **E2E:** with Playwright's default number of workers on the maintainer's PC (24 threads), `a11y.e2e.ts` "Output with a playing
  transcript…" passes its 30 s limit and fails. It does so without task 3 too (a copy of the code as task 2 left it, twice). With
  `--workers=4` all 248 pass, and that test takes 12 s. Not changed here.

**2026-12-28, task 4: Setup offers Microsoft Foundry in the HTML file,** so a recording can go there from start to finish. Tested with
made-up replies only: no Foundry host was contacted. FH3 and FH4 can now be run in the built file.
- **Size:** 2,194 kB as Vite prints it, as after task 3, 632 kB gzipped. `verify:single-file` reads 2,143 KB.
- **The resource's name** (D70) is a line under the choices, "Resource: contoso", while Foundry is chosen, also without its key. It is
  also part of the choice's description for a screen reader. In the HTML file only: the desktop app has a storage of its own, and
  doesn't change.
- **Brought forward from task 5:** About's sentence on where a recording goes, which would have been untrue. The desktop app's text
  is the same as before.
- **Try again repeats the last run's engine,** in both builds, as before. After a failed run with ElevenLabs, choosing Foundry on Setup
  and then **Try again** on Output sends the recording to ElevenLabs again. **Run** uses the choice. Left as it is.
- **Transcription alone still needs a Claude deployment** ticked in Settings (Phase 42, decision 4). The guide should say so.
- **For e2e specs:** Playwright leaves an uploaded file's bytes out of `postDataBuffer()`. `watchForms` in `foundry-web.e2e.ts` copies
  each form as the page sends it.
- **For task 5:** as planned, with About's entry for Microsoft still to add. TESTING.md still says that the HTML file offers Foundry
  nowhere, and the guide that it is in the Windows app only.

**2026-12-28, task 5: the words, the documents and the notices.** The phase is built. It stays ◐, since FH3–FH5 are open, and the HTML
file doesn't go to colleagues with Foundry until FH3, FH4 and Phase 42's FY2 and FY4 pass (TESTING.md, RELEASING.md).
- **About** lists **Microsoft (Foundry)** in both builds. The desktop app's text and order are the same. The notices were already right.
- **Size, final:** 2,194.7 kB as Vite prints it (2,167 kB before the phase), 632 kB gzipped. `verify:single-file` reads 2,143 KB.
- **The verifier, again on the final code** (a scratch copy): it passes as it is. It fails for a sixth host in `vite.config.ts`, for one in
  `tauri.conf.json`, and for a planted `foundry_prepare`.
- **Run:** typecheck, lint, 4,301 unit tests, the notices' check, both builds, and the e2e specs `settings`, `a11y`, `foundry-web` (49),
  `shell`, `setup` and `keyboard` with `--workers=4`. The full e2e run and `cargo test` weren't part of this task.
- **What each ticked criterion rests on.** Every reply from Foundry in these tests is made up. Real replies have been seen only in the
  probe (FH1, FH2), which isn't the app.
  - *Settings and Verify:* `foundry-web` ("Settings sets Foundry up…"), `resource.spec` (each form of endpoint), `foundryCheck.spec`.
  - *The four formats:* `wholeFileRoute.spec` (name, type and bytes of each; speakers and turns), `foundry-web` (a WAV, from Setup to
    Output), `job.spec` (what the transcript records). FH2 is what shows that MAI takes the four.
  - *Refusals:* `recording.spec` (an M4A, 249 MB, 2 hours), `foundry-web` (an M4A, a video, a renamed M4A).
  - *Claude's three uses:* `foundry-web` (translation, **Add to project**, the chat).
  - *Greyed out, and nothing sent elsewhere:* `foundry-web`, `SetupView.spec`, `TranslateDialog.spec`, `ProjectModelSelect.spec`.
  - *The key:* `foundry-web` (a reload and a new tab), `settings.spec` (**Forget all keys**), and "never shows the key" or "never puts the
    key…" in the specs of the errors, the routes and Claude's service.
  - *Five hosts:* `shell` and the verifier, above.
  - *The desktop app as before:* `convertedRoute.spec`, `limits.spec` and `transcriptionRun.spec`; nothing in `src-tauri/` has changed. The app
    itself wasn't started.
- **Nobody has tried the VLC steps** in the guide. They are written from memory of VLC's menus.
- **Older mistakes, left alone:** the guide's troubleshooting sends the reader to Setup for the ElevenLabs key, which is on Settings.
  README says that a summary is "regenerated, not edited", which Phase 39 changed.

**2026-12-28, the Definition of Done run** on the final code: typecheck, lint, 4,301 unit tests, `cargo test`, the notices' check, both
builds, `verify:single-file`, and all 253 e2e tests with `--workers=4`. Its box stays open for the maintainer's commit.

**2026-12-29, audit FND-3:** a tab saves only the part of the Foundry preference that changed, the endpoint or a deployment, so a second open
tab can't undo the other's (D87). The stored form is the same.

**2026-12-29, audit FND-1:** `send`'s failure says whether the whole request had gone out (`SpeechFailure.uploaded`), and a request that
then gets no reply no longer sends the user to check the endpoint. The last attempt decides. The desktop app's parts and **Verify** get the
new words too, but such a part isn't made shorter: a lost connection says little about its length. For FH3: "didn't reply" can also be a
gateway's error without CORS headers.

**2026-12-29, audit FND-2:** decision 2 is amended, confirmed by the maintainer. This corrects task 3's note *By the extension, as
decision 2 says*:
- `.oga`, `.wave` and `.mpga` are accepted on Setup. An MP3 named `.m4a` is still refused.
- A name such as "Interview 12.12.2026" gets the warning for an unusual extension. The first bytes still decide before anything is sent.
- What counts as known to be another format is in `isKnownOtherFormat` (`domain/filecheck.ts`). One it doesn't know, such as an `.flv`
  without a type, is refused only when the run gets to it.

**2026-12-29, audit FND-4:** the Foundry provider remembers which resources have answered, until DeScribe is reloaded, and `send` alone adds to
it (`reached`). So a connection lost as a session's second file starts is tried again, in both builds. The routes no longer know about it. A
later run without a connection now takes 35 s to say so; a new endpoint that is wrong is still reported at once.
