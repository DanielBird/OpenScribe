# DeScribe — audit of Phase 44 (Microsoft Foundry in the HTML file), 29 December 2026

A read-only review of [Phase 44](phases/44-foundry-html.md) (DECISIONS.md D70) for bugs and for problems that make it harder to
change. Nothing in the code was changed while auditing. Every finding below is written down, not fixed.

Line numbers are those of the working tree on `phase-48-multi-file-transcribe`: `ff41f64` with that day's uncommitted changes. The phase
itself was committed as `60bf763`.

The findings are numbered from FND-1, so they can't be confused with those of the earlier audits.

**Fixed on 29 December 2026:** all seven findings. Their **Status** lines say how. Line numbers are still those from before
the fixes. FND-2 changes decision 2 of the phase, which the maintainer has confirmed.

**In short:** four bugs, one of them worth fixing before live check FH3 (FND-1), and three small maintainability points. The design holds
up. The two routes are cleanly separated, the HTML file has none of the desktop app's conversion, the page's allowed hosts are the five
intended ones, and no way was found for the key to show up in an error.

## 1. Scope and method

- **Read closely:** the phase file and D70; `src/providers/transcription/foundry/`, `src/providers/foundry/` and
  `src/providers/llm/foundry/`, without most of their specs; `providers/index.ts`, `llm/models.ts` and `domain/filecheck.ts`; the stores
  `settings` (with `prefs` and `keys`), `recording`, `job`, `foundryCheck`, `transcriptionRequest`, `llmRequest` and `modelReady`; the
  components for Setup, Settings' Foundry band, About, the Translate dialog and a run's progress; `vite.config.ts` and
  `verify-single-file.mjs`.
- **Read in part:** the specs, `foundry-web.e2e.ts`, `foundry-probe.html`, and what USER_GUIDE.md, PRIVACY.md and
  reference/foundry.md say about Foundry.
- **Reproduced:** FND-1 to FND-4, with throwaway Vitest specs outside the repository, on the app's own modules and with made-up replies.
- **Run:** typecheck; 2,388 unit tests (`src/providers`, `src/stores`, `scripts`, and the specs of the views and components involved);
  ESLint on `src/providers`, `src/stores`, `src/ui/views`, `src/domain` and the verifier; the build and `verify:single-file`; and the e2e
  specs `foundry-web`, `shell` and `setup` (26 tests). All passed.
- **Verified afterwards,** the same day: every finding was checked against the code again, FND-1 to FND-3 were reproduced again and FND-4
  for the first time, and the checks above were rerun with the same results. All seven findings stand. Corrected: what FND-3 can lead to
  (a recording can go to an earlier resource), and details of FND-1, FND-2, FND-4, FND-5, FND-7 and section 5.
- **Not done:** the rest of the unit and e2e specs, `cargo test`, the Prettier check, and the desktop app itself. Nothing here says how
  Azure really behaves: every reply used was made up. (While verifying, a mistake in a throwaway spec sent two requests to
  `contoso.cognitiveservices.azure.com`, with a made-up key and dummy bytes. Both got a 401, and no finding rests on them.) FH3 to FH5 are
  still open.

| Severity | Meaning |
|---|---|
| **Medium** | A bug that a user can meet in normal use, or a design that makes a likely change error-prone. |
| **Low** | A bug that needs unusual steps or does little harm, or a small upkeep problem. |

## 2. Summary

| ID | Severity | Area | Finding |
|---|---|---|---|
| FND-1 | Medium · **Fixed** | Transcription | A connection dropped after the upload is blamed on the endpoint |
| FND-2 | Low · **Fixed** | Setup | Good recordings are refused because of their names |
| FND-3 | Low · **Fixed** | Settings | A second open tab can erase the saved endpoint, or bring back an earlier one |
| FND-4 | Low · **Fixed** | Transcription | In a session of several files, each file starts as if the resource had never answered |
| FND-5 | Low · **Fixed** | Transcription | What DeScribe knows about each format is in three files |
| FND-6 | Low · **Fixed** | Errors | One message is never used, and two are written twice |
| FND-7 | Low · **Fixed** | Repository | The finished probe has its own copy of the request |

## 3. Bugs

### FND-1 — A connection dropped after the upload is blamed on the endpoint (Medium)

- **Where:** `maybeTooLong` in [errors.ts:60](../src/providers/transcription/foundry/errors.ts#L60), used by `wholeFileError`, and `send` in
  [send.ts:77](../src/providers/transcription/foundry/send.ts#L77).
- **What:** a request without a reply has status 0. `send` sends the file again twice if anything was uploaded, but its result doesn't
  say that the upload got through. `maybeTooLong` covers 408 and 5xx, not 0, so the failure gets the general words for a resource that
  can't be reached.
- **Reproduced,** on the HTML file's route:

  | What happens to every request | Requests | Message |
  |---|---|---|
  | No reply, after the whole upload | 3 | "Couldn't reach your Foundry resource. Check the endpoint and your connection." |
  | No reply, before anything is uploaded | 1 | The same, and here it fits |
  | A 504, after the whole upload | 3 | "Microsoft Foundry couldn't transcribe this recording in one piece. Try again later, or split it into shorter files." |

- **Impact:** the endpoint is right, but the user is sent to check it, after up to three uploads of up to 249 MB. The advice that may
  help, to split the recording, is missing. A long recording waits longest for its reply, so it is the likeliest to meet this. A gateway's
  error without CORS headers looks the same to the page. Whether Azure does either isn't known.
- **The desktop app** has the same gap (reproduced too): after three requests a part that ends this way isn't made shorter, and the run
  ends with the same message. That follows Phase 42's decision 15, which names only 408, 5xx and `AudioLengthLimitExceeded`.
- **Suggestion:** let `send`'s outcome say whether the upload had finished. For a whole file, use words of its own then: the connection
  ended while Microsoft was transcribing, so check it, or split a long recording. Decide separately whether the desktop app should shorten
  its parts. USER_GUIDE.md's table of errors gives the same advice as today's message, so it needs the new one too. Fix the message before
  FH3, which looks for the longest recording that works and could be misled by it.
- **Status:** Fixed as suggested: `failure.uploaded` in `send`'s outcome, with words of its own for a whole file. The last attempt decides.
  The desktop app's parts get a new message too, but aren't shortened, as Phase 42's decision 15 has it.

### FND-2 — Good recordings are refused because of their names (Low)

- **Where:** `checkFile` in [filecheck.ts:102](../src/domain/filecheck.ts#L102), with the extensions from
  [wholeFileRoute.ts:16](../src/providers/transcription/foundry/wholeFileRoute.ts#L16).
- **What:** whatever follows the last dot counts as the extension, and any that isn't `wav`, `mp3`, `flac`, `ogg` or `opus` is an
  error. The file's type isn't looked at, but a browser on Windows takes that from the extension too, so for the first two names below it
  would normally be empty.
- **Reproduced,** with Foundry chosen in the HTML file:

  | Name | Result |
  |---|---|
  | `Interview 12.12.2026` | Refused: "Microsoft Foundry can't take this format here…" |
  | `P01 Dr. Berg` | Refused |
  | `a.oga`, `a.wave`, `a.mpga` | Refused |
  | `a` | Accepted, with a warning that it has no extension |
  | `P01 Dr. Berg.mp3` | Accepted |

- **Impact:** the user is told to convert a file that Microsoft would take. Renaming it helps, but the message doesn't say so. The guide
  only says which endings a name must have. It is rare: a dot does no harm in a name that also has its extension, and an `.oga` is good only
  if it holds Opus, not Vorbis. Decision 2 asks for the check by extension, and the Handoff mentions `.oga` and `.wave`, but not names
  with a dot in them and no extension.
- **Suggestion:** refuse only the other *known* media extensions, such as `m4a` and `mp4`, and give an unknown one today's warning.
  `audioFormatOf` still refuses a wrong file before anything is sent, but only when the run gets to it: formats that
  `KNOWN_MEDIA_EXTENSIONS` lacks, such as `.amr` and `.3gp`, would then pass Setup. This changes decision 2, so it is the maintainer's to
  make.
- **Status:** Fixed as suggested, and decision 2 is amended, confirmed by the maintainer. An extension also counts as known if the browser
  has a type for it, or if it is one of a few that Windows often gives none, such as `.amr`. `.oga`, `.wave` and `.mpga` are accepted.

### FND-3 — A second open tab can erase the saved endpoint, or bring back an earlier one (Low)

- **Where:** `foundryResource` and `foundryDeployments` in [settings.ts:106](../src/stores/settings.ts#L106), and `savePrefs` in
  [prefs.ts:105](../src/stores/settings/prefs.ts#L105).
- **What:** `savePrefs` merges one preference at a time into what is stored, so tabs don't overwrite each other's other preferences.
  But the endpoint and the deployments are one preference, and each tab writes both from its own memory.
- **Reproduced,** with two settings stores on one storage, the second made before the first one's change:

  | Saved before | The first tab saves | The second tab | Stored then |
  |---|---|---|---|
  | Nothing | `contoso` and Sonnet 5.5 | Ticks Opus 5.5 | No endpoint, and only Opus 5.5 |
  | `old-res` and Sonnet 5.5 | The endpoint `new-res` | Ticks Opus 5.5 | `old-res`, with both models |

- **Impact:**
  - In the first case, Foundry isn't set up any more the next time DeScribe opens. The second tab shows an empty endpoint, so few users
    would tick a deployment there.
  - In the second, that tab looks properly set up. The next time DeScribe opens, recordings, text and the key go to the earlier resource.
    It is one the user entered, and Setup shows its name, but nothing says that it has changed back.
  - The code is Phase 42's, but the HTML file is easily open in two tabs.
- **Suggestion:** save the two as separate preferences, and read the old form once. Or merge with the stored value when saving.
- **Status:** Fixed by merging: `mergeFoundry` in `prefs.ts` saves only the endpoint or the deployment that changed. This also covers two
  tabs that each change another deployment, and **Verify** in an older tab, which saved its endpoint again. An open tab keeps the
  endpoint it shows.

### FND-4 — Each file of a session starts as if the resource had never answered (Low)

- **Where:** `reached: false` in [wholeFile.ts:26](../src/providers/transcription/foundry/wholeFile.ts#L26), and `let reached = false` in
  [convertedRoute.ts:67](../src/providers/transcription/foundry/convertedRoute.ts#L67).
- **What:** a connection that fails before anything is uploaded is tried again only if the resource has been reached before in the same
  transcription. Since Phase 48 a run can have several files, but each is a transcription of its own and starts from `false`.
- **Impact:** if the connection is gone for a moment as file 2 starts, the run stops at once and asks to check the endpoint that has just
  worked for file 1. The finished files are kept, and **Try again** goes on from file 2. Both builds.
- **Suggestion:** pass on that the resource has answered from one file of a run to the next. The rule is Phase 42's,
  and Phase 44 kept it. With Phase 48's several files it no longer fits.
- **Reproduced** with the job store on the HTML file's route: file 1 is transcribed, and file 2's connection fails once before its upload.
  The run ends after that one request with "Couldn't reach your Foundry resource. Check the endpoint and your connection." **Try again**
  then sends file 2 only, and finishes. For the desktop app, it follows from the code.
- **Status:** Fixed in the provider: it remembers which resources have answered until DeScribe is reloaded, so later runs know it too. A
  changed endpoint starts afresh. If the connection stays away, the same message comes after both waits, 35 s.

## 4. Maintainability

### FND-5 — What DeScribe knows about each format is in three files (Low)

- **Where:** `SpeechFormat` and the first bytes in [format.ts](../src/providers/transcription/foundry/format.ts), `MIME_TYPES` in
  [wholeFile.ts:10](../src/providers/transcription/foundry/wholeFile.ts#L10), and the extensions in
  [wholeFileRoute.ts:16](../src/providers/transcription/foundry/wholeFileRoute.ts#L16).
- **What:** the compiler asks for a MIME type for each `SpeechFormat`, and the upload's name follows from it (`UploadName` in `request.ts`).
  But nothing ties the extensions to the formats.
- **Impact:** a new format added in `format.ts` would still be refused on Setup, with no error in the build. The specs wouldn't notice
  either: `limits.spec.ts` and `providers/index.spec.ts` have the list of extensions written out.
- **Suggestion:** one table in `format.ts`, with each format's MIME type and extensions. The route takes its extensions from there.
- **Status:** Fixed as suggested, and the table (`SPEECH_FORMATS`) has the check of the first bytes too, so a new format can't be added without
  one. The specs keep their own lists of extensions, as a check on the table.

### FND-6 — One message is never used, and two are written twice (Low)

- **Where:** `FOUNDRY_MESSAGES` in [foundry/errors.ts:7](../src/providers/foundry/errors.ts#L7) and `FOUNDRY_SPEECH_MESSAGES` in
  [transcription/foundry/errors.ts:10](../src/providers/transcription/foundry/errors.ts#L10).
- **What:** nothing uses `FOUNDRY_MESSAGES.resourceNotFound`. Its text is the same as `FOUNDRY_SPEECH_MESSAGES.notFound`, which is used.
  `unexpected` has the same text in both.
- **Impact:** changing the shared text may change nothing, or only one half of Foundry.
- **Suggestion:** remove `resourceNotFound`, and let the speech half use the shared `unexpected`. These are older than this phase.
- **Status:** Fixed as suggested. `provider.spec.ts` now has the text of `unexpected` written out, since no spec did.

### FND-7 — The finished probe has its own copy of the request (Low)

- **Where:** [foundry-probe.html](../scripts/spikes/foundry-probe.html), 735 lines.
- **What:** it has its own address, API version, model name and `definition`, and nothing compares them with `resource.ts`, `request.ts` and
  `limits.ts`. It copies the headers of Claude's requests too. A comment at its top says to change them together with the app's. FH1 and
  FH2, which it was made for, have passed.
- **Impact:** once the app's request changes, a new run of the probe would check something that DeScribe no longer sends.
- **Suggestion:** delete it, with its instructions in reference/foundry.md and its line in ROADMAP.md. Or say at the top of both that it is
  as of 2026-12-28.
- **Status:** Fixed as suggested: the probe is deleted, so the link above is dead. It is in git at `60bf763`. reference/foundry.md keeps the
  results, and now names FH2's six files.

## 5. Known already

The phase file has these, in its Handoff or under *Risks*, so they aren't counted as findings:
- A recording refused for its length or size is told "Try again later", which can't help.
- In the desktop app, an Ogg Opus file that gets a 415 is said to be refused "as DeScribe prepared it", though it was sent unchanged.
  Making `unreadable` required in `WholeFileWords`, with words for that route, would put this right.
- RF64 WAVs, and MP3s that start with empty bytes, are refused. An `ID3` tag alone makes a file an MP3, whatever follows it: the
  Handoff names AAC, and a FLAC with such a tag is sent as `audio.mp3` in the same way.
- A failure on the server's side can upload up to 249 MB three times.

## 6. Suggested order

1. FND-1, before FH3.
2. FND-2, once the maintainer has decided about decision 2, and with it FND-5, which touches the same list.
3. FND-3 and FND-4, before the HTML file goes to colleagues with Foundry in it.
4. FND-6 and FND-7: a few lines, and a file to delete.
