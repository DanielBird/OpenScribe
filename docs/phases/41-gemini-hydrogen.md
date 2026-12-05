# Phase 41 — Gemini 4 Hydrogen and Carbon in place of Gemini 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite and Argon

**Goal:** every place that offers Gemini 3.8 Flash offers Gemini 4 Hydrogen (`gemini-4-hydrogen`) instead: the
Translate dialog's Gemini list, where it is the default, and the project model (Analyse mode and **Add to project**).
In the project model, Gemini 4 Carbon (`gemini-4-carbon`) takes Gemini 4 Argon's place. A colleague who had chosen
3.8 Flash or Argon is moved to its replacement, and summaries made with the old models still name them. Gemini 3.6
Flash and 3.5 Flash-Lite leave the Translate dialog, so Hydrogen is its only Gemini model. Both builds get it. Nothing
else about the Gemini requests changes.

**Status of the plan:** planned on 2026-11-30 from the maintainer's request ("replace support for Gemini 3.8 Flash
with Gemini 4 Hydrogen across the app"). Extended on 2026-12-02 at the maintainer's request: Gemini 4 Argon is being
deprecated, so Gemini 4 Carbon replaces it. Extended again on 2026-12-02, after the phase was built: Gemini 3.6 Flash
and 3.5 Flash-Lite are dropped too (the maintainer, "plan dropping gemini-3.6-flash and gemini-3.5-flash-lite"),
recorded here and in D65 rather than as a new phase. The decisions below are the planner's; the maintainer can change them.
They become DECISIONS.md **D65**. All UI text here is a draft (D13). The file name and the branch keep
`gemini-hydrogen`.

**Depends on:** Phases 6, 19 and 20 (the Gemini providers), 21 and 29 (saved chats), 30 (D48's effort). Both this
phase and Phase 40 edit `ROADMAP.md`, `DECISIONS.md` and `models.ts`. Phase 40 is already on `main`, so branch from
`main`.

**Read first:**
- DECISIONS.md T7, T15, D26, D48, D63;
- [reference/llm-providers.md](../reference/llm-providers.md): *Gemini*, *Project agent with Gemini*, *Resuming a
  saved chat* and the live-check table;
- `src/providers/llm/models.ts` (`LLM_MODELS`, `PROJECT_MODELS`, `GEMINI_THINKING`, `projectModelLabel`,
  `MODEL_PRICES`), `src/providers/llm/types.ts` (`AGENT_MAX_OUTPUT_TOKENS`), `src/stores/settings.ts`
  (`translationModelFor`, the `projectModel` ref), `src/stores/chat.ts` (`open`, `modelChanged`).

## What Google documents (2026-11-30; Carbon and Argon 2026-12-02)

Read on Google's Gemini API docs, which moved from `ai.google.dev/gemini-api/docs/…` to `aistudio.google.com/docs/…`
(the old links answer `301`): *models*, *pricing*, *thinking*, *changelog*, *deprecations* and *What's new in Gemini 4
Hydrogen*; on 2026-12-02, *pricing*, *models* (Carbon's and Argon's pages), *thinking*, *changelog* and
*deprecations* again.

| | Gemini 4 Hydrogen | Gemini 4 Carbon |
|---|---|---|
| **Replaces** | Gemini 3.8 Flash, as translation and project model. Hydrogen is "the recommended upgrade from Gemini 3.8 Flash". 3.8 Flash has no shutdown date. | Gemini 4 Argon, a project model only. The maintainer reports Argon is being deprecated; Google's deprecations page still lists it with no shutdown date and no replacement. |
| **Model id** | `gemini-4-hydrogen`, generally available since 2026-11-12. No preview or dated id. | `gemini-4-carbon`, generally available since 2026-11-10. No preview or dated id. |
| **Price** (standard paid tier, $ per 1M tokens) | $1.50 in, $7.50 out (thinking included), $0.075 cache read. No price change announced. | $4 in, $20 out (thinking included), $0.20 cache read, since 2026-12-01 (introductory $2 / $10 until 2026-11-30). Not on the free tier. |
| **The old model's price** | 3.8 Flash: $0.75 / $3.75 / $0.075, then $1.50 / $7.50 / $0.15 from 2027-01-01. | Argon: the same as Carbon's. The pricing page says Argon has "lower token spend per turn", so a Carbon answer may cost more at the same prices. |
| **Caching** | Implicit only, on prompts of at least 4,096 tokens. | Implicit only. |
| **Thinking** | `low`, `medium`, `high` and `xhigh`; default `high`. | `low`, `medium` and `high`; default `medium`, as Argon's. |
| **Limits** | 1,048,576 tokens of context; 65,536 output tokens per synchronous request (streamed or not). | The same, as Argon's. |
| **Features** | Function calling, streaming, thought signatures, implicit caching, structured output. | Function calling, structured output, thinking and implicit caching, the same list as Argon's page. Neither page lists streaming; DeScribe already streams to Argon. |

Neither model costs more above a prompt size. On both, thinking can't be turned off and `minimal` is an error. The
summary asks for 32,000 output tokens, the agent for 64,000 (`AGENT_MAX_OUTPUT_TOKENS`).

**Not documented:** the thinking page describes levels only for the Interactions API (`thinking_level`, lowercase).
DeScribe calls `generateContentStream` through `@google/genai` with `thinkingConfig.thinkingLevel: 'MEDIUM'`. Assumed
to work for Hydrogen and Carbon as it does for 3.8 Flash and Argon; live checks **HY1** and **CB1** below. The
thinking page also caps non-streaming Interactions calls on Carbon and Argon at 32,768 output tokens. DeScribe's
Gemini requests all stream, and the summary's 32,000 is under the cap anyway. The structured-output and
function-calling pages were not read for Hydrogen or Carbon by name; G1 and A1–A4 (Gemini) cover them.

## Decided in this file (the maintainer can change them)

1. **Hydrogen takes 3.8 Flash's place everywhere 3.8 Flash is offered, and Carbon takes Argon's.** In
   `LLM_MODELS.gemini` Hydrogen replaces 3.8 Flash, 3.6 Flash and 3.5 Flash-Lite, and is the only option (its
   select has one option, as Gemma's does).
   Argon was never a translation model, so Carbon isn't one either. `PROJECT_MODELS` becomes Sonnet 5.5, Opus 5.5,
   Hydrogen, Carbon: a cheaper and a stronger Gemini, as D26 has them. Sonnet 5.5 stays the default project model.
2. **The labels are "Gemini 4 Hydrogen" and "Gemini 4 Carbon"**, in both lists, as Argon's was "Gemini 4 Argon".
3. **A saved choice of an old model moves to its replacement** when the settings load: 3.8 Flash to Hydrogen for
   both `projectModel` and `translationModel`, 3.6 Flash and 3.5 Flash-Lite to Hydrogen as well, Argon to Carbon for
   `projectModel`. Today an unknown saved project
   model falls back to Sonnet 5.5, which would leave a colleague with only a Google key asked for a Claude key. The
   move is saved at once. The store saves it itself, because its watchers don't run for the value a ref starts with.
4. **Old work still names the old models.** `projectModelLabel('gemini-3.8-flash')` is "Gemini 3.8 Flash" and
   `projectModelLabel('gemini-4-argon')` is "Gemini 4 Argon" (and 3.6 Flash and 3.5 Flash-Lite keep theirs), so a summary's "Made with …" and anything else that
   labels a saved model stay readable. Any other unknown id still shows the id.
5. **3.8 Flash and Argon leave `MODEL_PRICES`.** A cost is worked out only while an answer runs, and saved chats keep
   their `costUsd`. A saved chat that is opened again continues on the project model of the moment (`chat.ts` `open`
   clears `model`), so after the update no request goes to either. Hydrogen's prices go in ($1.50, $7.50, $0.075) and
   Carbon's ($4, $20, $0.20, Argon's), with no cache writes. Both are today's prices, so `MODEL_PRICES` no longer
   over-estimates ahead of a price rise.
6. **Thinking stays `MEDIUM`** (`GEMINI_THINKING`) for translation and summaries, and the chat's effort still maps to
   `LOW`, `MEDIUM` and `HIGH` (D48). `MEDIUM` is Carbon's default; Hydrogen's `high` default and its `xhigh` are not
   offered. Only the comment on `GEMINI_THINKING` changes.
7. **No phase file before this one is rewritten.** Phases 6, 19–22 keep 3.8 Flash and Argon as the history of what
   was built. Live checks that are still pending and name 3.8 Flash or Argon are re-pointed at Hydrogen or Carbon.

## Tasks

1. **Before any code** (on branch `phase-41-gemini-hydrogen`)
   - Confirm on Google's models page that Hydrogen and Carbon are served from
     `https://generativelanguage.googleapis.com` like the others. If either isn't, stop and ask the maintainer: a new
     host means rule 2's CSP change.
   - `docs/DECISIONS.md`: add D65 (below) under *Later decisions*; in T7, the Gemini default becomes
     `gemini-4-hydrogen`; at D26's *The Gemini models*, add "(3.8 Flash and 4 Argon replaced by 4 Hydrogen and 4
     Carbon: D65)".
   - `docs/ROADMAP.md`: set Phase 41 to ◐, and its title to this file's.

   ```md
   ### D65 — Gemini 4 Hydrogen and Carbon in place of Gemini 3.8 Flash and Argon (2026-12-02; Phase 41)
   - **Decision** (maintainer's requests, 2026-11-30 and 2026-12-02): Gemini 4 Hydrogen (`gemini-4-hydrogen`)
     replaces Gemini 3.8 Flash in the Translate dialog, where it is the Gemini default, and as the cheaper Gemini
     project model. Gemini 4 Carbon (`gemini-4-carbon`) replaces Gemini 4 Argon as the stronger one. A saved choice
     of an old model moves to its replacement; summaries and chats made with the old models keep their names.
     Thinking stays `MEDIUM`.
   - **Why:** Google calls Hydrogen the recommended upgrade from 3.8 Flash. Its input and output prices are 3.8
     Flash's from 2027-01-01, which `MODEL_PRICES` already used, and its cache read is half ($0.075 against $0.15).
     Argon is being deprecated (maintainer, 2026-12-02); Carbon has its prices, limits and thinking levels.
   - **Consequences:**
     - `models.ts` gains `RETIRED_MODELS`: a model no longer offered, the model a saved choice moves to, and its label.
       The next model swap adds a line there.
     - 3.8 Flash and Argon have no price in `MODEL_PRICES`: nothing sends them requests after the update.
     - Live checks G2, A1–A4 (Gemini), H2 and C1 are run with Hydrogen and Carbon. HY1 and CB1 check that each takes
       `thinkingLevel` through `generateContentStream`, as DeScribe sends it.
   ```

2. **`src/providers/llm/models.ts`**
   - `LLM_MODELS.gemini`: default `gemini-4-hydrogen`, the only option (Gemini 3.6 Flash and 3.5 Flash-Lite were
     dropped in the second extension).
   - `PROJECT_MODELS`: `{ id: 'gemini-4-hydrogen', provider: 'gemini', label: 'Gemini 4 Hydrogen' }` in 3.8 Flash's
     place, `{ id: 'gemini-4-carbon', provider: 'gemini', label: 'Gemini 4 Carbon' }` in Argon's.
   - `RETIRED_MODELS` and `replacementOf(id)` (Contracts). `projectModelLabel` reads a retired model's label after
     the offered ones.
   - `MODEL_PRICES`: Hydrogen and Carbon in, 3.8 Flash and Argon out. The comment: Google's pricing page, standard
     paid tier, 2026-12-02; "twice those before … over-estimate until then" goes.
   - `GEMINI_THINKING`'s comment: Carbon's default is `MEDIUM`, Hydrogen's is `high`, both take `MEDIUM`.
   - The file's first comment ("translation models … T7") stays.
   - `src/providers/llm/types.ts`: `AGENT_MAX_OUTPUT_TOKENS`'s comment names Carbon's and Hydrogen's output limit
     (65,536) instead of Argon's.
3. **`src/stores/settings.ts`**
   - `projectModel`: `replacementOf(prefs.projectModel)` before `isProjectModel`, so a saved 3.8 Flash becomes
     Hydrogen and a saved Argon becomes Carbon, not Sonnet.
   - `translationModelFor`: the same before `isKnownModel`.
   - When `replacementOf` moved either saved id, `savePrefs` saves the moved one as the store starts. The watchers on
     `projectModel` and `translationModel` have no `immediate`, so they don't.
   - `TranslateDialog.vue` reads `settings.translationModel`, which is already moved; its own fallback stays.
4. **Tests** (see *Required tests*). Where a spec uses `gemini-3.8-flash` as "a Gemini model", it uses
   `gemini-4-hydrogen`; where it uses `gemini-4-argon` as "the other Gemini project model", it uses `gemini-4-carbon`;
   where it used `gemini-3.6-flash` or `gemini-3.5-flash-lite` to show a second model is remembered, it uses
   `claude-sonnet-5-5`, since Gemini has no second model now.
5. **Docs**
   - `docs/reference/llm-providers.md`: *Gemini*'s models, prices and thinking (the table above, with the dates and
     the new docs address), and Argon's output limit in the thinking note and the agent's request example;
     *Project agent with Gemini*'s **Cost**; the live-check table (decision 7), HY1 and CB1.
   - `docs/USER_GUIDE.md` (project model: "**Gemini 4 Hydrogen** or **Gemini 4 Carbon**, which costs about 2.7 times
     as much"), `README.md`, `docs/AGENTIC_SEARCH.md` (§ *The loop and the providers*), `docs/TESTING.md` (the
     `project-add` and `chat` e2e descriptions and manual rows 19 and 20).
   - `docs/PROJECTS.md` §9 Q5: one line, "3.8 Flash and 4 Argon replaced by 4 Hydrogen and 4 Carbon (D65,
     2026-12-02)".
   - `CHANGELOG.md`: a *Changed* entry under *Unreleased*.
   - `docs/PRIVACY.md` and Settings' About link `ai.google.dev/gemini-api/terms`. If that also answers `301`, write it
     in the Handoff; changing it is outside this phase.

## Contracts introduced

```ts
// src/providers/llm/models.ts (additions)
/** Models DeScribe no longer offers (D65): what a saved choice moves to, and the name old work shows. */
export const RETIRED_MODELS: Readonly<Record<string, { label: string; replacedBy: string }>> = {
  'gemini-3.8-flash': { label: 'Gemini 3.8 Flash', replacedBy: 'gemini-4-hydrogen' },
  'gemini-4-argon': { label: 'Gemini 4 Argon', replacedBy: 'gemini-4-carbon' },
  'gemini-3.6-flash': { label: 'Gemini 3.6 Flash', replacedBy: 'gemini-4-hydrogen' },
  'gemini-3.5-flash-lite': { label: 'Gemini 3.5 Flash-Lite', replacedBy: 'gemini-4-hydrogen' },
};
/** The model a saved `id` stands for now: its replacement if it's retired, else `id`. */
export function replacementOf(id: string): string;
```

## Acceptance criteria

- [x] The Translate dialog's Gemini model is Gemini 4 Hydrogen, the only one; a Gemini translation sends
      `…/models/gemini-4-hydrogen:streamGenerateContent?alt=sse`.
- [x] The project model lists Sonnet 5.5, Opus 5.5, Gemini 4 Hydrogen, Gemini 4 Carbon (and Gemma in the desktop
      app). A summary and a chat question with Hydrogen go to `gemini-4-hydrogen`, with Carbon to `gemini-4-carbon`,
      and the chat's cost uses that model's prices.
- [x] With `gemini-3.8-flash` saved as the project model or the translation model, the app opens with Gemini 4
      Hydrogen selected, and the saved preference reads `gemini-4-hydrogen`. With `gemini-4-argon` saved as the
      project model, it opens with Gemini 4 Carbon, and the preference reads `gemini-4-carbon`. With
      `gemini-3.6-flash` or `gemini-3.5-flash-lite` saved as the translation model, the dialog opens on Gemini 4
      Hydrogen, and the preference reads `gemini-4-hydrogen`.
- [x] A summary saved with `model: 'gemini-3.8-flash'` reads "Made with Gemini 3.8 Flash on …", and one saved with
      `model: 'gemini-4-argon'` "Made with Gemini 4 Argon on …".
- [x] No source file under `src/` or `tests/` names `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite`
      or `gemini-4-argon` except `RETIRED_MODELS`,
      the specs of decisions 3, 4 and 5, and the settings e2e mock's model list if it doesn't matter there.
- [x] D65, T7, D26, ROADMAP, llm-providers.md, USER_GUIDE, README, AGENTIC_SEARCH, PROJECTS, TESTING and CHANGELOG
      are updated.

## Required tests

- `models.spec.ts`: the lists and defaults above; Hydrogen's and Carbon's prices (the existing cases move to them:
  Carbon's stays 0.8, Hydrogen's becomes 0.30, since its cache read is $0.075, not $0.15); 3.8 Flash and Argon have
  no price; `replacementOf` for each retired id, an offered one and an
  unknown one; `projectModelLabel` for a retired id and an unknown one; every `RETIRED_MODELS` replacement is offered
  and no retired id is.
- `settings.spec.ts`: a saved `gemini-3.8-flash` project model and translation model load as `gemini-4-hydrogen` and
  are saved back before anything is changed (the translation model's fallback already gives Hydrogen, so that case
  checks the save); a saved `gemini-4-argon` project model loads as `gemini-4-carbon` and is saved back (the existing
  case that keeps Argon changes); a saved `gemini-3.6-flash` or `gemini-3.5-flash-lite` translation model loads as
  `gemini-4-hydrogen` and is saved back. The "translation-only model" fallback case goes: none is left.
- Re-point `gemini-3.8-flash` → `gemini-4-hydrogen` and `gemini-4-argon` → `gemini-4-carbon` in `gemini.spec.ts`,
  `geminiAgent.spec.ts` (the conversation error becomes "started on gemini-4-hydrogen can't continue on
  gemini-4-carbon"), `testing/geminiAgent.ts`, `compact.spec.ts`, `docxModel.spec.ts`, `providers/index.spec.ts`,
  `chat.spec.ts`, `pipeline.spec.ts`, `translation.spec.ts`, `AddToProjectDialog.spec.ts`, `ChatPane.spec.ts`,
  `ProjectHeader.spec.ts`, `ProjectModelSelect.spec.ts`, `SummariseDialog.spec.ts`, `TranslateButton.spec.ts`,
  `TranslateDialog.spec.ts`.
- `SessionSummary.spec.ts`: a 3.8 Flash summary's "Made with Gemini 3.8 Flash". The existing Argon case stays, now as
  a retired model's label.
- E2E: `a11y`, `chat` (the cost comment's prices stay) and `project-add`'s switch from Output select "Gemini 4
  Hydrogen"; `project-add`'s German session case selects Gemini 4 Carbon; `gemma-web`'s project model list names
  Gemini 4 Hydrogen and Gemini 4 Carbon; `keyboard` types `Gemini 4 H` (`Gemini 4`
  alone would also match Carbon, which comes after); `settings`'s model list mock names `gemini-4-hydrogen`.

## Live checks

| Id | Check | Until it's run |
|---|---|---|
| HY1 | Hydrogen through `generateContentStream` (`:streamGenerateContent`, as DeScribe sends it) with `thinkingConfig.thinkingLevel` `LOW`, `MEDIUM` and `HIGH`: accepted, and the reply's `thoughtsTokenCount` changes with the level | *Pending*. Assumed accepted, as for 3.8 Flash and Argon. If it's rejected, `GEMINI_THINKING`/`GEMINI_THINKING_FOR` change for Hydrogen. |
| CB1 | HY1 with Carbon | *Pending*. Assumed accepted, as for Argon, whose levels and default Carbon shares. If it's rejected, `GEMINI_THINKING_FOR` changes for Carbon. |

G2, A1–A4 (Gemini), H2 and C1 already exist and now name Hydrogen and Carbon (decision 7). G2 and A1 also show
whether Carbon spends more tokens per question than Argon did.

## Out of scope

- Hydrogen's `xhigh` thinking level, and any change to D48's three efforts.
- The Claude models and Gemma.
- Carbon's other tools (Search and Maps grounding, code execution) and long decode.
- Batch, Flex or Priority tiers, and explicit caching.
- The Interactions API, and the `ai.google.dev/gemini-api/terms` link in Settings and PRIVACY.md.
- Rewriting phase files 6 and 19–22.

## Handoff

*(Anything that changed from the decisions above, HY1's and CB1's results if a key was available, and the Definition
of Done run.)*

**2026-11-30, planning:** in the plan shown in chat before this file, 3.8 Flash kept its price in `MODEL_PRICES` for
chats running on it. Reading `chat.ts` showed a reopened chat continues on the current project model, so decision 5
drops the price instead. The maintainer hasn't yet confirmed decisions 1, 3 and 4 (Hydrogen as the translation
default, moving saved choices, keeping 3.8 Flash's label).

**2026-12-02, planning:** the maintainer added Argon → Carbon, since Argon is being deprecated. Google's deprecations
page doesn't show that yet: Argon is listed with no shutdown date and no replacement. Carbon has Argon's prices,
limits and thinking levels, so it fits the same decisions as Hydrogen; decisions 3 and 4 now also cover Argon, and
are just as unconfirmed. Google says Argon spends fewer tokens per turn than Carbon, so Carbon's cost per question
may be higher than Argon's was (G2, A1). The file name and the branch keep `gemini-hydrogen`; ROADMAP's row takes the
new title (task 1).

**2026-12-02, review against the code:** the settings watchers don't save the value the store starts with, so task 3
now saves a moved id itself. Hydrogen's cache read is half of 3.8 Flash's, so `models.spec.ts`'s Hydrogen case is 0.30,
not 0.375, and D65's *Why* says so. For the translation model, the fallback to the Gemini default already gives
Hydrogen, so in this swap `replacementOf` only matters for the project model. Phase 40 is on `main`, so the branch
starts there.

**2026-12-02, task 1:** on branch `phase-41-gemini-hydrogen`. Google's models page
(`aistudio.google.com/docs/models`, and each model's page) lists `gemini-4-hydrogen` and `gemini-4-carbon` with those
ids but names no host; the *What's new in Gemini 4 Hydrogen* and *… Carbon* pages' REST examples use
`https://generativelanguage.googleapis.com` (`/v1beta/interactions`), and Hydrogen's says it is served through both
GenerateContent and the Interactions API. No new host, so the CSP stays. `ai.google.dev/gemini-api/docs/models`
answers `301` to the new address. Two things those pages say that the plan didn't: both models drop `temperature`,
`top_p` and `top_k` (DeScribe's Gemini requests send none of them), and neither supports explicit caching (DeScribe
uses none). Carbon's page shows only `/v1beta/interactions` examples, so HY1/CB1 should also confirm that
`:streamGenerateContent` accepts Carbon. D65 is in DECISIONS.md, T7 and D26 are updated, and ROADMAP's row has the new
title and ◐.

**2026-12-02, task 2:** `models.ts` as planned, with a private `retired(id)` that reads only `RETIRED_MODELS`' own
properties (a saved id could be `toString`); `replacementOf` and `projectModelLabel` both use it. `models.spec.ts` was
updated in this task, not task 4, so the file ships tested. Until task 4, 19 unit tests in 9 specs fail, all of them
specs that use `gemini-3.8-flash` or `gemini-4-argon` (`chat`, `pipeline`, `settings`, `AddToProjectDialog`, `ChatPane`,
`ProjectHeader`, `ProjectModelSelect`, `SummariseDialog`, `TranslateDialog`); `settings.spec.ts`'s also wait for task 3.

**2026-12-02, task 3:** `settings.ts` as planned. A private `wasRetired(saved)` decides the save: when the saved
`translationModel` or `projectModel` was retired, the store saves the value it started with, right after the watcher is
set up. A load with nothing retired saved writes nothing (a spec checks the stored string is unchanged).
`settings.spec.ts` was updated in this task, as `models.spec.ts` was in task 2. 16 unit tests in 8 specs still fail
until task 4: `chat`, `pipeline`, `AddToProjectDialog`, `ChatPane`, `ProjectHeader`, `ProjectModelSelect`,
`SummariseDialog`, `TranslateDialog`.

**2026-12-02, task 4:** the specs, `src/testing/geminiAgent.ts` and the e2e files are re-pointed as listed (Hydrogen for
3.8 Flash, Carbon for Argon; `keyboard` types `Gemini 4 H`; the `settings` e2e mock names `gemini-4-hydrogen`).
`SessionSummary.spec.ts`'s Gemini case is now an `it.each` over Hydrogen and the two retired models. Under `src/` and
`tests/`, only `models.ts` (`RETIRED_MODELS`), `models.spec.ts`, `settings.spec.ts` and `SessionSummary.spec.ts` still
name `gemini-3.8-flash` or `gemini-4-argon`. Typecheck, lint, 2,442 unit tests, the build and `verify:single-file`
pass; e2e 169 of 170 in the full run, the 170th (`a11y` "Project: every state…") timing out at 30 s under load, and
passing alone in 15.4 s with the rest of `a11y`. `cargo test` wasn't run: nothing in `src-tauri/` changed.

**2026-12-02, task 5:** the docs as listed: `llm-providers.md` (*Gemini*'s thinking, models, the docs' new address and
what the *What's new* pages say, prices; the agent's request example; *Project agent with Gemini*'s **Cost**; G2,
A1–A4 (Gemini), H2 and C1 re-pointed, HY1 and CB1 added), USER_GUIDE, README, AGENTIC_SEARCH, PROJECTS §9 Q5, TESTING
(the `project-add` and `chat` rows, manual rows 19 and 20) and a *Changed* entry in CHANGELOG. The terms link in
PRIVACY.md and Settings' About (`ai.google.dev/gemini-api/terms`) answers `301` to
`https://aistudio.google.com/docs/terms`; it still works, and changing it is outside this phase. HY1 and CB1 weren't
run (no key in this session). Every acceptance criterion is met. Definition of Done: typecheck, lint, unit tests,
build and `verify:single-file` pass, e2e as in task 4's note; `cargo test` not run, since nothing in `src-tauri/`
changed.

**2026-12-02, second extension: 3.6 Flash and 3.5 Flash-Lite dropped.** At the maintainer's request, after the phase
was built and before it was committed. Two lines in `RETIRED_MODELS` and Hydrogen alone in `LLM_MODELS.gemini`; the
settings store needed no change, since `replacementOf` and `wasRetired` already move and save any retired id. A saved
3.6 Flash or 3.5 Flash-Lite *project* model (the UI never offered one) now moves to Hydrogen rather than falling back
to Sonnet, as any retired id does. The Translate dialog's Gemini select keeps its one option, as Gemma's does, so its
layout doesn't change. Specs that used the two to show a second model is remembered use `claude-sonnet-5-5`
(`settings`, `translation`, `TranslateDialog`); `translate.e2e.ts`'s Gemini case checks the single Hydrogen option.
D65, T7, ROADMAP's title, `llm-providers.md` and CHANGELOG say so. TESTING.md's `translate` row names no model, so it
stays.
After it: typecheck, lint, 2,443 unit tests, the build, `verify:single-file` and all 170 e2e tests pass.
