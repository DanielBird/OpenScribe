# DeScribe — audit of Phase 50 (making a model update routine), 31 December 2026

A read-only review of [Phase 50](../phases/50-model-updates.md) (DECISIONS.md D95) for bugs. Nothing in the code was changed while
auditing. Every finding below is written down, not fixed.

Line numbers are those of `64a7916` (branch `phase-50-model-updates`), with a clean working tree.

The findings are numbered from UPD-1, so they can't be confused with those of the earlier audits.

**In short:** one small bug and two gaps that matter only at a later model update. None of them changes what a user sees today. The
phase's main promises hold: a saved choice stays with its provider, a Foundry deployment isn't lost, and an unfinished structured reply
isn't read.

**Verified** the same day, in a second pass on the same commit: all three findings are confirmed, each by running it, and all stay Low.
Two were corrected. UPD-1's Argon case can't come from any released version, so only an id from a newer DeScribe is left. UPD-3 also
reaches `/compact`, which can take a cut-off summary as the whole chat. Section 7 says what was run.

**Fixed on 31 December 2026:** all three findings. Their **Status** lines say how. Line numbers, and what the findings say of the code,
are still those from before the fixes.

## 1. Scope and method

- **Read closely:** the phase file, D95 and [model-updates.md](../reference/model-updates.md); all the app code that the phase changed
  (`modelFacts.ts`, `models.ts`, `claude.ts`, `gemini.ts`, `settings.ts`, `settings/prefs.ts`, `FoundrySection.vue`, and the comments in
  `foundry/types.ts`, `providers/index.ts` and `agent/limits.ts`), beside `main` where behaviour changed; `modelRoles.ts`,
  `retireModel.ts` and `modelNames.spec.ts`.
- **Read in part:** the code that uses these (`llmRequest`, `transcriptionRequest`, `foundryCheck`, `modelReady`, `translation`, `chat`,
  `TranslateDialog`, `ProjectModelSelect`, `SetupView`, `translate.ts`, `summarise.ts`, both cloud agents), the other changed specs, and
  the phase's changes to the documents.
- **Reproduced:** UPD-1, with a throwaway Vitest spec on `createPrefs`. UPD-2 and UPD-3 came from reading; the
  verification has since reproduced all three (section 7).
- **Run:** typecheck, lint, 4,830 unit tests, the build, `verify:single-file` and 283 e2e tests. All passed.
- **Trials:** two model updates that the phase hadn't tried, in throwaway copies (section 5).
- **Not done:** `cargo test`, since the phase doesn't touch `src-tauri/`; `test:perf`; the desktop app itself; and real APIs. The checks of
  stop reasons have still run only against mocked replies.

| Severity | Meaning |
|---|---|
| **Medium** | A bug that a user can meet in normal use, or a design that makes a likely change error-prone. |
| **Low** | A bug that needs unusual steps or does little harm, or a small upkeep problem. |

## 2. Summary

| ID | Severity | Area | Finding | Verified |
|---|---|---|---|---|
| UPD-1 | Low · **Fixed** | Preferences | Choosing the default translation model isn't saved while an id that can't be used is stored | Confirmed; the Argon case is only theoretical |
| UPD-2 | Low · **Fixed** | Specs | The check for model versions doesn't look at every spec | Confirmed |
| UPD-3 | Low · **Fixed** | Checklist | The chat's stop reasons aren't in it | Confirmed; the impact is wider: `/compact` too |

## 3. Bugs

### UPD-1 — Choosing the default translation model isn't saved while an id that can't be used is stored (Low)

- **Where:** `saveReplaced` in [prefs.ts:151](../../src/stores/settings/prefs.ts#L151), and `start` in
  [translation.ts:135](../../src/stores/translation.ts#L135).
- **What:** when the stored translation model can't be used and has no replacement that can, the provider's default is used and the stored
  id is left as it is. That is meant: a newer DeScribe may know the id. But when the user then translates with that default, `start` sets
  the model to the value it already has. The watcher that saves it doesn't run, so the choice isn't stored.
- **Reproduced,** by setting the provider and model as `start` does:

  | Stored | Shown, then chosen | Stored afterwards |
  |---|---|---|
  | `gemini-4-argon` | `gemini-4-hydrogen` | `gemini-4-argon` |
  | `claude-opus-9`, a made-up newer model | `claude-opus-5-5` | `claude-opus-9` |

- **Since when:** the first case is new. `main` replaced a retired model's id in storage when it loaded, also with the default. Argon's
  replacement, Carbon, isn't offered for translation, so nothing is stored for it now. The Handoff says that the default is no longer
  saved, but not that choosing it isn't either. The second case is the same in `main`.
- **Who can have such an id** (added in the verification): nobody has the first one from normal use. No version in the repository's
  history offered Argon for translation, only for project work. The retired models that were offered there (Gemini 3.8 Flash, 3.6
  Flash and 3.5 Flash-Lite) all move to Hydrogen, and that is saved at start. So today only an id from a newer DeScribe gets here,
  which `main` handles the same way. The phase makes nothing worse in practice, but a later retirement could, if its replacement
  isn't offered for translation.
- **Impact:** none today, since the same default is found at each start. The choice is lost if that default changes in a later version, or
  if a newer DeScribe that knows the id reads the same storage.
- **Not affected:** choosing another provider or model, which saves both. Nor the project model in practice: its list already shows the
  default, and choosing another one and going back saves it.
- **Suggestion:** save the provider and the model whenever a translation starts, whether or not they changed. Loading must still store
  nothing for an unknown id (D95). Add a spec with an unknown id and with Argon.
- **Verification:** confirmed through the real settings and translation stores, on this commit and on `main`. Both rows of the table are
  right, and so is what is said about `main`. The same happens in Foundry: with `claude-opus-9` stored, a translation with its default,
  `claude-sonnet-5-5`, leaves `claude-opus-9` in storage. Choosing another project model and going back does save the default.
- **Status:** Fixed as suggested: `chooseTranslation` in `prefs.ts` saves both whenever a translation starts, and loading still stores
  nothing. Covered in `prefs.spec.ts` (an unknown id, Argon, and a saved Gemma in the web build) and `translation.spec.ts`.

## 4. Gaps for later updates

### UPD-2 — The check for model versions doesn't look at every spec (Low)

- **Where:** `FILES` in [modelNames.spec.ts:11](../../scripts/modelNames.spec.ts#L11).
- **What:** it looks in `src/**/*.spec.ts`, `src/testing/` and `tests/e2e/`. The specs in `scripts/` and the benchmark
  (`src/domain/corpus/search.bench.ts`) aren't checked, while D95 says that it fails for a spec that names a current version.
- **Impact:** none now: the only name in the files it misses is in a comment of its own (line 24). One added later wouldn't be noticed
  until an update breaks it.
- **Suggestion:** add `scripts/**/*.spec.ts` and `src/**/*.bench.ts`, and reword that comment, or the spec would fail on itself.
  Leave out `scripts/spikes/`, as `vite.config.ts` does for the tests: it can hold other projects' sources. It has no specs now.
- **Verification:** confirmed. With a current model's name added to `scripts/releaseChecks.spec.ts` and another to the benchmark, the
  check reported neither. With the two patterns added it reported both, and its own comment, and nothing else in the repository.
- **Status:** Fixed as suggested, without `scripts/spikes/`. The spec also checks that it looks at each kind of file.

### UPD-3 — The chat's stop reasons aren't in the checklist (Low)

- **Where:** **Stop reasons** in [model-updates.md:22](../reference/model-updates.md), and `readReply` in
  [claudeAgent.ts:103](../../src/providers/llm/claudeAgent.ts#L103).
- **What:** the checklist covers translation and summaries, which refuse a reply that ends for an unknown reason. Claude's agent does the
  opposite: an unknown reason, or none, counts as a finished answer. Gemini's agent refuses it.
- **Impact:** if a new Claude model can stop a chat answer early for a reason that DeScribe doesn't know, the partial answer is shown as
  complete, and nothing says so. No such reason is known for the requests the agent makes: `schema_enforcement_failed` needs an output
  schema or strict tools, which it doesn't send.
- **Also `/compact`** (added in the verification): `summarise` in [compact.ts:141](../../src/features/agent/compact.ts#L141) refuses an
  empty summary and one that stopped at a limit, and relies on the agent for the rest. A summary cut off for an unknown reason is
  accepted, and the chat goes on from it alone. The model then no longer has what the summary left out, so this does more harm than one
  partial answer.
- **Accepted in part:** the phase left the agent as it was, and the Handoff and
  [llm-providers.md](../reference/llm-providers.md) say so. The checklist, which is what someone updating a model follows, doesn't.
  The item above it does say to read the maker's migration guide against `claudeAgent.ts`, but not what to look for there.
- **Suggestion:** add the agent and `/compact` to that item. Whether the agent should refuse unknown reasons too, as Gemini's does, is
  the maintainer's to decide. The verification recommends it: it covers `/compact` as well, and a new reason then shows as an error
  instead of a partial answer.
- **Verification:** confirmed with mocked replies. With a made-up reason, and with none, the agent ends as `done` with the partial text.
  If the reply also has a tool call, the call doesn't run, and the text before it becomes the answer. `/compact` accepted "Half a summ"
  with a made-up reason, and sent only that with the next question; at `max_tokens` it refused it, as it should. The `claude-api` skill
  (2026-12-31) ties `schema_enforcement_failed` to an output schema or strict tools, and the agent and `/compact` send neither.
- **Status:** Fixed. Claude's agent refuses any reason it doesn't know, or none, as `bad_output`: "Claude stopped before its answer was
  finished. Try again." `/compact` then fails and leaves the chat as it was. The checklist's item covers both. Covered in
  `claudeAgent.spec.ts` and `compact.spec.ts`.

## 5. The trials

Each was made by following the checklist, without changing `models.spec.ts`. The models are made up. The e2e specs weren't run in either.

| | Type errors | Unit tests that failed, of 4,830 |
|---|---|---|
| **A new Sonnet from Anthropic only** (case B, which also moves `FOUNDRY_DEFAULT`) | 0 | 7, all in `models.spec.ts` |
| **A third, dearer Claude, added at Anthropic and in Foundry** (case C) | 0 | 22, in 8 files |

- **The first** does what the phase promises. The desktop page also builds with it.
- **The second:** the new model has the dearest output, so `STRONG_CLAUDE` becomes a model that isn't the Translate dialog's default, and
  `modelRoles.spec.ts` fails, as the checklist says it will. With the two strong roles in `modelRoles.ts` pointed back at Opus, the
  affected specs were run again. 10 failures were left, all in files that the checklist names for case C: `models.spec.ts`,
  `FoundrySection`, `ProjectModelSelect`, `TranslateDialog` and `SettingsView`.

## 6. What held up

- **Saved choices:** a retired model moves only to its replacement at the same provider, and stays where that provider still offers it. A
  `foundry:` project model never becomes one at Anthropic, whether DeScribe knows its id or not.
- **Foundry deployments:** one of an unknown model is kept when the endpoint or another deployment changes, also from a second open tab,
  and is gone after **Clear saved data**. It is never shown or sent a request.
- **Foundry with only such a deployment:** transcription and **Verify** go on, and Claude says that the model has no deployment.
- **Structured replies:** Claude's are read only at `end_turn` and Gemini's only at `STOP`. A refusal keeps its own error, and translation
  and summaries ask once more after `bad_output`.
- **What is offered:** the models, labels, prices and defaults are the same as in `main`.
- **Layers:** ESLint keeps features, stores and the UI from `modelFacts.ts`, and Playwright can load it.
- **The checklist:** its links work, and the names it gives in the code exist.

## 7. Verification

Done on 31 December 2026 on `64a7916`, in throwaway copies, before the fixes.

| | What was checked | Result |
|---|---|---|
| UPD-1 | A spec on the real settings and translation stores, on this commit and on `main`; the translation models in every version of `models.ts` | Confirmed; the Argon case can't come from a released version |
| UPD-2 | The check, with names added to two files that it misses, before and after adding the two patterns | Confirmed |
| UPD-3 | Claude's agent with a made-up reason and with none, and `/compact` with a made-up reason | Confirmed, also for `/compact` |
| First trial | Repeated with a made-up Sonnet: typecheck, all unit tests, the desktop page's build | The same: 0 type errors, 7 failures of 4,830, all in `models.spec.ts`; it builds |
| Second trial | Repeated with a made-up third Claude: typecheck, all unit tests | 0 type errors, 21 failures in 8 files (22 in section 5) |
| Second trial, strong roles pointed at Opus | The affected specs | 11 failures (10 in section 5), in the same five files |

- **The small differences in the second trial** are probably from how the made-up model was written, which section 5 doesn't say. Its
  conclusion holds.
- **Not repeated:** lint, the e2e tests, the web build and `verify:single-file`. The unit tests weren't run on an unchanged copy, but in
  the first trial every one outside `models.spec.ts` passed.
- **Section 6** was checked only by reading `prefs.ts`, `settings.ts`, `models.ts` and `modelFacts.ts`, which agree with it. The rest of
  it wasn't checked again.
