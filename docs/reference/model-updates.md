# Updating a model: checklist for DeScribe

*Written 2026-12-31 in Phase 50 ([DECISIONS.md](../DECISIONS.md) D95), and tried with a made-up new Opus and a made-up new Sonnet.
For the cloud language models: Claude, Claude in Microsoft Foundry, and Gemini. The [other models](#other-models) are at the end.*

Work through it in order. The examples replace Opus 5.5 with a made-up Opus 5.7.

## 1. Find the facts

Write each one in [llm-providers.md](llm-providers.md), or [foundry.md](foundry.md) for Foundry, with its source and date. For
Claude, load the `claude-api` skill first.

- **The id and the prices:** input, output, cache reads and cache writes. **Stop if the price rises with the prompt's size:**
  `ModelPrices` has one price for each kind of token, and an answer's cost is worked out from the usage of all its requests together.
  Such a model needs code first.
- **The limits:** a request asks for up to 64,000 output tokens (`AGENT_MAX_OUTPUT_TOKENS`), and `CLOUD_CHAT` assumes a context of
  about 1 million tokens. A smaller context needs `chat` limits of its own.
- **Effort:** DeScribe sends `low`, `medium` and `high`, the same to every model of a provider. One that needs other values needs a
  new field in `ModelFacts`.
- **What changes in a request or a reply:** the maker's migration guide, read against `claude.ts` and `claudeAgent.ts`, or `gemini.ts`
  and `geminiAgent.ts`.
- **Stop reasons:** translation and summaries read a reply only if it ended with `end_turn` (Claude) or `STOP` (Gemini). If a good
  reply can end with another reason, they fail until the code knows it. The chat and `/compact` also take tool calls, Claude's
  `pause_turn`, and a text answer cut off at a limit, which the chat marks as such and `/compact` refuses. They too fail at any other
  reason: see `readReply` in `claudeAgent.ts`, and `send` in `geminiAgent.ts`.
- **Where it is offered:** at Anthropic, and in Foundry with its regions and hosting. They can differ. The user guide tells users to
  keep **Hosted on Azure**, so a model that is only hosted on Anthropic changes that advice and what *Privacy* says.
- **What it asks of the user's account:** data retention (Opus 5.6 needs 30 days, in Foundry too), access, rate limits.

## 2. Choose the case

| Case | When |
|---|---|
| **A. Replaced everywhere** | Every provider that had the old model gets the new one |
| **B. Replaced at Anthropic only** | Foundry keeps the old model for now |
| **C. Added** | The old model stays, and the new one is offered beside it |

What users notice in A and B:

- **A saved choice** moves to the replacement when DeScribe next opens, at the same provider. It never moves to another one.
- **Earlier work** keeps the old model's name.
- **A Foundry deployment stays with the old model,** because that is what it still runs. In A the user must deploy the new model and
  tick it under **Microsoft Foundry** in Settings. Until then, Claude in Foundry says that the model has no deployment.
  Transcription goes on. In B nothing changes in Foundry.

## 3. Change the code

The records are in `src/providers/llm/modelFacts.ts`. The defaults, the Translate dialog's models and `RETIRED_MODELS` are in
`src/providers/llm/models.ts`.

### A. Replaced everywhere

1. In `modelFacts.ts`, change the `id`, `label` and `prices` in the old model's record (`OPUS`), and `chat` if its limits differ. The
   lists and defaults follow.
2. In `RETIRED_MODELS`, add the old id, with its label:

   ```ts
   'claude-opus-5-5': {
     provider: 'claude',
     label: 'Opus 5.5',
     replacedBy: { claude: OPUS.id, foundry: OPUS.id },
   },
   ```

   For a Gemini model: `provider: 'gemini'` and `replacedBy: { gemini: … }`.

### B. Replaced at Anthropic only

1. In `modelFacts.ts`, copy the old record under a name with its version (`OPUS_5_5`), then change `OPUS` as in A. The new model
   takes the name `OPUS` so that the defaults and the Translate dialog follow.
2. Add `OPUS_5_5` to `MODELS`, and put it in place of `OPUS` in `OFFERED.foundry`.
3. In `RETIRED_MODELS`, add the old id without a label, since its record is still there:

   ```ts
   'claude-opus-5-5': { provider: 'claude', replacedBy: { claude: OPUS.id } },
   ```

4. If the old model is Foundry's default (Sonnet), point `FOUNDRY_DEFAULT` in `models.ts` at the versioned record too. It doesn't
   compile until you do.

**When Foundry gets the new model:** put `OPUS` back in `OFFERED.foundry`, and in `FOUNDRY_DEFAULT` if you changed it. Delete
`OPUS_5_5`, its place in `MODELS` too. Give the entry in `RETIRED_MODELS` its `label` and `foundry: OPUS.id`, as in A.

### C. Added

1. In `modelFacts.ts`, add a record, and put it in `MODELS` and in `OFFERED` at each provider that has it. Nothing goes in
   `RETIRED_MODELS`.
2. The project's list and Foundry's lists then have it. For Claude or Gemini in the Translate dialog, add it to `TRANSLATION_MODELS`.

### In every case

- **Keep each provider's default first in `OFFERED`.** To change a default, change it in `models.ts` too.
- **Write a replacement as `OPUS.id`, not as text.** Replacements aren't followed from one to the next, so every older entry must name
  a model that is offered now. With `OPUS.id` it follows the record. An entry whose replacement is no longer offered doesn't compile.
- **Check the Translate dialog's words** in `TRANSLATION_MODELS`: "(best quality)", "(faster, cheaper)".

## 4. Change the specs

Run `npm run typecheck` and `npm test`.

- **`models.spec.ts` should fail.** It says what is offered, with names and prices. Change what it expects, by hand in B, where both
  versions are right in different places. Once the old record is gone (in A, or when Foundry gets the new model), add the old model's
  label to "still names a retired model".
- **In A and B, no other spec should fail.** If one does, find out why before you change it.
- **In C, a spec that lists or counts the models can fail too,** such as those of `ProjectModelSelect`, `FoundrySection`,
  `TranslateDialog` and `SettingsView`. Check that only the new model explains it.
- **`modelRoles.spec.ts`** fails if the strong model no longer has its provider's dearest output price, or if the strong Claude isn't
  the Translate dialog's default. Then change how `src/testing/modelRoles.ts` chooses it.
- **Never update the ids of old saved data:** `SAVED_MODEL` in `src/testing/projectSeed.ts`, and the files listed in
  `scripts/modelNames.spec.ts` as saved data or as an export. They check that old work still opens.

## 5. Change the documents

Find what still names the old model:

```bash
git grep -nE "Opus 5\.5|claude-opus-5-5" -- . ':!docs/phases' ':!docs/audits'
```

- **For users:** `README.md`, `docs/USER_GUIDE.md` (the models, what they cost beside each other, Microsoft Foundry, *Privacy*), and
  a new entry in `CHANGELOG.md`, with what Foundry users must do. `docs/PRIVACY.md` names no model: change it only if retention or
  hosting does.
- **For developers:** [llm-providers.md](llm-providers.md), [foundry.md](foundry.md), `docs/TESTING.md`, `docs/PROJECTS.md`,
  `docs/AGENTIC_SEARCH.md`, and comments in the code.
- **A new decision** in `docs/DECISIONS.md`, as D65 is for Gemini 4.
- **Leave history as it is:** earlier decisions and changelog entries, and dated results in a verification log.

## 6. Check

1. Every command in the *Definition of Done* in [AGENTS.md](../../AGENTS.md).
2. **Live checks, only when the maintainer asks,** since they use a real key: a translation, a summary, a question that uses tools, a
   follow-up and `/compact`, at each provider that has the new model. Record them in the
   [verification log](llm-providers.md#verification-log), and Foundry's in [foundry.md](foundry.md#live-checks). Until then, list
   them there as *pending*.

## Other models

- **ElevenLabs:** `ELEVENLABS_MODEL` and the limits in `src/providers/transcription/elevenlabs/limits.ts`, and `languages.ts` beside
  it. Facts: [elevenlabs-stt.md](elevenlabs-stt.md).
- **Microsoft's speech model:** `FOUNDRY_SPEECH_MODEL` and the limits in `src/providers/transcription/foundry/limits.ts`, and
  `languages.ts` beside it. Facts: [foundry.md](foundry.md).
- **The speech models on this computer:** `src-tauri/speech-pack/pack.json` (D54). Steps:
  [RELEASING.md](../RELEASING.md#the-desktop-apps-model-packs).
- **Gemma:** `src-tauri/llm-pack/pack.json` (D63), and `LOCAL_MODEL` in `modelFacts.ts`, whose limits must agree with it. The same
  steps.
