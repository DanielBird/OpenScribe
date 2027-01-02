# Decision log

Short records of decisions that shape the build. Add new entries at the bottom. Do not rewrite old ones: if a
decision changes, add an entry that replaces the earlier one and mark the earlier one *Superseded by Dn*.

## Product decisions (agreed with the product owner, 2026-10-13)

### D1 — Vue 3 + TypeScript, compiled to a single HTML file
- **Decision:** Vue 3 (Composition API) + TypeScript strict + Vite + `vite-plugin-singlefile`. Pinia for state.
  Plain scoped CSS, no UI kit, no CDN.
- **Why:** The UI has real interactive state across three steps: the job lifecycle, a glossary editor, and a
  transcript that stays in sync with audio playback. Upcoming features (provider choice, AI audit) add more. A
  framework avoids hand-written DOM updates. The maintainer knows Vue. The framework adds about 35 KB, which
  doesn't matter for a single shared file.
- **Consequence:** No vue-router. Navigation is one `step` value in a store, so there are no URL concerns on
  `file://`.

### D2 — No audio chunking
- **Decision:** Upload each file whole. Before uploading, reject files over **3 GB** or **10 h** with a clear
  message.
- **Why:** ElevenLabs accepts these sizes in one request. Splitting would give each chunk independent speaker IDs
  ("Speaker 1" in chunk 2 might not be "Speaker 1" in chunk 1) and would complicate timestamps.
- **Consequence:** No chunk-length setting in the UI.

### D3 — API keys: "Remember keys on this computer" opt-in
- **Decision:** Ticked → the keys are stored in `localStorage`. Unticked → they are stored in `sessionStorage`
  (survives a reload, cleared when the tab closes or goes to another page). One checkbox, under **Key storage** in Settings (D27),
  applies to the ElevenLabs, Claude, Gemini and Foundry (D70) keys together. A key typed in the Translate dialog follows it.
- **A tab uses one place** (2026-12-26; security audit SEC-1): if its `sessionStorage` has any key, it reads only that and
  the box starts unticked. Otherwise it reads `localStorage`, and the box starts ticked if a key is there. Starting moves no
  key: only the user's own tick or untick does. Before, a key in `localStorage` won, ticked the box and moved the others
  there, so another local file could plant one to expose the unticked ones.
- **Unticked keys survive only a reload** (2026-12-26): when the page opens in any other way, the HTML file deletes the keys in
  its `sessionStorage` before reading any. A page opened by another local file starts with a copy of that file's
  `sessionStorage`, so the file could plant a key there that replaced a remembered one, with the box unticked. The browser
  says how the page was opened. A tab that it discarded to save memory counts as reloaded.
- **Remembered keys that a tab doesn't show** are kept when the user ticks the box, and then appear in the empty fields.
  **Forget all keys** is offered while there are any. Unticking, and entering a key for the same provider with the box
  unticked, delete them: unticked means that they aren't on the computer.
- **Why:** Balances convenience and safety. Users decide. One setting instead of one per key (2026-10-14): the
  risk is the same for every key, and one choice is simpler.
- **Consequence:** The help text must warn that in Chromium, every HTML file opened from disk shares the same
  storage, so another local HTML file could read a remembered key, or replace it.
- **What remains in the HTML file** (accepted by the maintainer, 2026-12-26). It is meant to be convenient, and sensitive
  interviews belong in the desktop app. Settings, the user guide and PRIVACY.md say so. Another local file can:
  - read the last transcript, the projects' cached text, the glossary and the settings;
  - use the saved handle to the project folder, without a prompt while DeScribe has access. Reading was tested; writing
    wasn't. Afterwards the browser asks first;
  - plant a key that a tab with no key of its own then uses, such as a new tab. The box is then ticked too;
  - read or replace unticked keys, if it is opened in DeScribe's own tab;
  - replace the settings, such as the name of the Foundry resource, so that recordings, text and the Foundry key go to someone
    else's (accepted on 2026-12-28; D70).
- **Declined** (2026-12-26): encrypting with a passphrase, a switch for keeping transcripts, unticked keys in memory only, and
  no longer saving the folder's handle, which would lose **Reconnect** and the recent projects.
- If `localStorage` is full, a ticked key stays in the tab. After a reload that tab shows only the keys kept there; the
  remembered ones are back in a new tab.
- **The desktop app** keeps its keys elsewhere from Phase 43, and its checkbox comes ticked: D67.

### D4 — Clean verbatim transcripts, fixed
- **Decision:** Always send `no_verbatim=true` and `tag_audio_events=false`, plus `diarize=true` and
  `timestamps_granularity=word`. The UI does not expose these options.

### D5 — Setup options
- **Decision:** Language dropdown (Auto-detect *(default)* / English / German / French). Optional "Number of
  speakers" (Auto or 1–32). "Zero retention (Enterprise only)" checkbox, off by default
  (`enable_logging=false`). *Language list widened by D37: Auto-detect and ElevenLabs' 36 most accurate languages.*

### D6 — One glossary list
- **Decision:** A single list, saved to `localStorage` after every edit. Users can paste, edit inline, delete,
  clear all, and copy the list. Terms are sent as ElevenLabs `keyterms` and given to the translation step.
- **Consequence:** Colleagues share glossaries by copy and paste (hence the "Copy list" button).
- *Replaced by D97: a project has its own list, in its folder, and no list is saved on the computer.*

### D7 — Translation on demand from the Output tab
- **Decision:** A "Translate to English" button on the Output tab. The user picks **Claude or Gemini**. A switch
  shows Original or English. The export dialog asks which version to download.
- **Why:** ElevenLabs does not translate. On-demand means users pay for translation only when they need it.

### D8 — Speaker renaming in v1
- **Decision:** Speaker labels can be renamed. The new labels are used in the view and the export. Transcript
  text became editable in Phase 9 (D19).

### D9 — DOCX layout: one paragraph per turn
- **Decision:** A header block (title, source file, duration, date, language/version, speakers, engine), then one
  paragraph per turn: `[HH:MM:SS] Speaker: text`.

### D10 — One file per run; autosave the latest transcript
- **Decision:** Each run handles one file. The latest `TranscriptDoc` (including speaker names and translation) is
  autosaved to IndexedDB. Audio is not stored, so for playback after a reload the user re-attaches the file.
  *One file per run is replaced in part by D92: a session can be made from several files.*

### D11 — Provider abstractions
- **Decision:** A `TranscriptionProvider` interface (only ElevenLabs is implemented now) and an `LlmProvider`
  interface (Claude and Gemini, used for translation now and the AI audit later).

### D12 — Browsers, language, name
- **Decision:** Edge and Chrome (Chromium) are the targets; Firefox is best-effort. The UI is in English. The
  product is named **Describe**. *Name superseded by D35: DeScribe.*

## Technical decisions (made while planning)

### T1 — CSP injected only in production builds
A `<meta http-equiv="Content-Security-Policy">` is added by a small Vite plugin with `apply: 'build'` (the dev
server needs inline modules and HMR websockets). The policy is:
`default-src 'none'; script-src 'sha256-…'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:;
font-src data:; connect-src https://api.elevenlabs.io https://api.anthropic.com https://generativelanguage.googleapis.com
https://*.cognitiveservices.azure.com https://*.services.ai.azure.com; base-uri 'none'; form-action 'none'`.
The last two hosts are for the user's own Microsoft Foundry resource (since 2026-12-28; D70).
The hash is of the app's own inlined script, worked out at each build, so no other script or inline event handler runs
(since 2026-12-26; security audit SEC-7. Before that, `script-src` was `'unsafe-inline'`). Changing the script in the built
file by hand stops the app from starting. Styles still need `'unsafe-inline'`. `'unsafe-eval'` must never be added.
`npm run verify:single-file` checks that `script-src` is exactly that hash.

### T2 — XHR, not fetch, for the transcription upload
`fetch` cannot report upload progress. Files can be gigabytes in size, so users need a progress bar. The XHR is
wrapped in a small injectable `transport` so it can be tested.

### T3 — Normalized tokens between provider and domain
Providers return a `NormalizedTranscription` (a flat token list with speaker IDs and times).
`domain/buildTranscriptDoc` does the segmentation, so the turn-building rules are the same for any future
provider.

### T4 — `TranscriptDoc` held in `shallowRef`
A 3-hour recording has about 25k words. Deep reactivity on that would be slow, so the doc is replaced immutably.

### T5 — Turn IDs are `t1…tN`
IDs are short and deterministic, which keeps translation prompts compact and makes it easy to check that every
ID came back.

### T6 — LLM SDKs
Claude: `@anthropic-ai/sdk` with `dangerouslyAllowBrowser: true`. Gemini: `@google/genai`. If `@google/genai`
cannot be bundled into the single file, or adds more than 1 MB, the fallback is a direct REST call to
`generativelanguage.googleapis.com` (record the change here if it is used).

### T7 — Model lists live in one file
`src/providers/llm/models.ts` lists the selectable models and the defaults: Claude `claude-opus-5-5`
(alternative `claude-sonnet-5-5`), Gemini `gemini-4-hydrogen` (the only one since D65). Changing a model is an
edit in that file alone (D83). *Changed by D95: the models' records and which provider offers each are in `modelFacts.ts`
beside it, and an update also changes `models.spec.ts` and the documents. The steps are in
[reference/model-updates.md](reference/model-updates.md).*

### T8 — zod runs in jitless mode, imported only via `src/lib/zod.ts`
zod 4 speeds up object parsing by compiling code with `new Function`. It checks whether eval is allowed when an
object schema is *constructed* (verified in the zod 4.6.7 source: `allowsEval.value` is read in the
`$ZodObjectJIT` initialiser). Our CSP forbids eval (T1), so that check would log a CSP violation as soon as a
schema module loaded. `src/lib/zod.ts` calls `config({ jitless: true })` and re-exports `z`. Every schema module
imports `z` from there, so the config always runs before any schema is created; calling it from `main.ts` would be
too late. An ESLint `no-restricted-imports` rule blocks importing `zod` (or `zod/*`) anywhere else. Jitless parsing
is slower, but our payloads (one transcript, a few translation batches) are small.

## Later decisions

### D13 — Minimal UI: say it once, show detail only when it's needed
- **Decision** (agreed with the product owner, 2026-10-13): screens stay sparse.
  - **Say each thing once.** If a placeholder, button or label already says it, drop the heading or help text that
    repeats it. *Example:* an "Add terms" heading above a textarea whose placeholder reads "Paste terms — …" is
    one too many; the placeholder is enough.
  - **Show detail only when it's needed.** Show what the next action needs. Put explanations and rarely used
    options behind a `<details>`, and show a warning or error only when it applies.
  - **No on-screen confirmation of what the user can see happen.** *Example:* no "Added 3" when the list visibly
    grows. Screen readers still get it through a visually hidden `aria-live` region.
  - **Short copy.** Labels and buttons are a few words. Help text is one short sentence, and only for controls
    that aren't self-explanatory.
- **Why:** the first UI built from the phase files was too wordy. Colleagues should be able to take in a step at a
  glance.
- **Consequence:** UI text in the phase files is a draft. Agents trim it to fit this decision and note what changed
  in the phase's Handoff. Accessibility (AGENTS.md rule 9) is unchanged: when visible text goes, the accessible
  name or announcement stays.

### D14 — Translation runs in the actions row, not in a dialog
- **Decision** (agreed with the product owner, 2026-10-13): the **Translate to English** dialog only collects the
  choices: provider, model, the key if it's missing, and the one-line data notice. After **Translate**, the dialog
  closes and the Output actions row shows *"Translating… batch 3 of 12"*, a progress bar and **Cancel**. An error
  appears in the same row with **Resume**.
- **Why:** colleagues can keep reading and renaming speakers while a long transcript translates. It also keeps the
  dialog simple: one set of buttons instead of three states.
- **Consequences (D13):**
  - With a translation present, the button reads **Re-translate…** and the same dialog says *"This replaces the
    English translation."*. There is no second "Replace…?" dialog.
  - **Translate** is hidden, not disabled, for English transcripts. *(Changed 2026-12-16 by D68: it is always offered.)*
  - The Original | English switch appears only once a translation exists.
  - The phase file's draft had all three the other way.

### T9 — Claude translation settings: effort `medium`, server-side refusal fallback
- **Effort:** `output_config.effort: 'medium'`, set explicitly (`CLAUDE_EFFORT` in `providers/llm/models.ts`).
  Opus 5.5 can't turn thinking off, so effort is the only control for cost and depth. Its API default is `medium`,
  Sonnet 5.5's is `high`, so setting it keeps both models alike. Chosen by the product owner over `low`.
- **Fallback:** every Claude request sends `fallbacks: 'default'` with the beta header
  `server-side-fallback-2026-07-01`. This follows the `claude-api` skill's default for these models. If a safety
  classifier declines a benign transcript (a false positive), the API re-runs the request on the model Anthropic
  recommends for that refusal category, instead of stopping the translation.
- **Consequences:**
  - `translations.en.model` records the model the user chose, even if a fallback model served a batch.
  - A refusal that survives the fallback is a `refused` ProviderError.
  - The adapter streams (`beta.messages.stream` + `finalMessage`, since Phase 13) and sends only the JSON schema
    from the SDK's `betaZodOutputFormat`, then parses the text itself. Like `beta.messages.parse`, a stream given the
    format's `parse` would parse the text before a refusal could be detected.

### D15 — Speaker colours: Tableau 10, as marks only
- **Decision:** speakers use the Tableau 10 palette (`--speaker-1` … `--speaker-10` in `tokens.css`), cycling after
  ten. The colour appears as a dot before the speaker's name, the Speakers panel swatch and the playing-turn bar and
  tint. Names are drawn in the normal text colour.
- **Why:** chosen by the product owner. Most Tableau 10 colours are below 4.5:1 on white, so they can't be text
  colours. The name identifies the speaker; the colour only helps tell turns apart at a glance.

### D16 — DM Sans as the UI font, bundled
- **Decision:** the UI font is DM Sans (`@fontsource-variable/dm-sans`, dev dependency, `wght.css`: Latin and
  Latin-extended). Vite inlines the woff2 files as `data:` URIs, so the single-file and CSP rules still hold
  (`font-src data:`). The system font stack stays as the fallback, and `--font-mono` is unchanged.
- **Why:** chosen by the product owner.
- **Consequences:** `describe.html` grows by about 75 KB. The `.docx` export stays Calibri, because DM Sans is not
  installed on colleagues' machines.

### D17 — Speaker column: a fixed 10rem in every turn
- **Decision** (agreed with the product owner, 2026-10-14): each turn lays out its own two columns, and the speaker
  column is always 10rem. The turn list is a plain column of turns. Before, it was one grid whose speaker column was
  as wide as the longest name (up to 12rem), and every turn used it through `subgrid`.
- **Why:** Phase 8 timed a 3-hour transcript (2,209 turns).
  - **Before:** each rename keystroke re-laid out the whole shared grid. Once the typed name became the longest, each
    keystroke also widened the column and re-wrapped every paragraph: 58–100 ms per keystroke at full speed, and
    300–420 ms at 4× CPU throttling.
  - **After:** mean 19 / max 28 ms, and 113 / 190 ms at 4×.
  - **Tried and rejected:**
    - `content-visibility: auto` on turns: a contained turn can't be a subgrid, and it clipped the playing-turn bar.
    - `content-visibility: auto` on the text only: rename and scrolling both got slower.
- **Consequences:**
  - Short names leave a wider gap before the text.
  - Names longer than 10rem wrap, as before.
  - Narrow windows still stack the timestamp, speaker and text.
- **Changed** (product owner, Phase 9, 2026-10-14): from 12rem to 10rem. The timings above were measured at 12rem.

### D18 — Storage migration policy
- **Decision:** stored data keeps the `describe.v1.*` keys and the `describe-v1` IndexedDB database. A change to the
  shape of stored data needs one of these, plus an entry here:
  - a new namespace (`describe.v2.*`, `describe-v2`); or
  - a migration function in `src/storage/` that upgrades the old shape when it's read.
- **Why:** in Chromium, every HTML file opened from disk shares one storage. Colleagues' glossaries, settings and
  remembered keys carry over to each new release, and an older release may still open data a newer one wrote.
- **Consequences:**
  - Readers validate what they load and fall back to defaults, never repair it (already true: `PrefsSchema` falls
    back field by field, and `TranscriptDocSchema` ignores a doc that doesn't match).
  - A new optional preference with a default isn't a shape change.
  - Details: [RELEASING.md](RELEASING.md#saved-data-across-versions).
  - Fields a reader doesn't know: D38.
  - The project folder's files, since 1.1.0: D40.

### T10 — The dev-only npm-audit advisories are accepted
`npm audit` reports 15 moderate findings from two advisories, reached through ESLint, typescript-eslint and
`@vue/test-utils`. `npm audit --omit=dev` is clean.
- **Accepted** (checked 2026-11-08): neither is reachable here, and nothing from them ships.
  - `minimatch` below 11.0.1 (GHSA-g3hv-75wg-m249, a denial of service through crafted patterns): ESLint only ever
    sees the project's own globs.
  - `glob` 9.0.0 to 14.0.1 (GHSA-3g3m-2fjr-6pw4, a cancelled walk keeps running): only js-beautify's command-line
    tool imports it, and `@vue/test-utils` uses js-beautify as a library.
- npm's only fix is a set of downgrades, such as ESLint 10 to 9.39.5 and `@vue/test-utils` to 2.4.11. The latest
  ESLint still requires `minimatch` 10, and the latest js-beautify requires `glob` 13.
- Check again when either package updates. Once they accept `minimatch` 11 and `glob` 14, `npm update` should clear
  these.
- The `braces` advisory (GHSA-vfj7-8cjw-p6xm) accepted here on 2026-10-14 is no longer reported.

### D19 — Turn text is editable
- **Decision** (agreed with the product owner, 2026-10-14): an **Edit text** button on the Output tab turns each
  turn's text into a plain text box. Only the text changes: speakers, timestamps and turns stay as they are.
  Enter finishes a turn, and text has no line breaks. This replaces the last sentence of D8.
- **Why:** colleagues need to fix misheard words and names before passing a transcript on.
- **Consequences:**
  - `Turn.text` is overwritten. `Turn.words` keep the machine transcription and no longer match an edited turn.
    Anything that later reads `words` (word highlighting, the AI audit F1) must allow for that.
  - No change to the stored shape, so D18 doesn't apply.
  - An English translation is not updated or flagged when the original changes. Users translate again if needed.
    *Changed by D39: a turn changed since it was translated is marked, and only those turns are translated again.*
  - Splitting and merging turns, and undo across turns, stay in future.md F3. *Giving a turn to another speaker: D69.*

## Release 2: Projects (agreed with the product owner, 2026-10-15)

The architecture is in [PROJECTS.md](PROJECTS.md). Its §2 lists every agreed point (A1–A18); the entries below
summarise them.

### D20 — Projects: a shared folder of transcripts and summaries
- **Decision:** a **project** is a folder that OneDrive (or SharePoint sync) keeps on each researcher's computer. It
  holds `describe-project.json` (name and brief) and, in `sessions/`, one transcript file and one summary file per
  session. Recordings stay out. A session joins a project through **Add to project** on Output: save, translate if
  needed, summarise. A new **Home** page offers two modes, **Transcribe** (Setup → Glossary → Output, unchanged) and
  **Project**. There is no import of older transcripts.
- **Why:** the research team (250–300 hours of interviews and fieldwork) needs every colleague's sessions in one
  place, without a server or IT approval. The transcript is the research object, whatever the number of
  respondents.
- **Consequences:**
  - Summaries are JSON, read only through Describe. Nothing is exported to .docx or .md.
  - Metadata belongs to the session, which lists its respondents. There is no register of respondents.
  - Test recordings stay out of a project unless someone adds them.

### D21 — Session summaries: guided by the brief, in English, regenerated not edited
- **Decision:** one Claude call per session writes a summary: title, synopsis, overview, respondents and their
  details, a finding per research question, themes, key moments and quotes.
  - The project **brief** (research questions, context, the respondent details to extract) guides every summary.
    The agent reuses the theme names the project already uses and adds emergent ones.
  - **Everything is in English.** A German or French session is translated first.
  - The agent extracts respondent details. People are named by their speaker labels, with no automatic
    pseudonymisation.
  - Summaries are **regenerated, never edited**.
- **Why:** consistent themes across sessions, without the upkeep of a fixed codebook; a summary that can't drift
  from its transcript.
- **Consequences:** to fix a summary, fix the transcript, the speaker names or the brief, then **Regenerate**. A
  summary is out of date when its transcript or the brief changes.
- **Changed (maintainer, 2026-10-28):** there are no separate key moments or quote list. Instead, each research
  question's finding and each theme has up to 2 supporting quotes, which are checked as before (T13).
  - A quote then sits next to the claim it supports, so nobody has to match the two up.
  - The summary file's shape changed before release 2 shipped, so D18 needs no migration: `schemaVersion` stays 1.
    Summary files from before the change read as invalid; summarise those sessions again.
    *1.1.0 shipped after this change (D40), so a further change to the summary file needs D18.*
- **Changed (maintainer, 2026-11-22; D60):** summaries can also be corrected by hand in Project mode. Regenerate
  still replaces them.

### D22 — Project agent: Claude only, keyword search, quotes copied with their citation
- **Decision:**
  - A chat in Project mode answers questions about the corpus with Claude only. Translation on the Output tab keeps
    Gemini.
  - The agent runs to the end within a per-question cap: 250k tokens of transcript text and 30 tool calls. What it
    searched and read is shown, collapsed.
  - Chats are not kept.
  - Quotes leave Describe through **Copy with citation**.
  - Researchers also get the same keyword search as a search box in Project mode.
- **Why:** quotes and session summaries are the main jobs. One provider halves the agent work and testing. Not
  keeping chats avoids storage and sharing questions.
- **Consequences:** no quote collections, no .docx answers and no chat history in release 2 (PROJECTS.md §10).
- **Changed (2026-10-21, D26):** "Claude only" is replaced. Summaries and the pipeline get Gemini in Phase 19, and the
  agent in Phase 20.
- **Changed (2026-10-27, D29):** "Chats are not kept" is replaced. Chats are saved in the project folder (Phase 21).

### D23 — Project model: Claude Sonnet 5.5 by default, Opus 5.5 as the option
- **Decision:** project work (the pipeline's translation, summaries and chat) uses `claude-sonnet-5-5` unless the
  user picks `claude-opus-5-5` in Project mode. The choice is saved on each computer, as a new optional preference.
  The effort is set explicitly to `medium` for both models.
- **Why:** chosen by the product owner, for cost. Sonnet 5.5 costs half as much as Opus 5.5 for input and output.
- **Consequences:**
  - A change of model applies from the next chat. A conversation keeps its model, because thinking blocks belong to
    the model that wrote them and a switch would invalidate the cache.
  - The Translate dialog keeps its own default and choice (T7).
- **Changed (2026-10-21, D26):** the project model can also be a Gemini model. Sonnet 5.5 stays the default.

### T11 — The project folder goes through the File System Access API, not Microsoft Graph
- **Decision:** Describe reads and writes the project folder on the local disk with `showDirectoryPicker` and keeps
  the handle in IndexedDB. OneDrive does the syncing.
- **Why:** Graph would need an Azure app registration (IT approval) and new network hosts, against Product
  Principles 1 and 3.
- **Consequences:**
  - No new hosts: the CSP is unchanged.
  - `src/storage/folder.ts` is the only code that calls the API.
  - **Pending Phase 10:** the API isn't yet proven on `file://` with OneDrive Files On-Demand. PROJECTS.md §9 Q4
    lists the fallbacks if it fails.

### T12 — Search is a scan over normalised turn text, not embeddings or an index
- **Decision:** the agent writes its own keyword queries (variants, synonyms, other languages) and a pure function
  scans every turn of every session. An inverted index is built only if the 300-hour perf test misses 200 ms per
  query.
- **Why:** nothing to rebuild or re-embed while fieldwork goes on. The corpus is ~30 MB of text in memory.
- **Consequence:** the session text is cached in IndexedDB per file, keyed by name, `lastModified` and size, so a
  computer reads each transcript once. An entry also has `SESSION_TEXT_VERSION`: raising it when `toSessionText` or the
  transcript hash changes makes every computer read its files again (2026-12-21). Only the open project and those in the
  recent list (D49) stay cached.
- **Words** (maintainer, Phase 12, 2026-10-19): a word is a run of letters and digits, so apostrophes and hyphens
  separate words. "doctor" finds "doctor's" and "appareil" finds "l'appareil". A typed `don't` or `e-mail` is
  searched as a phrase, so it still matches, and "don" also finds "don't". The quote check uses the same words.
- **Measured** (Phase 12): a scan over every turn takes 33–65 ms per query on a generated 300-hour corpus in Node,
  so there is no index.

### T13 — Quotes are pointers that the app checks
- **Decision:** the agent cites a quote as `<quote ref="s12/t412">…</quote>`, and summaries store quotes with their
  turn id. Describe checks the words against that turn (normalised, split at `…`).
  - A quote that is found is shown, and copied, with the transcript's own text.
  - A quote that isn't found is marked and can't be copied. In summaries, such quotes are dropped and counted.
- **Why:** research integrity. An invented or altered quote must never look verified.
- *Changed by D44:* an omission must keep at least three words in each part and leave out no negation.

### T14 — Phase 10: the project folder works on `file://` (go)
- **Decision** (2026-10-15): Phases 14–15 go ahead on the File System Access API (T11).
  - Edge 155 and Chrome 155 pick, read and write a OneDrive folder from `file://`, and keep its handle.
  - The facts and the rules for Phase 14 are in
    [reference/file-system-access.md](reference/file-system-access.md).
- **Consequences:**
  - Access ends with each browser session, and `file://` never offers "Allow on every visit". **Reconnect** is one
    click per session (PROJECTS.md §5.2).
  - OneDrive's conflict copies put the device name before `.json` (`….summary-LAPTOP-123.json`). This replaces the
    pattern PROJECTS.md first assumed.
  - OPFS isn't available on `file://`, so the e2e harness uses an in-memory folder.
  - **Still open:** a run on a Demant-managed laptop, where a company policy could block folder access.

### D24 — Every page is 80rem wide
- **Superseded by D31** (2026-10-28): only the Transcribe steps keep the 80rem column.
- **Decision** (maintainer, Phase 14, 2026-10-20): `--content-width` is 80rem on every page. It was 60rem.
- **Why:** Project mode needs room for its two panes. With one width for every page, the top row stays in the same
  place when the mode changes, as the maintainer chose in Phase 11. The alternatives were 80rem for Project mode only,
  where "Home" jumped about 160 px at 1280 px, or two panes squeezed into 60rem.
- **Consequences:**
  - Home's tiles and the Transcribe steps are wider in large windows.
  - On Output, a long turn can run to about 140 characters a line at full width. If that reads badly, cap the text
    column, not the page.

### D25 — The last transcript remembers its project file
- **Decision** (maintainer, Phase 15, 2026-10-20): when the transcript on Output is in a project, Describe keeps a
  link to its file beside the last transcript, under the new IndexedDB key `describe.v1.lastTranscriptLink`:
  `{ docId, projectId, projectName, fileName, stat }`, the stat being the file's when Describe last read or wrote it.
  Phase 15's file had planned only to relink the transcript by its id once the project was open again.
- **Why:** on `file://` access to the folder ends with every browser session (T14). Without the link, a project
  transcript looked unlinked after a restart (**Add to project** showed), and changes made before **Reconnect**
  came back as a conflict with the folder, although they were the user's own.
- **Consequences:**
  - Output shows "In <project>" at once after a reload. A change waits for **Reconnect**, then saves with the change
    check against the remembered stat, so only a colleague's change stops it.
  - The link is dropped by a new transcript, by **Clear saved data**, and when its file is gone from the folder (someone
    deleted it), so **Add to project** is offered again. A file that is there but can't be read keeps it. A link to
    another transcript is ignored.
  - A new key with a default (no link), not a change of shape, so D18 doesn't apply.
  - Linking by id stays as the fallback when a transcript in the project has no link (the two are compared by
    `transcriptHash`).

### D26 — Project work: Claude or Gemini, in two steps
- **Status:** agreed with the maintainer on 2026-10-21. It amends A6 and A17 (PROJECTS.md §2), D22 and D23.
- **Decision:**
  - The project model can be a Claude or a Gemini model. The one select in Analyse mode lists both, grouped by
    provider. The model's id says which provider it is, so the saved preference (`projectModel`) keeps its shape.
    Sonnet 5.5 stays the default.
  - **Phase 19 (in 2.0):** the pipeline's translation and the summaries use the project model's provider and that
    provider's key.
  - **Phase 20 (after the chat, also in 2.0: maintainer, 2026-10-21):** a Gemini `AgentProvider`. Until then, the
    chat is offered only with a Claude model.
  - **The Gemini models** (PROJECTS.md §9 Q5, maintainer, 2026-10-21): Gemini 3.8 Flash and Gemini 4 Argon, a cheap
    one and a strong one, as Sonnet and Opus are for Claude (3.8 Flash and 4 Argon replaced by 4 Hydrogen and 4
    Carbon: D65).
- **Why:** a team with only a Google key, or with data rules that prefer Google, can still use Analyse mode. The
  pipeline and the summaries already go through `LlmProvider`, so the first step is small. The agent needs a
  second implementation, so it waits until the Claude agent has been proven.
- **Consequences:**
  - Summary files gain an optional `provider` field. If it's missing, the provider is Claude. Adding an optional
    field doesn't change the shape (D18), and older builds ignore it.
  - The pipeline's translation records the provider that made it.
  - The dialogs ask for the project provider's key, and the data-flow text names that provider.
  - The Gemini adapter streams, as Claude's does (T15). This also changes Gemini translation on Output.
  - Gemini has no server-side refusal fallback (T9), so a refusal ends that summary as `refused`.
  - New live checks: G1–G3 in Phase 19, and the agent checks A1–A4 with Gemini in Phase 20.

### D27 — One Settings page for keys, saved data and About (2026-10-22)
- **Decision:** a **Settings** page, opened from the only link in the footer, from any mode. It holds the three API
  keys and "Remember keys on this computer" (moved from Setup), **Forget all keys** and **Clear saved data**, and
  the About text (with where to create each key, moved from the ElevenLabs field's help on 2026-10-22), the
  privacy and terms links and the version (moved from the About dialog, which is gone). **Back**
  returns to the mode it was opened from, and Transcribe to its step. While the ElevenLabs key is missing, Setup
  shows only an **Open Settings** button where the keys used to be. The Translate, Summarise, Add to project and
  chat dialogs still ask for a missing key in place.
- **Why:** Analyse users never see Setup, so keys there were hard to find, and keys and app-wide data were split
  between Setup and a dialog. Asking in place keeps a dialog's work when only its key is missing.
- **Consequence:** messages about a rejected key say "Check it in Settings". The About section on Settings is the
  data-flow text that AGENTS.md rule 2 refers to.
- **Sections (2026-12-16):** **Appearance** (D99), **Key storage** (the checkbox and **Forget all keys**) and **Saved data** come
  first and are always open. The rest is an accordion: API keys, Microsoft Foundry, the speech models, Gemma, Chats and About. All of
  it is closed each time Settings opens. Each section opens on its own, so opening one never closes another. A model
  download that fails while Settings is open opens its section.

### D28 — Browser Back and Forward (2026-10-22)
- **Decision:** each page change pushes a browser history entry with `history.pushState(state, '')`: state only, no
  URL. A page is Home, a Transcribe step, Project (with the session whose summary is shown, if any) or Settings.
  Back and Forward show the entry's page through the nav store; a page that can't be shown now falls back (Output
  with nothing in it → Setup; a session that's gone → the chat). All of it is in
  `src/ui/composables/useBrowserHistory.ts`. Dialogs and Edit text are not pages.
- **Why:** colleagues reach for Back (button, mouse, swipe) and today it leaves the app. State-only entries work on
  `file://` and keep D1: still no router and no URL concerns.
- **Consequence:** a reload still opens on Home (PROJECTS.md A13); the first entry is replaced with Home on load.
  In-app Back buttons are ordinary page changes, so they push an entry too.

### T15 — Gemini requests for project work (agreed 2026-10-21; built in Phase 19)
- **Streaming:** `generateStructured` uses `ai.models.generateContentStream` and builds the reply from its chunks.
  The finish reason, the prompt feedback and the usage are read from the stream, and parsing stays as it is.
- **Thinking:** set explicitly with `thinkingConfig.thinkingLevel` (`GEMINI_THINKING` in
  `providers/llm/models.ts`), as `CLAUDE_EFFORT` is for Claude. Phase 19 picks the level from Google's
  documentation for the project's Gemini model. It also checks whether thinking counts against
  `maxOutputTokens`, and sizes the summary's limit to match.
- **Schema:** `toGeminiSchema` stays. A unit test pins that the summary schema (with its one nullable field)
  converts without any keyword Gemini doesn't support. Live check G1 confirms that Gemini accepts it.
- **429:** if Google's error details can tell a spent quota apart from a rate limit, a spent quota maps to `quota`.
  If they can't, **Summarise all** also stops on Gemini's `rate_limit`, so a spent quota doesn't fail every session
  in turn.

### D29 — Chats are kept in the project folder (2026-10-27; built in Phase 21)
- **Decision:** every chat with the project agent is saved as JSON in the project folder's `chats/`, one file per
  chat (`chats/<YYYY-MM-DD-HHmm>--<id8>.chat.json`, from when it started, in UTC). The file is written again after each
  answer that ends (`done`, `limit` or `stopped`); a failed answer isn't saved. Analyse's sidebar has two tabs,
  **Summaries** (called **Sessions** until 2026-12-31) and **Chats**; the Chats tab lists every chat in the folder,
  yours and colleagues', the last one added to first, and selecting one opens it. The chat pane still opens on a new
  chat.
  - **One writer per file.** Each browser has a chat identity: an id (not a person) and a made-up name ("Amber
    Heron"), under `describe.v1.chatAuthor`. **Your name** (Settings → Chats, optional) replaces the made-up name.
    A chat whose author id is yours is continued in place, with the change check; a colleague's chat can be read,
    and asking in it saves a copy of your own (`forkedFrom`). A save that finds the file changed also saves a copy.
  - **Resuming.** A file keeps each answer's text with its quote tags, and the session keys the chat used
    (`sessionKeys`). Opening a chat parses its answers again against the current sessions, so quotes are checked
    again. Its next question sends the earlier questions and finished answers back as plain text (`AgentProvider
    .resume`), with the stored keys kept and new sessions numbered after them. The model is the project model at
    that question, so a reopened chat can change model.
- **Why:** researchers want to come back to a conversation, and a team in one OneDrive folder wants to see each
  other's questions. One file per chat, written only by its author's browser, avoids the shared-file conflicts that
  D22 avoided by not keeping chats at all. The provider's own conversation (thinking blocks, signatures, tool results)
  can't leave its provider (AGENTS.md rule 5), so a resumed chat starts from the text.
- **Consequences:**
  - Changes A9 and D22's "Chats are not kept". Everyone who can open the project folder can read its chats; the
    About text says so.
  - A resumed chat doesn't remember what the agent read; it searches again if it needs to. *(D47: from Phase 29, nor
    does a live chat's next question.)*
  - **Clear saved data** forgets this browser's chat identity, so your earlier chats then read as a colleague's.
  - Not in this decision: deleting or renaming chats, searching them, and a chat updating while a colleague adds to
    it (opening it again shows the latest).

### D30 — Keyword search lives in the chat pane (2026-10-28)
- **Decision:** the researchers' keyword search (A16) moves from the top of the Summaries tab into the chat pane. A
  small **Chat | Search** toggle under the question box switches the pane: in Search the box searches the transcripts
  and the results (grouped by session, with **Copy**) fill the place of the conversation. Both modes stay mounted, so
  a search and the chat survive switching, and opening a summary. Opening a saved chat switches back to Chat. The
  sidebar keeps the **Summaries** and **Chats** lists only.
- **Why:** both ways of asking the project something, by keyword or in a chat, start from the same box, and the
  results get the wide pane instead of the narrow sidebar. The summaries list no longer disappears behind a query.
- **Consequences:** the Summaries tab has no search box; the chat's notices show only in Chat mode. *(Later: **New chat** is at the
  top of the Chats tab, and switches back to Chat mode.)*
  `npm run test:perf` no longer times the summaries list after clearing a search, since clearing it doesn't re-render
  the list.

### D31 — Full-width pages, except Transcribe (2026-10-28)
- **Decision** (maintainer): the top row, Home, Settings and Analyse use the window's width, with a gutter of 1rem
  (`--page-gutter`, 1.5rem above 48rem). The Transcribe steps keep D24's centred 80rem column. In Analyse the sidebar
  sits at the left edge, and the summary or chat keeps the 59rem it had in the 80rem page, centred in the space beside
  the sidebar; its scrollbar stays at the page's edge.
- **Why:** a wide screen left the top row and Analyse's panes in the middle with empty margins. The detail pane keeps
  its width so the chat and summaries don't stretch into long lines.
- **Consequences:** the top row still stays put between modes (now at the left gutter on every page), but on
  Transcribe it starts at the gutter while the step's content is centred.

### D32 — The top row names the current page, and unfolds to the path (2026-10-29)
- **Decision** (maintainer): the top row shows only the current page's name (a Transcribe step, the project, Settings,
  or Home; Analyse is no longer named after its project, D90). While the pointer is over the row (not over Analyse's **Brief**, **Change** and model controls), or the
  keyboard is in it, the whole path unfolds one place at a time from the left; it folds back from the right when the
  pointer leaves. A page change while it's closed swaps the name: the old one folds away as the new one slides in.
  Opening Transcribe or Analyse from Home doesn't: the page's name is simply there, where it rests (maintainer,
  2026-10-29). Without a hovering pointer (touch), the whole path shows as before. With reduced motion it opens and closes at once.
- **Why:** the path is only needed to go somewhere; the rest of the time the row just names the page.
- **Consequences:** the current name glides right as the places before it unfold, an exception to keeping text in
  place while something opens: the row is left-aligned, so it can't stay put. Each place is a `.slot` whose width moves
  between 0 and `max-content` (`interpolate-size`; Chromium doesn't interpolate a flex item's `auto`). E2E specs click
  a page in the row with `clickInHeader(page, name)`. Open, the row is unchanged to the pixel.

### D33 — A long chat can be compacted with `/compact` (2026-10-30; built in Phase 22)
- **Decision** (maintainer): `/compact` in the question box, with optional text after it saying what to keep, has the
  agent summarise the chat so far. From then on the chat carries on from that summary alone. The long-chat notice
  recommends it. The earlier messages stay on screen above a divider, with the summary behind a `<details>`.
  - **How:** one ordinary request on the conversation, with the same instructions, context, tools, effort and
    `tool_choice`, so its whole prefix comes from the cache. It ends with the compaction prompt, and its tools run on a
    spent budget. The next question goes out as a new conversation made with `AgentProvider.resume`: a fixed
    question, the summary as the answer, then the new question. This is the `claude-api` skill's "simple compaction".
  - **Not server-side:** Claude's compaction betas (`compact-2026-01-12`, on demand `compact-2026-09-04`) aren't typed
    by `@anthropic-ai/sdk` 0.133, Gemini has nothing like them, and a reopened chat resumes from text (D29) anyway.
  - **Saved chats** gain a third message kind, `role: 'compaction'` (the summary, its focus text, cost and model).
    `CHAT_SCHEMA_VERSION` stays 1, since no release has written a chat file yet. A reopened chat resumes from its
    latest summary and the questions and answers after it.
    *1.1.0 shipped chat files with this kind (D40), so a further change to them needs D18.*
- **Why:** past 600k tokens, starting a new chat lost everything the agent had worked out. A summary keeps the
  conclusions, the evidence and what was searched, at a small fraction of the size.
- **Consequences:**
  - The agent remembers only what the summary says. Its quotes are checked again when shown, as in any answer.
  - The summary request costs about as much as reading the chat from the cache once. The next question writes a
    new, small cache.
  - Not in this decision: compacting automatically, keeping the latest turns as they were, a **Compact** button.
- **A chat too long for Gemma** (2026-12-23, audit BUG-4): the summary request had to fit in the same context as the
  question that was refused, so `/compact` failed too. When it is refused as too long, the chat is now summarised from
  its questions and answers as text (D47), without the last question's tool results. If that doesn't fit either, it is
  summarised in parts, oldest first, each from the summary so far. The part's size is found by halving: the worker
  refuses before any work, so a refusal costs little. Parts lose more detail than one summary would.

### D35 — A Windows desktop app from the Microsoft Store, beside the HTML file (2026-10-31; from Phase 24)
- **Decision** (maintainer): Describe also ships as a Windows desktop app, free in the Microsoft Store, built with
  Tauri 2 from the same source. The single-file HTML build stays, as a separate build.
  - **Tauri:** on Windows it draws with WebView2, the Edge engine Describe already targets, so the Vue app runs
    unchanged. The app is small, and the Rust side is mostly configuration.
  - **MSIX through Microsoft's `winapp` CLI**, not Tauri's MSI or NSIS installers. The Store signs, hosts and updates
    MSIX itself. Its route for MSI and EXE installers needs a paid code-signing certificate, an installer we host, an
    updater in the app and the offline WebView2 installer (over 100 MB).
  - **First on a listing that only a direct link reaches** (Phase 24), to prove the pipeline on a work laptop before
    anything else changes.
  - **The name is DeScribe,** reserved in Partner Center on 2026-10-31. Both builds use it wherever users see it.
    Storage keys, database names and project file names keep `describe`, so saved data and existing project folders
    still work. The app identifier is `io.github.danielbird.describe`.
  - **Not chosen:**
    - Electron ships a second copy of Chromium, about 100 MB, for what WebView2 already provides.
    - A PWA needs hosting, and it runs inside Edge, so Edge's policies still apply.
    - .NET with WebView2 is the same web view, written in C#.
- **Why:** colleagues install Describe from the Store, and the Store keeps it up to date, instead of each new version
  being downloaded from SharePoint. Folder access may also escape Edge's folder-write block (Phase 23); Phase 24 checks.
- **Checked on a Demant work laptop (2026-10-31):**
  - Store installs from other publishers work.
  - It is x64 (AMD Ryzen 5 PRO 215).
  - Controlled folder access is off.
  - WebView2 156.0.4314.50 is installed.
  - The HTML build transcribes.

  All three APIs also accept the desktop app's origin, `http://tauri.localhost`.
- **Consequences:**
  - Two builds. Hard rule 1 (one file) applies to the HTML build. The desktop build has its own CSP, in
    `tauri.conf.json`, with the same three hosts.
  - The desktop app's saved data is its own: keys, glossary and settings don't carry over from the HTML file.
  - Desktop builds need Rust, the MSVC build tools and the `winapp` CLI. The app is x64 only at first.
  - The Store listing needs a public privacy policy.

### T16 — The desktop app opens links in the default browser, from Rust (2026-10-31; Phase 24)
- **Decision:** `src-tauri/src/lib.rs` builds the window from its config (`create` is false in `tauri.conf.json`)
  with an `on_new_window` handler. It refuses every new window and opens `http` and `https` URLs with
  `tauri_plugin_opener::open_url`. The crate is only a Rust dependency: the plugin isn't registered.
- **Why:** in the installed 1.0.0 the links in Settings (`target="_blank"`) opened nothing (W8). Registering the
  plugin would inject a link-click script whose IPC calls the empty capability refuses; calling its function from Rust
  needs neither.
- **Consequence:** a second window would need the same handler. A link without `target="_blank"` does nothing:
  since 2026-12-25 the window refuses every page but the app's own (`own_page.rs`, security audit SEC-4).

### T17 — The installed desktop app keeps its data in its package folder (2026-10-31; Phase 24)
- **Decision:** when the app has package identity (installed as MSIX), `src-tauri/src/lib.rs` sets the window's
  `data_directory` to `ApplicationData.Current.LocalFolder`, `%LOCALAPPDATA%\Packages\<family name>\LocalState`
  (the `windows` crate, the version Tauri already uses). Without identity (`tauri dev`, the bare exe) Tauri's default
  stays, `%LOCALAPPDATA%\io.github.danielbird.describe`.
- **Why:** WebView2's processes run outside the package, so Windows doesn't redirect their writes. Installed 1.0.0
  kept its profile in the unpackaged folder: uninstalling would have left the saved data behind, remembered keys
  included (W15), and on a developer's PC the installed app and `tauri dev` shared it. Settled before the first Store
  release, so no colleague's data has to move.
- **Consequence:** the installed app and `tauri dev` no longer share saved data. On the maintainer's PC, the first
  build with this starts empty.

### T18 — The desktop app grants folder access itself (2026-10-31; Phase 24)
- **Decision:** the window's `on_permission_request` (Tauri 2.12) answers `PermissionKind::FileSystemAccess`
  (WebView2's `FILE_READ_WRITE`) with **Allow**, and since 2026-12-25 only while the app's own page is showing (security
  audit SEC-4). Every other permission keeps WebView2's default.
- **Why:** after the folder picker, WebView2 asked twice, in prompts that name the page's address ("http://tauri.localhost
  will be able to edit files in …"), and again on each **Reconnect** (W10). Their wording can't be set. The user has
  already chosen the folder in Windows' own picker, which is the consent a desktop app asks for.
- **Consequences:** access still covers only folders the user picks, and the page is DeScribe's own bundled code
  (the CSP allows no outside scripts). The HTML build is unchanged: Edge and Chrome still ask.

### D36 — MIT licence, and Settings lists the software DeScribe includes (2026-11-01)
- **Decision:** the source is under the MIT License (`LICENSE`). Settings → About has a **Licences** disclosure that
  shows it, then `THIRD-PARTY-NOTICES.txt` (the npm packages in the bundle) and, in the desktop app only,
  `THIRD-PARTY-NOTICES-DESKTOP.txt` (the Rust crates and Microsoft's WebView2 loader, which `webview2-com-sys` links
  statically). `npm run notices` (`scripts/make-notices.mjs`) generates both: the npm list from the production
  build's module graph, the Rust list from `cargo metadata` for `x86_64-pc-windows-msvc`, without build-only crates
  and proc macros.
- **Why:** DeScribe is offered free from the Microsoft Store as open source. The licences of the code it bundles (MIT,
  Apache-2.0, BSD, ISC, OFL for the font) ask for their notices to go with every copy, and the HTML file and the MSIX
  are copies: a page on GitHub is in neither. Reading the build, not `package.json`, lists exactly what ships,
  including the DM Sans font (a dev dependency) and the libraries `docx` inlines.
- **Consequences:** run `npm run notices` after any dependency change; `release` and `desktop:pack` fail while the
  files are out of date. A package whose own files contain other software (`docx`, `webview2-com-sys`) is listed in
  the script's PREBUNDLED tables with the version that was checked, and a new version stops the script until its
  contents are checked again. Licence texts that a package doesn't ship, or ships too much of (Vite's lists Vite's own
  dependencies; JSZip's adds the GPL it is also offered under), are kept in `scripts/notices/`. Of "MIT OR …", only
  the MIT text is shown. The web build leaves out the desktop notices (`__DESKTOP__`).

### D37 — Recordings in more languages: ElevenLabs' most accurate tier on Setup (2026-11-01; Phase 26)
- **Decision:** Setup's **Language** list is Auto-detect and the 36 languages ElevenLabs rates "Excellent" (a word
  error rate of 5% or less, `providers/transcription/elevenlabs/languages.ts`), A–Z by English name. Any other
  language still works through Auto-detect. Codes are kept in one form (`normalizeLanguage()`, `Intl.Locale`: ISO
  639-1 where there is one) and named in English by `Intl.DisplayNames`, so every language ElevenLabs returns is
  named properly in the header, the export, the session list and the prompts. The request sends ElevenLabs' own
  ISO 639-3 code. Translation stays English-only (D7, PROJECTS.md A4).
- **Why:** the maintainer asked for languages other than English, German and French (2026-11-01), and chose the most
  accurate tier so that what Setup offers transcribes well. The translation step already accepted any language;
  only the names, the list and search were missing.
- **Consequences:**
  - `languageHint` in prefs and in `TranscriptDoc` is any string. By D18 that's a widening: newer releases read
    everything older ones wrote. An **older** release ignores a last transcript, and reports a project transcript as
    unreadable, when its hint is one of the new languages. Auto-detected transcripts and English/German/French ones
    are unaffected. Landing this before the 2.0 release (Phase 18) keeps project folders out of it.
    *It shipped in 1.1.0, the first release with projects (D40), so no release reads project folders with the
    narrower hint.*
  - A saved hint the provider doesn't offer falls back to Auto-detect.
  - Right-to-left display and export (Arabic, Hebrew, Persian, Urdu) are not handled: `future.md` F4.

### T19 — Words in scripts without spaces come from `Intl.Segmenter`; accents are not vowel signs (2026-11-01; Phase 26)
- **Decision:**
  - In `domain/corpus/normalize.ts`, a run of letters containing Han, Hiragana, Katakana, Thai, Lao, Khmer or Myanmar
    is split into words by `Intl.Segmenter` (`'und'`, `granularity: 'word'`). Each word keeps its own offsets.
  - Matching removes only accents: the combining marks shared by every script (Latin, Greek and Cyrillic accents,
    Arabic vowel points, Japanese voicing marks) and Hebrew points. Until now it removed every mark, which also
    deleted the vowel signs of Thai and Indic scripts (Kannada and Malayalam are on the list), so many different words
    became one.
  - The agent's `estimateTokens()` counts each Han, Hiragana, Katakana and Hangul character as a token, the rest at
    3.5 characters a token.
- **Why:** T12's search is a scan over words. Without a word boundary, a whole Chinese, Japanese or Thai sentence was
  one word that no single-word query could find. Search, queries, snippets and the quote check share one walker, so
  they still agree. Chinese, Japanese and Korean text runs about a token per character, so the agent's budget
  (`transcriptTokensPerQuestion`) undercounted an untranslated session of theirs about 3.5×.
- **Consequences:** the en/de/fr benchmark is unchanged (the ASCII fast paths are untouched). Dictionary segmentation
  depends on the browser's ICU, so a word boundary can differ slightly between Chromium versions; queries and text are
  segmented the same way in one browser.

### D38 — Readers keep the fields they don't know (2026-11-03; audit DES-1)
- **Decision:** data that DeScribe reads and writes back keeps every field this build doesn't know, at every level.
  Its zod schemas are `z.looseObject`, and its writers start from the object that was read:
  - the project file and its brief (`saveBrief` spreads both);
  - the transcript doc, in the project folder and in IndexedDB (Output's edits spread);
  - chat files, their author and their messages (a saved message is written back exactly as it was read).
- **Why:** colleagues on different builds share one project folder: the HTML file is downloaded by hand, and the Store
  app updates itself. Plain `z.object` strips unknown keys, so the first older build to edit the brief, a transcript
  or a chat deleted every field a newer build had added, for everyone. D18 promises that an older release may open
  data a newer one wrote, and D26 that older builds ignore a new optional field; both need this.
- **Consequences:**
  - A new optional field isn't a shape change (D18), and builds from this one on keep it.
  - 1.0.0 and 1.1.0 still strip unknown fields. While colleagues may run them, a field whose loss would matter needs
    a `schemaVersion` bump instead, which those builds refuse to read or write.
  - Still shape changes, because older builds report the file as unreadable: a new enum value, a new chat message
    `role`, a field that becomes required.
  - Not covered, because they are replaced rather than rewritten:
    - summary files: an older build that regenerates one writes it without the newer fields;
    - the transcript file's wrapper (`kind`, `schemaVersion`, `savedAt`, `doc`), made anew on every save, so new
      fields go in `doc`;
    - a copy of a colleague's chat, a new file that keeps its messages' fields but not the file's own;
    - the corpus cache and the transcript link, which are rebuilt from the files.

### D39 — English that is out of date is marked, and only its turns are translated again (2026-11-03; audit DES-2)
- **Decision:** a translation records what it was made from: `Translation.sourceHashes`, the hash of each turn's text
  when it was translated (`domain/translation.ts`). A turn whose text has changed since has **out-of-date** English.
  - Project features treat it as untranslated: search's English, summaries, the agent and the quote checks never use
    it (`SessionTurn.en` is `null`). A session with such turns needs translating, so **Summarise**, **Regenerate** and
    **Add to project** translate first, sending only the batches that hold a changed turn. Such a batch is sent whole,
    but only the changed turns take their English from the reply: the rest may have been corrected by hand (D59;
    2026-12-22, audit of the language model layer, BUG-1).
  - On Output, the English view marks each changed turn, **Translate** becomes **Update English…**, which translates
    only those turns, and the export dialog says how many turns of the English are out of date. The export itself
    still writes the stored English.
  - The translation's `provider` and `model` name the last run.
- **Why:** D19 accepted stale English when it was only a view and an export. In release 2 the English is the research
  object: summaries are written from it, and the agent reads and quotes it. After a German transcript was corrected,
  **Regenerate** summarised the uncorrected English, and nothing said so.
- **Consequences:**
  - A new optional field (D18, D38). A translation without it, made before this change, counts as current, as it did
    before. The first edit with this build records the turns as they were before it, so that edit and later ones
    are noticed.
  - 1.0.0 and 1.1.0 drop the field when they save a transcript (D38). Its translation then counts as current until
    the next edit with a newer build: no worse than before, so no `schemaVersion` bump.
  - The corpus cache isn't cleared. Its entries were made from files without the field, which read the same as before.
    The one gap is a file this build wrote that an older build on the same computer cached first: until the file
    next changes, that computer counts its English as current, and Output may ask to **Reload** or **Keep mine**.
  - `transcriptHash` covers only English that is current, so a summary made from stale English is out of date, and
    the hash of a transcript with no changed turns stays as it was.
  - D19's bullet on translations is replaced.

### D40 — Release 2 is in 1.1.0; the next release is the first colleagues get with projects (2026-11-03; audit DOC-1)
- **Decision** (maintainer): 1.1.0 (2026-11-01) holds release 2, Phases 10–22, with Edit text (Phase 9), the desktop
  app (24) and more languages (26). It counts as released: its version and CHANGELOG entry stay as they are, and its
  source is on GitHub. It hasn't been given to colleagues: no HTML file on SharePoint, no Store upload.
  - Phase 18 hardens release 2. Its release takes the next version by RELEASING.md's rules (1.2.0 unless it drops
    support for something), so 2.0.0 is no longer kept for it. "Release 2" stays the name of the Projects work.
  - That release is the first that colleagues get with projects.
- **Why:** from Phase 11 on, `main` held release-2 work that was to wait for Phase 18 (Phase 10), and 1.1.0 was cut
  from it first. Its commit didn't pass the e2e gate (audit BUG-1), and it lacks the audit's fixes, D38 and D39 among
  them. Several decisions relied on no release having written a project file.
- **Consequences:**
  - "No release has written it yet" no longer excuses a shape change. 1.1.0 writes every project file:
    `describe-project.json`, `sessions/*.transcript.json` and `*.summary.json`, and `chats/*.chat.json`. D18 covers
    them as it covers browser storage, with each file's `schemaVersion` in place of a namespace: a new optional field
    (D38), or a `schemaVersion` bump with a reader for the old shape in `src/storage/`.
  - D21, D33 and D37 changed shapes before or in 1.1.0, so each held when it was made. Each now points here.
  - Phase 18 starts with robustness and the live checks. Its CHANGELOG entry covers what 1.1.0 added too, since
    colleagues never had 1.1.0.
  - D38 and D39 still name 1.1.0: anyone can build it from GitHub.
  - Not covered: Phase 24's Store listing that only a direct link reaches. Only the maintainer uses it, and any build
    can go there.

### D41 — Errors keep their technical details behind Technical details (2026-11-03; audit DES-3)
- **Decision:** under each provider error the app shows, a closed **Technical details** (`ErrorDetails.vue`) holds
  what a report needs: the build (`DeScribe v…`), the error's kind and HTTP status, and its `detail`, such as the
  service's own reason, an ElevenLabs request id or a Claude refusal category (`technicalDetails` in
  `providers/errors.ts`).
  - It is shown under transcription, translation, pipeline (Output, a summary, the queue's stop) and chat errors,
    and only when the error has a status or a detail.
  - It sits outside the error's alert, so screen readers hear only the message. The text selects in one click.
  - Every saved key is redacted from it as well. Providers already redact the key they used, but stores wrap
    unexpected errors with their raw message, which was never shown before.
- **Why:** providers filled `detail` carefully and nothing read it. A colleague's "Claude declined to process this
  text" arrived with no category, reason or request id, and with Phase 18's live checks open, field reports are the
  main evidence. D13 allows detail behind a `<details>`.
- **Consequences:**
  - Not covered: key tests in Settings (providers return only a message), folder errors (they have no detail), and
    Claude's request id, which `claude.ts` doesn't record yet.
  - `detail` is now user-visible text. It stays technical and short, and never holds a key (AGENTS.md rule 3).

### D42 — A turn that comes back empty twice keeps its original text (2026-11-03; audit BUG-8)
- **Decision:** when a translation batch's reply leaves turns empty, the batch is retried once, as before. If the
  retry still leaves turns empty, and nothing else is wrong with it, those turns keep their original text as their
  English (`checkReply`'s `keepOriginal` in `features/translation/translate.ts`).
  - It applies to at most a third of the batch's turns, and always to one, so a batch of one turn can't get stuck.
    A reply that leaves more empty still fails, as does one with a missing, extra or duplicate id.
  - Nothing records which turns were kept (maintainer). The English view shows their original text.
- **Why:** a turn the model keeps returning empty, such as one that is only "(lacht)" or a name, stopped the run,
  and **Resume** sent the same batch again. A session in another language could then never be translated, so its
  **Add to project**, **Summarise** and **Regenerate** couldn't finish either.
- **Consequences:**
  - No new field, so no D18 or D40 question.
  - The kept text counts as current English (D39) until the turn is edited. **Update English…** doesn't offer it,
    and an edit makes it out of date, so it is sent again.
  - The English view, the export, search, summaries, the agent and the quote checks see the original text as that
    turn's English, as they do for a turn the model returns unchanged.
  - A third matches the summaries' retry threshold.

### D43 — The project rescans every two minutes while it is visible; no refresh button (2026-11-07; Phase 27)
- **Decision:** besides the rescans on focus, on becoming visible and on entering Project mode, the project store
  rescans the folder every two minutes while a project is open and the window is visible (`RESCAN_INTERVAL_MS` in
  `stores/project.ts`). There is no refresh button.
  - Keyword search no longer runs again under the reader. When a rescan changes the sessions, the results stay and
    **Update results** takes **More**'s place; a search that found nothing runs again at once.
- **Why:** a window that stays in front, such as the desktop app kept maximised, never gets focus again, so a
  colleague's work never appeared. A button wouldn't help: nothing tells the user when OneDrive has delivered a file,
  so a click before then would seem to do nothing. A rescan that finds nothing costs one listing with the files'
  sizes and dates (about 70 ms for 300 files, reference/file-system-access.md F7) and changes nothing on screen.
- **Consequences:**
  - A colleague's session appears within two minutes of OneDrive delivering it, or at once on focus.
  - **More** can't page across a rescan: results are ordered by hit count, so the old offset would repeat or skip
    sessions in the new ones.
  - `FileSystemObserver` (Chromium 133+) could add a rescan on each change later. It is unproven on `file://` and with
    OneDrive's cloud-only files, so it would need a Phase 10-style check first.

### D44 — An omission in a quote mustn't be able to change what was said (2026-11-07; design review)
- **Decision:** a quote with an omission (` … `) is verified only when each part around it has at least three words
  (`MIN_PART_WORDS` in `domain/corpus/quoteCheck.ts`) and the turn's words it leaves out include no negation: *not*,
  *no*, *never*, *nor*, *neither*, *none*, *nobody*, *nothing*, *nowhere*, *cannot*, or the *t* of *n't* (a "t" after
  a word ending in "n" and an apostrophe). Otherwise its status is `unsafe_omission`: the card is marked "Left-out
  words may change the meaning" and has no **Copy**. A quote without an omission, or with `…` only at its ends,
  is checked as before.
- **Why:** T13 checked only that the parts were there, in order. `I … love … them` verified from "I don't love the
  way the charger makes them hot", and copied with a citation. Short parts and a dropped negation are the ways an
  omission most often reverses what someone said.
- **Consequences:**
  - The agent's instructions and the summary prompt say the rule, so the models quote a passage whole instead.
  - Summaries drop such quotes and count them in `droppedQuotes`, so the session view now says quotes "couldn't be
    verified against the transcript". More drops can mean more retries of a summary, which is sent again when over
    a third of its quotes fail (PROJECTS.md §5.3).
  - Quotes are checked again whenever they are shown, so quotes in summaries and saved chats from before this
    decision can now be marked. **Regenerate** replaces a summary's quotes.
  - The negation list is English, which is enough: the check only runs on a turn's English text.
  - Each part matches its first run after the part before it. When a part occurs twice in a turn, that run can leave
    a negation out where a later one wouldn't, and the quote is rejected: never wrongly verified.
  - Not covered: a quote cut at its ends ("happy with them" from "not happy with them"). Live check A1 measures how
    many good quotes the rule rejects.
  - *(2026-12-22: an ellipsis that leaves nothing out isn't an omission. Transcripts have their own, as in "Well... I
    don't", and quoting them word for word was rejected.)*

### D45 — Summaries have a budget per question (2026-11-07; design review)
- **Decision:** `get_summaries` returns at most 75,000 estimated tokens of summaries per question
  (`summaryTokensPerQuestion` in `features/agent/limits.ts`, about 30 summaries), on top of the 250k of transcript
  text (A18). Summaries are added whole, in the order asked for. When the next one doesn't fit, the result ends with
  "Summary budget reached. Search or read the transcripts, or answer from what you have." and names the sessions not
  shown. `spentBudget()` (`/compact`) spends it too.
- **Why:** summaries weren't counted. At 10 per call and 30 calls, one question could read every summary of a
  300-session project (~750k tokens), past A18's cap and §3's cost estimate, and near the context window. The cards
  already give the whole project's overview in every request.
- **Consequences:**
  - A question reads at most about 325k tokens of tool text from summaries and transcripts, plus its search results.
  - A separate budget keeps summaries from using up the reading meant for evidence.

### D46 — Tool results say what's left of the question's budgets (2026-11-07; Phase 28)
- **Decision:** every tool result that runs ends with a blank line and one note:
  "Left for this question: 12 of 30 tool calls · reading budget 212k of 250k tokens · summary budget 60k of 75k
  tokens" (`budgetNote` in `features/agent/tools.ts`). On the 30th call it says "0 of 30 tool calls. Answer now."
  Token figures are rounded down to thousands. Results from the 31st call on, and error results, have no note.
- **Why:** the agent learnt about a budget only when it ran out: a call refused, or a read stopped part-way. With
  the count in front of it, it can choose its last calls, for example to read the passages behind its best hits
  rather than run one more search.
- **Consequences:**
  - The cached prefix doesn't change. The note is in the tool results, which the conversation only adds to, so it
    works with Claude's breakpoints and Gemini's implicit caching. The instructions and the tool descriptions don't
    mention it, so it says what it means on its own. A test pins a hash of the tools and instructions.
  - About 40 tokens a result, so about 1,200 for a question that uses all 30 calls.
  - The calls of one reply all show what's left after the whole reply.
  - A call that fails still counts, but its result has no note: an error's message is also its line in the chat's
    activity list. The next result shows the count.
  - A model that's told its budget may spend more of it. Live checks A1–A3 will show whether questions make more
    calls or cost more.

### D47 — Each question starts from the earlier questions and answers as text (2026-11-07; Phase 29)
- **Decision** (maintainer): when a question starts, the chat's conversation is rebuilt from its questions and
  finished answers as plain text, as a reopened chat already is (D29): `AgentProvider.resume`, from the latest
  compaction's summary if there is one (D33). Earlier questions' thinking, tool calls and tool results stay behind. A
  question's own tool results stay until it ends, so its loop, Stop and `/compact` work as before.
- **Why:** every request of a question's loop sent everything earlier questions had read. After two questions that
  each read 250k tokens, each request of the third re-read over 500k cached tokens: about $1.70 over 15 requests with
  Sonnet 5.5 ($0.20 per million), before it read anything new. A follow-up asked more than 5 minutes later, once the
  cache had expired, first wrote all of it to the cache again (about $1.25 at $2.50 per million). The 600k notice
  came after about two heavy questions. D29 had already accepted that a reopened chat can do without old tool
  results.
- **Consequences:**
  - A follow-up's requests send the tools, instructions and context (still cached), the earlier questions and
    answers, and the follow-up's own reading. The first request of each question writes the text history to the
    cache once, a few thousand tokens.
  - As in a reopened chat, the agent doesn't remember what it read for earlier questions. Its answers keep their
    quote refs, so it can read around them again. The instructions don't mention this, so the cached prefix doesn't
    change.
  - A live chat and a reopened chat send the same history, so live checks H1 and H2 cover every follow-up.
  - The `claude-api` skill (read 2026-11-07) checks preserved thinking only on the thinking blocks that are sent
    back. The rebuilt history has none, and nothing is rebuilt inside a question's tool loop: the skill's
    "simple compaction" shape, with the text history in place of a summary.
  - Not Claude's server-side context editing (`clear_tool_uses`): Claude only, by token threshold rather than per
    question, and it keeps the old thinking blocks.
  - A stopped or failed answer is left out with its question, as before. An answer with no text (a limit reached
    before the agent wrote anything) is left out too, since a provider won't take an empty answer back.
  - The long-chat notice and `/compact` stay, for chats with many questions. Live check A2 measures the cost.
  - Not in this decision: changing model between questions, which the text history would now allow but which would
    lose the cache.

### D48 — The chat's effort and budgets are the user's to set (2026-11-08; Phase 30)
- **Decision** (maintainer): a button beside the model in the Analyse header opens a panel with **Effort**, **Tool
  calls** and **Reading**, three levels each. Medium is what was fixed before (T9, T15, A18, D45):

  | | Low | Medium | High |
  |---|---|---|---|
  | Effort (Claude `output_config.effort`, Gemini `thinkingLevel`) | low | medium | high |
  | Tool calls per question | 15 | 30 | 60 |
  | Reading per question | 10 h (162.5k tokens) | 20 h (325k) | 40 h (650k) |

  Reading is one amount: summaries are always 3 parts in 13 of it, the rest transcripts, so 75k beside 250k at Medium.
  The replies backstop is the tool calls plus 5. Saved on this computer with the other preferences
  (`describe.v1.prefs`), per browser, not per project.
- **Why:** a quick check and a thorough search want different things, and the person asking pays for it. How reading
  divides between summaries and transcripts is a detail of how the agent works, so it isn't a choice.
- **Consequences:**
  - Only the chat and `/compact` use these. Translation and summaries keep `CLAUDE_EFFORT` and `GEMINI_THINKING`, and
    the Add to project dialog shows only the model.
  - Low, Medium and High for every model: Gemini has nothing above high (Claude's `xhigh` and `max` aren't offered),
    and changing model never changes what's selected.
  - A question takes the settings when it starts. Changing them while it runs affects the next one.
  - The cached prefix doesn't change: the tool descriptions and the instructions name no budget, and the budget note
    (D46) is in the tool results. Changing the effort between questions can drop Claude's cache once: the messages
    always, and the tools and system on models that render effort ahead of them (the `claude-api` skill's
    "Invalidation hierarchy"). A deliberate change is worth that; the effort stays the same through a question.
  - The long-chat notice now measures the first request of the latest question: the context and the text history
    (D47). A High reading level would otherwise pass 600k within a single question and set it off every time.
  - High with High can come near the 1M context window. Claude then ends with "Stopped at a limit"; Gemini may return
    an error. Live check A3 covers it; lowering High reading to 30 h is one line in `CLOUD_CHAT` (`models.ts`).

### D49 — Recent projects: Add to project chooses where, and Change lists them (2026-11-08; Phase 31)
- **Decision** (maintainer): DeScribe remembers the last 10 project folders on each computer, most recent first. Once
  two are known, the Add to project dialog offers them in a **Project** dropdown, with **Open another project…** and
  **New project…** beside it. **Change** in Analyse lists the ones that aren't open as buttons.
- **Why:** with a project connected, the dialog only named it, so a transcript couldn't go anywhere else. A folder
  picker alone would mean browsing to the folder every time.
- **Consequences:**
  - One project is still open at a time: autosave, **Open summary**, the theme list and the pipeline all work through
    it. Adding to another project makes that the one open in Analyse.
  - Choosing in the dropdown changes nothing until **Add**, so **Cancel** really cancels. **Add** is also the click the
    browser needs to ask for access (T14), which a dropdown's `change` event can't be relied on for.
  - If access is refused or the folder can't be read, the open project stays. A folder that's gone leaves the list,
    unless its project is the open one: that can still be chosen, and a later click tries its folder again.
  - The dropdown and both buttons are disabled while the pipeline or a chat is running, because changing project
    cancels that work and neither is on screen on Output. **Change** isn't, as it's in the same view as the work.
  - Projects are told apart by the id in `describe-project.json`, as the text cache does, so a folder that moved
    replaces its old entry when it's opened again.
  - `describe.v1.recentProjects` is a new key with a default, not a change of shape, so D18 doesn't apply. The
    remembered folder stays under `describe.v1.projectFolder`, which older builds still read. **Clear saved data**
    clears both.

### T20 — The desktop app opens behind a native splash (2026-11-08; Phase 32)
- **Decision:** the main window starts hidden (`visible: false`) and is shown when the page has loaded
  (`on_page_load`, `PageLoadEvent::Finished`). *Changed by D99: and when it has the page's theme, or 1 s after the load
  (`src-tauri/src/launch.rs`).* Until then `src-tauri/src/splash.rs` shows the DeScribe mark in a small
  borderless window, drawn with Win32 on its own thread. If the page hasn't reported after 15 s, the window is shown
  anyway and the splash closes.
- **Why:** the window used to appear at 1280 × 860, jump to maximised and stay blank while WebView2 started. Tauri's
  documented splash is a second WebView2 window, which can't draw before WebView2 has started either. Hiding the window
  alone would leave nothing on screen during the wait, and the app doesn't limit itself to one instance, so a second
  click would open a second window.
- **Consequences:** the splash itself needs no IPC, command, plugin or permission. Since D99 the window waits for one command,
  `set_window_theme`. The mark's geometry is in `splash.rs` as well as `icons/source.svg`, so a new mark means changing
  both. The HTML build is unchanged.

### D50 — Transcribing on the computer, with NVIDIA models the app downloads (2026-11-14; Phases 33–36)
- **Decision** (maintainer): the desktop app can transcribe with speaker labels on the computer, as an alternative to
  ElevenLabs.
  - The models are NVIDIA's open speech models. They are **optional**: the app stays small, and a colleague who
    wants local transcription clicks **Download** in Settings.
  - **The app downloads them itself, from Hugging Face** (about a gigabyte). Rust makes the requests, only when the
    user asks, only for URLs compiled into the app and pinned to a commit, and it accepts a file only if its size and
    SHA-256 match. Checked on the work laptop: `curl.exe` downloads model files from Hugging Face there.
  - With the models downloaded, the user chooses ElevenLabs or the computer. One model writes the words and another
    labels the speakers; the user sees one thing.
  - The benchmark is the work laptop: AMD Ryzen 5 PRO 215 with Radeon 740M graphics and 32 GB of RAM, with no NPU.
    Install size, memory and what the models can do are traded off for that machine.
  - Speed on that laptop: the target is an hour of audio in 10 minutes, and the floor is 15 minutes, with speaker
    labels, start to finish. *Changed by D55: these are measured against, but no longer gate shipping.*
  - That laptop can't run benchmarks. They run on the maintainer's PC (an i7-13700K desktop with a dedicated RTX
    2070 SUPER), held back to behave like it: a CPU-only build using only instructions the laptop has, pinned to six
    cores and twelve threads, with the clock capped until Cinebench matches the laptop's published scores, and a
    margin on top. The laptop's own GPU can't be measured, so the first release runs on the CPU only. The real
    numbers come from the app itself, installed on the laptop from the Store, which may transcribe real recordings
    there (Phase 36).
  - About names the models and their licences, and says where they are downloaded from.
  - The HTML file doesn't transcribe locally. It still opens transcripts that were made locally.
- **Why:** recordings that mustn't leave the computer, and transcription without an ElevenLabs account or its cost.
- **Not chosen, for delivering the models:**
  - **An optional package in the Microsoft Store,** the first plan. Submitting one needs Microsoft's permission, and
    nothing recent shows an app that isn't a game getting it; the answer could have taken weeks and been no.
  - **The models as their own Store product:** the Store might not certify an app that only carries content for
    another, and it would sit in the Start menu as an app.
  - **A second listing of the whole app with the models inside:** two apps with separate saved data, and two
    listings to maintain.
- **Open, for Phase 33 to settle** (a DECISIONS entry of its own then completes this one):
  - which models (to test first: Parakeet TDT 0.6B v3, CC-BY-4.0, with Nemotron 3 Diarization, OpenMDW-1.1) and
    which runtime (to test first: NVIDIA's NeMo-Speech.cpp);
  - whether NVIDIA publishes each file in the form the runtime reads, ungated, or Dtype has to host a copy.
- **Consequences, already clear:**
  - Locally there are fewer languages (25 against ElevenLabs' list) and fewer speakers (8 against 32), no glossary
    for transcription, and it is slower. D2's "no chunking" is about ElevenLabs: local models need long recordings
    in pieces.
  - The web view gets its first commands, and one module in `src/` talks to Rust (Phase 34 changes hard rules 1
    and 4 to say so). The web build still contains no Tauri code.
  - `TranscriptDoc.request.provider` gains a value. By D38 and D40 that is a shape change: older builds refuse the
    file. Phase 34's first task widens the reader, and the maintainer decides whether that reaches colleagues ahead
    of the rest.
  - **A fourth network host, `huggingface.co`,** and the delivery hosts it redirects to. The web view's CSP and its
    three hosts don't change, because the page never talks to it. Phase 35 rewords hard rule 2, and Phase 36 adds
    it to About and to the privacy statement. Hugging Face sees the request and the computer's IP address, and
    nothing about the user or their recordings.
  - A network that filters Hugging Face blocks the download. It works on the maintainer's work laptop; a colleague
    elsewhere gets a message that says so. Installing from files they already have is a possible follow-up.
  - The download depends on those files staying where they are. A URL pinned to a commit keeps working unless the
    repository is removed or gated; then the app needs an update with new URLs.
  - The app ships each model's licence text and credit, and Settings shows them (D36).

### D51 — Local transcription: the models, the engine and the download; a provisional go (2026-11-15; Phase 33)
- **Decision:** Phase 33's spike gives a **provisional go, at the target** (reference/local-stt.md, *Go/no-go*):
  an hour of audio in 5.6 minutes (10.8×) and three hours in 16.6 in the emulated laptop's profile, 9.5 minutes an
  hour throttled, against a target of 10 and a floor of 15. The maintainer judged the transcripts sufficient
  (2026-11-15) and **agreed to the provisional go** (2026-11-15). It completes D50, and holds until Phase 36's run
  on the work laptop. *Changed by D55: the go no longer depends on that run.*
- **What the app uses:**
  - **Models:**
    - words: **Parakeet TDT 0.6B v3** (CC-BY-4.0);
    - speakers: **Nemotron 3 Diarization** (OpenMDW-1.1);
    - both NVIDIA's own q8_0 GGUF files from NVIDIA's own Hugging Face repositories, unchanged, ungated, pinned to
      a commit: 821 MB in all.
  - **The engine:** NVIDIA's **NeMo-Speech.cpp v0.3.0**, through its C API, built CPU-only with ggml for AVX2, FMA,
    F16C and BMI2 (no AVX-512, AVX-VNNI, native tuning or GPU), about 7 MB.
    - It runs **in a worker process** started by the app. The C API has no cancel, no thread setting and no
      progress, so cancelling means ending the worker (50 ms), which also frees everything. A crash in native code
      can't take the user's edits with it.
    - The app checks AVX2 before starting it.
  - **The work:**
    - the words in 30-second pieces with 2 s overlap, each piece keeping the words whose middle falls in its own
      part, on the C API's default of 8 threads;
    - the speakers over the whole recording through the C API's stream (`diar.h`), pushed in pieces, with the
      `v3-offline` geometry, on its fixed 4 threads;
    - both at once. Words and speakers are joined in TypeScript (Phase 34's `mapper.ts`).
  - **Decoding:** Media Foundation's source reader, to 16 kHz mono, in constant memory (no code to ship or licence).
  - **The recording reaches Rust as a path**, from Tauri's drag-and-drop or a native Open dialog. Streaming the
    `File` through IPC fails past about 100 MB (WebView2 retains it).
  - **The download** (Phase 35):
    - WinHTTP, with Windows' proxy settings and certificate store;
    - **no hard revocation check**, since the company network inspects Hugging Face's delivery host with Cisco
      Umbrella and the revocation status can't be checked there;
    - accepted on size and SHA-256 only;
    - resumed with a range where the network honours it (the company network doesn't);
    - kept in the package's **LocalCache**.
- **Why:**
  - **Words:** Nemotron 3.5 ASR was 4–10× slower on a CPU.
  - **Speakers:** Sortformer v2 was 3× slower for the same labels.
  - **Long files:** the runtime's own long-file pass (full attention) is 2.5× slower than the caller's pieces.
  - **The speakers' preset:** the default geometry is 10× slower than `v3-offline`.
  - **Memory:** the CLI's whole-file diarization grows to 3.3 GB at three hours, while the stream stays at 162 MB.
- **Limits users see:**
  - English is tested; Parakeet's card lists 25 European languages.
  - Up to 8 speakers (two tested).
  - No length limit up to three hours.
  - No glossary, and nothing for Setup's number of speakers to set (the C API ignores it).
  - Ogg Opus files can't be read.
  - The text is verbatim ("um", repeats), and has no digits.
- **The emulation as run:**
  - six P-cores and their hyper-threads (`0xfff0`), capped at 3,375 MHz (*Laptop*) or 1,950 MHz (*Throttled*);
  - Cinebench R23 matched to the laptop, but 2024 below it: the two benchmarks disagree about this PC by 18 %, so
    the cap errs on the slow side (a change from "both within 5 %").
- **Consequences:**
  - Phases 34–36 are updated to match (their *Phase 33's findings* parts).
  - **The 4 GB threshold is read as the working set:** committed memory runs about 3× higher (3.4 GB for the words
    worker, all of it under a 4 GB commit limit).
  - **If the laptop is slower,** the order to try is: an AVX-512 build, then threads (a C API patch), then a smaller
    precision (converted and hosted by Dtype, D2), then steering long recordings to ElevenLabs.
  - **Not settled:** D8's network and sleep interruptions, and the C API's words speed against the CLI's
    (Phase 34 checks it).
- **The maintainer's follow-up (2026-11-15):** clean up the verbatim text, removing repeats ("Yeah Yeah") and fillers
  ("um um"). It is a task in Phase 34's mapper; whether it is on by default is for the maintainer to decide there.

### D52 — Every build reads a transcript from any engine (2026-11-15; Phase 34)
- **Decision:** `TranscriptionRequestInfo.provider` is a known engine (`'elevenlabs'`, or `'local'` for the speech
  models on the computer, D50) or any other non-empty string. `TranscriptDocSchema` accepts any non-empty string
  where it had `z.literal('elevenlabs')`, as D37 did for `languageHint`. The export's **Transcription** line names
  a known engine (`transcriptionEngineName()` in `domain/transcript.ts`) and shows an unknown one as it was saved.
- **Why:** a transcript made on the computer must open everywhere a transcript does: on Output, in the export, and in
  a shared project folder read by the HTML file.
- **Consequences:**
  - 1.1.0 and 1.2.0 have the literal, so they ignore a last transcript, and report a project transcript as
    unreadable, when it was made locally (D38: a new enum value is a shape change).
  - **The maintainer (2026-11-15):** the app isn't in use yet, so no build in colleagues' hands can meet one. The
    change lands as Phase 34's first commit and needs no release of its own.
  - Output's header and the session list don't name the engine, so only the export changed.

### D53 — The local engine as built: the recording from Rust, the same exe as worker, one gateway to Tauri (2026-11-15; Phase 34)
- **Decision:** Phase 34 builds D51's engine into the desktop app. A debug build with `DESCRIBE_SPEECH_PACK_DIR` set
  and the pref `transcriptionEngine: 'local'` transcribes on the computer. The choice on Setup is Phase 36's.
  - **The recording comes from Rust.**
    - In the desktop app, **Choose file** opens Windows' own Open dialog (`stt_choose_recording`). A file dropped
      on the window arrives through Tauri's native drop (`dragDropEnabled: true`), with where it landed, so FileDrop
      takes it only on its zone, as before.
    - Rust keeps the path under a token, and hands the page a real `File`: a read-only WebView2 file handle
      (`CreateWebFileSystemFileHandle`, posted with `PostWebMessageAsJsonWithAdditionalObjects`) on which the page
      calls `getFile()`. Playback, the duration probe and an ElevenLabs upload use it as any File.
    - `stt_start` takes the token, so the page never names a path.
  - **The worker is `describe.exe --stt-worker`**, the same exe started again, not a second one. It runs in a job
    object that kills it with the app, reads one job on stdin and writes JSON events on stdout. Cancel ends it.
    Both models run in it at once, on their own threads, fed by one decoder through bounded channels.
  - **One module talks to Rust: `src/desktop/ipc.ts`,** the only importer of `@tauri-apps/api` (ESLint). The
    transcription bridge (`providers/transcription/local/bridge.ts`), the recording hand-off
    (`desktop/recordings.ts`) and the close guard (`desktop/closeGuard.ts`) go through it.
  - **Closing the window while DeScribe works asks first,** with a native dialog (Close / Keep open). WebView2's
    `beforeunload` doesn't stop the window closing, so the stores' unload guards also tell Rust (`set_close_guard`)
    whether anything is running. A local run counts whatever the page says, and a page load clears the flag.
  - **The commands:** `stt_choose_recording`, `stt_status`, `stt_start`, `stt_cancel`, `set_close_guard`. `build.rs`
    lists them (`AppManifest::commands`), so each needs its permission, and the capability grants exactly those.
    `stt_start` and `stt_cancel` take the page's id for the run, so a cancel that reaches Rust first still stops it
    (AUDIT-2026-11-19, BUG-3).
  - **The clean-up is on by default** (the maintainer, 2026-11-15): the mapper drops fillers (um, uh, erm, äh, ähm,
    euh) and keeps once a word one speaker says twice in a row ("Yeah Yeah"). The pref `localTextCleanUp` (no UI)
    turns it off. "that that" and "had had" are kept.
    - **Grammatical repeats are dropped too, by choice** (the maintainer, 2026-11-19): "Nous nous sommes" becomes
      "Nous sommes", and "dass das das" becomes "dass das". The audit of 2026-11-19 (BUG-1) flagged this. The
      maintainer wants repetition dropped, so the mapper keeps no exceptions for each language.
  - **The engine shipped is the one Phase 33 benchmarked:** built from source as `src-tauri/stt-runtime.json`
    defines it (`npm run desktop:stt-runtime`), with the MSVC and OpenMP runtimes beside it.
  - `@tauri-apps/api` ~2.12 is a runtime dependency of the desktop build only.
- **Why:**
  - **Page to Rust fails.** Phase 34's first probe had the page post its File to Rust
    (`postMessageWithAdditionalObjects`). WebView2 accepts it, but wry's own message handler runs first and fails on
    every message that isn't a string, which stops WebView2 calling later handlers. A string message instead makes
    Tauri's IPC write a "JSON error" to the page's console.
  - **Rust to page keeps the File.** Phase 33's routes (a drop or a dialog giving only a path) would have needed
    Tauri's asset protocol for playback and an untested read-back for ElevenLabs uploads. The reverse hand-off keeps
    every use of the File as it was. A 2 GB file handed over cost no memory.
  - **One exe.** The same exe as the worker needs no change to `tauri build`, `tauri dev` or the MSIX's contents
    beyond the DLLs, and the worker is still a separate process.
  - **One process.** Phase 34's speed check found both models in one worker as fast as Phase 33's two processes:
    5 minutes in 18.8 s against 19.4 s, an hour in 224.6 s against 229.1 s, pinned at full clock.
  - **The C API.** Its words are as fast as the CLI's, which D51 left open.
- **Consequences:**
  - The desktop build's HTML drop no longer reaches the page (Tauri takes it). Only FileDrop used it.
  - Committed memory is about 4.9 GB while both models run in the one worker. RAM in use peaks at about 1.1 GB, the
    measure D51 chose.
  - No temporary files: the recording is read where it is, and the samples stay in memory. Phase 34's decision 4
    and its clean-up test don't arise.
  - Parakeet reports no language, so with Auto-detect a local transcript's language is '' (Phase 36 decides).
  - A module only the desktop build uses must do no work at import, or the web build keeps it (AGENTS.md rule 1).
    `verify:single-file` fails on the local engine's markers.

### D54 — The speech models' download as built: Rust's fourth host, the app's own folder, one attempt (2026-11-16; Phase 35)
- **Decision:** **Download speech models** in Settings (desktop only) fetches the files `pack.json` lists, and only
  when the user clicks it.
  - **The fourth host is Rust's, not the page's.** The web view's CSP and its three API hosts don't change; the page
    never talks to Hugging Face. Rust requests only the URLs compiled in from `pack.json`, each pinned to a commit on
    `huggingface.co` (`pack::is_pinned`), and follows their redirects by hand, over HTTPS only (a plain-HTTP hop is
    refused). The file's size and SHA-256 decide whether it is accepted, not the host it came from. No command takes
    a URL, a host or a folder. A debug build may read a test list (`DESCRIBE_SPEECH_PACK_TEST_LIST`) that points at
    `http://127.0.0.1`; a release never reads it.
  - **WinHTTP,** as D51 chose: Windows' proxy (PAC included) and certificate store, no revocation check, and
    `DeScribe/<version>` as the user agent. Nothing about the user is sent.
  - **The folder:** the package's `LocalCache\speech-pack\<pack id>\` (kept across updates, removed on uninstall);
    `%LOCALAPPDATA%\io.github.danielbird.describe\speech-pack\` unpackaged. Each file arrives as `<file>.part`, is
    checked for size and hash, and only then gets its name. Its hash goes into `receipt.json` at once, so the next
    status check hashes nothing (S6).
  - **One attempt.** A `.part` is resumed with a Range request; a `200` starts the file again; a `206` that doesn't
    fit drops the part. A failure ends the attempt with one kind: `blocked`, `offline`, `busy`, `disk`, `write`,
    `mismatch` or `gone` (Phase 35's Task 2), plus `cancelled` and `in-use`. No retries.
  - **A partly downloaded pack is `missing`, not `damaged`.** A file that's there but wrong makes it damaged;
    otherwise a file that isn't there makes it missing, so a cancelled download is offered again.
  - **A run, a download and a removal exclude each other.** Closing the window during a download asks first, as
    during a run (from Rust's own state, not the page's flag). A page load (F5) cancels a download as it cancels a
    run; the part is kept.
  - **Removing and cleaning up touch only what the app named:** this pack's listed files, their parts and the
    receipt, and other packs' folders that hold a receipt. At start, parts this build won't finish are deleted. After
    a download, other versions' folders go (Phase 35's decision 5). **Clear saved data** leaves the models.
  - **The commands:** `stt_download { downloadId, onProgress }`, `stt_download_cancel { downloadId }`,
    `stt_remove_models`, granted in the
    capability as the others. `stt_status` gains `downloading`, with the bytes received and the total.
  - **The page side:** `stores/speechPack.ts` holds the status, the progress and the last failure;
    `SpeechPackSection.vue` is Settings' band, after API keys. `getLocalSttBridge()` gives the provider and the store
    one bridge.
  - **The licences ship with the app:** the desktop notices end with a Speech models part generated from `pack.json`
    and `scripts/notices/models/`. A model without its licence fails `npm run notices` and both `--check`s, so
    `release` and `desktop:pack` can't ship it.
- **Why:**
  - The CSP governs only the web view, and the page has no reason to talk to Hugging Face. With the requests in Rust
    and the list compiled in, nothing the page or a server sends can add a URL.
  - The work laptop's network doesn't honour Range (Phase 33's D5), so resuming is a bonus, not something to retry for.
  - Calling a cancelled download damaged would give the commonest interruption a wrong message.
- **Consequences:**
  - AGENTS.md rule 2 names both: the page's three hosts, and Rust's downloads of `pack.json`'s URLs.
  - A new set of models means a new app version and a new download for everyone (RELEASING.md).
  - Phase 36's Setup reads `speechPack.status` to decide whether to offer the choice (its Task 2 says the settings
    store).

### D55 — Local transcription ships whatever the work laptop's speed (2026-11-16; Phases 35–36)
- **Decision** (maintainer): DeScribe goes ahead with transcribing on the computer even if it doesn't run well on the
  work laptop, the target platform D50 named.
  - **The laptop's speed no longer gates anything.** D51's go stops being provisional on Phase 36's run, and D50's
    target and floor (an hour of audio in 10 and 15 minutes) become what the app is measured against, not conditions
    for shipping it.
  - **Phase 36 doesn't wait for the laptop.** Its Task 1 timing run, and Phase 35's laptop rows (S1, S2, S5, S6, S8),
    can happen whenever the maintainer next has the Store build on the laptop, before or after Phase 36 is built.
  - **The laptop run is still wanted, for three things:**
    - **The download on the company network** (Phase 35's S1). If Hugging Face is blocked there, local
      transcription can't be set up on work laptops, however fast they are; installing the models from files (Phase
      35's *Out of scope*) is then the follow-up to plan.
    - **Honest wording:** what Setup and the User Guide say about speed. Until the laptop's numbers exist, they say
      only what holds everywhere ("Slower"), or give Phase 33's estimate as an estimate.
    - **The calibration** of the emulated laptop, for later work on the engine.
  - **A slow laptop is the maintainer's call, not a stop:** the result is recorded beside Phase 33's estimates, and
    the maintainer decides whether to try D51's list of changes (an AVX-512 build, threads, a lighter precision,
    steering long recordings to ElevenLabs).
- **Why:** the maintainer's choice, 2026-11-16.
- **Consequences:**
  - Phase 36's file is updated: Task 1 is no longer first or a gate, and its acceptance criterion asks for the laptop's
    numbers (or *not run* with a reason), not for a result within the floor.
  - Phase 35's "if S1 fails on the laptop, stop before Phase 36" no longer stops Phase 36. A failed S1 still goes to
    the maintainer, with the file-install follow-up.

### D56 — Setup's choice of engine, and a language on this computer (2026-11-16; Phase 36)
- **Decision:**
  - **Setup's options (D5) gain Transcribe with:** **ElevenLabs** or **This computer**, only in the desktop app
    with the speech models *ready*. It is a band after Recording, because the API key band below depends on it.
  - **The saved choice is kept apart from the engine in use:** while the models are missing, Setup uses ElevenLabs
    without a message, and a new download brings This computer back.
  - **With This computer, Setup asks for a language** (the maintainer, 2026-11-16): Language has no Auto-detect.
    Parakeet detects the language but doesn't report it, so a transcript made on Auto-detect had none, and Add to
    project translated even English (Phase 34). Auto-detect becomes English, and comes back when ElevenLabs is chosen
    again, unless the language was changed in between. A provider says whether it reports what it detected
    (`supports.autoDetect`). The replacement is saved in prefs (`languageAutoReplaced`), so it survives a restart
    (audit BUG-5, 2026-11-19): a new optional pref, so D18 doesn't apply.
  - **What doesn't apply locally is hidden, not disabled:** the API key band, Number of speakers and Zero retention.
  - **Settings' last run:** the line, and its **Timings** behind a closed disclosure. They ship (the maintainer,
    2026-11-16): they cost nothing on screen and help when a colleague reports slowness.
- **Why:** each thing in the user's terms (D13); a transcript that always knows its language.
- **Consequences:** D37's "Auto-detect is first in the list" holds for ElevenLabs only.

### D57 — A quote opens at its turn (2026-11-16; at the maintainer's request, during Phase 36)
- **Decision:**
  - **Every quote card and search hit has Open**, an icon after **Copy**. It opens the session on Output as **Open
    transcript** does (asking first when the transcript there would lose work), then scrolls to the turn, focuses
    it and tints it for a moment.
  - **In the words it was shown in:** English when the quote is a translation or the hit was found in English, if the
    transcript has a translation; the original otherwise.
  - **Marked quotes have it too** (not found, or left-out words that may change the meaning), whenever the ref names a
    turn that exists: reading the turn is how to check them (the maintainer, 2026-11-16).
  - **The player doesn't move** (the maintainer): the turn's timestamp plays it, as before.
  - **The search is kept** for the way back (`useProjectUi`), since leaving Analyse unmounts it.
- **Why:** a quote is checked by reading it in context; Copy alone left the reader to find the turn by hand.
- **Consequences:** one confirmation for every Open, rendered by ProjectView (`useOpenTranscript`).

### D58 — Transcribing on the graphics card, by the user's choice (2026-11-20; Phase 37)
- **Decision** (maintainer, answering Phase 37's planning questions): the desktop app can run both speech models on a
  graphics card, through **Vulkan**, as well as on the processor.
  - **Any card:** AMD, Intel or NVIDIA. The work laptop's Radeon 740M is the one it's measured on.
  - **The user chooses, in Settings, once:** **Run on** in *Transcribe on this computer*, with **Processor** and each
    card by its driver's name. **Processor is the default.** Setup doesn't change.
  - **It ships whatever the laptop's speed,** as D55 did for the processor. The app doesn't measure or recommend
    either; which is faster on a given computer is the user's to find out.
  - **Both models run on the chosen card.**
  - **A failure on the card says so** and offers **Try on the processor**, for that run; the setting stays.
  - **Accuracy isn't measured:** a few words differing from the processor's transcript is fine.
  - **Size matters little:** D50's limit of 40 MB more in the MSIX doesn't apply to the Vulkan engine.
  - **NeMo-Speech.cpp stays at v0.3.0** for both engines.
  - The agent may install the LunarG Vulkan SDK on the maintainer's PC and run NVIDIA's prebuilt v0.3.0 Vulkan release
    there, for Phase 37's first check.
- **How, as planned** (Phase 37's *Decided in this file*): a second engine, built from the same source with
  `-Backend vulkan`, in a `vulkan\` folder beside the processor engine, which stays byte for byte as it is. The cards
  are found by a worker process (`--stt-worker --devices`), never at launch. A saved card that's gone falls back to
  the processor without a message, as D56 does for the models.
- **Why:**
  - **Vulkan** is the only way to reach the work laptop's Radeon that keeps the engine, its C API and the models.
    CUDA reaches only NVIDIA cards and adds 110–640 MB; ONNX Runtime with DirectML or Windows ML would replace the
    engine and need third-party conversions of the models (Phase 33).
  - **Two engines:** a Vulkan build imports `vulkan-1.dll`, so on a computer without it one combined engine would
    fail entirely, and its processor path uses stock ggml rather than the patched build Phases 33–36 measured.
  - **The user's choice:** the gain on the laptop is uncertain (an estimate of up to 2×, from the 740M's 4 compute
    units and the shared 15–30 W), while a dedicated card may gain far more.
- **Consequences:**
  - A new prerequisite for building the desktop app: the LunarG Vulkan SDK, pinned in `stt-runtime.json` (1.4.363.0).
  - The MSIX grows from 5.5 MB to **21.1 MB**, and the installed app from 16.6 MB to 65.5 MB (measured, Phase 37's
    Task 6).
  - The worker gains a device in its job, two events (`device-missing`, and `device-found` after audit GPU-2) and an
    error kind (`gpu`); the page gains the pref `localDevice` (optional, so D18 doesn't apply) and the command
    `stt_devices`. A run that falls back keeps why in its timings, `fellBack`, which Settings shows under Timings
    (audit GPU-3).
  - Phase 36's *Out of scope* "any setting for … the GPU" is superseded; desktop.md's E7 holds with Processor chosen.
  - The transcript doesn't record the device (it would be a shape change, D38).
- **What the build found** (Phase 37, 2026-11-20; the numbers in local-stt.md's *As built (Phase 37)*):
  - **Both of the PC's cards transcribe both models.** The app's worker did an hour in 25.8 s on the RTX 2070 SUPER
    and 335.2 s on the UHD 770, against 201.9 s on the processor. 0.15–0.26 % of words differ from the processor's,
    and speakers agree on 99.95–100 %. So an integrated card can be slower than the processor, as feared, while
    leaving the processor almost free. The work laptop's numbers are G9's.
  - **Batching chunks on a card is broken in v0.3.0** (it crashes, or silently returns empty words). The worker sends
    one chunk at a time, and must keep doing so.
  - **The two models load one at a time on a card** (decision 8 changed): loading both at once let ggml-vulkan
    create the card's device twice, and the process aborted. After loading they run on their two threads as planned.
  - **Stock ggml on the processor is 13 % slower** than NVIDIA's patched build, which confirms the two engines.
  - **Finding the cards needs two DLLs:** ggml's device list is in `ggml.dll`, each device's name, type and memory in
    `ggml-base.dll`.
  - **Committed memory roughly doubles on a card** (8.7–9.4 GB against 4.9 GB), RAM in use doesn't: the worker has no
    commit limit. The first run on a card loads for 6–8 s while its pipelines are built.
  - `GGML_VK_PREFER_HOST_MEMORY` wasn't needed (decision 9).
  - Two cards with the same name are told apart by " (2)", " (3)": in Settings' **Run on**, a failure's message and
    **Ran on** alike (`cardLabel`, audit GPU-6).

### D59 — Find and replace names, by hand (2026-11-20; Phase 38)
- **Decision** (maintainer, answering Phase 38's planning questions): a **Find and replace** dialog on the Output
  page replaces one name at a time in the version on screen (the Original or the English). Matching is by whole
  words, ignoring case and accents. The user steps through the matches (Next, Replace) or replaces them all after
  a confirmation; there is no undo. A replacement in the Original also changes the machine's word list. Speaker
  labels, the file name and summaries are not changed.
- **Why:** colleagues need to take participants' names out of a transcript before it is sent to Claude or Gemini.
  Reading through and editing each turn is slow and misses some. Finding names automatically (future.md F5) is
  later work; this is the manual step it will feed.
- **Consequences:**
  - `Turn.text`, `Turn.words` and `translations.en.texts` change; the stored shape doesn't, so D18 doesn't apply.
  - `Turn.words` no longer always hold the machine transcription: a replaced word has the replacement and
    `logprob: null`. Anything that reads words (F1, word highlighting) must allow for that, as for D19.
  - A replacement in the Original makes those turns' English out of date (D39), and a summary out of date, as any
    edit does.
  - Names stay in the audio, the speaker labels, the file name and the glossary terms saved with the request.

### D60 — Summaries can be corrected by hand (2026-11-22; Phase 39)
- **Decision** (maintainer, answering Phase 39's planning questions): in Project mode, **Edit** turns a session's
  summary into a document the user types in, in place, as in Word: its text, and its themes and quotes added or
  removed. Edits are autosaved to the summary file with the transcript's change check (**Reload** / **Keep mine**).
  A researcher's text is trusted and not checked; quotes are still checked when shown, and a quote's words aren't
  edited. **Regenerate** replaces the edits, without a warning. No AI edits yet. This changes D21's "regenerated,
  never edited" and PROJECTS.md A11.
- **Why:** researchers need to correct the model's mistakes and reshape its themes. Fixing the transcript or the
  brief and regenerating can't do either, and the summaries are what the project chat reads first.
- **Consequences:**
  - The summary file is now read and written back, so it keeps unknown fields (D38). Its shape doesn't change:
    nothing records who edited it or when, so D18 doesn't apply and `createdAt` stays the model's.
  - An edited summary keeps its status; its hashes are the model's. OneDrive conflict copies of an edited summary
    tie on `createdAt`, and the newest `lastModified` wins.
  - A summary is no longer only the model's checked output: a hand-written finding or quote reaches the project
    agent as if the model had written it. Quotes that aren't found are marked, as before.
  - The editable text uses `contenteditable="plaintext-only"` with `role="textbox"` on the elements that show it,
    not `<textarea>`, so headings stay headings (an exception to AGENTS.md rule 9's "real `<input>`").
  - The project agent stays read-only.
- *Changed by D76 (Phase 46):* the blocks are gone. **Edit** opens the summary as one document, with selection and undo
  across it, and only the title is still a `plaintext-only` field. Autosave, the change check and the quotes stay as here.
- *Narrowed by D79:* **Regenerate** replaces only edits that DeScribe has read.

### D61 — The desktop app saves the .docx with Windows' Save dialog (2026-11-28; at the maintainer's request)
- **Decision:** in the desktop app, the Output tab's export button is **Save as .docx** (the version dialog's button
  **Save**). The file is built first, then Windows' Save dialog asks where (`showSaveFilePicker`, through
  `src/storage/folder.ts`; it opens where the last one was saved, Documents the first time). Once written, the button
  shows a tick for three seconds (no tip: the maintainer found the tick enough), and a status line tells screen
  readers the file name. A dismissed
  dialog saves nothing and says nothing. The web build keeps the browser's download.
- **Why:** the web view saves a download to Downloads with no dialog and no sign (desktop.md W7), so the button seemed
  to do nothing. The maintainer asked for "Save as .docx" and a confirmation.
- **Consequences:**
  - Building comes before the dialog because the browser lets a file picker open only within seconds of the click,
    and a file that can't be built then never leaves an empty one. A failed write is aborted, so a replaced file
    stays whole; the message suggests closing the file in Word, the usual cause.
  - No Rust command and no Tauri plugin: the app already grants the web view File System Access (W10). The cost:
    WebView2 titles Windows' dialog "Warning: this site can see edits you make", and the page can't change that.
    Another title needs the dialog shown from Rust.
  - The confirmation is not repeated in words on screen: the user just chose the place and name (D13).

### D62 — Add to project can leave the summary for later (2026-11-28; at the maintainer's request)
- **Decision:** the **Add to project** dialog has a **Summarise** checkbox (**Translate and summarise** for a transcript
  that isn't in English). It starts ticked when the project provider's key is saved, unticked when it's missing.
  Unticked, the job only saves the transcript: no key, no model, nothing sent to Claude or Gemini, and no translation,
  which exists only for the summary. A session added without a summary shows **Summarise** on Output where **Open
  summary** goes; it asks for the key when it's missing, as **Summarise** in Project mode does. This changes A14 in
  PROJECTS.md.
- **Why:** adding a session to a project shouldn't need a key or cost a model call. The maintainer wanted colleagues
  without a key to add transcripts too, and the summary can be made later from Output or Project mode.
- **Consequences:**
  - The pipeline asks for a key only when a step still to run translates or summarises (`usesModel`). A failed
    save-only add resumes without one.
  - When the dialog is only there for the key (a linked transcript, or a failed add), the box isn't shown: the job
    that resumes decides.
  - The data notice under the box no longer repeats its words: "The transcript text is sent to Anthropic."
  - **Summarise** for the session open on Output decides whether to translate from that transcript, not the folder's
    last scan, so edits made on Output since count.

### D63 — Gemma on this computer, and every build reads its translations and summaries (2026-11-28; Phase 40)
- **Decision (the maintainer, 2026-11-28):** the desktop app offers Google's open model **Gemma 4 26B A4B**,
  downloaded by the app when the user asks, as the speech models are (D50, D54). It does all three of DeScribe's
  language-model jobs: translation, session summaries and the project chat. It runs on the graphics card through
  Vulkan (D58). It is one entry in the model lists, chosen once installed and greyed out until then; the Translate
  dialog keeps its provider radios with a third, **This computer** (chosen from two mockups), and the web build's
  dialog stays as it is. No spike: the phase is built directly, and the hardware's numbers are measured, not a gate.
- **Decided in the phase file** (`phases/40-local-llm.md`, decisions 1–5):
  - **The file:** Google's quantisation-aware Q4_0 GGUF of the instruction-tuned model (`gemma-4-26B_q4_0-it.gguf`,
    14.4 GB, Apache 2.0), text only, pinned to a commit with its size and SHA-256 in `src-tauri/llm-pack/pack.json`.
  - **The engine:** llama.cpp built from a pinned release tag for Vulkan (`src-tauri/llm-runtime.json`), in its own
    `llm\` folder beside `describe.exe`, so its ggml never meets the speech engine's in one process.
  - **A worker that stays:** `describe.exe --llm-worker`, started on the first request, keeping the model loaded for
    10 idle minutes; one request at a time, queued by Rust; a cancel stops the request, not the worker.
  - **Tauri commands, not HTTP:** the page reaches it through `src/desktop/ipc.ts`, so the CSP and the page's three
    hosts don't change, and no port is left open.
  - **A graphics card only:** the card the user chooses, else the first dedicated one, else the first integrated one;
    the weights all on the card, or the experts on the processor and the rest on the card, or refused, worked out
    before loading from a budget that doesn't trust an integrated card's reported memory.
- **The readers (Phase 40's first commit):** `Translation.provider` and `SessionSummaryFile.provider` are a known
  provider or any other non-empty string. `TranslationSchema` accepts any non-empty string where it had
  `z.enum(['claude', 'gemini'])`, and `SessionSummaryFileSchema` keeps one where it read an unknown provider as
  missing. The export's **Language** line names a known provider and shows an unknown one as it was saved.
- **Why:** a transcript translated with Gemma (`provider: 'local'`) must open everywhere a transcript does, including a
  shared project folder read by the HTML file, and a Gemma summary must never be called Claude's: a colleague chose
  Gemma to keep the text on the computer.
- **Consequences:**
  - 1.1.0 to 1.4.0 have the enum, so they report a project transcript translated with Gemma as unreadable, ignore it
    as the last transcript, and read a Gemma summary as Claude's (D38: a new enum value is a shape change).
  - **The maintainer (2026-11-28):** colleagues are not yet using the app, so no build in their hands can meet one, as
    D52 found. The change lands as Phase 40's first commit and needs no release of its own.
  - What the phase builds, and anything it changes from the phase file, is D64.

### D64 — Gemma on this computer as built (2026-11-29; Phase 40)
- **Decision:** Phase 40 ships D63 as the phase file planned it, with the changes below. Each task's findings are in
  its Handoff; the reference is [local-llm.md](reference/local-llm.md), and the checklist (LM1–LM13) is in
  [desktop.md](reference/desktop.md#gemma-on-this-computer-phase-40).
- **What the build found, and what changed from the phase file:**
  - **The engine:** llama.cpp **b12840** (the plan named b12833), built with the speech engines' Vulkan SDK
    (1.4.363.0). b12840 also needed `LLAMA_BUILD_COMMON`, `LLAMA_BUILD_APP` and `LLAMA_OPENSSL` turned off. At this
    tag `llama_decode` and the old batch functions are deprecated, so the worker uses `llama_batch_ext_*` and
    `llama_process`.
  - **No `libloading`:** llama.cpp loads through `LoadLibraryExW`, as the speech engine does, now shared in
    `src-tauri/src/dll.rs`. No new crate.
  - **Placement reads the GGUF header itself** (`gguf.rs`): llama.cpp's dry run reports through a C++ map Rust can't
    call. Its estimates are high, which is safe. The context stays **65,536** tokens: it fits on both of the PC's
    cards.
  - **The experts on the processor stay memory-mapped:** `use_extra_bufts = false` (no repacking) and
    **`no_host = true`**. llama.cpp's default put them in the card's pinned host memory, and read the prompt at 42
    tokens a second on the RTX 2070 SUPER, against 178 with plain mapped memory and whole batches.
  - **On a dedicated card, the last layers' experts go on it too,** as many as its free memory holds with 768 MiB
    left beyond the estimates (`placement::CARD_EXPERTS_HEADROOM`). The free memory counts every program's use, read
    from Windows' GPU performance counters (`card_use.rs`), since ggml-vulkan's figure leaves other programs out.
    When it can't be read, no experts go on the card. Only `ffn_gate_up_exps` moves (272 MiB a layer):
    the Vulkan engine keeps `ffn_down_exps` on the processor, so the override names it. On the RTX that is 8 layers,
    and writing went from about 21 to 24 tokens a second. One layer more than the measured best fell back to the old
    speed, and two were slower than it, so placement keeps a layer clear of that. An integrated card reads the same
    RAM, so its experts stay put.
  - **Prefix reuse uses checkpoints** of the window layers (`PARTIAL_ONLY`), at most three, each about 300 MB of RAM.
    `swa_full` defaults to `true` at b12840 and is turned off: it would cost 13 GB more at 65,536.
  - **The grammar checks the token drawn** (the plan put it after the draw, where it would constrain nothing). The
    chain draws as usual; the grammar checks that one token, and only when it refuses it is the grammar applied to
    the whole vocabulary and the token drawn again, as llama.cpp's `common_sampler_sample` does by default. Applied
    first to all 262,144 tokens, it cut a summary's writing to 8.6 tokens a second on the RTX, against 22 this way.
  - **The template's tool calls aren't JSON:** `call:NAME{key:value,…}`, with strings between `<|"|>` tokens. The lazy
    grammar and the parser follow it. A call's string can't contain `<`.
  - **The model can write a marker itself.** Transcript text tokenised with special tokens off stays text, but
    Gemma, asked to repeat such text, wrote a real `<|tool_call>`. So the acceptance criterion now says what holds:
    the prompt can't contain one, calls and thoughts are read only from special tokens, and the grammars bound what a
    special token can start (structured output can't contain one, and a call can only be to a listed, read-only
    tool).
  - **Two more failure kinds:** `not-ready` (Rust's: not downloaded and checked, damaged, outdated, or being
    downloaded or removed) and `engine` (an unreadable message or grammar), shown as "Gemma had a problem on this
    computer. Try again."
  - **Rust's queue:** a failed load fails every request waiting behind it; a request cancelled while the model loads
    ends at once and the load carries on; **Remove** is `in-use` while a request runs or waits; a request for another
    card ends the idle worker; a power request is held while a request runs.
  - **The packs share one download** (`src-tauri/src/packs/`). Each receipt names its kind (`speech` or `llm`), so one
    pack's clean-up and **Remove** can't touch the other's files. Free space counts a `.part` as already there.
  - **The UI:** Gemma's credit is in About, beside the speech models' (decision 12 put it in the band; D13 keeps
    credits in one place). The chat settings show reading levels in tenths of an hour below 5 hours (Gemma's are 0.7,
    1.5 and 2.2).
  - **The MSIX** is 37.7 MB with `llm\`, against 21.3 MB without; installed, 115.8 MB against 66.1 MB. The model is a
    14.4 GB download, never in the package.
- **Why:** each change follows a measurement or a fact of the pinned tag (the Handoffs), and none changes what D63
  promised: nothing Gemma reads or writes leaves the computer, and a saved Gemma choice is never swapped for a cloud
  model.
- **Consequences:**
  - Still open: the certification kit on the MSIX with `llm\`, and the maintainer's LM rows (the real translation,
    summary and chat, the network off, LM6 near the full context, LM8's memory, and the work laptop, LM13).
  - The Store listing names the optional 14.4 GB download (desktop.md's Phase 40 wording).
  - A new Gemma file is a new pack id and another 14.4 GB download for everyone; the model id `gemma-4-26b-a4b` stays
    (RELEASING.md).

### D65 — Gemini 4 Hydrogen and Carbon in place of Gemini 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite and Argon (2026-12-02; Phase 41)
- **Decision** (maintainer's requests, 2026-11-30 and 2026-12-02): Gemini 4 Hydrogen (`gemini-4-hydrogen`)
  replaces Gemini 3.8 Flash in the Translate dialog, where it is the Gemini default, and as the cheaper Gemini
  project model. Gemini 4 Carbon (`gemini-4-carbon`) replaces Gemini 4 Argon as the stronger one. A saved choice
  of an old model moves to its replacement; summaries and chats made with the old models keep their names.
  Thinking stays `MEDIUM`. At the maintainer's further request (2026-12-02), Gemini 3.6 Flash and 3.5 Flash-Lite
  leave the Translate dialog too, so Hydrogen is the only Gemini translation model; a saved choice of either moves to
  it.
- **Why:** Google calls Hydrogen the recommended upgrade from 3.8 Flash. Its input and output prices are 3.8
  Flash's from 2027-01-01, which `MODEL_PRICES` already used, and its cache read is half ($0.075 against $0.15).
  Argon is being deprecated (maintainer, 2026-12-02); Carbon has its prices, limits and thinking levels.
- **Consequences:**
  - `models.ts` gains `RETIRED_MODELS`: a model no longer offered, the model a saved choice moves to, and its label.
    The next model swap adds a line there. *By provider since D95.*
  - The Translate dialog's Gemini **Model** select has one option, as Gemma's does.
  - 3.8 Flash and Argon have no price in `MODEL_PRICES`: nothing sends them requests after the update.
  - Live checks G2, A1–A4 (Gemini), H2 and C1 are run with Hydrogen and Carbon. HY1 and CB1 check that each takes
    `thinkingLevel` through `generateContentStream`, as DeScribe sends it.

### D66 — Microsoft Foundry in the desktop app: MAI-Transcribe-2.5 and Claude, with the user's resource (2026-12-14; Phase 42)
- **Decision** (maintainer, 2026-12-14): the desktop app can transcribe with Microsoft's MAI-Transcribe-2.5 (Azure
  Speech's fast transcription) and run translation, summaries and the chat on Claude deployed in Foundry, both in one
  Foundry resource whose endpoint and key the user enters. The app converts every recording to mono audio on the
  computer first. Foundry is one more choice; the HTML file has none. *Replaced by D70: the HTML file has it too.*
- **Amended** (maintainer, 2026-12-15): one Claude deployment for each model, Sonnet 5.5 and Opus 5.5, where there was one in
  all. The model menus list **Sonnet 5.5 in Foundry** and **Opus 5.5 in Foundry**, so changing model doesn't take a trip to
  Settings. One without a deployment is greyed out, with no other words.
- **Why:** organisations that keep AI work in their Azure tenant can use DeScribe under their Microsoft agreement
  (for Claude, Anthropic's data terms as well), with their own keys, as with the other providers.
  MAI-Transcribe-2.5 gives speakers and word timings, as ElevenLabs does; Claude in Foundry is the API DeScribe
  already speaks.
- **Consequences:**
  - The desktop CSP gains `https://*.cognitiveservices.azure.com` and `https://*.services.ai.azure.com`, the first
    hosts that aren't fixed. Only a resource name typed by the user reaches them; `verify-single-file.mjs` keeps the
    web build free of both. *Both builds have them since D70.*
  - `@anthropic-ai/foundry-sdk` 0.6.x is a runtime dependency of the desktop build. Its 1.x needs
    `@anthropic-ai/sdk` 1.x; moving both is a phase of its own. *Of both builds since D70.*
  - Microsoft's catalog lists MAI-Transcribe-2.5 as a **preview** (2026-12-15). Its published length limits disagree,
    and none is given for diarization. The strictest is 2 hours and 250 MB a request (reference/foundry.md).
  - Recordings over 1 hour go in parts (maintainer, 2026-12-15), up to 10 hours in all. MAI numbers the speakers of each
    part from scratch, so each part repeats some audio from before it, and DeScribe matches the speakers on that. A wrong
    match can't be undone by the user, so a doubtful one becomes a new speaker. Live check FY3 sets the lengths.
  - Claude in Foundry runs by default on a service Anthropic operates on Azure, as a Global or US Data Zone
    deployment, not in the resource's region. The user can deploy the version hosted on Anthropic's infrastructure
    instead, and DeScribe can't tell which it is using. PRIVACY.md says so.
  - Costs shown for Claude in Foundry are Anthropic's standard prices. A US Data Zone deployment costs 1.1 times as
    much, and DeScribe can't tell which one it is using.
  - A converted copy of the recording sits in the app's folder while a Foundry run lasts.
  - Claude in Foundry has no server-side fallback: a refusal ends as `refused`.
  - Signing in with the Azure CLI (Entra ID) is left for later. `FoundryAuth` is where it goes, and Rust would run
    `az`; that is why Foundry is in the desktop app only. *The HTML file has Foundry since D70, without this.*
  - Live checks FY1–FY8 (reference/foundry.md). Colleagues get Foundry once FY1–FY4 pass.

### D67 — The desktop app keeps API keys in Windows Credential Manager (2026-12-16; Phase 43)
- **Decision:** in the desktop app, a remembered key is a generic credential in Windows Credential Manager, one for
  each provider, on this computer only. An unticked key stays in the app's memory until it closes. No key is in web
  storage once the saved ones have moved over, when the app first starts. Where an organisation blocks Credential
  Manager, remembered keys stay in `localStorage`, unencrypted, and Settings says so. The HTML file keeps D3's storage.
- **The checkbox comes ticked** in the desktop app (maintainer, 2026-12-16), so a key is entered once. Where Credential
  Manager is blocked it comes unticked, since storing a key unencrypted takes the user's own tick. The user's choice is
  kept, an untick also after **Forget all keys**. The HTML file stays opt-in (D3).
- **Why:** `localStorage` is plain text in the user's profile folder: a copy, a backup or a stolen disk gives the keys
  away. Credential Manager encrypts them under the Windows sign-in. D3's reason for opt-in was that any local HTML file
  could read a remembered key, which isn't so here. Unticked, the maintainer's own Foundry key was gone at every start,
  while its endpoint and deployments stayed and nothing said why.
- **Consequences:**
  - It doesn't stop a program that runs as the user, or a script inside the page, which holds the keys to call the APIs.
  - The `windows` crate, not `keyring`: no new dependency, and no roaming to other computers.
  - The keys are read once, before the app is created, so `secrets.ts` stays synchronous.
  - A key that couldn't be read is never taken for an empty one, so a fault can't delete it.
  - Where it is blocked, nothing is gained over D3, but **Remember keys** still works. DPAPI could encrypt them later.
  - Uninstalling leaves the entries: **Forget all keys** first.
  - On a Windows account that people share, a key stays for the next person unless the box is unticked. Settings says so.

### D68 — The chosen language wins, and Translate is always offered (2026-12-16)
- **Decision:** a language chosen on Setup is the transcript's language, whatever the engine reports.
  **Translate to English** is offered for every transcript with speech, also an English one. This replaces D14's
  "hidden for English transcripts".
- **Why:** the maintainer transcribed an interview held through an interpreter (English interviewer, German interpreter
  and respondent) with German chosen. The engine reported English, which replaced the choice, so Translate was
  hidden and the summary was made from untranslated German. One code can't describe a recording in two languages, and with
  Auto-detect there is no choice to go by.
- **Consequences:**
  - An English transcript's translation counts as its English everywhere: search, summaries, quotes, and which turns are
    out of date (D39). Its quotes don't say "translated from English".
  - **Add to project** still translates by itself only if the language isn't English, or a translated turn has changed.
    A two-language recording that Auto-detect calls English is translated on Output first.
  - The translation prompt leaves out the source language when it is English, and the version switch, the export dialog and
    the Word file call the original just "Original", so the two versions don't share a name.
  - Transcripts saved before this keep the language that was reported.

### D69 — A turn can be given to another speaker (2026-12-17)
- **Decision** (maintainer): on Output, the speaker's name in each turn opens a list of the transcript's speakers.
  Choosing one gives that turn, and only that turn, to them. It is there in both versions and while editing text, but not
  when the transcript has one speaker.
- **Why:** engines sometimes give a turn to the wrong person, and renaming under **Speakers** changes all their turns.
- **Consequences:**
  - `Turn.speakerId` is overwritten; the machine's choice isn't kept. The stored shape is the same, so D18 doesn't apply.
  - The English stays current, as it depends only on the text (D39). A summary in a project becomes out of date, as after
    a rename.
  - A speaker left without turns stays under **Speakers** and in the list, so a turn can be given back. The Word file's
    Speakers line leaves them out. *A merge removes speakers from the list: D72.*
  - The list opens over the name, with the current speaker's text exactly on it (maintainer, 2026-12-17). Near the
    window's edge it is cut off and scrolls instead of moving. The current speaker is in bold and blue, without a tick.
  - Neighbouring turns of one speaker aren't merged, and new speakers can't be added (future.md F3).
  - Each name is a button, and only the turn whose list was opened last has a `<select>`: one in every turn doubled the
    time a rename takes on a 3-hour transcript (D17). The buttons add about 70 ms to showing the first matches in
    **Find and replace** there (about 140 ms, over the perf test's 100 ms target); accepted as too rare to matter.

### D70 — Microsoft Foundry in the HTML file too (2026-12-17; Phase 44)
- **Decision** (maintainer): the HTML file offers Microsoft Foundry as the desktop app does (D66), for transcription,
  translation, summaries and the chat. It sends a recording as it is, so only WAV, MP3, FLAC and Ogg Opus, up to 2 hours and
  249 MB. This replaces D66's "the HTML file has none".
- **Status:** built on 2026-12-28. Live checks FH1 (in Chrome and Edge) and FH2 passed on 2026-12-28, so it goes ahead.
  FH3–FH5 are open. The HTML file doesn't go to colleagues with Foundry in it until FH3, FH4 and Phase 42's FY2 and FY4 pass.
- **Why:** colleagues who use the HTML file have the same Azure agreements. Microsoft's model takes only those formats, and
  converting others in the browser needs a new library, which the maintainer didn't want.
- **Consequences:**
  - The HTML file's CSP gains `https://*.cognitiveservices.azure.com` and `https://*.services.ai.azure.com`. `connect-src` no
    longer stops data from going to somebody else's Azure resource. `script-src` still stops injected code from running (T1).
  - The resource's name is saved in `localStorage` with the other settings. Another local HTML file can replace it, as it can a
    key (D3), and recordings, text and the user's key would then go to that resource. The maintainer accepted this on 2026-12-28,
    with the resource's name shown on Setup while Foundry is chosen, so that a change can be noticed.
  - `@anthropic-ai/foundry-sdk` 0.6.x is a runtime dependency of both builds.
  - M4A and video are refused with Foundry in the HTML file. ElevenLabs and the desktop app take them.
  - An extension that DeScribe doesn't know only gets a warning on Setup (since 2026-12-29, audit FND-2; confirmed by the
    maintainer: Phase 44, decision 2).
  - No cutting into parts there, so a long recording that MAI can't do in one request fails. The desktop app cuts it.
  - A remembered Foundry key is unencrypted in the browser's storage, as the other keys are, and all of D3 applies to it.
  - Live checks FH1–FH5 (reference/foundry.md), besides Phase 42's.

### D71 — A speaker's circle goes to their first turn (2026-12-17)
- **Decision** (maintainer): under **Speakers** on Output, clicking a speaker's circle scrolls to their first turn, tints it
  for a moment and focuses it, as a quote's **Open** does. Always the first turn, and nothing plays.
- **Why:** to see who a speaker is before naming them.
- **Consequences:**
  - The version on screen and **Edit text** stay as they are.
  - It pauses **Follow playback** as scrolling by hand does, or the list would go back at the next turn. The next play or
    turn click resumes it.
  - A speaker left without turns (D69) has a plain circle.

### D72 — Speakers with the same name can be merged (2026-12-17; Phase 45)
- **Decision** (maintainer): under **Speakers** on Output, an icon appears beside a name that two or more speakers share. Clicking it
  gives all their turns to the first of them and removes the others. Each shared name has its own icon. It can be undone until the next
  merge or until the user leaves Output.
- **Why:** engines sometimes report one person as several speakers, and giving turns over one at a time (D69) is too slow.
- **Consequences:**
  - Sharing a name does nothing by itself: two people can have the same one.
  - Upper and lower case and extra spaces are ignored; accents aren't.
  - The other speakers keep their default name and colour: `Speaker.number`, optional, written only by a merge (D18, D38).
    *Deleting a speaker's last turn writes it too: D77.*
  - The English stays current (D39). A summary in a project becomes out of date, as after a rename.
  - Which turns came from whom isn't saved, so a merge can't be undone later.
  - Merging two of the four speakers of a 3-hour transcript takes about 100 to 130 ms (docs/TESTING.md). Its target is 300 ms, not
    a rename's 100 ms: it is one click, not a keystroke.
  - Neighbouring turns of the merged speaker aren't joined (future.md F3).

### D73 — A summary's out-of-date notice can be dismissed (2026-12-17; at the maintainer's request)
- **Decision:** the "Out of date" notice above a summary has **Dismiss**. It hides the notice for that session until its
  transcript or the project's brief is edited again.
- **Why:** many edits, such as a corrected typo, don't change what the summary says.
- **Consequences:**
  - Only the notice goes. The summary is still out of date (D21): the list tells screen readers so, and **Summarise all**
    includes it. **Regenerate** moves to **Details**, as for a summary that is up to date.
  - A dismissal is a hash of the summary's `createdAt`, the transcript's hash and the brief's hash, so any change to one of
    them ends it. Undoing an edit back to the dismissed text hides the notice again.
  - It is saved per computer, under the new key `describe.v1.dismissedStale`, not in the project folder: colleagues still
    see the notice. **Clear saved data** removes it. A new key with a default, so D18 doesn't apply.

### D74 — Find and replace in a summary (2026-12-17; at the maintainer's request)
- **Decision** (maintainer): a session's summary in Analyse has **Find and replace…**, beside **Edit**. It is the same button
  and dialog as on Output (D59): one component, `FindReplace.vue`, given a `ReplaceSource` for the transcript or the summary.
- **Why:** taking a name out of a transcript left it in the summary, where each place had to be edited by hand.
- **Consequences:**
  - It searches the text **Edit** can change (D60). A quote's words are the transcript's and a research question's are the
    brief's, so both are left out: a name there stays until the quote is removed or the brief is changed. "Not discussed in
    this session." is left out too, since the app looks for those exact words.
  - It doesn't turn editing on. The replacement goes through the edit store's draft, with the same save, change check and
    notice. The draft closes by itself once the file has it.
  - As on Output, it is hidden while editing and while the pipeline works on the session, and there is no undo.
  - A renamed theme is new unless another session uses the name, as after an edit by hand.

### D75 — Lists in a model's text are shown as lists (2026-12-17; at the maintainer's request)
- **Decision:** a summary's synopsis, overview, findings and theme descriptions are read through the same small Markdown subset
  as the chat's answers: paragraphs, headings, lists, bold and italic. One parser, `src/domain/richText.ts`, serves both.
- **Why:** models write lists in these texts. The summary showed them as one run-on line ("We need: - Cost - Time"), and an edit
  or a replacement saved them that way.
- **Consequences:**
  - A list written on one line is broken out, but only after a colon, or on a line that starts with •. Elsewhere a dash is taken
    as part of the sentence.
  - Lists nest by indentation. A numbered list goes on after a blank line, a quote or a paragraph, with its own numbers.
  - **Edit** (D60) still shows plain text, with the markers, and now a line per item. These four texts keep the line breaks
    around items, headings and paragraphs; other line breaks still become spaces, and the other texts are still one line.
    Enter in an item starts the next one; in an empty item it does what Enter did before.
    *Changed by D76:* **Edit** shows the lists, bold and italic as they are read, and the subset gains line breaks and bold
    italic.
  - The prompts and the files' shape don't change. Summaries already saved are shown with their lists, unless an edit had put a
    list on one line with no colon before it.

### D76 — Summaries are edited as one document, with Tiptap (Phase 46, 2026-12-17)
- **Decision** (maintainer): **Edit** opens the summary as one document in a Tiptap editor, in place of a `contenteditable` for each
  piece of text (D60). Return starts a paragraph and Shift+Return a line break. Bold, italic and lists are shown as they are read.
  Selection and undo cover the whole document, except the title.
- **Why:** people edit summaries for long periods. D60's blocks were made for small corrections: no selection or undo across them, and
  Return moved on.
- **Consequences:**
  - New runtime dependencies: `@tiptap/*` (MIT), over ProseMirror. About 380 KB more in both builds. Only `src/ui/editor/` imports them.
  - The research questions and the respondents can't be deleted. A guard clears a selection across sections field by field.
  - The file's shape doesn't change. The texts stay in D75's Markdown subset, which gains line breaks (two spaces and a newline) and
    bold italic. Older versions show a space, and a stray asterisk.
  - A text that isn't changed is saved as it was.
  - Quotes are still the transcript's words (T13), and pasted text never becomes a quote by itself. **Add quote** is in the
    editor's toolbar, not under each entry, so nothing moves when **Edit** is pressed.
  - Dragging a selection from one field into another is turned off: cut and paste moves it.

### D77 — Turns can be deleted, for good (Phase 47, 2026-12-18)
- **Decision** (maintainer): **Delete turns…** on Output puts a checkbox beside each turn. The turns ticked are deleted after a
  confirmation. There is no undo and no history. Shift+click ticks a range. At least one turn must stay.
- **Why:** colleagues need to take whole sections out, such as small talk, a break, or something a respondent asks to have removed.
- **Consequences:**
  - A turn goes from both versions, with its words, its English and the hash of its text (D39). The stored shape is the same, so D18
    doesn't apply.
  - A speaker whose last turn is deleted leaves the list, so their name goes too. The others keep their default name and colour, as
    after a merge (D72). A speaker who already had no turns stays (D69).
  - It is saved at once, not after the usual delay, so closing the tab can't bring the turns back. In a project the session's file
    changes too, with the usual change check. A merge made before can't be undone any more.
  - The turns left keep their ids, which translations and summary quotes point to, so the ids can have gaps.
  - **What it doesn't reach:** the recording, Word files already made, OneDrive's own earlier versions of the project's file, and what a
    summary or a saved chat already says. The summary becomes out of date, and its quotes from a deleted turn show as not found.
  - While the recording plays through a deleted part, the turn before it stays highlighted, as in any gap.
- **Select Fillers** (2026-12-18; at the maintainer's request): while selecting, a button before **Cancel** ticks every turn
  that says nothing but "Yes.", "Yeah.", "Okay.", "Mm-hmm." and the like. It only ticks: the user checks them and clicks **Delete**.
  - A fixed list of English and German words and sounds, matched against the whole turn (`src/domain/fillerTurns.ts`), not a model:
    it is instant, works offline and costs nothing. Another language needs its words added, or its English shown.
  - It reads the version on screen, as Find and replace does (D59), and adds to the turns already ticked.
  - It can't tell a listener's "Yes." from an answer to a question, so it ticks both. A turn that asks ("Okay?"), says no ("No.",
    "Uh-uh.") or gives an opinion ("Exactly.") is left alone.

### D78 — Two versions of the brief: the user chooses (2026-12-22)
- **Decision** (maintainer): when the project folder holds a conflict copy of `describe-project.json` with another name or brief,
  Analyse says so. **Compare…** shows the parts that differ, side by side, and the user keeps the one in use or takes the other.
- **Why:** OneDrive keeps the online version under the usual name and renames the one on this computer (F10). Of two people who
  changed the brief, one silently lost theirs, and it guides every summary. The newest isn't taken by itself, as it is for sessions
  and chats: either may hold work the other lacks.
- **Consequences:**
  - The choice is noted in the project file (`settledCopies`, optional, so D18 holds and older versions keep it, D38). Colleagues
    aren't asked again. An entry is a hash of the copy's name and content, so a copy that changes is asked about again.
  - The copy's file is never deleted or changed: DeScribe deletes no one's files. Taking the other version replaces the one that was
    in use, with the usual change check.
  - There is no merging. To combine the two, copy the text from the dialog into **Brief**.
  - Each rescan also lists the project folder itself. A copy that can't be read is listed with the other unreadable files, and one of
    another project (another `id`) is ignored.

### D79 — Regenerate leaves a summary alone that changed since it was read (2026-12-22)
- **Decision** (maintainer): **Regenerate** and **Summarise** replace a session's summary file only if it is as DeScribe last
  read it. Otherwise they stop with a message, and the file is read again, so the user sees it before trying again.
- **Why:** D60 lets **Regenerate** replace edits without a warning because the user can see them. A colleague's edit that
  arrived since the last rescan (up to two minutes ago) was replaced too, though nobody here had seen it.
- **Consequences:**
  - The file is checked before the request, so nothing is paid for in vain, and again before the save. A change made while the
    model works loses that reply.
  - Once the new version has been read, **Regenerate** replaces it as before.

### D80 — The desktop app's features share code through `shared/` only (2026-12-22; audit DES-1)
- **Decision:** in `src-tauri/src/`, `stt`, `llm` and `foundry` never name each other. What they share is in `shared/`, which names
  none of them, nor `packs` or `keys`. Only `lib.rs` and `main.rs` know every feature.
- **Why:** `stt` held the process control, run places, card types and decoding that Gemma, Foundry and the downloads used, so
  they depended on each other in circles, and near-copies drifted: only one of two workers had a limit on its exit (BUG-2 of 21
  December 2026).
- **Consequences:**
  - `src-tauri/tests/layering.rs` fails if a module names one it mustn't.
  - A recording is converted for Foundry by `describe.exe --convert-worker`, no longer by a mode of the speech worker.
  - A worker that Windows gives no way to end isn't started: the run fails with `engine`.
  - What one feature must do for another goes through `lib.rs`, as Gemma making way for a transcription does (`BeforeCard`).

### D81 — A search says what it left out, and every hit can be reached (2026-12-22; search audit BUG-4, DES-1, DES-2)
- **Decision:** in the agent's `search_transcripts`:
  - An English search ends with the sessions and turns it skipped because they have no current English.
  - Up to 12 sessions named in `sessions` share the call's 60 hits, and `page` goes through their hits. Otherwise the limit
    stays 5 hits per session, and `page` goes through the sessions.
  - An empty `sessions` list means all sessions.
- **Why:** the model took "No hits" as a finding when the text hadn't been searched, and saw only a session's earliest five hits.
  Sharing alone would still hide the 61st hit, and paging five at a time would use up the tool calls.
- **Consequences:**
  - The note is in the result, not in the instructions, so it doesn't touch the cached prefix. It names at most 20 sessions per
    line, because search results don't count towards the reading budget.
  - The tool's description changed, so every cached prefix was invalidated once.
  - The researchers' search box is unchanged: it searches both languages and has **Show all**.
  - Whether the models page well isn't measured yet. It belongs with live checks A1 and A2.

### D82 — The agent is told when a summary is older than its transcript (2026-12-22; search audit DES-3)
- **Decision:** the session's card, and its summary in `get_summaries`, say when the transcript has changed since the summary
  was made. The corpus reader compares the summary's `transcriptHash` with that of the text the agent reads.
- **Why:** the agent could repeat a finding that the transcript no longer supports. Its quotes are checked again, but its own
  sentences aren't.
- **Consequences:**
  - The project's `stale` status isn't used: it also covers a changed brief, which doesn't put the findings in doubt.
  - A renamed speaker or a new translation marks the summary too, as in the app.
  - Dismissing the notice in Analyse (D73) doesn't change what the agent is told.
  - `get_summaries` no longer says that its quotes are "already checked", but that they were checked when the summary was
    made. Its description changed, so every cached prefix was invalidated once.
  - Whether the models act on the mark isn't measured yet. It belongs with live checks A1 and A2.

### D83 — A model's facts are one record, and an error says whether it lasts (2026-12-23; language model audit DES-1)
- **Decision:**
  - `models.ts` has one record per model: its id, provider, label, prices, reading levels and the size at which a chat is long.
    Every field is required. The lists the user chooses from are made from the records. *The records are in `modelFacts.ts`
    since D95.*
  - `ProviderError.lasting` says that every later request would fail too, until something is put right. The provider that knows
    sets it. A bad key, a spent quota and whatever is fixed in Settings always last. **Summarise all** stops on a lasting error.
  - `stores/modelReady.ts` has the one rule for whether a model can be chosen now.
- **Why:** the stores and the dialogs asked which provider it was. A new one would have fallen back, without a word, to the cloud
  models' limits, to no price, or to a queue that carries on through an error every session meets.
- **Consequences:**
  - **A new model** needs its record, added to `MODELS`, and an entry in each list that should offer it.
  - **A new provider** doesn't compile until it has its setup and factories, its translation models, its rule in `modelReady.ts`
    and its place in `NEEDS_ONLY_A_KEY`. The compiler can't ask which of its errors last: `llmProviders.spec.ts` has a case for
    each provider.
  - A rate limit lasts for Gemini (T15) and for Claude in Foundry, not for Claude at Anthropic, as before.
  - A Claude model in Foundry has no record of its own: it is the same model, at the same list prices (D66).
  - Nothing changes for the user.

### D84 — A Store package is made only from committed code that passed every check (2026-12-26; maintainability audit MNT-1)
- **Decision:** `npm run desktop:pack` follows the rules of `npm run release`: a clean tree, a dated CHANGELOG entry, a version
  not packed yet, and every check first, plus `cargo test`. Both take the rules from `scripts/releaseChecks.mjs`. A trial for
  this PC (`-- --sign`) skips them, and has `-trial` in its name.
- **Why:** the package was built without tests, from whatever files were there, and replaced one of the same version. Nothing
  tied it to a commit.
- **Consequences:**
  - A package for the Store takes several minutes longer, and there is no option to skip the checks.
  - The web build and the e2e specs run too: the desktop app has the same page, and `verify:single-file` checks its CSP.
  - Both scripts check the tree again after the build, and the `.sha256` names the commit.
  - `npm run release` still needs no Rust toolchain, so it doesn't run `cargo test`.
  - A new check goes in `checkCommands`, so both releases get it.

### D85 — ESLint's layering rules are made by one helper, and a spec checks them (2026-12-26; maintainability audit MNT-2)
- **Decision:**
  - `restrictImports` in `eslint.config.js` makes every `no-restricted-imports` block. It always adds the packages with one
    home (zod, Tauri, the Foundry SDK, Tiptap), and matches a layer's bare folder (`'../providers'`) as well as its files, however
    the path is written (`@/providers` too, should there be an alias).
  - `scripts/layering.spec.ts` lints made-up files with the real config.
  - Features and the UI may import `providers/errors`, `providers/*/types` and `providers/llm/models` (a model's facts, D83),
    and nothing else from `providers/`.
  - `src/lib/` imports no layer, and app code doesn't import `src/testing/`.
  - App code has no `import()`, as a value or a type, in a script or a template, and no `import.meta.glob`.
- **Why:** ESLint replaces a rule's options per file instead of merging them. Seven blocks repeated the same list by hand, and
  imports that AGENTS.md rule 4 forbids passed. `no-restricted-imports` doesn't see `import()`, which a single file has no use
  for anyway.
- **Consequences:**
  - Specs in `domain/`, `features/` and `ui/` may still import providers, and those in `domain/` and `ui/` storage. Specs in
    `storage/`, `stores/` and `ui/editor/` keep to their layer's rules. Any spec may use `import()` for its mocks.

### D86 — A transcript edit is saved by `commit`, and a change to turns' text goes through `withTurns` (2026-12-26; maintainability audit MNT-3)
- **Decision:**
  - In `stores/transcript.ts`, every edit ends in `commit` (saved after the delay) or `commitNow` (saved at once). They
    replace the document, mark it unsaved in its project and save it. Only `setDoc`, `loadAutosave`, `clear` and **Reload**
    set the document directly: they aren't edits.
  - A change to the text or words of turns goes through `withTurns` in `domain/turnText.ts`, which gives a translation from
    before D39 its `sourceHashes` first.
  - Find and replace in a transcript is in `domain/transcriptReplace.ts`, as it is for a summary in `summaryReplace.ts`.
- **Why:** each of the eight edits did its own saving, and two repeated the hash rule. Forgetting either passed the type
  check, and could lose an edit or show outdated English as current.
- **Consequences:** nothing stops a new edit from setting the document directly, so it also belongs in the list of edits in
  `transcriptLink.spec.ts`.

### D87 — Preferences are one table, and the recording has its own store (2026-12-26; maintainability audit MNT-4)
- **Decision:**
  - `stores/settings/prefs.ts` makes one ref for each field of `PrefsSchema`, and loads, saves and resets all of them in loops.
  - `stores/recording.ts` has what belongs to one run: the file and its check, the number of speakers, and what Setup still
    needs. It reads the settings store, which never uses it.
  - The API keys and the graphics cards are modules in `stores/settings/`, which `settings.ts` puts together.
- **Why:** a preference was defined in about five places. One left out of `resetPrefs` would have survived **Clear saved data**,
  and neither the compiler nor a spec would have said so.
- **Consequences:**
  - **A new preference** needs its field in the schema, a line in what `settings.ts` returns, and a changed value in
    `prefs.spec.ts`, which doesn't compile without it.
  - Preferences are saved one at a time, except the translation's provider and model. Each provider has its own default
    model, so one of the two alone would load as another choice (`SAVED_WITH` in `prefs.ts`).
  - Of Foundry's preference, only the parts that changed are saved, the endpoint or a deployment, so that a second open tab can't
    bring back an earlier endpoint (`mergeFoundry` in `prefs.ts`; since 2026-12-29, audit FND-3).
  - What the engine's rules do to the language at start is saved at once, with `languageAutoReplaced`. If the two disagreed in
    storage, the next start could replace a language the user had chosen.

### D88 — Every model pack has one life cycle, in each layer (2026-12-26; maintainability audit MNT-5)
- **Decision:** the speech models and Gemma share one piece in each layer for their status, download, cancel and removal.

  | Layer | Shared | What a pack adds |
  |---|---|---|
  | Rust | `packs/place.rs`, `packs/lifecycle.rs` | its commands, and what it must wait for or end first |
  | Bridge | `src/providers/packs/` | the commands' names, its status' schema, what its failures call it |
  | Store | `stores/modelPack.ts` | Gemma's `ready` and last request |
  | Settings | `ModelPackSection.vue`, `RunOnChoice.vue`, `RunTimings.vue` | its words, and what it shows once installed |

- **Why:** each was written twice, so a fix had to be made twice. Gemma's code also took its download errors, credits and card
  type from the speech provider's folder.
- **Consequences:**
  - `src/providers/llm/` imports nothing from `providers/transcription/` but `types`, and ESLint checks it.
  - The speech models' download takes its place while the runs' place is locked, so a run can't start in between. A test in
    `stt/commands.rs` checks it.
  - Rust says how far the check of a finished file is for every pack, but only Gemma's bridge passes it on: the speech
    models' check is over in a second or so.
  - The graphics cards are still listed by the speech commands (`stt_devices`), for Gemma too: it is the speech engine's
    worker that finds them.
  - A third pack needs its list in `packs/`, its commands with their permissions, a bridge, a store and a section.
  - Nothing changes for the user, but one technical detail: Gemma's "already being downloaded" is now worded as the speech
    models' is.

### D89 — A search hit only displays; what one hit has at a time is the list's (2026-12-26; maintainability audit MNT-6)
- **Decision:**
  - `SearchHit.vue` shows one hit from its props. It uses no store.
  - `SessionSearch.vue` keeps what only one hit has at a time: the open quote (`useOpenQuote`), "Copied" and the text to copy
    by hand (`useCopies`), and the error from **Open**.
  - `useCopy`, for one thing to copy, is made from `useCopies`.
- **Why:** the search, the hit's markup and the hand-measured animations were in one component, and it had its own copy of
  `useCopy`. With the state in each hit, several could be open or show a text to copy at once, each with its own status line
  for screen readers.
- **Consequences:**
  - `useOpenQuote` measures `SearchHit`'s `.snippet`, `.before`, `.after` and `.quote-text`, so these change together.
  - Anything that replaces the results calls its `close()`, since a hit found again keeps its element, height included.

### D90 — Transcribe and Analyse share one path in the top row (2026-12-26)
- **Decision** (maintainer): on the Transcribe steps and in Analyse, the unfolded top row (D32) is the same path: Home,
  Setup, Glossary, Output, **Analyse**. So the user goes between them without passing Home. The row always calls the page
  Analyse, where D32 had it name the project.
- **Consequences:**
  - Analyse is outside the **Steps** navigation, since it isn't a step. The browser's Back returns to the page left.
  - The open project's name is no longer on Analyse itself. Home's **Analyse** tile and the **Brief** show it, and screen
    readers still hear it when the project opens.
  - The path is longer, so to stay on one line its separators move closer below 43rem, and its text is smaller below 37rem
    (was 30rem). `--top-row-bottom` changes at 37rem too.
  - Up to 72rem, **Brief**, **Change** and the model have their own line under the path, so opening it moves nothing.

### D91 — Settings is a button on Home (2026-12-26)
- **Decision** (maintainer): Home opens Settings from a slim bar under the **Transcribe** and **Analyse** tiles, where D27
  had only the footer's link. Home has no footer, so it names Settings once (D13).
  The other pages' footer has a small version of the bar, as wide as Analyse's sidebar (2026-12-28; it was a link).
  The Transcribe steps' **Back**, **Next** and **Run** share its row, or sit above it in a narrow window, and stay pinned to
  the bottom of the window (2026-12-28). **Back** keeps to the page's column: at its left edge, or beside **Run** where Settings
  covers that edge.
  On Output, **Settings** is pinned too, on the player's row: the player's content starts clear of it. In a narrow window it
  has its own row under the player, pinned except in a low window (2027-01-02).
- **Why:** the small link was easy to miss, and Settings holds the keys a new user needs first.
- **Consequence:** the bar ranks below the tiles: smaller text, less height, and a pale blue on hover where they fill with
  the accent.

### D92 — One session from several recordings (2026-12-28; Phase 48)
- **Decision** (maintainer): Setup takes one file or several. Several are put in order and given one name, transcribed one after
  another, and joined into one transcript on one running clock. This replaces D10's "each run handles one file".
- **Status:** built; the maintainer's checks MS1–MS4 are open. The [phase file](phases/48-multi-file-session.md) holds the details.
  The maintainer confirmed the four departures from its plan (its decisions 11, 19, 22 and 23) on 2026-12-28.
- **Why:** an interview is sometimes recorded in several files. The transcripts are joined and not the audio, because joining audio
  means decoding every file in the browser or new Rust code, and one failure would cost the whole session.
- **Consequences:**
  - Speakers of different files start apart, as each file's are identified on their own. After the run a dialog asks who is the
    same person. It can be skipped, and the matching undone.
  - A failed file doesn't lose the others: finished ones are kept in memory, and **Try again** goes on from the one that failed.
  - File breaks show on Output only. The Word file reads as one session, and lists its source files, one on each line.
  - The doc gains `source.files`, optional, so there is no migration (D18), and builds from 1.2.0 on keep it (D38). 1.0.0 and
    1.1.0 drop it: the turns stay right, but the breaks and the files' names are lost.
  - With `source.files`, `source.fileName` is the name that was typed, so nothing is cut from it as an extension.
  - A run with one file, and its transcript, don't change.
- **Decided while building** (the maintainer can change these):
  - Files are sorted by name without the extension, which counts only between equal names. Otherwise `Recording (2).m4a` would
    come before `Recording.m4a`.
  - A file takes at least 1 ms of the clock after its last turn starts, or in all if it is silent and its length isn't known. So
    every time, and every file's start, belongs to one file.
  - The detected language and its probability come from the files with speech, unless none has any. A long silent file doesn't
    decide.
  - The probability is the lowest of those files, and unknown if their languages differ or one of them reports none.
  - Of several matched speakers with a typed name, the first in the list gives theirs, if the earlier speaker has none.
  - The first file's name is cut at 120 characters too when it names the session.
  - A session that is brought back to one file loses its typed name: it is an ordinary recording again.
  - A finished file is kept while it is on Setup **or in the run that Output shows** (active, failed or cancelled). The plan let it
    go as soon as it left Setup. But Setup can get the next recording during a run, and then every **Try again** would send, and
    bill, the finished files again.
  - The number of speakers counts as part of what was asked: a file finished in a session of several was sent without one, so it is
    sent again if it is then transcribed alone with a number.
  - **Try again** repeats the run as it was, also after the files were reordered, renamed or removed on Setup. **Run** takes them as
    they are now, and sends only what is missing.
  - In the desktop app, the files of one choice or drop reach the page in one message, all of them or none. If one can't be opened,
    or is gone, none is taken. Only folders are left out of a drop without a word, as before.
  - Rust refuses more than 20 files at once. The page would refuse them anyway, so a stray drop of a full folder's files isn't handed
    over first.
  - Rust remembers every recording chosen in the last 24 hours, with no limit on their number. The page can refuse files after Rust
    has remembered them, so a limit would let those push out the ones on Setup (since 2026-12-29; audit MUL-2. Before that, 64).
  - Setup's picker takes several files, so its texts are the same for one: **Choose files…** and **Choose other files…**. The rest of
    Setup with one file is as before. To add a file to a single one, all are chosen again.
  - The order window asks for no name while it has one file, since a single recording has none. What was typed is still there if files
    are added again.
  - Of several files, Setup shows the errors only. Their warnings are in the order window.
  - **Add files…** takes all of a choice or none, as the first choice does, if there would be more than 20.
  - On Output, the line of a file without turns says **No turns**, not "No speech" as planned: that would be untrue for a file whose
    turns were all deleted (D77), and the transcript doesn't tell the two apart.
  - If none of the files has turns, Output shows one sentence, as for one recording, and no list.
  - Progress gives a file's number. An error gives its name too, also for a refusal that isn't about the file (a full quota, the
    network): it says how far the run got.
  - Playback doesn't wait for a file's metadata before a seek, **as the plan said it would.** The store sets the player's `src`, time and
    `play()` at once, and the browser keeps them until the file has loaded. So there is no waiting state of our own.
  - A file that can't be played can be replaced, after **Use this recording?**, **although the plan refuses files that aren't part of the
    transcript.** Otherwise a converted copy could never be used. Only the file in the player can be replaced so.
  - If the next file isn't attached, playback stops at the end of the one before. It doesn't skip ahead.
  - No turn is highlighted before a file's first one. Within a file a turn still stays active through any gap.
  - A file whose name was changed isn't recognised when a session's files are attached. It can only take the place of one that can't be
    played, as above.
  - **Match speakers…** shows only when there is a question to ask, **although the plan shows it for any session with two or more
    speakers.** Once everyone left is in the first file with speech, the dialog would have no menu.
  - A speaker belongs to the file of their first turn, whatever their id says, and someone without turns isn't shown.
  - Someone can also be matched to an earlier speaker of their own file, since engines split one person in two there as well.
  - If someone is matched to a person who is then matched to an earlier one, the answer follows, and goes back if that is undone.
  - The dialog shows no lines of what a speaker said (changed 2026-12-29): the play button is how to recognise them, while the
    recording is attached.
  - The button is **Skip** also when the dialog was opened from the panel.
  - A sample plays the speaker's first turn of at least eight words, or one of their longest if there is none, and stops at its
    end. The player stays where the sample left it.

### D93 — On Setup, a tooltip says that Foundry is set up in Settings (2026-12-29; multi-file audit MUL-8)
- **Decision** (built on 2026-12-28 with Phase 48, recorded afterwards): until Microsoft Foundry is set up, its choice on Setup is
  greyed out, and a tooltip on it says **Set up in Settings**. Before, that was a button beside the choice, which opened Settings.
  This replaces the link in Phase 42 (decision 4) and Phase 44 (decision 5), on Setup only: the Translate dialog keeps its button.
- **Why:** not recorded.
- **Consequences:**
  - The way to Settings from Setup is the footer's **Settings** button (D91), not the choice itself.
  - A disabled radio takes no focus, so its option does: the tooltip opens from the keyboard too, and describes the choice to a
    screen reader.

### D94 — A session is named with `@` in the chat (2026-12-29; Phase 49)
- **Decision** (maintainer): typing `@` in the question box offers the project's sessions. Choosing one puts its title in the
  question as plain text, and the agent gets a note after the question with the key of each session named.
- **Status:** built; the live checks SM1–SM3 and manual row 33 are open. The [phase file](phases/49-session-mentions.md) holds the
  details. Where the two differ, this entry counts.
- **Why:** a file name often means nothing to the agent, whose cards have the summaries' titles, and titles are long and alike. The
  tools already take session keys; only a sure way from the researcher's words to the key was missing.
- **Consequences:**
  - It points and doesn't restrict: the note says to start with those sessions, and to look at others if the question needs it.
  - The note is in the user message. The tools, instructions and context stay the same, and so does a question that names none.
  - Names are found in the text when it is sent, so one that was pasted or typed in full counts too.
  - A follow-up sends the notes of the earlier questions again (D47), the same in a live chat and a reopened one.
  - **The chat file:** a question gets an optional `mentions`, a list of `{ key, label }`. `schemaVersion` stays 1, although D38
    asks for a bump where a loss would matter and 1.1.0 drops the field when it saves a chat. Here it matters little: the title
    is still in the question, as if it had been typed. A bump would stop 1.1.0 from opening the chat at all.
- **Decided while building** (the maintainer can change these):
  - A label is the title. Sessions that share one get the file name after it, else the date, else a number.
  - A label typed in full comes first in the list. After a whole label the list stays open only while a longer one may follow, and
    punctuation closes it.
  - An `@` can also follow a closing quotation mark, since German, Danish and Swedish can open a quotation with one.
  - A pasted `@` doesn't open the list. Escape, a choice, or an edit before the `@` closes it until another `@` is typed, also
    after Ctrl+Z.
  - Holding Enter down chooses a session but doesn't then send the question.

### D95 — A model update is one record, one replacement and a checklist (2026-12-31; Phase 50)
- **Decision** (the planner's; the maintainer can change it):
  - **Records:** `modelFacts.ts` has each model's record and `OFFERED`, the models each provider offers. `models.ts` makes the lists
    and labels from them, and has the defaults and `RETIRED_MODELS`. Features, stores and the UI import only `models.ts`; ESLint
    checks it.
  - **A replacement belongs to a provider.** An entry in `RETIRED_MODELS` has the `provider` that the id alone means, and
    `replacedBy` with one id for each provider that dropped the model. It has a `label` only once the model's record is gone.
  - **A saved choice stays while its provider offers the model.** A retired one moves to the replacement at the same provider, and
    that is saved. A `foundry:` choice never leaves Foundry, whether DeScribe knows the model or not: without a replacement it
    becomes Foundry's default.
  - **Any other unknown id** is read as the default: the project's, which is Anthropic's, or for translation that of the saved
    provider. A default that stands in for an unknown id isn't saved over it at start, since a newer DeScribe may know the model. It is
    saved once the user translates with it.
  - **A Foundry deployment stays with its model.** Its name never moves to the new version, which it doesn't run. Deployments are
    saved under any model id, and one of a model this version doesn't know still counts as Foundry being set up, so transcription
    goes on.
  - **A structured reply is read only if it ended with `end_turn` (Claude) or `STOP` (Gemini).** A refusal keeps its own error. Any
    other reason, or none, is `bad_output`. The chat's agents and `/compact` refuse a reason they don't know too.
  - **Specs ask for a role,** such as the default Claude (`src/testing/modelRoles.ts`), or for `SAVED_MODEL` in old data.
    `scripts/modelNames.spec.ts` fails for a spec that names a current version, except in the files it lists.
- **Why:** replacing Opus 5.5 in a trial moved project work from Foundry to Anthropic without a word, lost the deployment's name,
  stopped transcription in Foundry, and broke 76 unit tests, most of which didn't test the version.
- **Consequences:**
  - The steps are in [reference/model-updates.md](reference/model-updates.md).
  - Replacements aren't followed from one to the next, so every entry names a model that is offered now. An entry that names
    another model doesn't compile.
  - `settings.foundry.deployments` can be empty. `foundryDeployments` in `settings.ts` is the one filter for what is shown or
    requested; the types don't enforce it.
  - If a maker adds a reason that a good reply can end with, translation, summaries and the chat fail until the code knows it.
  - Request settings per model, and prices that rise with the prompt's size, wait for a model that needs them.
  - Nothing changes for the user but the wording of a cut-off reply's **Technical details**.

### D96 — Sessions that need a summary come first (2026-12-31; at the maintainer's request)
- **Decision:** in Analyse's Summaries list, the sessions without an up-to-date summary come first, then the summarised ones under
  the label **Summarised**. Each group is newest recording first. **Summarise all** is above the list, drawn as **New chat** is in
  the Chats tab, no longer at the sidebar's foot. The maintainer chose this from three versions tried in the app.
- **Why:** nothing on screen told which sessions still needed a summary; only screen readers heard it.
- **Consequences:**
  - A row says so when its summary is out of date, failed, waiting, being made or couldn't be read. Having none needs no word.
  - The label shows only when there are sessions in both groups.
  - A session moves down once it is summarised, and up when its summary goes out of date. Keyboard focus follows it.
  - A dismissed out-of-date notice (D73) doesn't move the session: **Summarise all** still includes it.
  - **Summarise all** scrolls away with a long list.

### D97 — A project's glossary is a shared file in its folder (2027-01-01; Phase 51, at the maintainer's request)
- **Decision:**
  - **One list per project,** in `describe-glossary.json` in the project folder. Everyone who can write to the folder can change it, and
    no history is kept. It replaces the list on each computer (D6): `describe.v1.glossary` is no longer read or written, and
    **Clear saved data** deletes it.
  - **The project is chosen on Setup,** before the glossary. Nothing is preselected, and **Next** waits for a project or **No project**.
    With **No project** the list starts blank and is never saved.
  - **The latest edit counts for each term,** not for the whole file. Each term has an id and the time of its last edit, and versions are
    always merged. A deleted term leaves its id and time, without its text, so an older copy can't bring it back.
  - **OneDrive's conflict copies** of the file are merged in on every read, and stay in the folder.
  - **What the file lacks is written back.** If a copy or an open window has an edit that the file doesn't, DeScribe saves it without
    being asked, after a random 30 to 150 seconds. It says nothing if that fails, and tries again after a later rescan.
- **Why:**
  - Lists shared by copy and paste drifted apart, so names were spelled differently from one session to the next.
  - A file of its own, not a field in `describe-project.json`: there, every new term would count as a change to the brief and make
    conflict copies that someone must settle (D78).
  - The latest whole file winning was simpler, but would lose a colleague's new terms when two people edit before OneDrive has synced.
- **Consequences:**
  - There is nothing to ask when two people change the list, unlike a transcript or the brief.
  - "Latest" goes by each computer's clock. An edit is always dated after the version it replaces, so a slow clock can't undo an edit
    made with the other in view.
  - Choosing a project in the list opens nothing. **Next** does, since the browser asks for folder access only after a click (D49).
  - If the chosen project isn't open, Glossary offers to open it and **Run** waits. It never uses another list instead.
  - A file that can't be read is never written over (D18), and **Run** waits then too. The message says whether the file is damaged
    or from a newer version, and Analyse lists it.
  - A file that was deleted, or restored to an earlier version, gets its terms back from any computer that has the project open, or
    from a copy. Terms are removed in DeScribe, not in the file.
  - An edit that only one open window still has, because its save was written over, is lost if the project is closed before it is
    written back. Writing it on closing could put a file in a folder that was just emptied.
  - Times are compared as instants. An `at` that isn't a full ISO time with its zone counts as older than any other, so a term edited
    by hand can still be changed.
  - Changes that are unsaved when another project is opened are written to their own folder. A copy of a project folder has the same
    id, so the folders themselves are compared.
  - A colleague's change to the terms has the finished files of a session transcribed, and billed, again (D92). Glossary says so beside
    **Run**. The order of the terms doesn't count.
  - Names in a glossary are visible to everyone who can open the folder.
  - Adding the transcript to the project is still a click on **Add to project**.
  - Older versions ignore the file, and go on with their own list.

### D98 — A transcript keeps its terms for translation when its engine takes none (2027-01-01; found in Phase 51)
- **Decision:**
  - A transcript from an engine that takes no terms (This computer) keeps the valid terms of the glossary in use in a new optional
    field, `translationTerms`. Translation uses it if it's there, and otherwise `request.keyterms`, as before.
  - **Run** waits for the project's glossary with every engine (D97), since the terms are saved when the run starts.
- **Why:**
  - Glossary and the user guide said that the terms were used when translating, but nothing saved them for such a transcript.
  - `request.keyterms` stays exactly what was sent: the details on Output and the Word file count its terms.
  - Translating with the glossary in use at that moment was the alternative. But a transcript can be translated later, by a colleague, or
    while another project is chosen.
  - Not in `request`: a finished file of several (D92) is used again only if its request is the same, so a new term would have the
    others transcribed again for nothing.
- **Consequences:**
  - An optional field, so not a shape change (D18). Versions from D38 on keep it, but translate without the terms.
  - Transcripts made on the computer before this have no terms saved. They are translated without, as before.
  - A project's glossary that can't be read now stops a run on the computer too, until it can be, or **No project** is chosen.
  - Without an engine's limits of its own, the list is held to ElevenLabs': what is marked **skipped** isn't saved.
  - Names among the terms are saved in the transcript, as they are in `request.keyterms` (D59).

### D99 — A dark theme, chosen in Settings (2027-01-01; Phase 52, at the maintainer's request)
- **Decision:**
  - **System**, **Light** or **Dark**, under **Appearance** in Settings, in both builds. **System** follows Windows, also while
    DeScribe is open.
  - **Light is the default,** also after an update and after **Clear saved data**.
  - The choice is a preference (`theme`, D87). Other open tabs or windows take it when they are reloaded or restarted.
  - **Text copied with Ctrl+C, and a printed page, have the light colours** whatever the theme.
  - **Each colour token has both values,** `light-dark(<light>, <dark>)` in `tokens.css`.
  - **The desktop app's window follows the page,** and is shown once it has the page's theme (T20).
- **Why:**
  - Dark is for those who ask for it: an update changes nothing for anyone.
  - The browser writes the page's colours into copied text, so a dark passage would be pale text on a dark block in Word. Printing
    leaves backgrounds out, so a dark page would be pale text on white paper.
- **Consequences:**
  - **A new colour needs a value for each theme,** and its contrast checked in `tokens.spec.ts`. `light-dark()` takes only colours, so
    a percentage in `color-mix()` is the same in both.
  - In dark, the page is darker than a grey panel. What is lifted off a panel uses `--color-raised`, not `--color-bg`.
  - The speaker colours (D15) are the same in both themes.
  - The HTML file can be white for a moment when it opens in dark: its script runs after the page is parsed, and the CSP allows no
    earlier one (T1).
  - The `.docx`, the launch splash and Windows' own dialogs don't follow the theme.
