# Phase 42 — Microsoft Foundry: transcription with MAI-Transcribe-2.5 and Claude in Foundry (desktop app)

**Goal:** a colleague whose organisation runs its AI models in Microsoft Foundry (formerly Azure AI Foundry) can use
that resource in the desktop app instead of ElevenLabs, Anthropic or Google. They enter the resource's endpoint and API
key in Settings, plus their Claude deployments. Setup then offers **Microsoft Foundry** as a transcription
engine, which sends the recording to Microsoft's **MAI-Transcribe-2.5** through Azure Speech's fast transcription API.
Translation, summaries and the project chat can run on **Claude in Foundry**: the same Anthropic Messages API, served
from the colleague's own Azure resource. Foundry is one more choice beside ElevenLabs, Claude, Gemini and Gemma, in the desktop app. 

The HTML file doesn't change.

**Coding best practices:** Implementation should aim to follow the SOLID programming principles. Don't commit changes - leave that to the maintainer.   

**Status of the plan:** planned on 2026-12-14 from the maintainer's request ("add support for Azure AI Foundry … bring
your own keys … the endpoint and API key … at least two different models, one for transcription and one for everything
else (translation, summarisation, agent chat) … down the line we may want to add support for Azure CLI - keep that in
mind"), and the maintainer's answers to the planner's questions (below). The decisions after those answers are the
planner's; the maintainer can change them. They become DECISIONS.md **D66**. All UI text here is a draft (D13).

**Depends on:** Phases 6, 19, 20 (translation, summaries and the agent through `LlmProvider` and `AgentProvider`), 24
(the desktop app), 34 and 36 (the speech worker's decoding, the recording handed over by Rust, Setup's choice of
engine), 40 (a provider in the desktop app only, and the web build that leaves it out), 41 (`models.ts` as it is now).
Branch `phase-42-foundry` from `main`.

**Size:** as large as Phase 40. Tasks 2–5 (the connection and Claude in Foundry) and tasks 6–9 (transcription) touch
different files, apart from `providers/index.ts`, `settings.ts`, `domain/transcript.ts`, `FoundrySection.vue` and the
docs, and each half ships tested on its own.
Build them in order and commit after each task.

**Read first:**
- AGENTS.md, especially rules 1 (what the web build may contain), 2 (hosts), 3 (secrets) and 4 (layering);
- DECISIONS.md D11, D26, D41, D48, D50, D52, D53, D56, D63, D64, D65;
- the `claude-api` skill, before touching `claude.ts` or `claudeAgent.ts` (CLAUDE.md). Its *Provider Clients →
  Microsoft Foundry* section and `shared/platform-availability.md` are the authority on Claude in Foundry;
- [reference/llm-providers.md](../reference/llm-providers.md) (*Claude*, *Project agent*),
  [reference/elevenlabs-stt.md](../reference/elevenlabs-stt.md) (the transport with upload progress),
  [reference/desktop.md](../reference/desktop.md) (the commands, the capability, the checklist);
- `src/providers/index.ts`, `src/providers/llm/claude.ts`, `src/providers/llm/claudeAgent.ts`,
  `src/providers/transcription/types.ts`, `src/providers/transcription/elevenlabs/` (`transport.ts`, `mapper.ts`),
  `src/providers/transcription/local/` (`bridge.ts`, `provider.ts`), `src/desktop/recordings.ts`,
  `src/stores/settings.ts`, `src/stores/job.ts`, `src-tauri/src/stt/decode.rs`, `src-tauri/src/stt/worker.rs`,
  `scripts/verify-single-file.mjs`.

## What the maintainer decided (2026-12-14)

1. **Bring your own keys.** The user enters the Foundry resource's endpoint and API key. Signing in with the Azure CLI
   (Microsoft Entra ID) is not built now, but nothing here may make it hard to add (decision 12) - the code should be open for extension.
2. **Two models:** one for transcription, one for everything else (translation, summaries, the project chat).
3. **Transcription: MAI-Transcribe-2.5**, through Azure Speech's fast transcription API.
4. **Everything else: Claude deployed in Foundry**, through the Anthropic Messages API that Foundry serves.
5. **One resource only:** one endpoint and one key, used for both models. Both must be in the same Foundry resource.
6. **The desktop app only.** The HTML file stays as it is.
7. **Convert on this computer.** MAI-Transcribe takes only WAV, MP3, FLAC and Ogg-Opus, and identifies speakers only in
   mono audio. The desktop app converts any recording it can read to mono audio before the upload.
8. **One Claude deployment for each model,** Sonnet 5.5 and Opus 5.5, and every model menu offers both. One without a
   deployment is greyed out, with no "(set up in Settings)" (2026-12-15; until then, one deployment in all, whose model was
   chosen in Settings).
9. **Foundry is one more choice.** Nothing else is hidden once Foundry is set up.
10. **No Foundry resource for testing yet.** The live checks are pending, and the phase builds on what Microsoft and
    Anthropic document. Colleagues don't get Foundry until FY1–FY4 pass (*Live checks*).
11. **Recordings over 2 hours must work** (2026-12-15, after task 1 found the 2-hour limit). Cutting them into parts for
    Microsoft's limit is fine (decision 15).

## What Microsoft and Anthropic document (read 2026-12-14)

Read on Microsoft Learn (*Fast transcription*, *MAI-Transcribe*, *LLM speech*, *Speech service quotas and limits*,
*Speech service regions*, *Foundry Models endpoints*, *Azure OpenAI API version lifecycle*, *Use Claude models in
Foundry*), the Foundry model catalog (*MAI-Transcribe-2.5*), Anthropic's *Claude in Microsoft Foundry*, and the
`claude-api` skill (cached 2026-11-03). The planner read most pages through a summarising fetch, so task 1 reads the
transcription pages again, in full. An audit the same day read the *MAI-Transcribe*, *Fast transcription* and
Anthropic pages again, `@anthropic-ai/foundry-sdk`'s source on GitHub and its versions on npm, and corrected the tables
below (Handoff).

**Task 1 read the pages in full and found more to correct.** Use [reference/foundry.md](../reference/foundry.md), not the
tables here, where they differ.

### Transcription: fast transcription with MAI-Transcribe-2.5

| | |
|---|---|
| **Request** | `POST https://<resource>.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15`, `multipart/form-data` with two parts: `audio` (the file) and `definition` (a JSON string). Synchronous: the reply is the transcript. |
| **Auth** | `Ocp-Apim-Subscription-Key: <key>`, or `Authorization: Bearer <Entra token>`. |
| **Choosing MAI** | `definition.enhancedMode: { enabled: true, model: "MAI-Transcribe-2.5", modelOptions: { timestamps: "word", transcribeStyle: "verbatim" } }`. Without `enhancedMode`, Azure's default model runs instead. MAI is chosen by name: it isn't deployed. `timestamps` defaults to `none` (`segment` and `word` are the others); `transcribeStyle` defaults to `verbatim` (`clean` drops fillers). |
| **Other fields** | `locales` (optional; one language code as MAI's table lists them, `en`, `nb`, `fil`, `yue`, not a locale such as `en-US`; MAI detects the language by default and the page says to force one only when certain), `diarization: { enabled, maxSpeakers }`, `phraseList: { phrases: [...] }`, `profanityFilterMode` (`None`, `Masked` (the default), `Removed`, `Tags`), `channels`. MAI's own parameter table lists only `diarization.enabled`: `maxSpeakers` and `profanityFilterMode` are fast transcription's, and whether MAI takes them is FY2. |
| **Reply** | `durationMilliseconds`, `combinedPhrases[]` (`text`), `phrases[]`: `offsetMilliseconds`, `durationMilliseconds`, `text`, `words[]` (`text`, `offsetMilliseconds`, `durationMilliseconds`; no per-word confidence), `locale`, `confidence`, and `speaker` when diarization is on. The text is in display form (punctuated, capitalised). |
| **Limits** | Under 500 MB and under 5 hours per file (Standard S0; the free tier has no fast transcription). The MAI page says diarization "supports shorter recordings" than transcription without it, but the figure wasn't in what was read. 600 requests a minute per resource, and **100 audio hours a day per resource for MAI-Transcribe-2.5**, reset at 00:00 UTC. |
| **Speakers** | Diarization and word timestamps work together. `maxSpeakers` 2–35 (from the SDK samples, not the REST table, and not in MAI's table). Diarization only on mono audio is what the planner read; neither page says so in the text the audit read (*Fast transcription* says only that `channels` can't be `[0,1]` when stereo audio has diarization on), so task 1 finds the source. |
| **Formats** | Fast transcription in general: WAV, MP3, Ogg-Opus, FLAC, WMA, AAC, A-law and µ-law in WAV, AMR, WebM, Speex. **MAI-Transcribe: WAV, MP3, FLAC and Ogg-Opus only.** |
| **Languages** | 65 for MAI-Transcribe-2.5, listed on the MAI page by code. Automatic detection by default; `locales` takes one. |
| **Glossary** | `phraseList.phrases`: MAI-Transcribe-2.5 takes "up to 10,000 words" of keywords (MAI-Transcribe-2: 200 keywords). No limit per phrase was read. |
| **Regions** | MAI-Transcribe: centralindia, centralus, eastus, northeurope, southeastasia, swedencentral, westeurope, westus, westus2. Keys are scoped to a region. |
| **Model** | MAI-Transcribe-2.5, generally available (the catalog; the audit couldn't confirm it), version 2026-12-03. Microsoft is retiring older MAI-Transcribe versions on a schedule, so the model name lives in one constant. |
| **Not chosen** | `gpt-4o-transcribe-diarize` (Azure OpenAI): 25 MB per file, speakers per segment without word timings, retires 2027-04-15. |

### Claude in Foundry

| | |
|---|---|
| **Endpoint** | `https://<resource>.services.ai.azure.com/anthropic/v1/messages`: the Anthropic Messages API, with responses in the standard Claude format. |
| **Auth** | `x-api-key` or `api-key` with the resource's key; or `Authorization: Bearer` with an Entra token for the scope `https://ai.azure.com/.default` (the Azure CLI: `az account get-access-token --resource https://ai.azure.com`). Entra needs a role such as *Foundry User* or *Cognitive Services User*. |
| **SDK** | The skill says to use the platform's own client, not the first-party client with a base URL: `@anthropic-ai/foundry-sdk`, `new AnthropicFoundry({ apiKey, resource })` (or `baseURL`; the two are exclusive). It also takes `azureADTokenProvider` for Entra. Its source (`main`): `AnthropicFoundry extends Anthropic`, sends the key as `x-api-key` (an Entra token as `Authorization: Bearer`), sets `models` to undefined and removes the batches; `messages` and `beta.messages` stay. |
| **SDK versions** (npm, 2026-12-14) | 1.x (latest 1.2.1) depends on `@anthropic-ai/sdk >=1.0.0 <2`; 0.6.0, the last 0.x, on `>=0.115.1 <1`. A dependency, not a peer dependency: next to DeScribe's `^0.133.0`, 1.x makes npm install a second SDK. Both depend on `@opentelemetry/api`. Licence Apache-2.0. `@anthropic-ai/sdk` 1.0.0 is also the release that sends API version `2026-10-21` (the skill). |
| **Model id** | The **deployment name**, sent as `model`. A deployment is named after its model unless the user renamed it, and can't be renamed later. |
| **Hosting** | *Hosted on Azure*: Opus 5.5, Opus 5, Opus 4.8, Sonnet 5.5, Sonnet 5, Haiku 5.5, Haiku 4.5. Fable and Mythos models are *hosted on Anthropic*. Deployment types: Global Standard, or US Data Zone Standard (hosted on Azure only, inference in the United States). Neither keeps inference in the resource's region. |
| **Data** (Anthropic's page) | *Hosted on Azure* is a service Anthropic operates on Azure's infrastructure: Anthropic processes prompts and replies there and stores retained content there, including content its safety systems flag for review. Operational data with no prompts or replies (classifier scores, identifiers, usage and billing) is stored on Anthropic's systems outside Azure. Anthropic is an independent processor for Microsoft, and its data use terms apply. |
| **Supported** (skill's platform table) | Messages, streaming, tool use, structured outputs (`output_config.format`), adaptive thinking and effort, prompt caching (automatic too), token counting, 1M context. |
| **Not supported** | Server-side `fallbacks` (the skill: use the SDK's client-side `betaRefusalFallbackMiddleware` instead, which needs a deployment of the fallback model); the Models API; Message Batches; mid-conversation system messages and tool changes. No `anthropic-ratelimit-*` headers; correlation headers are `request-id` and `apim-request-id`. |
| **Price** | Billed through the Microsoft Marketplace at Anthropic's standard API rates (the skill). Anthropic's page says Claude Consumption Units, with per-model rates and a section on inference geography in its pricing page: task 1 checks that the rates match, US Data Zone included. |
| **Errors** (Microsoft's troubleshooting) | 401: wrong key or Entra scope. 403: missing role (Entra). 404: wrong base URL or deployment name. |

### Not documented anywhere that was read

- **CORS.** No page says whether `*.cognitiveservices.azure.com` or `*.services.ai.azure.com` answer a browser's
  preflight. The desktop app's page has the origin `http://tauri.localhost` (Tauri 2 on Windows, no `useHttpsScheme`),
  and sends `Ocp-Apim-Subscription-Key` to the speech endpoint and the SDK's `x-api-key`, `anthropic-version`,
  `anthropic-dangerous-direct-browser-access` and `x-stainless-*` headers to Claude (llm-providers.md, L3). **FY1**
  checks it, and it gates the phase's release.
- Whether the key of a Foundry resource (kind `AIServices`) works on its `cognitiveservices.azure.com` host for fast
  transcription. Microsoft's pages imply it ("a Microsoft Foundry resource for Speech"; keys from a "Speech or
  multi-service resource"), but no page says so outright. **FY2**.
- Whether one region offers both MAI-Transcribe-2.5 and Claude hosted on Azure (decision 5 needs one). **FY5**.
- The diarization length limit for MAI (in a note the fetch dropped), the reply's exact `speaker` field, whether
  `words[].text` carries the punctuation, and whether MAI takes `maxSpeakers` and `profanityFilterMode`. **FY2**,
  **FY3**.
- Which Claude model a deployment runs: `countTokens` doesn't say. Whether a reply's `model` names the model or the
  deployment. **FY4**.
- How long a synchronous request for a 4-hour recording takes, and whether any gateway cuts it off. **FY3**.

## Decided in this file (the maintainer can change them)

1. **Names.** The UI says **Microsoft Foundry** (Microsoft's current name; Azure AI Foundry before) and, for the
   language model, **Claude in Foundry**. Ids: `foundry` for the transcription provider and the LLM provider.
2. **The connection is a resource name.** Settings takes whatever the user pastes from the resource's *Keys and
   Endpoint* page: `https://<name>.services.ai.azure.com/…`, `https://<name>.cognitiveservices.azure.com/…`,
   `https://<name>.openai.azure.com/…`, or the bare name. It keeps only `<name>` (2–64 characters: lowercase letters,
   digits and hyphens, not starting or ending with a hyphen) and builds both addresses from it. Nothing else becomes a
   host, so the page only ever calls the user's own resource, though the CSP has to allow any (decision 10). Anything
   else is refused with "Paste the endpoint from your resource's Keys and Endpoint page."
3. **Settings has a Microsoft Foundry band** (desktop only): **Endpoint**, **API key** (with **Remember**, as the
   other keys) and **Claude deployments**: a tick box for Sonnet 5.5 and one for Opus 5.5, with a box for the deployment's
   name beside each ticked one (empty means the model's id, which is Foundry's default name). **Verify** checks
   transcription and each ticked model, and reports each:
   - speech: a fast transcription of one second of silence (a WAV made in the page) with MAI-Transcribe-2.5. It costs
     one second of audio. It checks the key, the address and that the region has MAI;
   - Claude: `messages.countTokens` on each deployment. Token counting is free and generates nothing, and it checks the
     key and the deployment name. It can't check which model the deployment runs: labels, prices and what work
     records trust the user's choice (FY4 looks for a way to check it).

   Only models hosted on Azure are offered: prompts and replies are then processed, and anything retained is stored, on
   Azure's infrastructure, by a service Anthropic operates. That isn't "the data stays with Microsoft": Anthropic keeps
   operational data outside Azure, its data terms apply, and a Global deployment isn't tied to the resource's region
   (*Data* above; PRIVACY.md, task 10). Sonnet 5.5 and Opus 5.5 are DeScribe's Claude models today; Haiku and others
   are out of scope.
4. **Foundry is set up** when the endpoint, the key and at least one deployment are saved. Until then, Setup and the Translate
   dialog list Foundry disabled, with a link to Settings (`OpenSettingsButton`), as Gemma before its download. In the model
   menus, each Claude model in Foundry is disabled until Foundry is set up with a deployment of it.
5. **Transcription request.** `definition` is
   `{ locales?, diarization: { enabled: true }, phraseList?, profanityFilterMode: "None", enhancedMode:
   { enabled: true, model: "MAI-Transcribe-2.5", modelOptions: { timestamps: "word", transcribeStyle: "verbatim" } } }`:
   - `locales` only when Setup names a language (`[<code>]`: one code as MAI's table lists them, from the provider's
     `languages.ts`); Auto-detect sends none;
   - never `maxSpeakers`: MAI refuses a request that has it (FY2, 2026-12-16), so `supports.numSpeakers` is false and
     Setup doesn't show the field;
   - `phraseList` only when the glossary has valid terms;
   - `profanityFilterMode: "None"`: a research transcript keeps every word (the default masks them). Also not in MAI's
     table: if FY2 shows MAI rejects it, it goes, and the Handoff says whether MAI masks anything;
   - `verbatim`, as ElevenLabs writes: fillers stay. The `clean` style is out of scope.
   - The provider's `supports`: `keyterms` and `autoDetect` true, `numSpeakers` false (above),
     `zeroRetention` false (Foundry has no such request; the data is the colleague's own Azure resource's, under their
     agreement).
6. **Conversion: always, in the speech worker.** Before every Foundry run, Rust decodes the recording with
   `stt/decode.rs` (16 kHz mono 16-bit, as for local transcription) and writes it to a file in the app's folder (T17),
   under `foundry-uploads/`. The job runs in the speech worker process (`describe.exe --stt-worker`), not in the app, so
   a codec that crashes can't take the window down (D53's reason).
   - **Format: one 16-bit mono WAV** for the whole recording, 115 MB an hour at 16 kHz. It is uncompressed, so the page
     can cut a long recording into parts itself (decision 15), and no encoder is needed. If Windows can't resample a file
     to 16 kHz, `decode.rs` gives the file's own rate, and the WAV keeps it.
   - **Ogg Opus**, which Media Foundation can't read (`decode.rs`), is uploaded as it is, whole: MAI takes it, but DeScribe
     can't cut it into parts. One that is too long fails with decision 13's message. A stereo one may come back with one
     speaker; the Handoff records it if FY3 shows that.
   - The page reads the converted file a range at a time (`foundry_read`; maintainer, 2026-12-15), builds the part it is
     about to send, and uploads it with upload progress, as for ElevenLabs. Not as a `File`, as the recording itself comes
     (D53): WebView2 won't open one in the app's folder on a first launch (Handoff). Rust makes no Foundry request
     (decision 10).
   - The file is deleted when the run ends however it ends (done, failed, cancelled), and any left in
     `foundry-uploads/` are deleted when the app starts. PRIVACY.md says a temporary copy is written. If another
     program has the file open and Windows refuses the delete, `foundry_release` counts that as done and leaves the file to
     the start-up sweep.
7. **Progress:** a new `converting` phase (seconds done of the total), then `uploading` (bytes), then `processing`.
   JobStatus: "Preparing the recording 12:30 of 1:02:00", then the existing upload and processing lines. With parts
   (decision 15), both name the part: "Uploading part 2 of 4". The number of parts can grow during a run.
8. **What a transcript records:** `request.provider: 'foundry'`, `request.model: 'MAI-Transcribe-2.5'`,
   `zeroRetention: false`, `keyterms` as sent. `result.languageCode` is the locale that covers the most audio across
   the phrases, `languageProbability` null, `audioDurationSec` the converted file's length (a reply knows only its part), `providerTranscriptId`
   null. The HTML file already reads a transcript from any engine (D52). It names it "Microsoft Foundry
   MAI-Transcribe-2.5" once `TRANSCRIPTION_PROVIDER_NAMES` has the id and `transcriptionEngineName()` a branch for it;
   without the branch it shows "foundry MAI-Transcribe-2.5" (both builds).
9. **Claude in Foundry is DeScribe's Claude code with another client.**
   - `claude.ts` and `claudeAgent.ts` take the client they use (first-party by default, Foundry's from
     `llm/foundry/client.ts`) and whether to send the server-side fallback (`betas` and `fallbacks: 'default'`). Foundry
     sends neither. A refusal there ends as `refused`, as Gemini's does (D26). The client-side fallback middleware
     would need a deployment of the fallback model, so it is out of scope.
   - `toProviderError` sorts errors with `instanceof` against `@anthropic-ai/sdk`'s classes, so the Foundry client
     must be built on DeScribe's copy of the SDK (decision 11). Errors are still cleaned of the key: the provider is
     given the key for `withoutSecret` even when it gets a client (`redactSecret` skips anything shorter than 4
     characters, so `''` would remove nothing).
   - The request's `model` is the deployment name. What work records is the Claude model the user chose: a
     translation's and a summary's `provider` is `'foundry'` and their `model` is `claude-sonnet-5-5` or
     `claude-opus-5-5`. A colleague's deployment name means nothing to anyone else and never goes into a file.
   - Effort, thinking, caching, streaming and structured output are as for Claude (`CLAUDE_EFFORT`, D48's efforts,
     automatic caching). DeScribe uses none of what Foundry lacks (grep found no mid-conversation system messages).
   - Prices: `MODEL_PRICES` of the chosen model, since Foundry bills Claude at Anthropic's rates.
   - The project model's id is `foundry:<model>`, and a chat freezes it when it starts (`chat.ts`), as any other. The agent's
     conversations and the chat's saved answers carry the same value. The deployment name is read at each request and never
     saved.
   - Choosing the other model in Foundry during a chat applies to the next one, as with any model. If the chat's own model
     loses its deployment, its next question fails with **Open Settings**.
10. **Hosts: two wildcards, in the desktop app only.** `connect-src` in `src-tauri/tauri.conf.json` gains
    `https://*.cognitiveservices.azure.com` and `https://*.services.ai.azure.com`. The web build's CSP keeps its three
    hosts. `verify-single-file.mjs` checks the desktop list is the web list plus exactly those two, and fails if the web
    build contains either host or the Foundry SDK. `openai.azure.com` isn't added: nothing calls it. Rust's hosts (rule
    2) don't change. `resource.ts` holds the host names, so the Foundry code in modules both builds share
    (`settings.ts`, `models.ts`, `providerNames.ts`) sits behind `__DESKTOP__`; otherwise the names reach the HTML
    file and fail this check.
11. **`@anthropic-ai/foundry-sdk` 0.6.x is a new runtime dependency, in the desktop build only.** Its 1.x needs
    `@anthropic-ai/sdk` 1.x, as a dependency rather than a peer: next to DeScribe's `^0.133.0`, npm would install a
    second SDK, `AnthropicFoundry` would build on that copy, and `toProviderError` would miss every Foundry error (a
    Cancel would show as an unexpected error). That copy would also send API version `2026-10-21`. 0.6.x takes
    `>=0.115.1 <1`, so npm keeps one SDK, and `npm ls @anthropic-ai/sdk` shows one copy. Moving both packages to 1.x
    is a phase of its own, since it changes the HTML file's Claude requests too. Only
    `src/providers/llm/foundry/client.ts` imports it (ESLint `no-restricted-imports`), and only code behind
    `__DESKTOP__` reaches that module, which does nothing at import (rule 1). A line in DECISIONS.md and the notices
    (`npm run notices`), which gain `@opentelemetry/api`.
12. **Ready for Azure CLI sign-in later, without building it.** Every Foundry request takes a `FoundryAuth`, which has
    one kind now, `{ kind: 'key', key }`. Both providers get the whole `FoundryConnection` (the transcription provider
    as `TranscriptionInput.foundry`, not as a key in `apiKey`). The speech request gets its header, and the secret to
    remove from errors, from one asynchronous function (`speechSignIn`), and the Claude client gets its options and secret from another
    (`claudeSignIn`). A later phase adds
    `{ kind: 'entra', token(scope) }`, where Rust runs `az account get-access-token`: the speech request then sends
    `Authorization: Bearer`, the Claude client gets `azureADTokenProvider`, and no request code changes. Being desktop-only is what makes this possible: the HTML
    file can't run `az`. D66 records it.
13. **Errors** (D41: the message says what happened and what to do; Technical details keep the status, the
    `apim-request-id` and the API's message, never the key):
    - 401: "Microsoft Foundry doesn't accept this key. Check it in Settings.";
    - 403: "Your Foundry resource refused the request. It may accept only some networks: ask whoever manages it.";
    - 404 (speech): "Microsoft Foundry couldn't find this resource. Check the endpoint in Settings."; 404 (Claude):
      "Microsoft Foundry has no deployment named <name>. Check it in Settings.";
    - 429 with the daily audio limit: `quota`, "This resource has used today's transcription hours. They reset at
      <time>.", where `<time>` is midnight UTC in the computer's time zone; other 429s `rate_limit`;
    - 400: `validation`, with the API's message after "Microsoft Foundry couldn't process the recording:";
    - an Ogg Opus file refused for its length, or failing with 408 or a 5xx: "Microsoft Foundry couldn't transcribe this
      file in one piece, and DeScribe can't split Ogg Opus. Use an MP3 or M4A.";
    - a part that still fails at 10 min (decision 15): "Microsoft Foundry couldn't transcribe the recording. Try again
      later." Technical details name the part and its length;
    - 413 or 415: the prepared file was refused. That is a bug (decision 6), so the message asks the user to report it;
    - a network failure, which is also how a refused preflight looks: "Couldn't reach your Foundry resource. Check the
      endpoint and your connection." Once the whole upload had gone out, the endpoint is right, so since 2026-12-29 (audit
      FND-1): "Microsoft Foundry didn't reply. Check your connection and try again."
14. **Live checks before colleagues get it.** The phase is built and tested on fixtures and mocks. ROADMAP marks it ◐
    until FY1–FY4 pass with a real resource. If FY1 fails (no CORS), the page can't call Foundry. Then a follow-up
    phase moves the requests to Rust (rule 2 changes: Rust gets the resource name, never a URL, and builds the address
    itself), and the Handoff says so.
15. **Long recordings go in parts** (maintainer, 2026-12-15). MAI's limit for one request is 2 h, and possibly less with
    speakers (reference/foundry.md), so it never limits the recording. `maxDurationSec` is 10 h, as for ElevenLabs.
    - **Cutting.** A recording of up to 1 h goes whole. A longer one is cut into equal parts of at most 50 min of new
      audio: 3 h is 4 parts of 45 min. The page builds each part as a `Blob`: a WAV header and ranges of the converted
      file, read just before the part is sent. So one part at a time is in memory, about 115 MB an hour at 16 kHz. A part also stays under 250 MB, so a WAV above
      16 kHz gets shorter parts.
    - **Speakers.** Each reply numbers its speakers from scratch. So every part after the first starts with audio that is
      already transcribed, its *lead-in*:
      - the last 3 min before the part (the *overlap*);
      - before that, one clip of up to 11 s of every known speaker who says less than 11 s in the overlap, with 1 s of
        silence between clips. Without the clips, someone quiet around a cut would come back as a new speaker.

      The lead-in shows which of the new labels is which known speaker: the pair that agrees for the most seconds is
      matched first, one label to one speaker. They must agree for at least 1 s, and for at least half of what the label
      says in the lead-in (task 7). A label that matches nobody is a new speaker.
    - **When in doubt, a new speaker.** The user can give two speakers the same name, but can't separate two people who
      were joined (reassigning a turn is F3 in `future.md`).
    - **Words.** The two transcripts meet inside the overlap, at the longest pause that isn't within 30 s of its ends. The
      earlier part keeps the words whose middle is before it and the later part the rest, so no word is cut, lost or
      doubled. Without such a pause, they meet at the earlier transcript's word boundary nearest the overlap's middle. Where only one of the two transcripts
      has words, for at least 2 s of speech, they are kept on either side of that point (audit of task 7). Nothing else from
      the lead-in reaches the transcript.
    - **One part at a time.** A lead-in needs the speakers of the parts before it.
    - **Failures.** A part is sent again up to twice, after a wait, for a 429 that isn't the daily limit, a 500, 502, 503 or
      504, a 408 or a network failure (only once the resource has answered, so a wrong endpoint is reported at once;
      since 2026-12-29, audit FND-4, that it has answered is remembered until DeScribe is reloaded). If a 408, a 5xx or
      `AudioLengthLimitExceeded` remains, MAI probably can't identify
      speakers over that length: the new audio per part is halved, down to 10 min, for the rest of the run. Any other error,
      or a failure at 10 min, ends the run. **Try again** starts from the beginning.
    - **Cost.** Lead-ins are billed and count towards the daily 100 hours: 3 to 10 min for each part after the first (10 only with 35 speakers).
    - The lengths (1 h, 50 min, 10 min, 3 min, 11 s) are constants in `limits.ts`. They are the planner's estimates; FY3
      sets them. Longer parts mean fewer cuts, so they rise if MAI allows it.
    - Not chosen: the overlap alone (loses quiet speakers), matching voices on the computer with the speech pack's
      speaker model (needs its download, and finds 8 speakers at most), and Azure's batch transcription (needs the audio
      in Azure storage; its support for MAI wasn't checked).

## Tasks

1. **Before any code** (on branch `phase-42-foundry`)
   - Read the *Fast transcription*, *MAI-Transcribe* and *Speech service quotas and limits* pages again, in full. Write
     their facts into a new `docs/reference/foundry.md`: the request and reply, the limits (the diarization length for
     MAI, in a note on the MAI page that a summarising fetch drops; the phrase list's limits per phrase and in total;
     `maxSpeakers`), where "diarization only on mono audio" comes from, the daily quota's reset time, Microsoft's *Fast
     transcription data privacy* page (where the audio is processed and kept), MAI-Transcribe-2.5's 65 language codes,
     and whatever this file's table got wrong. Then the *Claude in Foundry* tables above, the live checks and a
     verification log, as `llm-providers.md` has.
   - Check `@anthropic-ai/foundry-sdk` 0.6.x on npm and in its repository (decision 11): the `AnthropicFoundry`
     options (`apiKey`, `resource`, `baseURL`, `azureADTokenProvider`, `dangerouslyAllowBrowser`, `fetch`,
     `maxRetries`), that it works with `@anthropic-ai/sdk` 0.133 and `npm ls @anthropic-ai/sdk` shows one copy, every
     header it sends from a browser (for FY1), its licence, and its size in the desktop bundle. If it can't run in a
     browser, or 0.6.x can't be used, stop and ask the maintainer.
   - Check Anthropic's *Claude in Microsoft Foundry pricing* (Claude Consumption Units, US Data Zone) against
     `MODEL_PRICES` (decision 9's prices).
   - `docs/DECISIONS.md`: add D66 (below). `docs/ROADMAP.md`: Phase 42 to ◐.

   The first draft, for the record. What was decided is in `DECISIONS.md`.

   ```md
   ### D66 — Microsoft Foundry in the desktop app: MAI-Transcribe-2.5 and Claude, with the user's resource (2026-12-14; Phase 42)
   - **Decision** (maintainer, 2026-12-14): the desktop app can transcribe with Microsoft's MAI-Transcribe-2.5 (Azure
     Speech's fast transcription) and run translation, summaries and the chat on Claude deployed in Foundry, both in one
     Foundry resource whose endpoint and key the user enters. The app converts every recording to mono audio on the
     computer first. A Claude deployment for each of Sonnet 5.5 and Opus 5.5. Foundry is one more choice; the HTML file has none.
   - **Why:** organisations that keep AI work in their Azure tenant can use DeScribe under their Microsoft agreement
     (for Claude, Anthropic's data terms as well), with their own keys, as with the other providers.
     MAI-Transcribe-2.5 gives speakers and word timings, as ElevenLabs does, for recordings up to its diarization
     limit (under 5 hours; reference/foundry.md); Claude in Foundry is the API DeScribe already speaks.
   - **Consequences:**
     - The desktop CSP gains `https://*.cognitiveservices.azure.com` and `https://*.services.ai.azure.com`, the first
       hosts that aren't fixed. Only a resource name typed by the user reaches them; `verify-single-file.mjs` keeps the
       web build free of both.
     - `@anthropic-ai/foundry-sdk` 0.6.x is a runtime dependency of the desktop build. Its 1.x needs
       `@anthropic-ai/sdk` 1.x; moving both is a phase of its own.
     - Claude in Foundry runs on a service Anthropic operates on Azure, as a Global or US Data Zone deployment, not
       in the resource's region. PRIVACY.md says so.
     - A converted copy of the recording sits in the app's folder while a Foundry run lasts.
     - Claude in Foundry has no server-side fallback: a refusal ends as `refused`.
     - Signing in with the Azure CLI (Entra ID) is left for later. `FoundryAuth` is where it goes, and Rust would run
       `az`; that is why Foundry is in the desktop app only.
     - Live checks FY1–FY8 (reference/foundry.md). Colleagues get Foundry once FY1–FY4 pass.
   ```

2. **The connection** (`src/providers/foundry/`, `src/storage/secrets.ts`, `src/stores/settings.ts`)
   - `resource.ts`: `parseFoundryResource`, `speechUrl`, `claudeBaseUrl` (Contracts). `auth.ts`: `FoundryAuth`,
     `speechSignIn`. `types.ts`: `FoundryConnection`, `FoundryDeployment`, `FoundrySetup`, `FOUNDRY_CLAUDE_MODELS`.
     `errors.ts`: the status mapping of decision 13 that both halves share.
   - `secrets.ts`: `KeyProvider` gains `'foundry'`, and `KEY_PROVIDERS` lists it.
   - `settings.ts`: prefs gain `foundry: { resource, deployments }` (optional, `.catch(undefined)`), and computed
     `foundry: FoundrySetup | null`, which is non-null when decision 4's fields are set: the shape
     `LlmProviderOptions.foundry` takes. The web build ignores a saved value. `transcriptionEngine` and
     `translationProvider` accept `'foundry'`, which the web build reads as its default, as it does `'local'` today.
     **Clear saved data** resets the Foundry prefs with the others (`resetPrefs`) and keeps the key, as it keeps every
     key; **Forget all keys** forgets it, through `KEY_PROVIDERS`.
   - `domain/transcript.ts`: `TranscriptionProviderId` and `CloudLlmProviderId` gain `'foundry'`;
     `TRANSCRIPTION_PROVIDER_NAMES.foundry` is "Microsoft Foundry", and `transcriptionEngineName()` gains its branch
     (decision 8). `ui/providerNames.ts`: `foundry: { label: 'Claude in Foundry', company: 'Microsoft', keyLabel:
     'Microsoft Foundry API key' }`. `PROVIDER_LIST` leaves it out of the web build.
   - `verifyLlmKey` (`providers/index.ts`) sends every id but `claude` to Gemini's check, and the type change doesn't
     flag it: narrow its `id` to `'claude' | 'gemini'`. Foundry's check is `verifyFoundry` (task 3).
3. **Claude in Foundry** (load the `claude-api` skill first)
   - `src/providers/llm/foundry/client.ts`: `foundryClient(connection, opts)` returns `new AnthropicFoundry({ resource,
     apiKey, dangerouslyAllowBrowser: true, maxRetries, fetch })`. It is the only importer of the SDK; add the ESLint
     rule.
   - `claude.ts`: `ClaudeProviderOptions` gains `client?`, `deployment?` and `serverFallback?` (Contracts). The
     request's `model` is `deployment ?? model`, `betas` and `fallbacks` go only with `serverFallback`, and the
     provider's `id` is `'foundry'` when it has a Foundry client. `apiKey` stays the key, for `withoutSecret` (decision
     9). `toProviderError` gets Foundry's messages (decision 13) for that provider, and names Microsoft Foundry, not
     Claude, in what it shows.
   - `claudeAgent.ts`: the same three options; the conversation's model is the chat's `foundry:<model>` (decision 9).
   - `verifyFoundryClaude(connection, deployment, signal)`: `client.messages.countTokens({ model: deployment.name,
     messages: [{ role: 'user', content: 'Hi' }] })`, with the key check's outcomes (`KeyCheckResult`).
   - `providers/index.ts`: the factories' fourth argument becomes `LlmProviderOptions` (`local` and `foundry`, Contracts).
     `'foundry'` is behind `__DESKTOP__` and throws in the web build, as `'local'` does. `verifyFoundry(...)` runs both
     checks.
   - `models.ts`: `PROJECT_MODELS` gains, in the desktop build, `foundry:claude-sonnet-5-5` ("Sonnet 5.5 in Foundry") and
     `foundry:claude-opus-5-5` ("Opus 5.5 in Foundry") after the Gemini models and before Gemma. `projectProviderOf` gives
     `'foundry'` for both, prices read the model after the prefix, and `recordedModel` gives it to what work records.
4. **The stores that call a language model** (`translation.ts`, `pipeline.ts`, `chat.ts`; `summaryEdit.ts` calls none)
   - Pass `{ foundry: settings.foundry }` when the provider is `'foundry'`, and record decision 9's provider and model.
   - `chat.ts` freezes `foundry:<model>` when a chat starts (decision 9). A chat goes on when the other model is chosen, or its
     deployment gets a new name.
   - A model without a deployment, for a question, a summary or a translation: "This model has no deployment. Add it under
     Microsoft Foundry in Settings.", with **Open Settings**.
   - Where a missing key opens `KeyDialog`, a Foundry that isn't set up fails at once with **Open Settings**, as Gemma does
     before its download (maintainer, 2026-12-15): it needs more than a key.
   - **Resume** of a translation goes on with the model it started on, as for the other providers.
   - A rate limit stops the pipeline's queue, as Gemini's does (maintainer, 2026-12-15).
   - The chat's cost uses its Claude model's prices.
5. **UI for Claude in Foundry** (desktop only)
   - `FoundrySection.vue` in Settings (decision 3). Its Verify shows a line for speech, then one for each ticked model:
     Claude's check runs in this task, and the speech check joins in task 9.
   - The Translate dialog gains the provider **Claude in Foundry**, disabled with the link to Settings until Foundry is set
     up. Its model select and `ProjectModelSelect` list **Sonnet 5.5 in Foundry** and **Opus 5.5 in Foundry**, each disabled
     until it has a deployment (decision 4).
   - The data-flow text names Microsoft wherever the provider is Foundry; About says who runs Claude there (task 10).
6. **Rust: the recording, converted** (`src-tauri/src/foundry/`, the speech worker)
   - Spike first: can Rust delete the converted file while the page still holds the `File` it was handed (decision 6)?
     And does a `Blob` made of slices of that `File` upload correctly, without the page's memory growing by the file's
     size (decision 15)? Write the answers and the conversion speed for an hour of audio in the Handoff.
   - The speech worker gets a `convert` request: decode with `decode.rs`, write the WAV, report progress (seconds of audio
     done, and the total if the file states it), stop on cancel. It sends no audio over its pipe: it writes the file
     itself, and the page then reads it.
   - Commands, each in `build.rs` (`AppManifest::commands`) and `capabilities/default.json`:
     - `foundry_prepare(token, runId, onProgress)` starts the conversion of the recording that `token` names (D53), with
       progress events, and resolves when the converted file is ready to read. It returns a job id, the
       file's bytes, its sample rate and where its samples start.
     - `foundry_read(job, start, length)` gives those bytes of the file, at most 16 MiB at once.
     - `foundry_cancel(runId)` stops it. The page makes `runId`, as for `stt_cancel`: the job id comes only at the end.
     - `foundry_release(job)` deletes the file; a missing file is fine.
     - No command takes a path, a URL or a host. The file's name is the job id, which Rust makes.
   - At start, delete everything in `foundry-uploads/`. Ogg Opus: the command fails with
     `ogg-opus`, and the provider decides to upload the original (decision 6).
   - `cargo test` (*Required tests*).
7. **The transcription provider** (`src/providers/transcription/foundry/`)
   - `bridge.ts` (the four commands; `foundry_read` in pieces of at most 16 MiB; with zod schemas made on first use, as `local/bridge.ts`), `languages.ts`
     (DeScribe's language codes ↔ MAI's codes, from task 1), `limits.ts` (`FOUNDRY_SPEECH_MODEL`,
     `FOUNDRY_SPEECH_API_VERSION`, the limits: `maxFileBytes` unlimited for the original, since it is converted;
     `maxDurationSec` 10 h; decision 15's lengths; `maxSpeakers` and the glossary's limits from task 1),
     `parts.ts` (decision 15: the plan of parts, the clips, each part's `Blob`, and part time ↔ recording time),
     `stitch.ts` (decision 15: the cut, the speakers, the joined words; pure, no I/O),
     `request.ts` (the `definition` and the form), `transport.ts` (XHR with upload progress and abort, as ElevenLabs'),
     `mapper.ts`, `errors.ts`, `provider.ts`.
   - The run: `foundry_prepare` → `converting` progress → for each part: read and build it, upload,
     `processing`, read the reply, stitch → tokens. A recording of one part takes the same path. `foundry_release` runs in
     a `finally`.
   - `mapper.ts`: one function reads a reply into words (with the phrase's speaker and locale), and another turns the
     stitched words into tokens. Phrases are sorted by `offsetMilliseconds`; each word becomes a `word` token (seconds, `speaker_<n>` from
     the phrase's `speaker`, or `null` without one), with `spacing` tokens between words, joined the way
     `local/mapper.ts` joins them, so T19's scripts without spaces work. If FY2 shows `words[].text` without
     punctuation, the mapper takes the punctuation from the phrase's `text`. Write both shapes as fixtures now.
   - If the glossary's limit is a total of words, `keyterms` in `TranscriptionProvider.limits` gains
     `maxTotalWords?`, and `domain/glossary.ts`'s `validateList` checks it.
   - `TranscriptionInput` gains `foundry?` (decision 12); `TranscriptionProgress` gains `converting`. The provider's
     `needsKey` is false: in the code, `needsKey` means the ElevenLabs key (task 8), and Foundry's key comes in
     `foundry`.
   - `providers/index.ts`: `getTranscriptionProvider('foundry')` behind `__DESKTOP__`.
   - `scripts/make-foundry-fixtures.mjs` writes `fixtures/foundry/`: a two-speaker German reply, an English one whose
     words carry no punctuation, one without `speaker`, one with no phrases, and the error bodies of decision 13.
8. **The job and Setup**
   - `job.ts`: Foundry passes `settings.foundry` as `TranscriptionInput.foundry`, shows the three phases, and records
     decision 8. Cancel stops the conversion or the upload. The unload and close guards already cover a running job.
   - `needsKey` means "needs the ElevenLabs key" in four places: `settings.ts`'s `missingRequirements` ("Add your
     ElevenLabs API key in Settings."), `SetupView.vue`'s `keyMissing`, and `job.ts`'s run and **Try again**, which
     read `elevenLabsKey`. With Foundry's `needsKey` false they ask for no ElevenLabs key. Next waits for Foundry to be
     set up instead (decision 4), and **Try again** reads the connection as it is now, as it reads the ElevenLabs key.
   - Setup's engine choice (desktop): **ElevenLabs**, **Microsoft Foundry**, **This computer**. Foundry is disabled
     with the link to Settings until it is set up. Its options follow `supports` (no Zero retention).
   - `JobStatus`: the `converting` line (decision 7).
9. **The rest of Verify and the hosts**
   - `verifyFoundrySpeech(connection, signal)`: one second of silence as a 16 kHz mono WAV, made in the page, sent
     with decision 5's definition. It passes on any 200 reply, empty or not.
   - `src-tauri/tauri.conf.json`'s `connect-src` (decision 10). `scripts/verify-single-file.mjs`: `DESKTOP_ONLY_HOSTS`,
     the desktop list check, and the web build check (no `cognitiveservices.azure.com`, no `services.ai.azure.com`, no
     `AnthropicFoundry`).
10. **Docs**
    - `AGENTS.md`: the stack row (Foundry in the desktop app), the allowed dependencies (`@anthropic-ai/foundry-sdk`,
      desktop only), rule 2's page hosts in the desktop app, and rule 4 if the Foundry folders need a line.
    - `docs/ROADMAP.md`: the folder layout (`providers/foundry/`, `providers/transcription/foundry/`,
      `providers/llm/foundry/`, `src-tauri/src/foundry/`), the constraints row on the desktop CSP, the scope list.
    - `docs/reference/foundry.md` (task 1); `llm-providers.md`: a short *Claude in Foundry* section that points
      there; `desktop.md`: the commands and the checklist rows MF1–MF8 (below).
    - `docs/PRIVACY.md` and Settings' About, for Foundry (desktop app only):
      - Microsoft's Azure Speech receives the recordings (a converted copy) and the glossary, in the colleague's own
        resource, under their agreement with Microsoft (where it processes and keeps them: task 1);
      - Claude in Foundry receives transcript text, briefs, summaries, questions and chats. Only models hosted on Azure
        are offered: a service Anthropic operates on Azure's infrastructure, as a Global or US Data Zone deployment,
        not in the resource's region. Anthropic is Microsoft's processor there, its data terms apply, and it keeps
        operational data (classifier scores, identifiers, usage) outside Azure;
      - the temporary copy (decision 6).
    - `docs/USER_GUIDE.md` (setting up Foundry: where the endpoint and key are, that the Claude deployment must be in
      the same resource, in a region with MAI-Transcribe-2.5, the daily audio hours), `docs/TESTING.md`, `CHANGELOG.md`,
      `README.md`, `docs/phases/future.md` (F2: Foundry is the third provider).
    - `npm run notices` and the two notices files.

## Contracts introduced

```ts
// src/providers/foundry/resource.ts
/** The resource's name from an endpoint of the resource or the bare name; null for anything else (decision 2). */
export function parseFoundryResource(input: string): string | null;
/** `https://<resource>.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15` */
export function speechUrl(resource: string): string;
/** `https://<resource>.services.ai.azure.com/anthropic`: for tests and Technical details; the SDK builds its own. */
export function claudeBaseUrl(resource: string): string;

// src/providers/foundry/auth.ts
/** How DeScribe signs in to Foundry: a key now; an Entra token from the Azure CLI later (decision 12). */
export type FoundryAuth = { kind: 'key'; key: string };
/** What one speech request needs: its headers, and what to remove from its errors. A promise, since a token is fetched. */
export interface SpeechSignIn {
  headers: Record<string, string>;
  secret: string;
}
export function speechSignIn(auth: FoundryAuth): Promise<SpeechSignIn>;
/** What Claude's client needs: the SDK's options, and what to remove from an error now (a token changes). */
export interface ClaudeSignIn {
  credentials: { apiKey: string };
  empty: boolean;
  secret(): string;
}
export function claudeSignIn(auth: FoundryAuth): ClaudeSignIn;

// src/providers/foundry/types.ts
export const FOUNDRY_CLAUDE_MODELS = ['claude-sonnet-5-5', 'claude-opus-5-5'] as const;
export type FoundryClaudeModel = (typeof FOUNDRY_CLAUDE_MODELS)[number];
export interface FoundryConnection {
  resource: string;
  auth: FoundryAuth;
}
export interface FoundryDeployment {
  name: string; // sent as `model`
  model: FoundryClaudeModel; // effort, prices, labels, and what work records
}
/** The deployment's name for each deployed model. */
export type FoundryDeployments = Readonly<Partial<Record<FoundryClaudeModel, string>>>;
/** A Foundry set up in Settings (decision 4): `settings.foundry`, and what the LLM factories take. */
export interface FoundrySetup extends FoundryConnection {
  deployments: FoundryDeployments;
}

// src/providers/llm/claudeService.ts (as built in task 3; Handoff)
/** The one call DeScribe makes: `AnthropicFoundry` can't be assigned to `Anthropic`. */
export interface ClaudeClient {
  readonly beta: { readonly messages: Pick<Anthropic['beta']['messages'], 'stream'> };
}
/** Where Claude runs. `anthropicService` (claude.ts) and `foundryService` (foundry/service.ts) make one. */
export interface ClaudeService {
  readonly id: 'claude' | 'foundry';
  readonly client: ClaudeClient;
  readonly requestModel: string; // sent as `model`: the model's id, or the deployment's name
  readonly serverFallback: boolean; // Foundry has none (decision 9)
  toError(err: unknown): ProviderError; // in the service's words, without the key
}
// claude.ts and claudeAgent.ts: `model` is what work records, or the chat's `foundry:<model>`
export function claudeProviderOn(service: ClaudeService, model: string): LlmProvider;
export function claudeAgentOn(service: ClaudeService, model: string): AgentProvider;

// src/providers/index.ts
export interface LlmProviderOptions {
  local?: LocalLlmOptions;
  foundry?: FoundrySetup;
}
export function getLlmProvider(id: LlmProviderId, apiKey: string, model: string, options?: LlmProviderOptions): LlmProvider;
export function getAgentProvider(id: LlmProviderId, apiKey: string, model: string, options?: LlmProviderOptions): AgentProvider;
export interface FoundryCheckResults {
  speech: KeyCheckResult;
  claude: readonly { model: FoundryClaudeModel; result: KeyCheckResult }[]; // one for each deployment
}
export function verifyFoundry(setup: FoundrySetup, signal: AbortSignal): Promise<FoundryCheckResults>;

// src/providers/transcription/types.ts (additions)
export interface TranscriptionInput {
  /** Microsoft Foundry: the resource and how to sign in to it (decisions 2, 12). Its key isn't in `apiKey`. */
  foundry?: FoundryConnection;
}
export type TranscriptionProgress =
  /** Microsoft Foundry: converting the recording on this computer, in seconds of audio. */
  | { phase: 'converting'; doneSec: number; totalSec: number | null };
/** Which part of a long recording, from 1. `of` can grow during a run. */
export interface PartProgress {
  index: number;
  of: number;
}
// `uploading` and `processing` gain `part?: PartProgress`, only for a recording in parts.
// `TranscriptionProvider.limits.keyterms` is `KeytermLimits` (domain/glossary.ts), which gains `maxTotalWords?`.

// src/providers/transcription/xhr.ts: one request, for ElevenLabs' transport and Foundry's
export function sendXhr(
  method: 'GET' | 'POST',
  url: string,
  body: FormData | null,
  headers: Record<string, string>,
  opts: XhrOptions,
): Promise<XhrReply>; // rejects only with an XhrFailure

// src/providers/transcription/foundry/limits.ts
export const FOUNDRY_SPEECH_MODEL = 'MAI-Transcribe-2.5'; // FOUNDRY_SPEECH_API_VERSION is in foundry/resource.ts
export const MAX_PART_BYTES = 249_000_000;
/** Decision 15. FY3 sets these. */
export const PARTS = { wholeSec: 3600, newSec: 3000, minNewSec: 600, overlapSec: 180, clipSec: 11, gapSec: 1 } as const;

// src/providers/transcription/foundry/parts.ts
/** The converted WAV: 16-bit mono samples from `dataStart` on. */
export interface ConvertedAudio {
  bytes: number;
  /** A range of the file, in any length: the bridge asks `foundry_read` for it in pieces. */
  read(start: number, length: number): Promise<Blob>;
  sampleRate: number;
  dataStart: number;
}
/** A stretch of the recording inside a part, in seconds; silence when `recordingStart` is null. */
export interface Span {
  partStart: number;
  recordingStart: number | null;
  length: number;
}
/** Clips, then the overlap and the new audio as the last span. */
export interface Part {
  spans: Span[];
  newFrom: number; // where the new audio starts in the recording; 0 for the first part
  newTo: number; // and where it ends: the next part's `newFrom`
}
export function planPart(
  audio: Omit<ConvertedAudio, 'read'>, // its sample rate and size also limit a part
  from: number,
  maxNewSec: number,
  known: readonly StitchedWord[],
): Part;
export function partBlob(audio: ConvertedAudio, part: Part): Promise<Blob>;

// src/providers/transcription/foundry/bridge.ts
/** `release` deletes the copy and never rejects. The job id stays inside the bridge. */
export interface PreparedAudio extends ConvertedAudio {
  release(): Promise<void>;
}
export interface FoundryAudioBridge {
  /** Rejects with a FoundryAudioError (a kind and a detail), and then leaves no copy. */
  prepare(
    file: File,
    opts: { signal: AbortSignal; onProgress: (p: { doneSec: number; totalSec: number | null }) => void },
  ): Promise<PreparedAudio>;
}

// src/providers/transcription/foundry/provider.ts
export function createFoundryProvider(
  bridge: FoundryAudioBridge,
  deps?: { post?: SpeechPost; pause?: Wait; now?: () => Date },
): TranscriptionProvider;

// src/providers/transcription/foundry/verify.ts
/** One second of silence, sent once. Rejects only when `signal` aborts. */
export function verifyFoundrySpeech(
  connection: FoundryConnection,
  signal: AbortSignal,
  deps?: { post?: SpeechPost; now?: () => Date },
): Promise<KeyCheckResult>;

// src/providers/transcription/foundry/stitch.ts
/** Adds a part's words to those before it: cut in the overlap, speakers matched on the lead-in. */
export function stitch(
  soFar: readonly StitchedWord[],
  part: Part,
  words: readonly ReplyWord[],
): StitchedWord[];
```

Rust commands (all in `build.rs` and the capability), as the page calls them:

- `foundry_prepare({ token, runId, onProgress })` → `{ job, bytes, sampleRate, dataStart }`. Progress on the channel:
  `{ phase: 'converting', doneSec, totalSec }`, `totalSec` null if the file doesn't state it.
- `foundry_read({ job, start, length })` → an `ArrayBuffer` of exactly those bytes. Fails for more than 16 MiB (16 × 1024 ×
  1024), a range past the end, or a job that was released.
- `foundry_cancel({ runId })`, `foundry_release({ job })`.
- They fail as the `stt_*` commands do, with two new kinds: `ogg-opus` and `disk` (no room for the copy).

## Acceptance criteria

Ticked against faked replies and specs (2026-12-15), before any request had reached a real resource. The 3-hour recording waits for
real speech (FY3), and the Definition of Done for the commit.

- [x] In the desktop app, Settings' Microsoft Foundry band takes any of decision 2's endpoint forms and keeps the
      name. Verify reports speech and each Claude deployment separately, against mocked replies.
- [x] With Foundry set up, Setup's **Microsoft Foundry** transcribes a recording in a format MAI doesn't take (an
      `.m4a`): it is converted, uploaded with progress and transcribed. The request has decision 5's definition, the
      transcript has speakers, turns and word timings, and it records decision 8. The converted file is gone afterwards,
      also after a cancel and after a failure.
- [ ] A 3-hour recording goes in parts, each within MAI's limit, and comes back as one transcript: times that match the
      recording, no word lost or doubled at a cut, and one label per person, also for someone who is silent around a cut.
      If MAI refuses a part's length, the run goes on with shorter parts.
- [x] The Translate dialog, a summary and a chat question with **Claude in Foundry** go to
      `https://<resource>.services.ai.azure.com/anthropic/v1/messages` with the deployment name as `model`, with no
      `betas` and no `fallbacks`, and record provider `foundry` with the chosen Claude model.
- [x] Until Foundry is set up, every Foundry choice is disabled, and Setup and the Translate dialog link to Settings. A Claude
      model without a deployment is greyed out in every model menu.
      *Changed by D93: on Setup a tooltip names Settings, and the link is gone.*
- [x] Decision 13's errors show their messages, and no message or Technical details contain the key.
- [x] The HTML file offers Foundry nowhere. It opens a transcript, a translation and a summary that the desktop app
      made with Foundry, and names them. `verify:single-file` passes, and fails if the web build contains a Foundry
      host or the Foundry SDK.
- [x] The desktop CSP is the web list plus exactly the two Azure wildcards.
- [x] D66, AGENTS.md, ROADMAP, reference/foundry.md, llm-providers.md, desktop.md, PRIVACY, About, USER_GUIDE,
      TESTING, CHANGELOG, README and the notices are updated.
- [ ] The Definition of Done, `cargo test` included.

## Required tests

- **Unit**
  - `foundry/resource.spec.ts`: each endpoint form, the bare name, upper case, a trailing path, and refusals (other
    hosts, `http:`, an IP, a name that is too long or has a leading hyphen, an empty string).
  - `foundry/auth.spec.ts`, `foundry/errors.spec.ts`: each status of decision 13, `apim-request-id` in the detail, and
    no key anywhere.
  - `transcription/foundry/request.spec.ts`: the definition for Auto-detect and for a language, with and without
    speakers and terms; the URL, the header, the two parts.
  - `mapper.spec.ts`: every fixture; spacing; scripts without spaces; punctuation from the phrase text; the language
    that covers most audio; no `speaker`.
  - `transport.spec.ts`: upload progress, abort, a network error.
  - `provider.spec.ts` with a fake bridge: the three phases in order; release after done, failure and cancel (during
    conversion and during upload); Ogg Opus uploaded as it is; a long recording in parts, in order, each with the
    definition and the glossary; a part sent again after a 503; halving after repeated 503s, and giving up at 10 min; no
    halving after a 401 or the daily limit; a cancel between parts.
  - `parts.spec.ts`: 1 h is one part, a second more is two; equal parts; the last part ends at the recording's end; clips
    only for speakers who are quiet in the overlap; no part over 1 h or 250 MB, with 35 speakers and at 48 kHz; a part's
    bytes are a valid WAV with the right samples; time conversion both ways.
  - `stitch.spec.ts`: labels swapped between parts; a speaker heard only in a clip; a new speaker in a later part; two
    labels that claim one speaker; a reply without `speaker`; every word kept
    exactly once at a cut, with times that differ slightly between the two replies; an overlap with no pause or no words;
    clip words never in the result. Also a generated 3-hour conversation, cut, relabelled at random and stitched back to
    the original.
  - `verify.spec.ts`: the request and its second of silence; any 200 passes; each failure's message after one request; no key; a
    cancel.
  - `languages.spec.ts`: every MAI language code maps to a code `normalizeLanguage` keeps, and back.
  - `claude.spec.ts`, `claudeAgent.spec.ts`: the Foundry route's URL, header, `model`, no `betas` or `fallbacks`; a
    refusal is `refused`; an error whose body names the key comes back without it; an aborted request is `aborted`
    (the SDK's error classes match); the first-party route unchanged; `verifyFoundryClaude`'s outcomes.
  - `providers/index.spec.ts`: Foundry in the desktop build, and a throw in the web build.
  - `models.spec.ts`: `PROJECT_MODELS` has both Foundry models in the desktop build only; `projectProviderOf`, labels, prices.
  - `settings.spec.ts`, `secrets.spec.ts`, `savedData.spec.ts`: the prefs and key saved and read; **Clear saved
    data** resets the prefs and keeps the key, **Forget all keys** forgets it; a saved `foundry` engine or provider in
    the web build falls back.
  - `job.spec.ts`, `translation.spec.ts`, `pipeline.spec.ts`, `chat.spec.ts`: Foundry passes its connection and
    records decisions 8 and 9; Setup asks for no ElevenLabs key, and **Try again** uses the connection as it is now;
    a chat goes on when the other Foundry model is chosen, and asks for Settings when its own has no deployment; the
    chat's cost.
- **Components:** `FoundrySection.spec.ts`; Setup's engine choice (enabled, disabled with the link, the options);
  `TranslateDialog.spec.ts`, `ProjectModelSelect.spec.ts`, `JobStatus.spec.ts` (`converting`).
- **E2E** (the HTML file): `foundry-web.e2e.ts`, as `gemma-web.e2e.ts`: no Foundry in Settings, Setup, the Translate
  dialog or the project model; a saved transcript with `request.provider: 'foundry'` opens and shows "Microsoft
  Foundry"; a session summary with `provider: 'foundry'` reads "Made with Sonnet 5.5".
- **Rust (`cargo test`):** the test recording converted to mono 16 kHz WAV of the right length, with the rate and data start it reports; cancel stops
  it and leaves no file; release deletes it; the start-up sweep; a token that names no recording is refused; Ogg Opus
  reported as unreadable; the command list matches the capability.
- **`verify-single-file.mjs`:** a check that a planted Foundry host in the web build fails it.

## Live checks

Run with the maintainer's Foundry resource and key, given at the time (AGENTS.md *External APIs*). Until then, each is
*pending* in `reference/foundry.md`.

| Id | Check | Until it's run |
|---|---|---|
| FY1 | CORS: a preflight from `Origin: http://tauri.localhost` to the speech URL and to `/anthropic/v1/messages`, asking for every header the app's real requests send (copied from the debug build's Network panel: for speech `ocp-apim-subscription-key`; for Claude `x-api-key`, `anthropic-version`, `anthropic-dangerous-direct-browser-access`, `content-type` and the SDK's `x-stainless-*`), is allowed; then both real requests from the app | *Pending*, and colleagues don't get Foundry. If refused: decision 14. |
| FY2 | A Foundry resource's key works for fast transcription on `<name>.cognitiveservices.azure.com` with MAI-Transcribe-2.5 and decision 5's definition; MAI accepts `diarization.maxSpeakers` and `profanityFilterMode: "None"` and honours them; the reply's shape (`speaker`, punctuation in `words`, the form of `locale`) | *Pending*. Built on the documented shape, with fixtures for both punctuation shapes. If MAI ignores `maxSpeakers` or rejects the filter mode: decision 5. |
| FY3 | Long recordings (decision 15). (a) How long a part can be with speakers: 30 min, 1 h, then just under 2 h in one request; accepted, speakers found, how long it takes. (b) A 3-hour stereo `.m4a` with at least four people, one of them quiet, in parts: one label per person, and nothing lost or doubled at the cuts, compared with the same recording from ElevenLabs. (c) The same without the clips, to see whether they help | *Pending*. Decision 15's lengths are estimates. If clips confuse MAI, they go and the overlap grows. |
| FY4 | Claude in Foundry from the app through `AnthropicFoundry`: structured output (a translation batch and a summary), effort, adaptive thinking, automatic caching (`cache_read_input_tokens` above 0 on the second chat request), streaming, tool use; `countTokens` for Verify; whether a reply's `model` names the model or the deployment (if the model, Verify can check the user's choice) | *Pending*. Assumed to work, per the skill's platform table. |
| FY5 | One resource, in a region with MAI-Transcribe-2.5, serves a Claude deployment hosted on Azure (try Sweden Central, then East US) | *Pending*. If none does, decision 5 (one resource only) can't be kept: ask the maintainer. |
| FY6 | Verify's speech check: one second of silence costs about nothing and passes. Also what a resource in a region without MAI answers, since no page says | *Pending*. If MAI refuses silence, Verify needs a recording with a word in it. |
| FY7 | A wrong key, a wrong endpoint, a wrong deployment name and a resource limited to some networks give decision 13's messages | *Pending*. |
| FY8 | A glossary of many terms (towards the limit from task 1) is accepted, and its terms are spelled right in the transcript | *Pending*. |

**Manual checks** (`reference/desktop.md`, rows MF1–MF8): set up Foundry and Verify; transcribe a 3-hour `.m4a` (in
parts) and a stereo `.wav`; cancel while converting and while uploading (no file left in `foundry-uploads/`); close the window while
uploading (the close guard asks); translate, summarise and ask a question with Claude in Foundry; Narrator reads the
converting line; the Windows App Certification Kit still passes.

## Out of scope

- Signing in with the Azure CLI or Microsoft Entra ID (decision 12 leaves room for it).
- The HTML file.
- GPT and the other Foundry models, the Azure OpenAI v1 API, and `gpt-4o-transcribe-diarize`.
- More than one deployment of the same Claude model, Haiku, Claude models hosted on Anthropic, `-fast` deployments, and the client-side
  refusal fallback.
- Separate resources for speech and Claude (decision 5); sovereign clouds (`*.azure.us`, `*.azure.cn`); custom
  domains.
- Azure's other speech models (its default Transcribe model, LLM Speech), the `clean` style, speech translation, and
  batch transcription.
- Keeping the finished parts of a failed run for **Try again**, and cutting Ogg Opus into parts (decision 15).
- Hiding the other providers once Foundry is set up.
- Making Foundry requests from Rust (decision 14's fallback, a phase of its own if FY1 fails).

## Risks and unknowns

- **CORS (FY1)** is the largest: none of Microsoft's pages mention it. Without it the page can't call Foundry, and the
  requests move to Rust in a follow-up phase. Everything else in this phase (the settings, the conversion, the mapper,
  the Claude client) stays.
- **No shared region (FY5).** MAI-Transcribe-2.5 is in nine regions. If none of them hosts Claude, decision 5 can't
  be kept.
- **Speakers across parts (FY3).** Microsoft documents nothing about joining replies. The matching rests on MAI telling
  voices apart in a lead-in as it does elsewhere. If it doesn't, a long recording shows one person as two speakers.
- **Long synchronous requests (FY3).** Each part is one HTTP request with no job to poll. If a gateway cuts long
  requests off, the parts get shorter (decision 15).
- **The daily quota:** 100 audio hours a day per resource for MAI-Transcribe-2.5, shared by everyone on the resource.
- **MAI's parameters (FY2):** MAI's table lists neither `maxSpeakers` nor `profanityFilterMode`. It refuses the first
  (2026-12-16), so Foundry has no number of speakers. It accepts the second; whether it honours it is open.
- **The converted copy:** if another program has it open when the run ends, Windows may refuse the delete, and the copy
  stays until the next start (decision 6).
- **The SDK:** `@anthropic-ai/foundry-sdk` in WebView2, in Vite's desktop bundle, and with the installed
  `@anthropic-ai/sdk` (task 1). It stays on 0.6.x until DeScribe moves to `@anthropic-ai/sdk` 1.x (decision 11).
- **Model churn:** Microsoft retires MAI-Transcribe versions on a schedule; the model name is one constant, and a
  transcript records the version that made it.
- **Disk and upload:** the converted copy is 115 MB an hour, so 1.2 GB for 10 hours, and all of it is uploaded.

## Sources (read 2026-12-14)

- Microsoft Learn: [Fast transcription](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/fast-transcription-create),
  [MAI-Transcribe](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/mai-transcribe),
  [LLM speech](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/llm-speech),
  [Speech service quotas and limits](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/speech-services-quotas-and-limits),
  [Speech service regions](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/regions?tabs=stt),
  [Foundry Models endpoints](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/endpoints),
  [Azure OpenAI API version lifecycle](https://learn.microsoft.com/en-us/azure/foundry/openai/api-version-lifecycle),
  [Use Claude models in Foundry](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-claude),
  [Structured outputs](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/structured-outputs),
  [Model retirement schedule](https://learn.microsoft.com/en-us/azure/foundry/openai/concepts/model-retirement-schedule).
- Foundry catalog: [MAI-Transcribe-2.5](https://ai.azure.com/catalog/models/MAI-Transcribe-2.5),
  [gpt-4o-transcribe-diarize](https://ai.azure.com/catalog/models/gpt-4o-transcribe-diarize).
- Anthropic: [Claude in Microsoft Foundry](https://platform.claude.com/docs/en/build-with-claude/claude-in-microsoft-foundry);
  the `claude-api` skill (*Provider Clients*, `shared/platform-availability.md`, the refusal fallback section of
  `shared/model-migration.md`, the SDK release table in `shared/api-version-migration.md`).
- `@anthropic-ai/foundry-sdk`: its versions and dependencies on npm (`npm view @anthropic-ai/foundry-sdk`), and
  [its client](https://github.com/anthropics/anthropic-sdk-typescript/blob/main/packages/foundry-sdk/src/client.ts)
  on GitHub (audit, 2026-12-14).

## Handoff

*(What changed from the decisions above, the task 1 reading, task 6's spike, any live check run with a key, and the
Definition of Done run.)*

**2026-12-14, planning:** the maintainer answered ten questions (above). In them, the planner had recommended a second
endpoint and key for Claude as an option behind *Use a different resource*. The maintainer chose one resource only, so
FY5 matters: if no region has both models, ask before building that option. The planner recommended both builds, and
the maintainer chose the desktop app only. That is also what lets the Azure CLI sign-in come later (decision 12). The
transcription pages were read through a summarising fetch, so the diarization length, the phrase limits, the language
list and the `speaker` field come from task 1, not from this file.

**2026-12-14, plan audit:** the plan was checked against the code, the `claude-api` skill, npm and the Microsoft and
Anthropic pages, and corrected:
- the Foundry SDK is pinned to 0.6.x: its 1.x needs `@anthropic-ai/sdk` 1.x (decision 11);
- Claude in Foundry's data: a service Anthropic operates on Azure, Global or US Data Zone, under Anthropic's data
  terms, not "stays with Microsoft" or "in the resource's region" (decision 3, D66, task 10);
- the key stays with the Claude provider for redaction when it gets a client (decision 9); `FoundrySetup` is the one
  shape for Settings and the factories; `TranscriptionInput.foundry` replaces `foundryResource`;
- `needsKey` stays the ElevenLabs key (task 8); **Clear saved data** keeps the Foundry key, as it keeps every key;
- a chat freezes `foundry:<model>`, so a model changed in Settings is a model change (decision 9);
- MAI: `timestamps` defaults to `none`; `maxSpeakers` and `profanityFilterMode` aren't in MAI's table (FY2); `locales`
  takes one language code; `maxDurationSec` follows the diarization limit;
- FY1 asks for every header the app sends; Verify can't check the deployment's model (FY4);
- the checklist rows are MF1–MF8, so they don't read as `future.md`'s F sections; the ROADMAP row's dependencies
  match this file's.

Outside this phase: `MODEL_PRICES` has Sonnet 5.5's cache reads at $0.20 a million tokens, and the `claude-api` skill
(cached 2026-11-03) says $0.10. Decision 9 reuses those prices, so check the current price before building on them.

**2026-12-15, task 1 (reading, SDK, prices):** everything is in [reference/foundry.md](../reference/foundry.md). No app
code and no change to `package.json`. The SDK was tried in a scratch copy of the app; task 3 installs it
(`npm install @anthropic-ai/foundry-sdk@~0.6.0`) with the client that uses it.

*What later tasks need to change:*
- **Task 2 and 7, languages:** Norwegian is `no` in Setup's ElevenLabs list and `nb` for MAI. Belarusian isn't one of MAI's.
- **Task 2 and 7, errors:** errors passed on from MAI are prose around JSON, not JSON. 408, 500 and 503 after the upload can mean
  that diarization failed on a long recording. No page shows the daily audio limit's 429, so decision 13's message for it
  needs a cautious rule.
- **Task 3 and 5, rate limits:** a pay-as-you-go subscription gets 40,000 uncached input tokens and 8,000 output tokens a minute
  for Claude, shared by the whole subscription. Summaries and the chat can exceed that.
- **Task 7, `limits.ts`:** no diarization limit is published. One request can take 2 h and 250 MB, not 5 h and 500 MB
  (decision 15 cuts longer recordings into parts). The glossary's limit is a total of 10,000 words (`maxTotalWords`), with none per phrase.
- **Task 9 and e2e:** the SDK calls `/anthropic/v1/messages?beta=true`.
- **Task 10, docs:** the notices won't gain `@opentelemetry/api`, which isn't bundled. The user can deploy Claude *hosted on
  Anthropic*, and DeScribe can't tell, so PRIVACY, About and USER_GUIDE shouldn't promise Azure hosting outright.
  USER_GUIDE should name Sweden Central as the one European region with both models.

*D66* differs from the draft in task 1: it names the preview, the 2-hour limit and the US Data Zone price, and no longer says
recordings may be up to 5 hours.

*Live checks:* none run; there is no resource yet. Unauthenticated requests to Microsoft's regional speech hosts (no key, no
audio) show that they allow the app's origin, so FY1's speech half looks likely. Claude's host is still unknown. FY5 is
likely for Opus 5.5; Microsoft's pages disagree on Sonnet 5.5 hosted on Azure as a Global deployment.

*For the maintainer:* whether a preview model is acceptable for a release. (The 2-hour limit was answered the same day,
below.)

*Outside this phase:* Sonnet 5.5's cache reads cost $0.10 a million tokens (Anthropic's pricing page, 2026-12-15), and
`MODEL_PRICES` has $0.20. The chat overstates its cost in both builds. It is one number in `models.ts`, and any test that uses it.

**2026-12-15, long recordings:** the maintainer needs recordings over 2 hours and accepts cutting them into parts. New:
decision 15, and changes to decisions 6 (always WAV, so the FLAC spike is gone), 7, 8 and 13, tasks 6 and 7, the contracts,
the tests, FY3 and D66. Nothing is built or tried: the lengths, and whether MAI recognises speakers from a lead-in, wait for
FY3. `stitch.ts` and `parts.ts` are pure, so they can be built and tested without a resource.

**2026-12-15, task 2 (the connection):** `src/providers/foundry/`, the key, the prefs and the id `foundry` in the types. It
sends nothing and shows nothing: no build offers Foundry yet. The HTML file contains none of the Azure hosts (searched by
hand; the script checks it from task 9).

*Decided here:*
- **A chosen Foundry engine stays chosen while Foundry isn't set up**, unlike This computer, which falls back to ElevenLabs.
  Without *Remember*, the key is gone after a restart, and a recording meant for the user's own resource must not go to
  ElevenLabs. So task 8's `missingRequirements` has to ask for Foundry, and Setup has to show the choice as it is.
- `getTranscriptionProvider('foundry')` and the LLM factories throw in both builds. Tasks 3 and 7 put the desktop case before
  the throw.
- The Claude model has no default (`foundryModel` is undefined until chosen): decision 4 counts it as something the user saves.
- `FOUNDRY_SPEECH_API_VERSION` is in `foundry/resource.ts`, where `speechUrl` uses it, not in task 7's `limits.ts`.

*For later tasks:*
- **Task 3:** `foundryError(failure, { notFound, secret })` takes the status, code, message and request id, and removes the key
  itself. The SDK has already parsed the body, so `parseFoundryError` is needed only for a message passed on from elsewhere.
- **Task 5:** `PROVIDER_LIST` leaves Foundry out of the desktop build too, since a radio there couldn't work yet. The Translate
  dialog opens on Claude for a saved Foundry until then, and its `modelOptions` and `modelFor` need a Foundry case.
  `settings.setFoundryEndpoint(text)` returns `false` for text it refuses, and keeps the name saved before.
- **Task 7:** `foundryError` has no case for 400, 413, 415 or the daily hours' 429: check those first. A 408 is `server`.
- `isCatalogProvider` (`models.ts`) tells Claude and Gemini, which have models to choose from, from Foundry and Gemma.
  `isCloudLlmProvider` is now true for Foundry.

*Also changed:* `ErrorDetails.vue` removes the Foundry key from Technical details. It lists the keys by name, so any new key has
to be added there.

*Outside this phase:* `a11y.e2e.ts` "Project: every state, search results and the Brief dialog" hits its 30 s timeout when the
whole suite runs with the default workers on the maintainer's PC, with and without task 2. With `--workers=4` the suite passes.

**2026-12-15, audit of task 2:** four fixes, none of them visible yet.
- **A key pasted as the endpoint is refused.** Azure's 32-digit hex keys have the form of a resource name, so one would have
  been saved with the prefs and used as a host. A resource really named like that can still be given by its full endpoint.
- **`settings.translationModel` follows `foundryModel`** while the provider is Foundry. It was worked out once, at start.
- **`authHeaders` is now `speechSignIn(auth)`,** a promise of the headers and the secret, since a token has to be fetched.
- **`parseFoundryError`** reads every level of `innerError`, keeps plain text and the words around MAI's JSON (so a message can
  start "MAI service returned an error: …"), and takes JSON in a message for an error only if it has the form of one.

*For later tasks:*
- **Task 4:** a run's model is fixed when it starts, but the deployment is read at each request. **Resume** after a change in
  Settings must not record the old model.
- **Task 4:** a 404 is `validation`, which doesn't stop the pipeline's queue, so a wrong deployment name fails every queued
  session in turn. `stopsQueue` needs a Foundry case.
- **Tasks 4 and 5:** a 403 is `auth`, which the stores and dialogs read as a wrong key. For Foundry it may be the resource's
  network rules, so don't ask for a key.
- **Task 7 before task 8:** until the provider exists, a saved `foundry` engine makes the settings store throw when the desktop
  app starts. Setup must not offer it earlier.

**2026-12-15, task 3 (Claude in Foundry):** the client, its errors, Verify's Claude half, the project model and the factories.
Nothing offers it yet, and it has run only against faked replies. FY1 and FY4 are still pending.

*Changed from the plan:*
- **`ClaudeService` replaces `client`, `deployment` and `serverFallback`** (Contracts). `ClaudeClient = Anthropic` doesn't
  compile with `AnthropicFoundry`, and errors differ by service too. `claude.ts` and `claudeAgent.ts` don't know about Foundry:
  `llm/foundry/` has `client.ts`, `errors.ts` and `service.ts`. Their specs for Anthropic's API pass unchanged.
- **The factories refuse a model the deployment doesn't run** (they throw `Error`), so no work is recorded under the wrong
  model. `getLlmProvider` takes the Claude model's id, and `getAgentProvider` takes `foundryChatModel(…)`. Both ignore `apiKey`.
- **`verifyFoundry` returns `{ claude }`** until task 9 adds `speech`.
- A 413 or 422 is `validation` with the API's reason, as a 400 is.

*For later tasks:*
- **Task 4:** the project model's id is `foundry`, so the pipeline has to pass `settings.foundry.deployment.model`, not
  `settings.projectModel`.
- **Task 4:** when the Claude model changes in Settings during a chat, the factory throws, since the old deployment's name is
  gone. The maintainer decided the same day that the chat asks for a new one (decision 9, task 4).
- **Task 4, to decide:** **Resume** of a translation has the same problem: its finished batches are the old model's.
- **Task 5:** the packaged app's CSP blocks the Azure hosts until task 9, so Verify can't work there. Move task 9's `connect-src`
  and `verify-single-file.mjs` changes into task 5. `ProjectModelSelect` doesn't list the `foundry` entry yet.
- **Task 7:** `foundryErrorAs(kind, message, failure, secret)` makes an error in the provider's own words with the same Technical
  details as `foundryError`: use it for 400, 413, 415 and the daily hours' 429.

*Also changed:* `make-notices.mjs` lists the Foundry SDK as a desktop-only package, so only the desktop notices name it (task 1
expected no `@opentelemetry/api` there, and there is none).

*Definition of Done:* all checks pass, with the e2e suite at `--workers=4`. The HTML file contains no Foundry host or SDK (searched
by hand until task 9).

**2026-12-15, audit of task 3:** five fixes. The first and the last also change Claude on Anthropic's API, in both builds.
- **A connection that drops part-way through a reply is `network`.** The agent took it for tool JSON it couldn't read, sent the
  question three times and ended with `bad_output`; translation and summaries said "Something went wrong". The agent also no
  longer asks again when a reply ends before it starts (`unknown`).
- **An error without a body** no longer shows the SDK's "status code (no body)" as Foundry's reason.
- **A `billing_error`, or any 402, is `quota`,** which stops the pipeline's queue. Whether Foundry sends either is unknown.
- **`claudeSignIn(auth)`** (`foundry/auth.ts`) is the only place that reads `auth` for Claude (decision 12). With a token,
  the SDK throws a failed fetch as an `AnthropicError`; no reply has started then, so the agent doesn't ask again.
- **Sonnet 5.5's cache reads cost $0.10** in `MODEL_PRICES`, not $0.20. `PROJECTS.md`'s costs per question weren't worked out
  again. Saved chats keep the cost they were saved with.

**2026-12-15, task 4 (the stores):** translation, the pipeline and the chat run on Claude in Foundry and record decision 9's
provider and model. Nothing offers it yet, and it has run only against faked providers.

*Built:*
- **`stores/llmRequest.ts`** is the one place that tells the providers apart by what they need: `missingError` (what to say
  before a request can be made) and `llmRequestFor` (the key and the options). The three stores had a copy each.
- **`settings.ts`:** `llmMissing(provider)` is `'key'`, `'setup'` or `null`. `currentModel(provider, model)` and
  `projectChatModel` turn `foundry` into the deployment's Claude model.
- **`chat.modelGone`** is true while Settings names another Claude model than the chat's. The store then sends nothing, the
  pane shows one notice in place of the other three, and **Send** and **Try again** are off.

*Decided here:*
- **A chat started while Foundry isn't set up has no model yet.** Its first question fails with **Open Settings**, and **Try
  again** takes whichever model was chosen there.
- **Any error with `fixIn: 'settings'` stops the queue,** not only Foundry's 404: the next sessions would meet it too.
- **A refused key counts only for the provider that refused it** (`PipelineFailure.provider`). Before, any provider's refused
  key made the pipeline ask for the current provider's, in both builds.

*Also changed, in both builds:* a question typed but not sent is kept while another page is open (`useProjectUi().chatDraft`).
The chat's box was emptied by going to Settings, which is where a Foundry model is changed.

*For task 5:*
- `TranslateDialog` still works out its missing key itself. Use `settings.llmMissing`, and no key field for Foundry, also after
  a 401 or 403. `AddToProjectDialog` and `SummariseDialog` do so already.
- `ProjectModelSelect` doesn't list `foundry`. A saved one that isn't set up should stay chosen, as Gemma does.
- **Add to project** with **Summarise** ticked and Foundry not set up fails before the save, and **Resume** does both. The box
  starts unticked then.

*Definition of Done:* all checks pass, with the e2e suite at `--workers=4`. The chat was also tried in the dev server's desktop
mode with a fake agent. The HTML file contains no Foundry host or SDK (searched by hand until task 9).

**2026-12-15, task 5 (the UI for Claude in Foundry):** the Settings band with Verify's Claude half, **Claude in Foundry** in the
Translate dialog and the project model list, the hosts and About. It has run only against faked replies: FY1 and FY4 are still
pending, and the packaged app wasn't run.

*Moved here from later tasks:*
- **From task 9:** `connect-src`, and `verify-single-file.mjs`'s `DESKTOP_ONLY_HOSTS` and web build check. Each check was shown
  failing on a scratch copy. Task 9 keeps `verifyFoundrySpeech`.
- **From task 10:** AGENTS.md rule 2, `desktop.md`'s CSP, and About's words for Claude in Foundry, since rule 2 wants them changed
  with the hosts. Still task 10's: PRIVACY.md, About's privacy links, how to get a Foundry key, and everything on speech.

*Decided here* (approved by the maintainer with the plan):
- **A saved Foundry that isn't set up stays chosen in the Translate dialog,** with Translate off. Opening on Claude would have sent
  text meant for the user's own resource to Anthropic by default, after any restart without *Remember*.
- **The links to Settings in the Translate dialog are buttons,** Gemma's too (it was plain text). `OpenSettingsButton` shows only
  beside an error. A list can't hold a link, so the project model says "Claude in Foundry (set up in Settings)".
- **No second Remember checkbox:** the one under **API keys** covers every key.

*Built:*
- **`stores/foundryCheck.ts`** holds Verify's state. A result is cleared by any change to what it tested.
- **The endpoint is saved on leaving the box,** not on each keystroke: the first characters of a key typed there would have been
  saved as a resource name. Verify saves it first.

*For later tasks:*
- **Task 8:** Setup's link can be the same `.link-button`. `foundry-web.e2e.ts` still needs Setup and the saved transcript and summary.
- **Task 9:** `verifyFoundry` gains `speech`; add it to `CHECK_FAILED` (`foundryCheck.ts`) and as the first line of `checks`
  (`FoundrySection.vue`).
- **A store only the desktop app uses** needs `/* @__PURE__ */` before `defineStore`, or the HTML file keeps its code.
- A 401 or 404 in Verify ends "Check it in Settings.", which is where the user already is (decision 13's words, left as they are).

*Definition of Done:* all checks pass, with the e2e suite at `--workers=4`. The band, Verify, the dialog and the model list were also
tried in the dev server's desktop mode with a stubbed `fetch`. Not committed.

**2026-12-15, audit of tasks 4 and 5:** five fixes. The second also changes the HTML file.
- **Choosing another Claude model empties the deployment's name** (`settings.chooseFoundryModel`). The old name stayed, so work
  that still ran on the old deployment was recorded and priced as the new model's, and Verify couldn't tell.
- **An unsent chat question belongs to the project it was typed in** (`useProjectUi().chatDraft` has the project's id). Since task
  4 it stayed in the box when another project was opened.
- **The first click after a refused endpoint works,** on Verify or a model. The error appeared under the box between press and
  release and moved them away, so it is now beside the label.
- **Verify keeps focus while it checks:** it is `aria-disabled` then, as **Save as .docx** is.
- **A key pasted as the deployment's name is refused** (`settings.setFoundryDeployment`), as for the endpoint. The name is now
  saved on leaving the box.

*For task 9:* the speech half needs no deployment, but `verify()` in `FoundrySection.vue` stops at a refused deployment name.

**2026-12-15, task 6 (the recording, converted):** the commands, the worker's `--convert`, the copies and their clean-up, and
the page's half of a handover (replaced since: see the last entry). Nothing calls them yet, so a user sees no change. Not committed. The audio paths were tried in the
debug app over CDP with a local server in place of Foundry; the installed MSIX wasn't run.

*Solved since by `foundry_read` (the last entry): where the copy goes.* On the **first launch with a new WebView2 profile**, which is a colleague's first
launch after installing, the page can't open the copy in the app's folder: `getFile()` fails with `SecurityError`. So their first
Foundry transcription would fail after the conversion, until they restart DeScribe.
- It lasts until DeScribe is restarted. Reloading the page and asking for permission again don't help. From the second launch on it
  works (640 handovers in a row on a used profile).
- It fails under `%LOCALAPPDATA%` (also `Temp`), `C:\ProgramData`, and a folder starting with a dot in the home folder. It works in
  Desktop, Documents, Music, Downloads and an ordinary folder in the home folder. The file's size makes no difference. The cause is
  unknown (WebView2 159.0.4402.55).
- The same applies to any recording opened from those folders on a first launch, also for transcription on the computer and with
  ElevenLabs. That isn't new.
- The folder is set in one place, `uploads::folder()` (`src-tauri/src/foundry/uploads.rs`).

*The spike's answers:*
- **Rust can delete the copy while the page holds its `File`:** when idle, during an upload and just after one. Reading it
  afterwards gives `NotFoundError`. Decision 6's worry didn't happen.
- **A `Blob` of a header and slices uploads correctly:** 347 MB in four slices arrived with the right SHA-256.
- **The page's memory stays flat:** 248 MB before that upload and at its peak.

*Speed and memory* (the maintainer's PC, the release exe's worker, `.m4a`): 1 hour in 11 s with 25 MB, 3 hours in 19–24 s with 30 MB.

*Different from the task's text* (approved by the maintainer with the plan):
- **`foundry_cancel` takes the page's `runId`.** `foundry_prepare` returns the job id only when it ends, so a running conversion
  couldn't be named.
- **Two error kinds:** `ogg-opus`, from the file's first bytes, since Windows gives the same error for any file it can't read; and
  `disk`, checked before writing, with 100 MB to spare.
- **The copy is held open** so that a second DeScribe's start-up sweep can't delete it.
- **Copies are also deleted on reload and when the window closes.** Closing during a conversion asks first.

*Also changed:* a run's place and its cancelling moved from `Stt` to `stt/runs.rs`, and starting a worker is shared in
`stt/worker.rs`, so local transcription and the conversion use the same code. The app's folder is in `app_folder.rs`.

*For task 7:*
- Call `foundry_release(job)` in a `finally`. After `foundry_prepare` fails there is no copy and no job to release.
- `foundry_read` can fail after `foundry_prepare` succeeds. Release the job then too.
- The other kinds are the `stt_*` commands': `unreadable`, `recording`, `busy`, `cancelled`, `out-of-memory`, `cpu`, `engine`. `disk`
  needs a message.
- The page closes its guard itself while uploading: Rust's covers only the conversion.

*For task 10:* PRIVACY.md needs the copy's folder. Add a manual check: the installed app's first launch, a Foundry transcription,
then no file left in `foundry-uploads/`.

**2026-12-15, audit of task 6:** three fixes. The first also changes transcription on this computer. Not committed.
- **Audio that starts late keeps its place.** The decoder dropped the wait before a video's sound, so every word came too early
  (5 s in the test files). It now puts silence there, from the samples' own time or, for an MP4, from its edit list
  (`stt/mp4.rs`). A start past the file's stated length, or over an hour, is ignored.
- **Windows stays awake until `foundry_release`,** not only while converting: sleep during an upload would start the run again
  from the beginning, and bill it again.

**2026-12-15, the first launch** (maintainer: read the copy in ranges): **`foundry_read(job, start, length)`** replaces handing the
copy to the page as a `File`, which WebView2 refused on a first launch. Not committed.
- **Why not another folder:** those that worked are the user's own, and OneDrive often syncs Documents and Desktop. The copy is a
  recording in the clear.
- **Checked in the debug app over CDP with a new WebView2 profile:** an hour of `.m4a` converted in 8 s, then its 115 MB read in 7
  pieces in 0.8 s, with the file's SHA-256. A release during a read deleted the copy, and the read still finished. The installed
  MSIX wasn't run, and nothing was uploaded.
- **Removed:** `convertedRecording` and the `converted` message. `desktop/recordings.ts` is as it was before task 6.
- **Memory:** one part at a time is in memory, where a `File`'s slices cost none. Let go of a part's `Blob` before reading the next.
- **Not fixed:** a recording the user *chooses* from `%LOCALAPPDATA%`, `C:\ProgramData` or a dot folder still can't be opened on a
  first launch, for any engine.

*For task 7:* an Ogg Opus file uploaded as it is has no copy, so nothing keeps Windows awake during its upload.

**2026-12-15, task 7 (the transcription provider):** `src/providers/transcription/foundry/`, behind
`getTranscriptionProvider('foundry')` in the desktop app. Nothing offers it yet, so a user sees no change, and the HTML file has none
of it. Not committed. **No request has reached MAI:** there is no Foundry resource yet, so FY2 (does it accept the request?) and FY3
(does it recognise speakers from a lead-in?) are open.

*Decided here* (approved by the maintainer with the plan):
- **A label takes a known speaker only if they agree for at least 1 s and half of what it says in the lead-in.** By decision 15's
  first text, a few misplaced words could have given one person's second label someone else's name, which can't be undone.
- **Setup's number of speakers** settles a leftover label only when one label and one known speaker are left.
- **One speaker in Setup** sends `diarization: { enabled: false }`: the documented `maxSpeakers` starts at 2.
- **A network failure is sent again only if an upload had gone out or the resource had answered.** Otherwise a wrong endpoint would
  take 35 s to report. The waits are 5 s and 30 s; CORS hides `Retry-After`.
- **The upload is called `audio.wav` or `audio.ogg`,** never the recording's own name, which can be a person's.
- **Norwegian stays `no` in DeScribe** and is sent as `nb`, so the choice survives a change of engine.
- **Without a pause in the overlap,** the parts meet at the word boundary nearest its middle.

*Different from the task's text* (*Contracts* is updated):
- `planPart` takes the audio's shape, since its sample rate and size also limit a part, and `Part` has `newTo`.
- A phrase without `speaker` counts as one more label, so a reply without any gives one speaker, not `null`.
- Two more files: `transcription/xhr.ts`, the request code ElevenLabs' transport had (its spec passes unchanged), and `send.ts`, one
  file with its repeats.
- Rust's `cpu` kind, which only transcribing on the computer has, becomes `engine`.

*Tried in the debug app* over CDP, on a new WebView2 profile, with a local HTTPS server in place of Foundry and every other host
blocked. A generated 130-minute `.m4a` said a numbered "word" each second, by three speakers, one of them silent for 95 minutes. The
server decoded the words from the WAV it got and shuffled the speaker numbers in each reply.
- All 7,800 words came back once, in order and with the right speaker: in 3 parts with a 503 in between, and in 6 after
  `AudioLengthLimitExceeded`. Starts were at most 0.06 s off.
- `foundry-uploads/` was empty after each run, and after a cancel while converting, uploading and waiting for the reply.
- **Found and fixed:** asking for `apim-request-id` when CORS hides it wrote an error to the console. `xhr.ts` now reads it from the
  list of headers.
- **To repeat it:** the recording must be outside `AppData` (the *first launch* entry above).

*For later tasks:*
- **Task 8, `job.ts`:** pass `settings.foundry` as `input.foundry`, read again on **Try again**. Show `converting`, and let the status
  go back from `processing` to `uploading` between parts: now `uploading` changes only `progress`.
- **Task 8, the glossary:** its store always uses ElevenLabs' limits, so terms Foundry would take are skipped. Use the engine's
  `limits.keyterms`, and give `GlossaryEditor` words for a list that is over the total.
- **Task 9:** the speech half of `verifyFoundry` can use `buildFormData`, `postSpeech` and `speechError`.
- **Not new:** `SENTENCE_END` in `domain/segmentation.ts` doesn't know `。`, so a long Japanese or Chinese turn splits only at the hard
  limit.

*Definition of Done:* all checks pass, with the e2e suite at `--workers=4`.

**2026-12-15, audit of task 7:** five fixes, none of them visible yet. Not committed.
- **A phrase keeps its punctuation when MAI's words are in lower case** (`mapper.ts`). A word that came again later in the phrase
  was found there, and the whole phrase fell back to the bare words. Whether MAI sends lower case is FY2.
- **Words only one reply has in the overlap are kept** (`stitch.ts`), from 2 s of speech. If a part's reply missed its start, up to
  150 s that were already transcribed disappeared without an error.
- **Setup's number of speakers doesn't settle a label that was heard as somebody else.** MAI can hear one person as two, and the
  second label got the quiet person's name. It is a new speaker now, also when that makes one more than Setup says.
- **A clip avoids other voices** (`parts.ts`): others talking in it count double against it. Phrases said at once come one after
  the other in a reply, so the old check missed them.
- **"Half of what the label says" is all it says in the lead-in,** not only what coincides with known speakers.

A phrase with words but no text gets spaces between them.

**2026-12-15, task 8 (the job and Setup):** the desktop app's Setup offers **Microsoft Foundry**, and a run converts, uploads in
parts and comes back as a transcript. The HTML file looks and behaves as before. Not committed. **No request has reached MAI,** so FY1–FY4
are still pending.

*Decided here* (approved by the maintainer with the plan):
- **The band *Transcribe with* always shows in the desktop app.** This computer still appears there only once its models are ready
  (Phase 36, decision 2).
- **Foundry chosen but not set up stays checked, and disabled,** with **Set up in Settings** beside it, as in the Translate dialog.
- **Set up means decision 4's three fields,** so someone who only transcribes also has to say which Claude model they have.
- **The conversion's line is short,** "Preparing the recording…", with the bar and times under it, as for this computer. Decision 7 had
  the times in the sentence, which a screen reader would have read out over and over.
- **The timer starts again with each part,** since the line names the part: "Transcribing part 2 of 4… 00:01:12".

*Built:*
- **`stores/transcriptionRequest.ts`**, the counterpart of `llmRequest.ts`: what an engine still needs, the error that says so, and
  how a run signs in. `settings.transcriptionMissing(provider)` replaces `keyRequired`.
- **`job.ts`:** the status `converting`, `job.part`, and `processing` back to `uploading` between parts. `localProgress` is now
  `audioProgress`, since the conversion uses it too. **Try again** signs in as Settings is now.
- **The glossary's limits follow the engine.** With Foundry, terms that ElevenLabs refuses are sent, and a list past the end reads
  "over the limit of 10,000 words".
- **`foundry-web.e2e.ts`** has Setup, a saved transcript and a summary. `setSavedEngine` (`helpers.ts`) came from `localTranscript.e2e.ts`.

*Tried in the debug app* over CDP, with a new WebView2 profile, a local HTTPS server in place of Foundry and every other host blocked:
- set up in Settings, then a 5-minute `.m4a` in one piece;
- after a restart without *Remember*: Foundry still chosen, Next waiting for the key;
- a 130-minute `.m4a`: cancelled while converting, cancelled while uploading (0.6 of 79 MB had gone), then all of it in 3 parts. The
  7,800 words came back once each.
- `foundry-uploads/` was empty after each run and each cancel, and there were no console errors. The installed MSIX wasn't run.

*For later tasks:*
- **Task 10, before any release:** recordings can now go to Microsoft, but PRIVACY.md and About only mention Claude in Foundry.
  USER_GUIDE should say that Setup always has the choice now.
- **A long glossary costs on every translation batch.** A transcript's terms go with each batch, and Foundry takes up to 10,000
  words of them. With Claude in Foundry, that could meet the limit of 40,000 input tokens a minute. Not changed here.

*Definition of Done:* all checks pass, with the e2e suite at `--workers=4`.

**2026-12-15, task 9 (Verify's speech half):** Verify shows **Transcription** and **Claude**, in that order. The hosts and
`verify-single-file.mjs` were done in task 5. Not committed. **No request has reached MAI,** so FY6 is still pending.

*Decided here* (approved by the maintainer with the plan):
- **The second of silence goes with `locales: ["en"]`,** otherwise as a real run's. With Auto-detect, Microsoft could answer silence with
  `NoLanguageIdentified`, and a working resource would look broken.
- **It is sent once.** A real run's two repeats would keep the user waiting for 35 s.
- **Both checks run at once and appear together.**
- **A 400 or 422 reads "Microsoft Foundry couldn't run MAI-Transcribe-2.5: …",** since Verify has no recording to blame. A used-up daily
  limit counts as a failure, with the time it resets.
- **A refused deployment name still stops both halves** (the question from task 5's audit). The box refuses only a pasted key.

*Built:* `transcription/foundry/verify.ts`. `send.ts` has `sendOnce`, one attempt of `send`, and the WAV header is in `wav.ts`. The
specs of `send.ts` and `parts.ts` pass unchanged.

*Tried* in the dev server's desktop mode with stubbed requests: both passing, transcription refused with a 400 and a 503, and a setting
changed during a check, which stops it. The packaged app wasn't run.

*For task 10:* nothing new. PRIVACY.md needn't mention Verify: it sends silence and the word "Hi".

*For any module only the desktop app uses:* text built from a constant at import (`` `… ${MODEL}` ``) stays in the HTML file, even when
nothing uses it. Build it in a function.

*Definition of Done:* all checks pass, with the e2e suite at `--workers=4`. The host check was also shown failing on a scratch copy
of the HTML file with a Foundry address in it.

**2026-12-15, audit of tasks 8 and 9:** three fixes. Not committed.
- **Try again after a refusal that can end** (`JobStatus.vue`). A 403 from Foundry had no button at all, though joining the right
  network is enough. A wrong key, a wrong endpoint or a missing setup offered only **Open Settings**, also once it was fixed there.
  Both now have **Try again** while Foundry is set up. ElevenLabs and this computer are as before.
- **A 413 or 415 in Verify** reads "Microsoft Foundry couldn't run MAI-Transcribe-2.5", as a 400 does. It asked the user to report a
  recording that Verify doesn't have.
- **Each half of Verify ends after 30 s** ("Microsoft Foundry didn't answer in time"), and Claude's is sent once too. The results
  come together, so a half without an answer hid the other's for as long as it took.

*For FY6:* `EmptyAudioFile` is a documented error, and Verify would show it as a failure of a resource that works. If MAI answers
silence with it, Verify needs a recording with a word in it.

**2026-12-15, task 10 (docs, About and the notices):** PRIVACY.md, USER_GUIDE, About and the docs the task lists now cover Foundry.
The notices were up to date already. Not committed. **Nothing has run against a real resource,** so FY1–FY8 and the rest of
MF1–MF8 are open.

*Decided here* (approved by the maintainer with the plan):
- **Neither PRIVACY.md nor About promises that text stays in Azure:** the user can deploy the Claude version that Anthropic hosts, and
  DeScribe can't tell. PRIVACY.md describes both.
- **The terms link is Azure's legal page,** which leads to the terms and the data protection addendum for any kind of agreement.
- **MF8 covers the installed app's first launch** (task 6's extra check), so the rows stay MF1–MF8.
- `PRODUCT.md` and some lines in `README.md` that earlier phases had made wrong were corrected too.

*Also fixed:* About in the desktop app had no space between its sentences on Claude in Foundry and on Gemma, since task 5. Vue
drops a line break between two blocks.

*For the maintainer:*
- **Check USER_GUIDE's setup steps with the first real resource** (FY1–FY5). They come from Microsoft's pages: the **Keys and
  Endpoint** page, the model catalog, the regions, and whether Sonnet 5.5 is offered in Sweden Central.
- **Publish PRIVACY.md with the release that has Foundry,** not before: it's the Store listing's statement too.
- **CHANGELOG lists Foundry under *Unreleased*.** If a desktop release goes out before FY1–FY4 pass, leave Foundry out of the
  app and out of its notes.

*Definition of Done:* all checks pass, with the e2e suite at `--workers=4`; only the commit is left. About was read in the dev
server's desktop mode, and the HTML file has none of its new words. The packaged app wasn't run.

**2026-12-15, the first live check (FY1, in part):** the maintainer ran **Verify** against a real Foundry resource, in a debug build with
the shipped CSP (`npx tauri build --debug --no-bundle`). Both halves passed, and the requests had `Origin: http://tauri.localhost`.
Results are in [reference/foundry.md](../reference/foundry.md#live-checks).
- **The largest risk is all but gone:** both hosts allow the app's origin, so nothing points to decision 14's fallback (requests from
  Rust).
- **FY1 stays open for two requests from that build:** a transcription, and a streamed Claude request. Verify calls `count_tokens`, not
  `/v1/messages`, and without `x-stainless-helper-method`.
- **Also shown:** one key and one resource serve both halves (FY2, FY5), `countTokens` works (FY4), and MAI accepts the second of silence
  (FY6) and `profanityFilterMode` (FY2).
- **`tauri dev` can't settle FY1:** its page comes from `http://localhost:5173`, without the CSP. The maintainer's earlier transcription
  and summary with Foundry, in the dev app, worked.

**2026-12-15, a deployment for each Claude model** (the maintainer's request after the merge; decisions 3, 4, 8 and 9, the tasks and
the contracts above are amended): every model menu offers **Sonnet 5.5 in Foundry** and **Opus 5.5 in Foundry** in place of one
"Claude in Foundry", and Settings takes a deployment for each. Not committed.
- **The project model's ids are `foundry:claude-sonnet-5-5` and `foundry:claude-opus-5-5`,** the ids chats already saved. So saved
  chats, translations and summaries, and the HTML file, read as before. `foundryChatModel` is now `foundryModelId`.
- **What went:** the notice "The Foundry model changed…" with `chat.modelGone`, `settings.currentModel`, `projectChatModel` and
  `chooseFoundryModel`. Earlier entries here that name them are history.
- **A model without a deployment** has an error of its own (`NO_FOUNDRY_DEPLOYMENT`, `llmRequest.ts`): a model in use can be
  unticked in Settings, and Resume and a chat keep theirs.
- **The Translate dialog** keeps the provider **Claude in Foundry** with its way to Settings, and lists both models under
  **Model**. It opens on the last one used, or on the one that is deployed.
- **No migration:** Foundry has never been released. A development build that had it set up needs its models ticked again, and the
  project's model chosen again: a saved `foundry` falls back to Sonnet 5.5 with Anthropic.
- **Still true:** DeScribe can't check which model a deployment runs (FY4). A name typed beside the wrong model is recorded and
  priced as that model.

*Checked* against faked replies, and by eye in the dev server's desktop mode with a made-up resource. Nothing has run against a real
resource since the change: Verify with both models, and a request to each, are for MF1, MF6 and FY4.

**2026-12-16, MAI refuses `maxSpeakers` (FY2):** the maintainer's transcription failed whenever Setup had a number of speakers. MAI's
error said that it doesn't support `maxSpeakers` yet. As decision 5 planned for this:
- **`supports.numSpeakers` is false for Foundry.** Setup hides the field, as it does for This computer. A number entered for
  ElevenLabs isn't sent, doesn't hold up **Next**, and the transcript records none.
- **What went with it:** `diarization: { enabled: false }` for one speaker, and the rule in `stitch.ts` that settled the last
  unmatched label by Setup's number (decision 15). Earlier entries here that name them are history.
- **If MAI takes a number one day:** set `supports.numSpeakers`, send `maxSpeakers` from 2 up, and take the rule back from git.
- `FOUNDRY_SPEECH_LIMITS.maxSpeakers` (35) now only sizes the room for clips in a part.

*Checked* against faked replies only. A transcription with the real resource is still to be run.

**2026-12-16, each engine's settings in a type of its own** (after an audit for SOLID; not committed). Earlier entries here that name
`TranscriptionInput.foundry`, `needsKey` or `signInFor` are history.
- **`TranscriptionInput` holds only what every engine takes.** What one engine alone needs is its `Setup`: `ElevenLabsSetup`,
  `FoundryConnection` or `LocalSetup`, listed in `EngineSetups` (`providers/index.ts`). `transcribeWith(setup, input, opts)` runs one.
- **`stores/transcriptionRequest.ts` makes the setups** (`setupFor`), or says what is missing. `job.ts` no longer tells engines apart.
- **A new engine** starts in `TranscriptionProviderId`. The code then doesn't compile until it has a setup, a provider and a
  `setupFor` case.
- **`ProviderError.opts.retryOnceFixed`** replaces JobStatus's own rule for Foundry's 401, 403 and 404 and its missing setup.
- **Two safeguards changed, neither reachable from the UI:** a run without its key or setup is refused before anything is sent, and the
  web build throws for `local` instead of using ElevenLabs.

**2026-12-16, each language model provider's settings in a type of its own** (the same change for the language models; not committed).
Earlier entries here that name `LlmProviderOptions`, `llmRequestFor` or `missingError` are history.
- **`getLlmProvider` and `getAgentProvider` take one `LlmSetup`:** the provider's id with its own setup, model included, from `LlmSetups`
  (`providers/index.ts`). Claude and Gemini take a key, Foundry its connection and one deployment, Gemma its card. No provider gets
  an empty key, and a missing Foundry setup or deployment no longer compiles, so the factories' runtime checks for them are gone.
- **The model has one meaning.** Foundry's comes from its deployment. The agent adds the `foundry:` prefix itself, for the chat.
- **`stores/llmRequest.ts` makes the setups** (`llmSetupFor`), or says what is missing (`llmMissingError`). `settings.llmMissing` and
  `foundryRuns` ask it too.
- **A new provider** starts in `LlmProviderId`. The code then doesn't compile until it has a setup, its factories and an `llmSetupFor`
  case. The rules about limits, queue stops and readiness are still spread over the stores and the dialogs.
- **One safeguard changed, not reachable from the UI:** a chat question without the Claude or Gemini key is refused with "Enter your …
  API key first." before a provider is made. It used to reach the SDK.
- **`stores/llmProviders.spec.ts`** runs translation, summaries and the chat from Settings to the request, with the real factories, for
  all four providers.
