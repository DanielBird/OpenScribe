# Phase 41 — Gemini 4 Hydrogen in place of Gemini 3.8 Flash

**Goal:** every place that offers Gemini 3.8 Flash offers Gemini 4 Hydrogen (`gemini-4-hydrogen`) instead: the
Translate dialog's Gemini list, where it is the default, and the project model (Analyse mode and **Add to project**),
beside Gemini 4 Argon. A colleague who had chosen 3.8 Flash is moved to Hydrogen, and summaries made with 3.8 Flash
still say so. Both builds get it. Nothing else about the Gemini requests changes.

**Status of the plan:** planned on 2026-11-30 from the maintainer's request ("replace support for Gemini 3.8 Flash
with Gemini 4 Hydrogen across the app"). The decisions below are the planner's; the maintainer can change them. They
become DECISIONS.md **D65**. All UI text here is a draft (D13).

**Depends on:** Phases 6, 19 and 20 (the Gemini providers), 21 and 29 (saved chats), 30 (D48's effort). Branch from
`phase-40-local-llm` once Phase 40 is committed, since both edit `ROADMAP.md`, `DECISIONS.md` and `models.ts`.

**Read first:**
- DECISIONS.md T7, T15, D26, D48, D63;
- [reference/llm-providers.md](../reference/llm-providers.md): *Gemini*, *Project agent with Gemini*, *Resuming a
  saved chat* and the live-check table;
- `src/providers/llm/models.ts` (`LLM_MODELS`, `PROJECT_MODELS`, `GEMINI_THINKING`, `projectModelLabel`,
  `MODEL_PRICES`), `src/stores/settings.ts` (`translationModelFor`, the `projectModel` ref), `src/stores/chat.ts`
  (`open`, `modelChanged`).

## What Google documents (2026-11-30)

Read on Google's Gemini API docs, which moved from `ai.google.dev/gemini-api/docs/…` to `aistudio.google.com/docs/…`
(the old links answer `301`): *models*, *pricing*, *thinking*, *changelog*, *deprecations* and *What's new in Gemini 4
Hydrogen*.

| | Gemini 4 Hydrogen | For comparison |
|---|---|---|
| **Model id** | `gemini-4-hydrogen`, generally available since 2026-11-12. No preview or dated id. | |
| **Price** (standard paid tier, $ per 1M tokens) | $1.50 in, $7.50 out (thinking included), $0.075 cache read. Implicit caching only, on prompts of at least 4,096 tokens. No price change announced, and no higher price above a prompt size. | 3.8 Flash: $0.75 / $3.75 / $0.075, then $1.50 / $7.50 / $0.15 from 2027-01-01. 4 Argon: $4 / $20 / $0.20 from 2026-12-01. |
| **Thinking** | `low`, `medium`, `high` and `xhigh`; default `high`. It can't be turned off, and `minimal` is an error. | |
| **Limits** | 1,048,576 tokens of context; 65,536 output tokens per synchronous request (streamed or not). | The summary asks for 32,000. |
| **Features** | Function calling, streaming, thought signatures, implicit caching, structured output. | |
| **3.8 Flash** | Hydrogen is "the recommended upgrade from Gemini 3.8 Flash". 3.8 Flash has no shutdown date. | 4 Argon is still offered, with no shutdown date. |

**Not documented:** the thinking page describes levels only for the Interactions API (`thinking_level`, lowercase).
DeScribe calls `generateContent` through `@google/genai` with `thinkingConfig.thinkingLevel: 'MEDIUM'`. Assumed to
work as it does for 3.8 Flash and 4 Argon; live check **HY1** below. The structured-output and function-calling pages
were not read for Hydrogen by name; G1 and A1–A4 (Gemini) cover them.

## Decided in this file (the maintainer can change them)

1. **Hydrogen takes 3.8 Flash's place everywhere 3.8 Flash is offered.** In `LLM_MODELS.gemini` it replaces 3.8 Flash
   and is the default; Gemini 3.6 Flash and 3.5 Flash-Lite stay. In `PROJECT_MODELS` it replaces 3.8 Flash, between
   Opus 5.5 and Argon: a cheaper and a stronger Gemini, as D26 has them. Sonnet 5.5 stays the default project model.
2. **The label is "Gemini 4 Hydrogen"**, in both lists, as Argon's is "Gemini 4 Argon".
3. **A saved choice of 3.8 Flash moves to Hydrogen** when the settings load, for both `projectModel` and
   `translationModel`. Today an unknown saved project model falls back to Sonnet 5.5, which would leave a colleague
   with only a Google key asked for a Claude key. The move is saved at once (the existing watchers do it).
4. **Old work still names 3.8 Flash.** `projectModelLabel('gemini-3.8-flash')` is "Gemini 3.8 Flash", so a summary's
   "Made with …" and anything else that labels a saved model stay readable. Any other unknown id still shows the id.
5. **3.8 Flash leaves `MODEL_PRICES`.** A cost is worked out only while an answer runs, and saved chats keep their
   `costUsd`. A saved chat that is opened again continues on the project model of the moment (`chat.ts` `open` clears
   `model`), so after the update no request goes to 3.8 Flash. Hydrogen's prices go in: $1.50, $7.50, $0.075, no cache
   writes.
6. **Thinking stays `MEDIUM`** (`GEMINI_THINKING`) for translation and summaries, and the chat's effort still maps to
   `LOW`, `MEDIUM` and `HIGH` (D48). Hydrogen's `high` default and its `xhigh` are not offered. Only the comment on
   `GEMINI_THINKING` changes.
7. **No phase file before this one is rewritten.** Phases 6, 19–22 keep 3.8 Flash as the history of what was built.
   Live checks that are still pending and name 3.8 Flash are re-pointed at Hydrogen.

## Tasks

1. **Before any code** (on branch `phase-41-gemini-hydrogen`)
   - Confirm on Google's models page that Hydrogen is served from `https://generativelanguage.googleapis.com` like the
     others. If it isn't, stop and ask the maintainer: a new host means rule 2's CSP change.
   - `docs/DECISIONS.md`: add D65 (below) under *Later decisions*; in T7, the Gemini default becomes
     `gemini-4-hydrogen`; at D26's *The Gemini models*, add "(3.8 Flash replaced by 4 Hydrogen: D65)".
   - `docs/ROADMAP.md`: set Phase 41 to ◐.

   ```md
   ### D65 — Gemini 4 Hydrogen in place of Gemini 3.8 Flash (2026-11-30; Phase 41)
   - **Decision** (maintainer's request, 2026-11-30): Gemini 4 Hydrogen (`gemini-4-hydrogen`) replaces Gemini 3.8
     Flash in the Translate dialog, where it is the Gemini default, and as the cheaper Gemini project model beside
     Gemini 4 Argon. A saved choice of 3.8 Flash moves to Hydrogen; summaries and chats made with 3.8 Flash keep its
     name. Thinking stays `MEDIUM`.
   - **Why:** Google calls Hydrogen the recommended upgrade from 3.8 Flash. From 2027-01-01 they cost the same, the
     price `MODEL_PRICES` already used for 3.8 Flash.
   - **Consequences:**
     - `models.ts` gains `RETIRED_MODELS`: a model no longer offered, the model a saved choice moves to, and its label.
       The next model swap adds a line there.
     - 3.8 Flash has no price in `MODEL_PRICES`: nothing sends it requests after the update.
     - Live checks G2, A1–A4 (Gemini), H2 and C1 are run with Hydrogen. HY1 checks that Hydrogen takes
       `thinkingLevel` through `generateContent`.
   ```

2. **`src/providers/llm/models.ts`**
   - `LLM_MODELS.gemini`: default `gemini-4-hydrogen`; options Gemini 4 Hydrogen, Gemini 3.6 Flash, Gemini 3.5
     Flash-Lite (cheapest).
   - `PROJECT_MODELS`: `{ id: 'gemini-4-hydrogen', provider: 'gemini', label: 'Gemini 4 Hydrogen' }` in 3.8 Flash's
     place.
   - `RETIRED_MODELS` and `replacementOf(id)` (Contracts). `projectModelLabel` reads a retired model's label after
     the offered ones.
   - `MODEL_PRICES`: Hydrogen in, 3.8 Flash out. The comment: Google's pricing page, 2026-11-30; Argon's doubled
     price is the real one from 2026-12-01, so "twice those before … over-estimate until then" goes.
   - `GEMINI_THINKING`'s comment: Hydrogen's default is `high`, Argon's isn't documented, both take `MEDIUM`.
   - The file's first comment ("translation models … T7") stays.
3. **`src/stores/settings.ts`**
   - `projectModel`: `replacementOf(prefs.projectModel)` before `isProjectModel`, so a saved 3.8 Flash becomes
     Hydrogen, not Sonnet.
   - `translationModelFor`: the same before `isKnownModel`.
   - `TranslateDialog.vue` reads `settings.translationModel`, which is already moved; its own fallback stays.
4. **Tests** (see *Required tests*). Where a spec uses `gemini-3.8-flash` as "a Gemini model", it uses
   `gemini-4-hydrogen`; where it uses `gemini-3.6-flash` or `gemini-3.5-flash-lite` (translation-only models), it
   stays.
5. **Docs**
   - `docs/reference/llm-providers.md`: *Gemini*'s models, prices and thinking (the table above, with the date and
     the new docs address); *Project agent with Gemini*'s **Cost**; the live-check table (decision 7) and HY1.
   - `docs/USER_GUIDE.md` (project model: "**Gemini 4 Hydrogen** or **Gemini 4 Argon**, which costs about 2.7 times
     as much"), `README.md`, `docs/AGENTIC_SEARCH.md` (§ project model), `docs/TESTING.md` manual row 20.
   - `docs/PROJECTS.md` §9 Q5: one line, "3.8 Flash replaced by 4 Hydrogen (D65, 2026-11-30)".
   - `CHANGELOG.md`: a *Changed* entry under *Unreleased*.
   - `docs/PRIVACY.md` and Settings' About link `ai.google.dev/gemini-api/terms`. If that also answers `301`, write it
     in the Handoff; changing it is outside this phase.

## Contracts introduced

```ts
// src/providers/llm/models.ts (additions)
/** Models DeScribe no longer offers (D65): what a saved choice moves to, and the name old work shows. */
export const RETIRED_MODELS: Readonly<Record<string, { label: string; replacedBy: string }>> = {
  'gemini-3.8-flash': { label: 'Gemini 3.8 Flash', replacedBy: 'gemini-4-hydrogen' },
};
/** The model a saved `id` stands for now: its replacement if it's retired, else `id`. */
export function replacementOf(id: string): string;
```

## Acceptance criteria

- [ ] The Translate dialog's Gemini models are Gemini 4 Hydrogen (selected by default), Gemini 3.6 Flash and Gemini
      3.5 Flash-Lite; a Gemini translation sends `…/models/gemini-4-hydrogen:streamGenerateContent?alt=sse`.
- [ ] The project model lists Sonnet 5.5, Opus 5.5, Gemini 4 Hydrogen, Gemini 4 Argon (and Gemma in the desktop app).
      A summary and a chat question with Hydrogen go to `gemini-4-hydrogen`, and the chat's cost uses Hydrogen's
      prices.
- [ ] With `gemini-3.8-flash` saved as the project model or the translation model, the app opens with Gemini 4
      Hydrogen selected, and the saved preference reads `gemini-4-hydrogen`.
- [ ] A summary saved with `model: 'gemini-3.8-flash'` reads "Made with Gemini 3.8 Flash on …".
- [ ] No source file under `src/` or `tests/` names `gemini-3.8-flash` except `RETIRED_MODELS`, the specs of
      decisions 3 and 4, and the settings e2e mock's model list if it doesn't matter there.
- [ ] D65, T7, D26, ROADMAP, llm-providers.md, USER_GUIDE, README, AGENTIC_SEARCH, PROJECTS, TESTING and CHANGELOG
      are updated.

## Required tests

- `models.spec.ts`: the lists and defaults above; Hydrogen's price (the existing 0.375 case moves to it); 3.8 Flash
  has no price; `replacementOf` for a retired, an offered and an unknown id; `projectModelLabel` for a retired id and
  an unknown one; every `RETIRED_MODELS` replacement is offered and no retired id is.
- `settings.spec.ts`: a saved `gemini-3.8-flash` project model and translation model load as `gemini-4-hydrogen` and
  are saved back; a saved `gemini-3.6-flash` project model still falls back to Sonnet (a translation-only model).
- Re-point `gemini-3.8-flash` → `gemini-4-hydrogen` in `gemini.spec.ts`, `geminiAgent.spec.ts` (the conversation
  error becomes "started on gemini-4-hydrogen can't continue on gemini-4-argon"), `testing/geminiAgent.ts`,
  `compact.spec.ts`, `docxModel.spec.ts`, `providers/index.spec.ts`, `chat.spec.ts`, `pipeline.spec.ts`,
  `translation.spec.ts`, `AddToProjectDialog.spec.ts`, `ChatPane.spec.ts`, `ProjectHeader.spec.ts`,
  `ProjectModelSelect.spec.ts`, `TranslateButton.spec.ts`, `TranslateDialog.spec.ts`.
- `SessionSummary.spec.ts`: a 3.8 Flash summary's "Made with Gemini 3.8 Flash".
- E2E: `a11y`, `chat` (the cost comment's prices stay), `gemma-web`, `project-add` select "Gemini 4 Hydrogen";
  `keyboard` types `Gemini 4 H` (`Gemini 4` alone would also match Argon, which comes after); `settings`'s model
  list mock names `gemini-4-hydrogen`.

## Live checks

| Id | Check | Until it's run |
|---|---|---|
| HY1 | Hydrogen through `generateContent` with `thinkingConfig.thinkingLevel` `LOW`, `MEDIUM` and `HIGH`: accepted, and the reply's `thoughtsTokenCount` changes with the level | *Pending*. Assumed accepted, as for 3.8 Flash and Argon. If it's rejected, `GEMINI_THINKING`/`GEMINI_THINKING_FOR` change for Hydrogen. |

G2, A1–A4 (Gemini), H2 and C1 already exist and now name Hydrogen (decision 7).

## Out of scope

- Hydrogen's `xhigh` thinking level, and any change to D48's three efforts.
- Gemini 4 Argon, Gemini 3.6 Flash, 3.5 Flash-Lite, the Claude models and Gemma.
- Batch, Flex or Priority tiers, and explicit caching.
- The Interactions API, and the `ai.google.dev` links outside `llm-providers.md` (the terms link in Settings and
  PRIVACY.md).
- Rewriting phase files 6 and 19–22.

## Handoff

*(Anything that changed from the decisions above, HY1's result if a key was available, and the Definition of Done
run.)*

**2026-11-30, planning:** in the plan shown in chat before this file, 3.8 Flash kept its price in `MODEL_PRICES` for
chats running on it. Reading `chat.ts` showed a reopened chat continues on the current project model, so decision 5
drops the price instead. The maintainer hasn't yet confirmed decisions 1, 3 and 4 (Hydrogen as the translation
default, moving saved choices, keeping 3.8 Flash's label).
