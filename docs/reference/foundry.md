# Microsoft Foundry — reference for DeScribe

*Facts gathered 2026-12-15 for Phase 42, task 1, from Microsoft's and Anthropic's pages read in full (the raw markdown,
not a summary), the npm package, and unauthenticated requests. What has run against a real Foundry resource since is in
[Live checks](#live-checks). [Sources](#sources) are at the end.*

In the desktop app (DECISIONS.md D66) and in the HTML file (D70). One Foundry resource, with one key, serves both halves:

| Half | Host | Used for |
|---|---|---|
| [Speech](#transcription-mai-transcribe-25) | `https://<resource>.cognitiveservices.azure.com` | Transcription with MAI-Transcribe-2.5 |
| [Claude](#claude-in-foundry) | `https://<resource>.services.ai.azure.com` | Translation, summaries, the project chat |

## What the phase file's tables got wrong

Where this file and `phases/42-foundry.md` disagree, this file is right.

| Phase file | Found |
|---|---|
| Under 500 MB and under 5 h per file | Microsoft publishes three limits for the same request. The strictest, and the one the MAI page points to, is **2 h and 250 MB** ([Limits](#limits)). |
| MAI-Transcribe-2.5 is generally available | The catalog says **Lifecycle: Preview** (version 2026-12-03). The MAI page doesn't say either way. |
| The diarization length is in a note that a summarising fetch drops | The note **isn't published**. The page refers to it twice, but it is missing from the markdown, the HTML, and the German, French and Japanese pages. |
| Whether `words[].text` carries punctuation is unknown | The REST reference: "The recognized word, including punctuation." Microsoft's own LLM Speech sample has words without it, so FY2 still checks MAI. |
| Whether MAI takes `profanityFilterMode` is unknown | Microsoft's feature table ticks profanity filtering for MAI-Transcribe-2. It isn't in MAI's parameter table. FY2 checks 2.5. |
| `MODEL_PRICES` fit Foundry | Only for a **Global** deployment. **US Data Zone costs 1.1 times as much**, on every kind of token. And `MODEL_PRICES` had Sonnet 5.5's cache reads at $0.20 until 2026-12-15; the price is **$0.10** ([Price](#price)). |
| The Foundry SDK's licence is Apache-2.0 | 1.x is. **0.6.0 is MIT.** |
| The notices gain `@opentelemetry/api` | 0.6.0 depends on it, but the client never imports it, so the build doesn't bundle it. `npm run notices` lists what is bundled. |
| FY1's list of Claude headers | One is missing: `x-stainless-helper-method`, on streamed requests ([Headers](#headers-from-a-browser)). |

## Transcription: MAI-Transcribe-2.5

### Request

```
POST https://<resource>.cognitiveservices.azure.com/speechtotext/transcriptions:transcribe?api-version=2025-10-15
Header: Ocp-Apim-Subscription-Key: <key>      (or Authorization: Bearer <Entra token>)
Body:   multipart/form-data: `audio` (the file) and `definition` (a JSON string)
```

Synchronous: the reply is the transcript. MAI is chosen by name and isn't deployed. `2025-10-15` is the newest API
version with a reference page.

| Field of `definition` | Values | Notes |
|---|---|---|
| `enhancedMode.enabled` | `true` | Required. Without it, Azure's default model runs. |
| `enhancedMode.model` | `"MAI-Transcribe-2.5"` | Required |
| `enhancedMode.modelOptions.timestamps` | `"word"`, `"segment"`, `"none"` | Default `none` |
| `enhancedMode.modelOptions.transcribeStyle` | `"verbatim"`, `"clean"` | Default `verbatim` |
| `diarization.enabled` | `true`, `false` | Default `false` |
| `diarization.maxSpeakers` | 2–35 | **Not in MAI's table.** Fast transcription's, with the range from the Python sample. **MAI refuses a request that has it** (FY2, 2026-12-16): the error says that it doesn't support `maxSpeakers` yet. Not sent. |
| `phraseList.phrases` | strings | "Up to 10,000 words" for 2.5 |
| `locales` | one code from [the list](#languages) | Default: automatic. "A very strong hint": only when certain. |
| `profanityFilterMode` | `None`, `Masked`, `Removed`, `Tags` | **Not in MAI's table.** Fast transcription's, default `Masked`. |
| `channels` | – | MAI doesn't do separate channels. Not sent. |

**What DeScribe sends** (`src/providers/transcription/foundry/request.ts`; MAI accepts it without `phraseList`, as Verify
sends it; the rest is FY2):

```json
{
  "locales": ["nb"],
  "diarization": { "enabled": true },
  "phraseList": { "phrases": ["DeScribe"] },
  "profanityFilterMode": "None",
  "enhancedMode": {
    "enabled": true,
    "model": "MAI-Transcribe-2.5",
    "modelOptions": { "timestamps": "word", "transcribeStyle": "verbatim" }
  }
}
```

- `locales` only for a language chosen in Setup, and `phraseList` only with a glossary.
- Never `maxSpeakers`, so Setup doesn't ask for the number of speakers with Foundry.
- The file has a fixed name, never the recording's own. The desktop app sends `audio.wav`, or `audio.ogg` for Ogg Opus. The HTML
  file sends `audio.wav` (`audio/wav`), `audio.mp3` (`audio/mpeg`), `audio.flac` (`audio/flac`) or `audio.ogg` (`audio/ogg`), by
  the file's first bytes.
- 408, 429 (not the daily limit), 500, 502, 503, 504 and a broken connection are sent again after 5 s, then after 30 s.

**What Verify sends** (`verify.ts`): one second of silence, as a 16 kHz mono WAV, with `"locales": ["en"]` and the rest as above. Any
200 passes. It is sent once, and ended after 30 s without an answer. MAI accepts the silence (FY6, 2026-12-15), so it doesn't count as `EmptyAudioFile`. No page says what a resource in a
region without MAI answers.

### Reply

`durationMilliseconds`; `combinedPhrases[]` (`text`); `phrases[]`:

| Field | Notes |
|---|---|
| `offsetMilliseconds`, `durationMilliseconds` | integers |
| `text` | display form: punctuated, capitalised |
| `words[]` | `text`, `offsetMilliseconds`, `durationMilliseconds`. Only with word timestamps. No confidence per word. |
| `speaker` | integer, only with diarization, "without particular order". MAI-Transcribe-2's sample starts at 0, fast transcription's at 1. |
| `locale` | `en` in MAI-Transcribe-2's sample; `en-US` and `en-us` in samples of Azure's other models. `normalizeLanguage` handles all three. |
| `confidence` | 0 in MAI-Transcribe-2's sample. Don't use it. |

### Limits

| Source | Longest | Largest |
|---|---|---|
| REST reference, `audio` (2025-10-30). The MAI page points here for its limits. | under 2 h | under 250 MB |
| Catalog, MAI-Transcribe-2.5 | 2 h | 300 MB |
| Quotas page, fast transcription (2026-12-11) | under 5 h | under 500 MB |

- **With diarization**, which every DeScribe request has on: the MAI page says it "supports shorter recordings" and gives no
  figure. The quotas page's 240 minutes is for batch transcription.
- **What users report** on Microsoft Q&A (not documentation). In September 2026, MAI-Transcribe-**2** with diarization
  failed from 15 minutes for one user and above about 32 minutes for another, while the same files worked without it. The
  second user's 47-minute file worked ten days later. On 2026-12-14 someone reported a 3-hour file working with
  diarization on **2.5**.
- **The HTML file sends the whole file in one request,** up to 2 h and 249,000,000 bytes (Phase 44). FH3 checks that length.
- **The desktop app sends at most 1 h per request** (except Ogg Opus, which goes whole) and cuts longer recordings into parts (the phase file's decision 15), well
  inside 2 h and 250 MB: 1 h of 16 kHz mono 16-bit WAV is 115 MB. Each reply numbers its speakers on its own, and
  Microsoft documents no way to carry speakers from one request to the next.
- **Quota per resource:** 600 requests a minute, shared with fast and batch transcription. For 2.5 also **100 hours of
  audio a day, reset at 00:00 UTC**. Both can be raised on request. The free tier (F0) has no fast transcription.
- **Asking for more hours:** the *Foundry Tools Quota Increase Request* form (`aka.ms/foundry-tools-quota-increase`), with a
  work email address and the figures for MAI-Transcribe-2.5 in **Justification**.
- **Glossary:** 10,000 words in total. No limit per phrase and no forbidden characters are published.

### Audio

- **Formats:** WAV, MP3, FLAC, Ogg-Opus (the MAI page). The catalog lists only the first three.
- **Mono:** "Diarization is only supported on single-channel (mono) audio" is on the *Fast transcription* page, in its
  Python and Java versions only. *Configure language identification and diarization* says it too. Stereo is merged to mono
  unless `channels` is set, so a stereo Ogg Opus may still get speakers (FY3). Stereo MP3 and WAV do: FH2, [below](#from-file).

### Languages

MAI-Transcribe-2.5's 65 codes. `normalizeLanguage` returns each one unchanged.

`af` `ar` `as` `az` `bg` `bn` `bs` `ca` `cs` `cy` `da` `de` `el` `en` `es` `et` `fa` `fi` `fil` `fr` `gl` `gu` `he` `hi`
`hr` `hu` `hy` `id` `is` `it` `ja` `jv` `kk` `kn` `ko` `lt` `lv` `mk` `ml` `mr` `ms` `my` `nb` `ne` `nl` `or` `pa` `pl`
`pt` `ro` `ru` `sk` `sl` `sr` `sv` `sw` `ta` `te` `th` `tr` `uk` `ur` `vi` `yue` `zh`

Against the languages Setup offers for ElevenLabs:
- **Norwegian** is `no` there and `nb` here, so `languages.ts` maps it: DeScribe keeps `no` and sends `nb`.
- **Belarusian** (`be`) isn't one of MAI's.

### Regions

`centralindia`, `centralus`, `eastus`, `northeurope`, `southeastasia`, `swedencentral`, `westeurope`, `westus`, `westus2`.
Claude is in fewer: see [Regions for both](#regions-for-both).

### Errors

- **Two body shapes.** The front end sends JSON, `{"error":{"code","message"}}`, where the code can be the status as a
  string (`"401"`), and the documented form can nest an `innerError.code` such as `AudioLengthLimitExceeded`,
  `InvalidAudioFormat`, `EmptyAudioFile`, `NoLanguageIdentified` or `QuotaViolation`. Errors passed on from MAI are
  **prose around JSON** (from the Q&A reports):
  `MAI service returned an error: ServiceUnavailable - {"error":{"code":"diarization_unavailable","message":"…"}}`.
  The parser must accept both.
- **408, 500 and 503** are what users got when diarization failed on a long recording, after the upload. The message
  shouldn't blame the connection.
- **The daily audio limit's 429** has no documented body, so nothing says how to tell it from a rate limit (decision 13).
  FY7 can't easily provoke it. Until one is seen, treat a 429 as `quota` only if its text mentions a daily or audio limit.
- **Retry** (Microsoft): 429, 500, 502, 503, 504. Not 400, 401, 422.

### Price

$0.10 an hour of audio (the catalog; Microsoft AI's page calls it a limited-time price).

### Privacy

From *Data, privacy, and security for Speech to text* (2026-11-30), for PRIVACY.md (task 10):
- Fast transcription, MAI included, "doesn't store audio input or transcription output after it returns the response".
- "Processing stays in the Speech resource's region or data zone."
- Diarization extracts voice characteristics to tell speakers apart, and discards them when it finishes.

### CORS

Checked 2026-12-15 without a key, on Microsoft's **regional** hosts (`swedencentral` and
`eastus.api.cognitive.microsoft.com`), which serve the same path. No `<resource>.cognitiveservices.azure.com` host was
tried, since that needs a resource.

- `OPTIONS` from `Origin: http://tauri.localhost` asking for `ocp-apim-subscription-key`: 200,
  `access-control-allow-origin: *`, `access-control-allow-methods: POST`, and the header allowed.
- `POST` without a key (`swedencentral`): 401 with `access-control-allow-origin: *` and `access-control-expose-headers:
  Operation-Location,Location,Apim-Request-Id`. So the page can read an error's body and its `apim-request-id`, but not `Retry-After`.

**On the user's own resource** (`<resource>.cognitiveservices.azure.com`, 2026-12-15): Verify's transcription request from
`http://tauri.localhost` got its 200, so the host allows the app's origin and the key's header. A real run sends the same header to
the same address.

**From the HTML file,** whose origin is `null`, both of the resource's hosts allow DeScribe's requests: FH1, [below](#from-file).

## Claude in Foundry

### Request

`POST https://<resource>.services.ai.azure.com/anthropic/v1/messages`: the Anthropic Messages API, with replies in its
standard format. `/v1/messages/count_tokens` is there too.

| | |
|---|---|
| **Auth** | `x-api-key` or `api-key` with the resource's key, or `Authorization: Bearer` with an Entra token (`az account get-access-token --resource https://ai.azure.com`), for a role such as *Foundry User* or *Cognitive Services User* |
| **`model`** | The **deployment name**: the model's id unless it was renamed when deployed. It can't be changed later. |
| **Not supported** | Server-side `fallbacks`, the Models API, Message Batches, the Admin API, the advisor tool. The skill's table adds mid-conversation system messages and tool changes. DeScribe uses only `fallbacks`, which decision 9 leaves out. |
| **Headers in replies** | `request-id` and `apim-request-id`. No `anthropic-ratelimit-*`. |
| **Errors** (Anthropic's page) | 401: wrong key. 403: missing role. 429: rate limit. "Deployment not found": wrong deployment name, or not available in the region. |

### Hosting and data

| | Version 1: hosted on Anthropic | Version 2: hosted on Azure |
|---|---|---|
| Runs on | Anthropic's infrastructure | Azure, in a service Anthropic operates |
| Deployment types | Global Standard | Global Standard, US Data Zone Standard |
| Sonnet 5.5, Opus 5.5 | generally available | generally available; the default in the portal |

- **The user can choose version 1** under *Custom settings*. Nothing DeScribe reads says which one a deployment is, so it
  can't promise "on Azure". USER_GUIDE should say to keep *Hosted on Azure*.
- Version 2: prompts and replies are processed on Azure, and retained content (content flagged for safety review) is stored
  there. Operational data without prompts or replies (classifier scores, identifiers, usage and billing) is stored on
  Anthropic's systems outside Azure.
- Anthropic is an independent processor for Microsoft, and its data use terms apply.
- A Global deployment isn't tied to the resource's region. US Data Zone keeps inference in the United States. There is no
  EU data zone for Claude.
- **Microsoft's page** (*Data, privacy, and security for Claude*) says the same for both versions: Anthropic is "the seller and
  operator" and an independent processor, under its Commercial Terms and data processing addendum. On version 2, prompts and
  outputs "never leave Azure"; on version 1 they may be processed outside Azure. Microsoft may share contact, transaction
  and usage information with Anthropic. It states no retention period.

### Deploying it

For USER_GUIDE, from *Use Claude models in Foundry*. Not tried: no resource yet.

- In the portal: **Build → Catalog → Model Catalog**, a Claude model, **Deploy**. **Default settings** gives version 2, *Hosted on
  Azure*. **Custom settings** has the version, the deployment's name and the region scope (Global or Data Zone).
- It needs a pay-as-you-go subscription with a payment method, access to Azure Marketplace, and the Contributor or Owner
  role on the resource group. Free trial, student, credits-only and Cloud Solution Provider subscriptions can't deploy it.
- A subscription with zero data retention can get a 400, "Data retention required", for some Claude models.

### Price

Billed through the Azure Marketplace in Claude Consumption Units: usage is rated in dollars at Anthropic's standard prices,
then converted at $0.01 a unit. Dollars per million tokens, from Anthropic's pricing page:

| | Input | Output | Cache read | Cache write (5 min) |
|---|---|---|---|---|
| Sonnet 5.5 | 2 | 10 | **0.10** | 2.50 |
| Opus 5.5 | 4 | 20 | 0.20 | 5 |

- The prices in `models.ts` agree. Until the audit of task 3 they had Sonnet 5.5's cache reads at 0.20, which overstated the chat's
  cost in both builds.
- **US Data Zone: 1.1 times every price.** DeScribe doesn't know the deployment type, so its estimate is 9% low there.
  An organisation's negotiated discount isn't in it either.

### Rate limits

Default limits, per model, **shared by the whole Azure subscription**. Tokens read from the cache don't count.

| Subscription | Requests a minute | Uncached input tokens a minute | Output tokens a minute |
|---|---|---|---|
| Enterprise, MCA-E | 10,000 | 10,000,000 | 2,000,000 |
| Pay-as-you-go | 40 | **40,000** | **8,000** |
| Free trial | 0 | 0 | 0 |

Pay-as-you-go is tight for DeScribe: one request may ask for 16,000 output tokens, and the chat can send well over 40,000
input tokens. Expect 429s there. USER_GUIDE should name the limits and that an increase can be requested.

### Regions for both

Decision 5 needs one region with MAI-Transcribe-2.5 and Claude hosted on Azure. From Microsoft's tables (Claude's is dated
2026-11-24):

| Region | MAI-Transcribe-2.5 | Opus 5.5 on Azure, Global | Sonnet 5.5 on Azure |
|---|---|---|---|
| `swedencentral` | yes | yes | **not listed** |
| `eastus`, `centralus`, `westus` | yes | yes | US Data Zone only |
| `westeurope`, `northeurope`, `westus2`, `centralindia`, `southeastasia` | yes | no | no |

So a shared region exists: **Sweden Central is the only one in Europe**. Microsoft contradicts itself on Sonnet 5.5: the
region table has no Global deployment hosted on Azure, while the models page and the quotas page say there is one. FY5
settles it.

### The SDK: `@anthropic-ai/foundry-sdk` 0.6.0

Tried on 2026-12-15 in a scratch copy of the app. `package.json` is unchanged until task 3 adds the client. Install it as
`~0.6.0`.

- **One copy of `@anthropic-ai/sdk`:** `npm ls @anthropic-ai/sdk` shows 0.133.0, deduplicated. The lock file gains only the
  package and `@opentelemetry/api` 1.10.0 (until now a package only Vitest could use).
- **It runs in a browser** (Chromium 156, from `http://tauri.localhost`): `messages.countTokens` and
  `beta.messages.stream` both work against a local server.
- **Options:** `apiKey` or `azureADTokenProvider` (`() => Promise<string>`, called for every request), never both;
  `resource` or `baseURL`, never both; and the base client's `fetch`, `maxRetries`, `timeout`, `defaultHeaders`.
  `dangerouslyAllowBrowser: true` is required with a key; a token provider sets it.
- **Address:** `resource: 'contoso'` gives `https://contoso.services.ai.azure.com/anthropic/v1/messages`. The `beta`
  methods add `?beta=true`, so e2e mocks and URL checks must allow a query.
- **Errors match DeScribe's classes.** `toProviderError` sorted 400, 401, 403, 404, 429, 500, an abort and a network failure
  correctly, and read the message from an Azure-shaped body (`{"error":{"code","message"}}`).
- **Types:** `AnthropicFoundry` extends `Anthropic` but can't be assigned to it: its `models` is `undefined`, and its
  `messages` and `beta.messages` have no `batches`. Code that takes either client asks for the part it uses
  (`ClaudeClient` in `claudeService.ts`).
- **Size:** 3.1 kB more in the desktop bundle (0.9 kB gzipped). Behind `__DESKTOP__`, the web build contains none of it:
  no `AnthropicFoundry`, no `services.ai.azure.com`. *Until Phase 44 (D70): the HTML file has it too since 2026-12-28.*
- **Licence:** MIT.

#### Headers from a browser

For FY1's preflight, as Chromium sent them, with SDK 0.133.0:

```
access-control-request-headers: anthropic-dangerous-direct-browser-access,anthropic-version,content-type,x-api-key,
  x-stainless-arch,x-stainless-helper-method,x-stainless-lang,x-stainless-os,x-stainless-package-version,
  x-stainless-retry-count,x-stainless-runtime,x-stainless-runtime-version,x-stainless-timeout
```

`x-stainless-helper-method` comes with `stream()` only. `anthropic-version` is `2023-06-01`. A request with `betas` would add
`anthropic-beta`; Foundry's has none.

**CORS on this host:** allowed for Verify's `count_tokens` request from `http://tauri.localhost` (2026-12-15), which sends these
headers except `x-stainless-helper-method`. A streamed `/v1/messages` request from that origin is still to be seen (FY1).

## Live checks

With the maintainer's resource and key, given at the time (AGENTS.md *External APIs*). What each one checks in full is in
[the phase file](../phases/42-foundry.md#live-checks). **Colleagues get Foundry in the desktop app once FY1–FY4 pass,** and in the
HTML file once FH3, FH4, FY2 and FY4 do.

| Id | Check | Result |
|---|---|---|
| FY1 | CORS on both hosts, then both real requests from the app | **In part** (the maintainer, 2026-12-15, a debug build with the shipped CSP): Verify passes both halves, with `Origin: http://tauri.localhost` on the requests. So both hosts allow the app's origin, and the CSP lets them through. *Left:* a transcription and a streamed Claude request (a translation, summary or question) from that build. |
| FY2 | The resource's key on the speech host; `maxSpeakers` and `profanityFilterMode` with MAI; the reply's `speaker`, `locale` and punctuation in `words` | **In part** (2026-12-15): the resource's key works on the speech host, and MAI accepts `profanityFilterMode: "None"` (Verify sends it). **MAI refuses `maxSpeakers`** (the maintainer, 2026-12-16), so it isn't sent. *Left:* whether it honours the filter mode, and the reply's shape. |
| FY3 | 30 min, 1 h and just under 2 h in one request, with diarization; then a 3-hour recording in parts, with and without speaker clips | *Pending*. It sets the length of the parts, and shows whether speakers match across them. |
| FY4 | Claude through `AnthropicFoundry`: structured output, effort, thinking, caching, streaming, tools, `countTokens`; what a reply's `model` names | **In part** (2026-12-15): `countTokens` works. *Left:* the rest. |
| FY5 | One resource serves both, with Claude hosted on Azure: Sweden Central, then East US. Try Sonnet 5.5 as a Global deployment | **In part** (2026-12-15): one resource serves both. *Left:* record its region, the Claude model, and that the deployment is hosted on Azure ([Regions for both](#regions-for-both)). |
| FY6 | Verify's one second of silence passes and costs about nothing; what a region without MAI answers | **In part** (2026-12-15): the silence passes. *Left:* its cost on the bill, and a region without MAI. |
| FY7 | A wrong key, endpoint and deployment name, and a resource limited to some networks, give decision 13's messages | *Pending*. Speech, wrong key: 401 with the JSON body, seen without a key. |
| FY8 | A long glossary is accepted and helps | *Pending* |

### From `file://`

For the HTML file (Phase 44, D70). **FH1 and FH2 decided that the phase goes ahead** (2026-12-28). What each one checks in
full is in [its phase file](../phases/44-foundry-html.md#live-checks).

| Id | Check | Result |
|---|---|---|
| FH1 | From `file://`, in Edge and in Chrome: a transcription, `count_tokens` and a streamed `/v1/messages?beta=true`; the `access-control-allow-origin` of each | **Passes in Chrome 159 and Edge 159** (the maintainer, 2026-12-28, from `file://`, origin `null`): in each, all three requests got a 200 that the page could read, and the stream arrived in pieces. In Edge, a mono MP3 of 0:20 took 1.2 s and came back with word times. `access-control-allow-origin` is `*` on all three preflights and all three replies, read in the browser's tools. |
| FH2 | Speakers in a stereo interview against the same in mono, as MP3 and WAV; also FLAC and Ogg Opus. One browser is enough | **Passes** (the maintainer, 2026-12-28, Chrome 159): a truly stereo recording of 1:41 with 2 people, as six files. Each gave the same 2 speakers, with the same shares (59% and 41%) and 21 changes of speaker, stereo and mono alike. So stereo doesn't lose the speakers. |
| FH3 | How long a whole file with speakers can be: 30 min, 1 h, just under 2 h | *Pending* |
| FH4 | Translation, a summary and the chat with Claude in Foundry, in the built HTML file | *Pending* |
| FH5 | Verify and a transcription on a work laptop, on the company network | *Pending* |

**Running the probe** (`scripts/spikes/foundry-probe.html`). It sends what DeScribe sends, once and without repeats. The recordings go
to your own Azure resource and cost a little ([Price](#price)), so use ones that you may send there.

1. Double-click the file, so that its address starts with `file:`. Enter the endpoint, the key and a Claude deployment's name. The
   page saves nothing: copy the results before closing or reloading it.
2. **FH1, in Edge and again in Chrome.** Press F12, open **Network** and tick **Disable cache**, or the browser may skip a preflight.
   Choose a short recording and press **Run FH1**.
   - Each line says two things: **CORS**, which decides the phase, and what became of the **request**. A 401, 404 or 429 with
     "CORS: allowed" is a wrong key, a wrong deployment name or a limit. Put it right and run again: FH1 passes when all three work.
   - A page can't see why there was no reply, so "inferred" marks a conclusion. The probe then sends one more request with a made-up
     key, and a 401 for that one in Network is expected. The Console has the browser's exact
     reason: only "blocked by CORS policy" there makes it a refusal, since a connection that drops looks the same to the page.
   - For the preflight and the reply of each request, read `access-control-allow-origin` under **Response Headers** and add it as a
     note, such as "count_tokens preflight allow-origin = *". The *request* headers hold the key: no screenshots, HAR files or "Copy
     as cURL".
3. **FH2, in one browser.** Start from an interview of some minutes that was recorded in stereo, best with the people on different
   sides. A mono recording saved as stereo proves nothing. `ffprobe` says which it is. Make the six files from it:
   ```
   ffmpeg -i interview.wav -t 300 -ac 2 stereo.wav
   ffmpeg -i stereo.wav stereo.mp3
   ffmpeg -i stereo.wav -ac 1 mono.wav
   ffmpeg -i mono.wav mono.mp3
   ffmpeg -i mono.wav mono.flac
   ffmpeg -i mono.wav -c:a libopus mono.ogg
   ```
   Choose all six, enter how many people speak, and press **Run FH2**. Open the turns under each file to see whether the right person
   says each one. They are only on the screen. Add what you find as a note.
4. **Copy results**, and put them in the table above. The key, the resource, the deployment, file names and what was said are left
   out of them, but read them through first.

## Verification log

| ID | Question | Result | Date |
|---|---|---|---|
| T1-1 | Is MAI's diarization length limit published? | **No** (see [Limits](#limits)) | 2026-12-15 |
| T1-2 | Does 0.6.x work with `@anthropic-ai/sdk` 0.133 in a browser, with one copy? | **Yes** | 2026-12-15 |
| T1-3 | Does the Foundry SDK stay out of the web build behind `__DESKTOP__`? | **Yes** | 2026-12-15 |
| T1-4 | Do Anthropic's Foundry prices match `MODEL_PRICES`? | **Yes for Global, except Sonnet 5.5's cache reads** (corrected the same day); US Data Zone is 1.1 times | 2026-12-15 |
| T1-5 | Do the regional speech hosts answer a preflight from the app's origin? | **Yes**, on both tried | 2026-12-15 |

## Sources

Read 2026-12-15. The date in brackets is the page's own last update.

- Microsoft Learn:
  [MAI-Transcribe](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/mai-transcribe) (2026-12-03),
  [Fast transcription](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/fast-transcription-create)
  (2026-11-30),
  [Transcriptions - Transcribe](https://learn.microsoft.com/en-us/rest/api/speechtotext/transcriptions/transcribe?view=rest-speechtotext-2025-10-15)
  (2025-10-30),
  [Quotas and limits](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/speech-services-quotas-and-limits)
  (2026-12-11),
  [Speech regions](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/regions),
  [Language identification and diarization](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/configure-language-identification-diarization),
  [Speech to text: data, privacy, and security](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/speech-service/speech-to-text/data-privacy-security)
  (2026-11-30),
  [Claude models in Foundry](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/claude-models)
  (2026-11-24),
  [Region availability](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-from-partners#region-availability-by-deployment-type)
  (2026-11-24),
  [Claude quotas](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/claude-models-quotas-limits),
  [Use Claude models in Foundry](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-claude)
  (2026-11-24),
  [Data, privacy, and security for Claude](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/claude-models/data-privacy)
  (read for task 10, through a summarising fetch).
- Microsoft's models: [MAI-Transcribe-2.5 in the catalog](https://ai.azure.com/catalog/models/MAI-Transcribe-2.5),
  [MAI-Transcribe-2's model card](https://microsoft.ai/pdf/MAI-Transcribe-2-Model-Card.pdf) (the sample reply; 2.5 has no card
  at that address).
- Microsoft Q&A (users' reports):
  [503 above 32 minutes](https://learn.microsoft.com/en-us/answers/questions/5994805/mai-transcribe-2-diarization-returns-503-on-audio),
  [failures from 15 minutes](https://learn.microsoft.com/en-us/answers/questions/5995065/mai-transcribe-2-speaker-diarization-fails-on-reco).
- Anthropic:
  [Claude in Microsoft Foundry](https://platform.claude.com/docs/en/build-with-claude/claude-in-microsoft-foundry),
  [Pricing](https://platform.claude.com/docs/en/about-claude/pricing#claude-in-microsoft-foundry-pricing); the `claude-api`
  skill (`shared/platform-availability.md`).
- npm: [`@anthropic-ai/foundry-sdk`](https://www.npmjs.com/package/@anthropic-ai/foundry-sdk) 0.6.0, its installed source.
