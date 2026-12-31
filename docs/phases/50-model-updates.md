# Phase 50 — Make a model update routine

**Goal:** a refactor, so that replacing a model with its next version later takes one new record, one replacement entry, the
expectations in `models.spec.ts` and a checklist. A saved choice then never moves to another provider, and a saved Foundry
deployment is never lost.

**Out of scope:**
- Adding, replacing or retiring any model (the maintainer, 2026-12-31). The models offered, their labels, prices and defaults stay as
  they are, and nothing changes for the user.
- Every model that isn't a cloud language model: ElevenLabs' and Microsoft's speech models, the speech models on this computer, and
  Gemma. Each is updated in its own way; the checklist says where.

**Status of the plan:** planned on 2026-12-31 from the maintainer's question ("what can be done to make the codebase as easy as
possible to extend to serve new models?"), and amended the same day after an audit, which repeated both trials with the same
results and added trial C, P6 to P9 and what follows from them. Built the same day; DECISIONS.md **D95**. Where D95 differs from
this file, D95 counts. The decisions below are the planner's; the maintainer can change them.

**Depends on:** Phases 41 (`RETIRED_MODELS`), 42 and 44 (Claude in Foundry). Branch `phase-50-model-updates` from `main`, once
Phase 49 is committed and merged.

**Size:** small to medium. Little app code changes. Most of the lines are in specs.

**Read first:**
- DECISIONS.md T7, T9, D65, **D66**, D83, D87;
- `src/providers/llm/models.ts`, `src/stores/settings/prefs.ts`, `src/providers/foundry/types.ts`;
- `src/stores/settings.ts` (`foundry`), `src/stores/llmRequest.ts`, `src/stores/transcriptionRequest.ts`;
- `src/providers/llm/claude.ts` and `gemini.ts` (`generateStructured`), `src/features/summary/summarise.ts`, `src/features/translation/translate.ts`;
- the `claude-api` skill, before Task 4.

## What was found

### What works already

- `models.ts` has one record per model (D83), and the lists, prices and limits come from it.
- Only one other app file names Claude versions in code: `prefs.ts`, for the saved Foundry deployments. The compiler reports it when
  an id changes. T7 still says that `models.ts` alone needs an edit.
- `RETIRED_MODELS` moves a saved choice and keeps the old model's name on old work (D65).
- The agent takes its model as a parameter, only adds to its conversation within a run, and sends earlier questions as text (D47).

### The trials

To see what an update costs today, Opus 5.5 was replaced with 5.6 on 2026-12-31 in two throwaway copies of the repo, each with the
new record and a `RETIRED_MODELS` entry. It was only an example, and none of it is kept. Specs weren't updated. Without the change, all 4,740 unit tests passed. The e2e specs weren't run.

| | Unit tests that failed | Type errors |
|---|---|---|
| **A.** 5.6 replaces 5.5 everywhere | 76, in 15 files | 42: 37 in specs, 5 in `prefs.ts` |
| **B.** 5.6 from Anthropic, 5.5 stays in Foundry | 25, in 7 files | 0 |
| **C.** A made-up Gemini model replaces 4 Hydrogen (the audit) | 28, in 10 files | not checked |

All three must be easy. A new version can reach Anthropic and Foundry at different times, or with different hosting: in Foundry, Opus 5.6
is hosted on Anthropic only, not on Azure (Anthropic's documentation, 2026-12-31), so B is the likelier case for it. The last real swap was
Gemini's (D65).

### The problems

| # | Problem | Seen in |
|---|---|---|
| **P1** | **Project work moves from Foundry to Anthropic without a word.** A saved `foundry:claude-opus-5-5` loads as `claude-sonnet-5-5` at Anthropic. `replacementOf` doesn't know the `foundry:` ids, so the choice falls to `PROJECT_MODELS.default`. D66 says that text meant for the user's own resource must not go to Anthropic by default. | A |
| **P2** | **A Foundry translation changes model though its own is still offered.** A saved `claude-opus-5-5` for Foundry loads as `claude-sonnet-5-5`, and that is saved over it. `translationModelFor` replaces the model before it asks whether the provider still offers it. | B |
| **P3** | **A saved deployment's name is deleted.** `PrefsSchema` lists the deployments' ids by hand, and zod drops an id that isn't listed. The settings load without Opus's deployment, and the next change to Foundry's settings saves them without it. | A, with the new id in `prefs.ts` |
| **P4** | **Specs name versions they don't test.** "Sonnet 5.5" and "Opus 5.5", or their ids, are on 348 lines of 39 unit specs and 42 lines of 12 e2e files. Phase 41's commit changed 39 files for the same reason. | A, B |
| **P5** | **An unknown stop reason isn't noticed.** `generateStructured` checks for `refusal` and `max_tokens`, and reads any other reply. With the API's newer `schema_enforcement_failed`, a cut-off reply is already refused as `bad_output`, but one that happens to parse is accepted, where the API's guide says to discard it. A small risk: zod still checks the reply. SDK 0.133.0 doesn't have this stop reason in its types. Gemini's `generateStructured` has the same gap: it reads a reply with any finish reason but a refusal's or `MAX_TOKENS`, where the Gemini agent takes only `STOP` as finished. | A test with a mocked reply; Gemini's from reading the code |
| **P6** | **Transcription in Foundry stops.** `settings.foundry` is `null` without a deployment of a Claude model DeScribe knows, and MAI-Transcribe needs it too. A user whose only deployment is the retired model is told to set up Foundry, though the endpoint and the key are there. | A |
| **P7** | **A new version needs more than its record.** `TRANSLATION_MODELS` has Claude's labels written out ("Claude Opus 5.5 (best quality)"). One that is missed shows 5.5 while 5.6 is sent, with no type error. | A, B |
| **P8** | **A model offered only in Foundry can be shown by its id,** in Settings and beside its work: `projectModelLabel` looks in the project's list and in `RETIRED_MODELS`, not in the records. | Reading the code |
| **P9** | **The e2e specs can't import `models.ts`.** It reads `__DESKTOP__` when it loads, which Playwright doesn't define. The helpers in `src/testing/` that the e2e specs use can't take a value from it either. | An e2e spec that imports it: `ReferenceError` |

P1 to P3 and P6 don't affect anyone now, since no Claude model has been retired yet. They would with the first one.

## Decided in this file (the maintainer can change them)

### Saved choices

1. **A replacement belongs to a provider.** An entry in `RETIRED_MODELS` says what replaces the model at each provider that no longer
   offers it: `replacedBy` has one id for each such provider, and the lookup is `replacementOf(provider, id)`. The same model can be
   retired at Anthropic and still be offered in Foundry.
2. **First ask whether the provider still offers the model.** Only if it doesn't is the choice replaced (P2).
3. **A saved choice never moves to another provider** (P1). A `foundry:` choice moves to the replacement in Foundry, or without one
   to Foundry's default model. If that isn't deployed, the app says so, as it does now. An id that no list or entry has, such as one saved
   by a newer DeScribe, still becomes the default model, unless it starts with `foundry:`.
4. **A deployment's name never moves to the new version.** The deployment still runs the old model, so the name would send requests
   to 5.5 and record them as 5.6. The user ticks the new model in Settings and names its deployment.
5. **Deployments of models this version doesn't know are kept** in the saved preferences, and neither shown nor sent a request (P3). The
   schema takes any id, and the lists still come from `FOUNDRY_CLAUDE_MODELS`. An older DeScribe opened later still drops them:
   that can't be changed now.
6. **They still count as a deployment when DeScribe asks whether Foundry is set up** (P6), so transcription goes on. Claude then says that
   the model has no deployment, which is what is wrong. Phase 42's rule stays: the endpoint, the key and at least one deployment.

### Names and lists

7. **Every label comes from the model's record** (P7, P8). The Translate dialog adds only its own words: "Claude", "(best quality)".
   `projectModelLabel` looks in the records before `RETIRED_MODELS`, which has a label only for a model without a record.
8. **The records move to a file without `__DESKTOP__`** (P9), such as `src/providers/llm/modelFacts.ts`. `models.ts` makes the lists from
   them, and stays the only one of the two that features, stores and the UI import (D85).

### Specs

9. **Specs ask for a role, not a version** (P4): the default project model, the stronger Claude, the cheaper Gemini. The roles are in
   `src/testing/`, made from the records, so unit and e2e specs share them.
10. **Literal ids stay where the id is what is tested:** `models.spec.ts`, which says what is offered; preferences, chats and summaries
    saved by earlier versions; and text that is compared word for word.
    A spec of old saved data must keep its old id when a model changes.

### Requests

11. **A structured reply is read only once the model says it finished** (P5): `end_turn` from Claude, `STOP` from Gemini. A refusal keeps
    its own error. Any other reason, or none, is `bad_output`, with the reason in the error's detail. Translation and summaries already try
    again after `bad_output`. Claude's agent keeps its `readReply`: it has no strict tools or output schema, so
    `schema_enforcement_failed` can't reach it. Gemini's agent already does this.
12. **No request settings per model yet.** Effort and thinking are the same for every Claude model DeScribe offers. Add a field to
    `ModelFacts` when two models need different values, not before.
13. **No prices by prompt size yet.** `ModelPrices` has one price for each kind of token. Claude Haiku 5.5 costs five times as much for a
    request whose prompt is over 100,000 tokens (Anthropic's pricing page, 2026-12-31), and DeScribe prices an answer's usage summed over
    its requests. Such a model needs its cost worked out per request first, so it is more than a new record.

### Not done

14. **No list of models from the network, and no box for any model id.** Prices, reading levels and how a model takes a request are
    checked for each model, and a wrong guess would fail on a colleague's own key. A new model still means a new version of DeScribe.

## Tasks

1. **Records and labels** (decisions 7 and 8): the new file, `TRANSLATION_MODELS` and `projectModelLabel`.
2. **Replacement by provider** (decisions 1 to 4): `RETIRED_MODELS` and `replacementOf`; `translationModelFor`, `wasRetired` and
   `usable` in `prefs.ts`. Retired models keep their labels, and the four Gemini entries work as before.
3. **Deployments** (decisions 5 and 6): the schema in `prefs.ts` and its types, and `foundry` in `settings.ts`. `mergeFoundry` already
   keeps the ids it doesn't know, once the schema does. `FoundrySection.vue`'s **Verify** needs a ticked model today: let it check
   transcription when only an unknown deployment is saved.
4. **Stop reasons** (decision 11) in `claude.ts` and `gemini.ts`.
5. **Specs** (decisions 9 and 10). Do this last and in its own commit, so that Tasks 1 to 4 are checked by the specs as they are.
6. **The checklist:** `docs/reference/model-updates.md`, from the draft below, linked from AGENTS.md and ROADMAP.md §9.
7. **Documents:** D95; T7's "in that file alone"; `reference/llm-providers.md`; and "Opus" or "Sonnet" without a version in the
   documents that describe DeScribe now, where the version doesn't matter. Earlier phase files and decisions stay as they are:
   they are history. No CHANGELOG entry unless something changes for the user.

## Acceptance criteria

- [x] With Opus 5.5 retired everywhere, a saved `foundry:claude-opus-5-5` loads as a `foundry:` model.
- [x] With Opus 5.5 retired at Anthropic only, a saved Foundry translation with it stays on it, and a saved Anthropic one moves.
- [x] No saved choice of any provider loads as another provider's, for every entry in `RETIRED_MODELS`. Gemma in the web build stays
      the exception it is.
- [x] A saved deployment of an unknown model is still in the preferences after another deployment or the endpoint changes.
- [x] With an endpoint, a key and only a deployment of an unknown model, Foundry still transcribes, **Verify** checks it, and a Claude
      model in Foundry says that it has no deployment.
- [x] A structured reply that stops for an unknown reason is `bad_output`, even when its text parses, from Claude and from Gemini.
- [x] A version's name is written once in the app's code, in its record. A model offered only in Foundry is shown by its label everywhere.
- [x] Trials A, B and C, repeated in a throwaway copy, fail only in `models.spec.ts` and in specs that decision 10 names, and have no
      type error in the app's code.
- [x] The lists, labels, prices and defaults are the same as before.

## Tests

- `models.spec.ts`: a model retired at one provider and offered at another; replacements never cross providers; the label of a model
  offered only in Foundry.
- `settings/prefs.spec.ts`: P1, P2 and P3 as they were found. The specs need a retired Claude model while none is, so
  `replacementOf` must be testable with a made-up table.
- `settings.spec.ts` and `FoundrySection.spec.ts`: P6, with only a deployment of an unknown model.
- `claude.spec.ts`: `schema_enforcement_failed` and a made-up stop reason, each with text that parses and text that is cut off.
  `gemini.spec.ts`: a made-up finish reason and none, the same way.
- Trials A, B and C by hand, with the result in the Handoff. Run the e2e specs in one of them too: no trial has yet.

## Draft of the checklist

For each new version:

1. **Facts, each with its source and date:** the id, prices (cache reads and writes too, and whether they rise with the prompt's
   size: decision 13), context and output limits, effort levels. A request may ask for 64,000 tokens (`AGENT_MAX_OUTPUT_TOKENS`).
2. **Where it is offered:** Anthropic, and Foundry with its hosting and regions. They can differ.
3. **What it requires of the user:** data retention (Opus 5.6 needs 30 days, also in Foundry), account limits.
4. **What changes in a request or reply:** the maker's migration guide. For Claude, the `claude-api` skill.
5. **Replace or add:** does the old model stay, and at which provider?
6. **The code:** the record, `MODELS`, the lists, `RETIRED_MODELS`, `models.spec.ts`.
7. **The documents:** README.md, USER_GUIDE.md (models, Foundry, *Privacy*), PRIVACY.md, CHANGELOG.md, `reference/llm-providers.md`,
   `reference/foundry.md`.
8. **Live checks,** when the maintainer asks: a translation, a summary, a question with tools, a follow-up, `/compact`.

Other models, one line each:

- **ElevenLabs:** `ELEVENLABS_MODEL` in `transcription/elevenlabs/limits.ts`, with its limits and languages.
- **Microsoft's speech model:** `FOUNDRY_SPEECH_MODEL` in `transcription/foundry/limits.ts`, with its limits and languages.
- **The speech models on this computer:** `src-tauri/speech-pack/pack.json` (D54).
- **Gemma:** `src-tauri/llm-pack/pack.json` (D63), and `LOCAL_MODEL`, whose limits must agree with it.

## Handoff

Built on 2026-12-31 on `phase-50-model-updates`. Typecheck, lint, 4,830 unit tests, the build, `verify:single-file`, 283 e2e tests and
315 `cargo` tests pass; two runs that didn't are under *For the next agent*. Nothing was run against a real API.

**Where it differs from the decisions above:**
- **Decision 1:** an entry in `RETIRED_MODELS` also has a `provider`, what the id alone means once its record is gone. Its `label` is
  there only then.
- **Decision 3:** an unknown translation model becomes the default of the provider saved with it, not always Anthropic's. A retired
  model without a replacement that can be used there, such as Gemini 4 Argon for translation, still loads as the default, but the
  default is no longer saved over it.
- **Decision 8:** which provider offers a model (`OFFERED`) is in `modelFacts.ts` too, so that the roles for specs can be made without
  `models.ts`. ESLint keeps the stores from the file, as it already kept the features and the UI.
- **Decision 10:** `scripts/modelNames.spec.ts` is new. It fails when a spec names a current version, except in five files it lists
  with a reason.
- **Decision 11:** the Gemini agent isn't as strict as it says: it also keeps a text answer cut off at `MAX_TOKENS`, as a limit.
- **Technical details** of a cut-off reply now read "stop reason: max_tokens" or "finish reason: MAX_TOKENS". Nothing else that a user
  can see changed, so the CHANGELOG has no entry.

**Changed after the audit** ([AUDIT-2026-12-31-model-updates.md](../audits/AUDIT-2026-12-31-model-updates.md), all three findings):
- **Decision 11:** Claude's agent now refuses an unknown stop reason, or none, as Gemini's does: `bad_output`, "Claude stopped before
  its answer was finished. Try again." Before, a cut-off answer counted as finished, and `/compact` could go on from half a summary.
- **A default that is shown for a stored model that can't be used** is saved when the user translates with it (`chooseTranslation`).
- **`scripts/modelNames.spec.ts`** also looks at the specs in `scripts/` and the benchmarks.

**The trials,** repeated in throwaway copies with the finished code:

| | Unit tests that failed, of 4,830 | Type errors | E2e | Unit, before Task 5 |
|---|---|---|---|---|
| **A.** A new Opus everywhere | 8 | 1 | 283 pass | 82, in 15 files |
| **B.** A new Opus from Anthropic only | 4 | 0 | 283 pass | 22, in 7 files |
| **C.** A made-up Gemini model for 4 Hydrogen | 9 | 0 | 283 pass | 30, in 10 files |
| **D.** Sonnet and 4 Carbon replaced everywhere, with new prices | 13 | 0 | 283 pass | 93, in 18 files |

Every failure and the type error are in `models.spec.ts`, which says what is offered. D was added because A to C never replace the
project's default model.

**Left alone:**
- **A stream that ends cleanly but too early** is `unknown`, and isn't tried again.
- **Gemini's `ESCALATION` and `PUP_LIMITED_DISABLED`** are `bad_output`, not refusals
  ([llm-providers.md](../reference/llm-providers.md#gemini-google)).
- **An older DeScribe on the same storage** still reads a `foundry:` model it doesn't know as Sonnet at Anthropic, and drops
  deployments it doesn't know when Foundry's settings change.
- **A chat made in Foundry** and continued under an Anthropic project model sends its questions and answers to Anthropic, as before:
  a reopened chat uses the project's model (D29).
- **A deployment of an unknown model** isn't shown, so it can't be unticked. **Clear saved data** removes it.

**For the next agent:**
- [model-updates.md](../reference/model-updates.md) hasn't been used for a real update yet: correct it where it is wrong.
- No Claude model is retired, so the specs retire a made-up one (`src/testing/retireModel.ts`).
- Read deployments through `settings.foundryDeployments` or `settings.foundry`, never from the preferences: the compiler accepts the
  unfiltered ones too.
- The checks of stop reasons have run only against mocked replies. The first live translation or summary with each provider tests them.
- **One `cargo test` run failed,** beside the e2e run, in `keys::credentials::win::tests::only_a_ticked_key_is_in_windows_after_a_restart`
  (`credentials.rs:232`): Windows had no key just after it was written. Five full runs passed. The cause wasn't found; `src-tauri/`
  is unchanged in this phase.
- **One unit run under load had 7 failures** that weren't identified. They didn't come back.
- **One e2e run after the audit's fixes had a failure** in `summary-edit.e2e.ts:210`: after text from an input method, one **Ctrl+Z**
  brought back only part of the synopsis. The test then passed 30 times of 30, with the fixes and without them. The cause wasn't found.
