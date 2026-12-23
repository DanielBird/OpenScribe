# Phase 40 — Gemma on this computer: translation, summaries and the project chat

**Goal:** in the desktop app, a colleague can download Google's open model **Gemma 4 26B A4B** in Settings and use it
instead of Claude or Gemini for the three things DeScribe asks a language model to do: **Translate to English**
(`src/features/translation/`), **session summaries** (`src/features/summary/`) and the **project chat**, `/compact`
included (`src/features/agent/`). It runs on the graphics card through Vulkan, as Phase 37's speech engine does, and
nothing it reads or writes leaves the computer. Wherever a model is chosen, Gemma is offered: the last entry in the
project model list, and a third radio, **This computer**, in the Translate dialog. It can be chosen once it is
downloaded, and is greyed out until then. The HTML file offers nothing new: it only learns to read what Gemma writes
(Task 1) and to call it Gemma.

**Status of the plan:** planned on 2026-11-28 from the maintainer's request (below). **No spike:** the maintainer asked
for none, so the tasks build the feature directly, and what can only be measured on real hardware is in the checklist,
where it is recorded but gates nothing (as D55 and D58). All UI text here is a draft (D13).

**Depends on:** Phase 19 and 20 (the provider contract both Claude and Gemini implement), Phase 35 (the model download),
Phase 37 (Vulkan, the card list and the LunarG SDK on the maintainer's PC). Not on the work laptop: its rows (LM13) run
whenever the maintainer next has the Store build on it.

**Read first:**
- DECISIONS.md D13, D18, D23, D26, D38, D41, D44, D45, D48, D50, D51, D52, **D53**, **D54**, D55, **D58**, D62;
- [reference/llm-providers.md](../reference/llm-providers.md), [reference/local-stt.md](../reference/local-stt.md)
  (*As built (Phase 37)*), [reference/desktop.md](../reference/desktop.md), [AGENTIC_SEARCH.md](../AGENTIC_SEARCH.md);
- `src/providers/llm/types.ts`, `models.ts`, `agentLoop.ts`, `gemini.ts` and `geminiAgent.ts` (the closest pattern:
  streamed structured output, function calls, thought parts kept out of the answer), `src/providers/index.ts`;
- `src/features/translation/translate.ts`, `src/features/summary/summarise.ts`, `src/features/agent/limits.ts`,
  `ask.ts`, `compact.ts`, `context.ts` (the frozen context's size) and `tools.ts` (the tools' input schemas);
- `src/providers/errors.ts` (the `ProviderErrorKind`s and `fixIn`), `src/domain/transcript.ts` (`LlmProviderId`);
- `src/stores/settings.ts` (`PrefsSchema`, `projectModel`, `translationProvider`/`translationModel`, `localDevice`,
  `refreshDevices`, `deviceOptions`), `translation.ts`, `pipeline.ts` (`usesModel`, `stopsQueue`), `chat.ts` (the
  frozen model, `isLong`), `speechPack.ts`;
- `src/ui/components/ProjectModelSelect.vue`, `TranslateDialog.vue`, `SpeechPackSection.vue`, `JobStatus.vue` (the
  **Settings** button for `fixIn`), `src/ui/providerNames.ts`, `src/features/export/docxModel.ts`;
- `src/storage/schemas.ts` (`TranslationSchema`), `src/storage/projectFiles.ts` (`SessionSummaryFileSchema`);
- `src-tauri/src/stt/` (`pack.rs`, `download.rs`, `worker.rs`, `commands.rs`, `nemo.rs`, `cpu.rs`), `src-tauri/build.rs`,
  `src-tauri/capabilities/default.json`, `src-tauri/stt-runtime.json`, `scripts/build-stt-runtime.ps1`,
  `scripts/pack-desktop.mjs`, `scripts/make-notices.mjs`, `scripts/verify-single-file.mjs`.
- **Prompts:** this phase adds no wording to the prompts in `src/features/summary/` or `src/features/agent/`. If a task
  finds it must, load the `claude-api` skill first (CLAUDE.md) and keep what Claude and Gemini receive unchanged.

## What the maintainer decided (2026-11-28)

From the request that started this phase. Task 1 records them as **D63**.

1. **The model is Gemma 4 26B A4B,** Google's, downloaded by the app when the user asks, as the speech models are.
2. **It does all three jobs:** translation, session summaries and the project chat.
3. **It runs on the graphics card through Vulkan,** the API the speech engine's second engine already uses (D58).
4. **One entry in the model lists.** It can be chosen when the model is installed, and is greyed out when it isn't.
5. **No spike tests.** The phase is built directly; the hardware's numbers are measured, not a gate.
6. **The Translate dialog keeps its provider radios,** with a third, **This computer**, rather than one grouped model
   list (chosen from two mockups, 2026-11-28). The web build's dialog stays as it is.

## What is known about the model (read 2026-11-28)

From the model cards and file listings on Hugging Face, and llama.cpp's repository. Nothing here has been run.

| | |
|---|---|
| **Which repository** | The link the maintainer gave, `google/gemma-4-26B-A4B`, is the **pre-trained base** model. Chat, translation and summaries need the **instruction-tuned** one, `google/gemma-4-26B-A4B-it`. The app uses Google's own quantised file of it (decision 1). |
| **Licence** | **Apache 2.0** on both repositories. No gate or terms to accept was shown on either card (Task 3 confirms it signed out). |
| **Size** | A mixture of experts: 25.2B parameters in all, **3.8B active** per token (8 of 128 experts, plus 1 shared), 30 layers. |
| **Context** | 256K tokens. Sliding-window attention (1,024 tokens) interleaved with global layers. |
| **Input and output** | Text and images in, text out; no audio on this size. DeScribe uses text only. |
| **Languages** | "35+ languages" out of the box, pre-trained on 140+. DeScribe offers 36 recording languages (Phase 26), so a few may translate poorly. |
| **Prompt format** | Standard `system`, `user` and `assistant` roles, with a native system prompt. Thinking is on when `<\|think\|>` starts the system prompt. Thought text comes as `<\|channel>thought\n … <channel\|>` before the answer, and an empty block when thinking is off. Earlier model turns keep only their answer, except turns with tool calls, which keep their thinking. "Native support for structured tool use"; the card doesn't show the call syntax, which is in the file's chat template. |
| **Sampling** | One setting "across all use cases": temperature 1.0, top_p 0.95, top_k 64. |
| **The file** | `google/gemma-4-26B-A4B-it-qat-q4_0-gguf`, `gemma-4-26B_q4_0-it.gguf`: **14.4 GB**, quantisation-aware trained for Q4_0 by Google. Its image projector (1.19 GB) isn't needed. |
| **Other files, not chosen** | ggml-org's Q4_0 (14.6 GB, from the unquantised weights), bartowski's Q4_K_M (17 GB), Unsloth's UD-Q4_K_XL (14.2 GB): third parties' conversions, and the Q4_K_M is larger. |
| **llama.cpp** | Has the `gemma4` architecture (Gemma 4 fixes from April 2026 on, PRs #21326, #21343, #21390, #21418). The newest release on 2026-11-28 was **b12833**, with a Windows Vulkan zip. On master, `llama.h` has `llama_model_load_from_file`, `llama_init_from_model`, `llama_memory_seq_rm`, `llama_sampler_init_grammar` and `_grammar_lazy_patterns`, `llama_model_chat_template`; `llama_model_params` has `devices`, `n_gpu_layers`, `tensor_buft_overrides` and a `load_mode` enum (no `use_mmap`); `llama_context_params` has `n_ctx`, `n_batch` and `flash_attn_type`. `llama_decode` was marked deprecated in favour of a newer call. *The API moves fast: Task 2 pins a tag and Task 4 reads that tag's header, not master's.* |

**A rough estimate of speed, not a measurement.** Each token reads about 2 GB of weights (3.8B parameters at Q4_0).
On the work laptop's DDR5, shared by the Radeon 740M and the processor, that bounds writing at perhaps 25–35 tokens a
second, and 10–20 is more likely. Reading the prompt is compute-bound: at the 740M's 1.4 TFLOPS, perhaps 50–150 tokens
a second. So on the laptop, a summary of an hour's session (about 12,500 tokens in, 3–5,000 out) could take 5–12
minutes, and translating that hour, about as many tokens out as in, 10–20 minutes. A dedicated card would be several
times faster. The checklist measures it (LM3–LM6, LM13).

## Decided in this file (the maintainer can change them)

1. **The file: Google's QAT Q4_0, text only.** `gemma-4-26B_q4_0-it.gguf` from `google/gemma-4-26B-A4B-it-qat-q4_0-gguf`,
   pinned to a commit, with its size and SHA-256, in a new `src-tauri/llm-pack/pack.json` (the shape of
   `speech-pack/pack.json`). Its id names the model and the file: `google-gemma-4-26b-a4b-it-q4_0-1`.
   - **Why:** the publisher's own file, unchanged, as D51 chose NVIDIA's. Quantisation-aware training loses the least at
     4 bits, and it is the smallest file of the four. It must fit beside the speech models on a laptop's disk and, on an
     integrated card, under Windows' limit of half the RAM for a card's shared memory (risk 1).
   - The image projector isn't listed: nothing in DeScribe sends images.
2. **The engine: llama.cpp, pinned, built for Vulkan, in its own folder.** Built from source at a release tag, as
   NeMo-Speech.cpp is (D53): `src-tauri/llm-runtime.json` pins the tag, the commit, the CMake flags and the files, and
   `scripts/build-llm-runtime.ps1` builds them into `src-tauri/llm-runtime/` (gitignored). The package carries them in
   an **`llm\`** folder beside `describe.exe`: `llama.dll`, `ggml.dll`, `ggml-base.dll`, `ggml-cpu.dll`,
   `ggml-vulkan.dll` and the MSVC and OpenMP runtimes (`vcomp140.dll`, which ggml-cpu needs while `GGML_OPENMP` is on,
   as the speech engines ship it).
   - The CPU flags are the speech engines' (AVX2, FMA, F16C, BMI2; no AVX-512, no native tuning), `GGML_VULKAN=ON`,
     `GGML_BACKEND_DL=OFF` (one set of DLLs, as D58's engines), `GGML_CUDA=OFF`, and no server, tools, examples, tests or
     curl.
   - The Vulkan SDK is the one `stt-runtime.json` pins (1.4.363.0) if the pinned llama.cpp builds with it. If it needs a
     newer one, `llm-runtime.json` pins its own and the Handoff says so; the speech engines stay on theirs.
   - **Why its own folder:** llama.cpp's `ggml.dll` is not the speech engine's (NeMo-Speech.cpp pins an older llama.cpp
     commit), and DLLs of the same name must never meet in one process (Phase 37, Task 3).
   - **Not chosen:**
     - *Sharing the speech engine's `vulkan\` ggml:* it would tie llama.cpp's version to NeMo-Speech.cpp's, which stays
       at v0.3.0 (D58), and Gemma 4's fixes are later. Size matters little (D58).
     - *llama.cpp's own release zips:* DeScribe builds what it ships from pinned source, with the laptop's CPU flags;
       the releases use `GGML_BACKEND_DL` and per-CPU variants.
     - *Ollama, LM Studio or another installed runtime:* an install beside the app, which D35 exists to avoid.
     - *ONNX Runtime with DirectML or Windows ML:* another engine and third-party conversions (as D58 found for speech).
3. **A worker process that stays.** `describe.exe --llm-worker <engine folder>`, the same exe started again (D53), in a
   job object that ends it with the app, as the speech worker's. Unlike the speech worker, a cancel doesn't end the job.
   - **Started on the first request,** not at launch. It loads the model once (14.4 GB, so seconds to a minute) and
     keeps it, so the next request starts at once.
   - **It ends after 10 minutes without a request** (a constant), on **Remove**, with the app, and **when a
     transcription starts on the same card while it is idle** (decision 14). That frees the memory a colleague needs
     for Teams and Word, and for the speech models.
   - **One request at a time.** Rust queues the rest in order: a translation's batches, a summary and a chat question
     wait their turn. A request that waits gets a `waiting` event first, so the chat's activity line and the
     pipeline's status say "Waiting for Gemma…" instead of looking stuck behind a summary that may take ten minutes on
     the laptop.
   - **Cancel doesn't end it.** The worker checks a flag between prompt batches (llama.cpp's abort callback) and between
     tokens, and confirms. If it hasn't within 5 seconds, Rust ends the process, and the next request loads again.
   - A crash or a driver reset (TDR) ends only the worker, as for speech.
4. **The page reaches it through Tauri commands, not HTTP.** `llm_generate` streams events back on a Tauri `Channel`,
   as `stt_download` streams progress. **The CSP and the page's three hosts don't change.**
   - **Not chosen:** `llama-server` on `127.0.0.1`. It would make `http://127.0.0.1:<port>` a fourth page host (hard
     rule 2, the CSP, `verify-single-file.mjs`), leave a port that any program on the computer can call, and put an HTTP
     server in the package. Commands keep D53's one gateway (`src/desktop/ipc.ts`).
5. **On a graphics card, and only on one.**
   - **Which card:** the card listed by `stt_devices` (Phase 37's probe) that Settings saves as `llmDevice` (`{ name, nth
     }`, decision 12). Without a saved one, the first dedicated card (kind `gpu`) in ggml's order, else the first
     integrated one. A saved card that's gone uses that default, without a message (as D58).
   - The worker finds the card among **its own** ggml's devices by name and place, as the speech worker does, since two
     ggml builds may number them differently.
   - **The card's budget** isn't simply what ggml reports. Phase 37 saw the UHD 770 report "50.5 GB free of 34.2", and an
     integrated card's dedicated carve-out can be a few hundred MB. So for a dedicated card it is the reported free
     memory. For an integrated one it is the smallest of: the reported free and total, half the RAM (Windows' limit on
     a card's shared memory), and the RAM available now less 2 GB.
   - **Where the weights go,** worked out by the worker before loading from that budget (a pure function,
     `placement.rs`, with unit tests):
     1. **all on the card,** if the model, the KV cache at the context size (decision 6, sized as decision 9's prefix
        reuse needs it) and the compute buffers fit, with a margin of 10 %;
     2. else **the experts on the processor, the rest on the card:** the experts' tensors (`ffn_*_exps`) through
        `tensor_buft_overrides`, everything else with `n_gpu_layers` all. Experts are most of the weights but a few are
        used per token, so this is llama.cpp's usual way to run a large mixture of experts on a small card. On the
        maintainer's 8 GB RTX 2070 SUPER it is the expected case. On an integrated card the memory is the same RAM
        either way, but it keeps the card's share under Windows' shared-memory limit. This option also needs the
        experts' share (most of the 14.4 GB) to fit in the RAM available now, or every token would read from the disk;
     3. else it stops with `memory` (decision 13) and loads nothing.
   - The file is loaded **memory-mapped** (`load_mode` MMAP), so weights left on the processor are backed by the file
     and don't add to committed memory (Phase 37 found commit doubling on a card). **Only without repacking:**
     ggml-cpu copies Q4_0 weights into its own interleaved layout on AVX2 ("extra buffer types",
     `use_extra_bufts` in `llama_model_params` when last read), which would put about 12 GB of experts in committed
     memory. The override names the plain CPU buffer type, or repacking is turned off; Task 4 checks the pinned
     header, and LM6 the committed memory.
   - The placement and the card go into the request's timings, which Settings shows (decision 12).
   - **No processor option** in this phase (*Out of scope*): the maintainer asked for the card.
6. **The context and the limits.** The context and the reply caps belong to the file, so they are in
   `llm-pack/pack.json` (`contextTokens`, `replyTokens`), where Rust reads them to load the model and cap a request.
   `LOCAL_MODEL` in `src/providers/llm/models.ts` repeats them for the page's budgets, and a spec checks the two agree
   (as `speechModels.mjs` reads the speech pack).
   - **Context: 65,536 tokens,** not the model's 256K: the KV cache's memory grows with it. A 3-hour session (about
     37,500 tokens) with its brief and a summary's reply fits. If LM6 finds it doesn't fit on a card beside the model,
     Task 4 lowers it to 32,768 (or a q8_0 KV cache) and the Handoff says so. Not a gate.
   - **Replies:** at most **16,384 tokens** for structured output and **8,192** per chat request (thinking included).
     The provider caps `maxOutputTokens` at them (summaries ask for 32,000; the chat for 64,000). A summary of a long
     session with its quotes can pass 8,192, and a truncated reply is `bad_output`, which the summary sends again: on
     the laptop that is ten more minutes for the same failure. The cap still matters: a small model that falls into a
     repeating loop would otherwise write until the context is full, half an hour at the laptop's speed. LM4 records
     the longest summary's reply.
   - **Too long:** a request whose prompt and reply cap exceed the context fails with `too-long` before any work. The
     worker counts the real tokens; the page doesn't guess.
   - **The chat's budgets for Gemma** (D45, D48): reading levels of 12,000, 24,000 and 36,000 tokens (low, medium,
     high), the same 3-in-13 share for summaries, and `longChatTokens` (the `/compact` suggestion) at **24,000**. At
     48,000 a chat's conversation would leave no room for a medium question's reading. The chat settings' hours
     (`readingHours`) follow the chosen model, and `isLong` the model's `longChatTokens`.
   - **A question can't outgrow the context.** The reading budgets don't count search hits or the tool calls' own text,
     and the tool-call levels (up to 60) stay, so the budgets alone can't keep a run inside 65,536 tokens. The local
     agent knows each request's real prompt size (`usage`), and wraps the request's tools before `runAgentLoop` runs
     them. Once what's left is less than the chat's reply cap plus the largest tool result (a full page of search
     hits), each further call throws "No room is left for this question. Answer with what you have." (a draft), which
     the loop already returns to the model as an error result, so it answers. Nothing in `src/features/agent/` changes;
     this one sentence is the only wording the provider adds.
   - A question whose prompt alone doesn't leave room fails with `too-long`: the project's frozen context (about 200
     tokens a session, so a few hundred sessions), or a long chat resumed from its file.
7. **The prompt format is read from the file, not guessed.** The page renders Gemma's turns as text
   (`src/providers/llm/local/format.ts`, pure), from the chat template inside the pinned GGUF.
   - Task 4's worker mode `--llm-worker --template` prints it (`llama_model_chat_template`). It is saved as
     `fixtures/local-llm/chat-template.jinja`, and `scripts/make-gemma-fixtures.mjs` renders it with a Jinja renderer (a
     dev dependency) into golden prompts: a system prompt with and without thinking, a structured request, tools
     declared, a call and its result, a resumed chat. `format.spec.ts` compares `format.ts`'s output with them. The
     file is pinned by its hash, so the template can't change under the app.
   - **The page sends segments, not one string:** `{ text, special }`. The template's own markers are `special: true`;
     everything else, transcripts above all, is tokenised with special tokens **off**. A transcript that contains
     `<|channel>` or `<|think|>` stays text and can't open a turn or a thought (prompt injection by recording).
   - **The same holds for what Gemma writes.** The worker streams `token { text, special }`, and the adapter reads a
     thought channel or a tool call only from special tokens. A reply that quotes a transcript containing the text of a
     call marker is still just text, and can't make a tool call.
8. **Structured output: a grammar, thinking off.** Translation batches and summaries use `generateStructured` as now.
   - The zod schema becomes JSON Schema (`z.toJSONSchema`, as `toGeminiSchema` does), and `src/providers/llm/local/grammar.ts`
     turns that into a GBNF grammar, which the worker gives llama.cpp's grammar sampler. The converter covers what
     DeScribe's schemas use: objects with their properties in order, **optional properties** (not in `required`: the
     tools' inputs have many), empty objects (`list_themes`), `additionalProperties: false`, arrays, strings and string
     enums, **booleans** (a theme's `isNew`, `read_transcript`'s `original`), integers with `minimum` and
     `exclusiveMinimum` (zod's `.positive()`), numbers and nullable. `description` is ignored. It **throws for
     anything else**. Its spec runs every schema the app sends through it (translation, summary and each tool's
     input), so a new schema can't fail in a colleague's app.
   - The prompt ends with the model's turn and the empty thought block, so the grammar starts at the JSON.
   - The reply is still parsed and checked with zod, as for Claude and Gemini: anything wrong is `bad_output`, which
     the summary's one retry and the translation's existing handling already cover.
9. **The chat: Gemma's own tool calls, through the shared loop.** `src/providers/llm/local/agent.ts` is an
   `AgentAdapter` for `runAgentLoop`, as `geminiAgent.ts` is.
   - Tools are declared, called and answered in the template's syntax (decision 7's goldens). A **lazy grammar**,
     triggered at the call's opening marker, holds a call to a listed tool's name and its input schema. A call that
     still can't be read is sent again once (`resend`, as Gemini's malformed calls).
   - **Effort** (D48): **Low** turns thinking off; **Medium** and **High** turn it on. Gemma has no levels, so they are
     the same. Thought text never reaches the answer (the adapter drops the channel, as `geminiAgent.ts` drops thought
     parts) and is kept only in turns with tool calls, as the card says.
   - **The prefix is reused.** The worker keeps the last request's tokens in its KV cache, and a new request decodes
     only what differs (`llama_memory_seq_rm` from the first differing token). Each step of a chat resends the same
     instructions, context and conversation, so only the newest turn is read. Gemma's sliding-window layers drop what
     falls out of the window, so a plain cache can't be rewound to an earlier point. Two ways, in order of preference;
     Task 4 checks which the pinned header has:
     - **a checkpoint of the window layers' cache** where the newest turn begins, saved and restored per sequence
       (what `llama-server`'s context checkpoints use), small beside the cache itself, since each window layer holds
       only 1,024 tokens;
     - **llama.cpp's full-size window cache** (`swa_full` in `llama_context_params` when last read), which gives
       every layer a cache of the whole context: several times the KV memory, which placement (decision 5) must then
       count, and which may push the laptop to option 2 or to `memory`.
     Without either, the worker reads the whole prompt each time: right, but slower. The usage reports cached tokens
     as `cacheReadTokens`, and LM7 checks it.
   - **One cache for every request.** A translation batch or a summary between two chat questions replaces the chat's
     prefix, so the next question reads its whole prompt again. Right, and LM7 notes it; keeping a sequence per kind of
     request would cost memory the laptop doesn't have.
   - Saved chats resume as text (`resume`), as for the others. Within an open chat the model is frozen, as for the
     others, so a chat started on Gemma continues on Gemma; a saved chat that is opened again continues on the project
     model chosen then (`chat.ts`), as it does today.
10. **A third provider, `local`, and the stored shapes.**
    - `LlmProviderId` (in `src/domain/transcript.ts`) becomes `CloudLlmProviderId | 'local'`, where
      `CloudLlmProviderId` is `'claude' | 'gemini'`. `PROVIDER_NAMES`, the key fields, `KEY_PROVIDERS` and `LLM_MODELS`
      (the Translate dialog's cloud models, which `isKnownModel` reads) stay cloud-only: there is no key, and Gemma's
      one model is `LOCAL_MODEL`.
    - **The model's id is stable: `gemma-4-26b-a4b`,** not the pack id. It is what `projectModel`, the Translate
      dialog's choice, a translation's `model`, a summary's `model` and a chat message's `model` save. The pack id
      (`google-gemma-4-26b-a4b-it-q4_0-1`) changes with a new file (RELEASING.md, Task 9). If it were the saved id, the
      next file would turn every saved Gemma choice into an unknown model, which `settings.ts` replaces with Sonnet 5.5,
      the silent swap to the cloud that decision 11 forbids. A new file of the same model keeps the id; another model
      would be a new id and a new entry.
    - **The preferences:** `PrefsSchema.translationProvider` is `z.enum(['claude', 'gemini'])`, so a saved **This
      computer** would read as Claude. It accepts `'local'` in the desktop build. The web build's storage is a
      different browser's, so it never meets one.
    - **A translation made with Gemma** is saved with `provider: 'local'` and the model's id. `TranslationSchema` has
      `z.enum(['claude', 'gemini'])`, so by D38 older builds would refuse the whole transcript. **Task 1 widens it to any
      non-empty string, as D52 did for transcription engines,** and lands first.
    - **A summary made with Gemma** has `provider: 'local'`. `SessionSummaryFileSchema` reads an unknown provider as
      missing, which means Claude: Task 1 widens it to any non-empty string too, so a Gemma summary is never called
      Claude's.
    - **Builds before this one** can't be widened. 1.1.0 to 1.4.0 (the HTML file and the Store app) report a project
      transcript translated with Gemma as unreadable, ignore it as the last transcript, and read a Gemma summary as
      Claude's (D38: a new enum value is a shape change).
      **The maintainer (2026-11-28):** colleagues are not yet using the app, so no build in their hands can meet one, as
      D52 found on 2026-11-15. Task 1 lands as this phase's first commit and needs no release of its own.
    - Chat files save the model as a string already.
    - `projectModelLabel` names Gemma in both builds ("Gemma 4"), so the HTML file shows a colleague's Gemma summary or
      chat as Gemma's, not as an id. The label isn't one of `verify:single-file`'s markers.
    - The export names it: "English (translated with Gemma 4 on this computer, `<model>`)".
11. **The model lists: one entry, greyed out until it's ready, and never a silent swap to the cloud.**
    - **The project model** (`ProjectModelSelect.vue`: the Analyse header and Add to project): `PROJECT_MODELS` gains
      **Gemma 4 (this computer)**, last, in the desktop build only. Until the model is ready it is a disabled
      `<option>` reading **Gemma 4 (download in Settings)**.
    - **The Translate dialog keeps its radios** (the maintainer's choice from two mockups, 2026-11-28): **Claude**,
      **Gemini** and, in the desktop build only, a third, **This computer**. Until the model is ready that radio is
      disabled, with a short visible note beside it, "Download Gemma in Settings", tied to it by `aria-describedby`.
      A visually hidden description alone would leave sighted users with a greyed radio and no reason, and a disabled
      radio shows no tip. The note is shown only while the radio is disabled (D13). With **This computer** chosen, the
      **Model** list holds **Gemma 4** alone. It stays a list so the dialog keeps
      its shape when the provider changes. There's no key field, and no data notice (decision 12).
      - **The web build's dialog is unchanged:** the third radio isn't in it.
      - **A saved choice of This computer that isn't ready** opens the dialog on Claude, with its model and its data
        notice. This doesn't break the next bullet's rule: the dialog shows the choice before anything is sent, and
        **Translate** sends it.
      - *Not chosen:* one **Model** list grouped by provider (`<optgroup>`), without the radios. It put Gemma in the
        model list itself, but changed the web build's dialog too.
    - **Ready** means the file is there and checked (`llm_status`: *ready*, from the receipt, so no hashing at launch).
      The card is checked when Gemma runs (decision 13's `no-card`).
    - **A saved project model of Gemma that isn't ready stays chosen** (shown, disabled, as the selected entry). The
      pipeline and the chat send without a dialog, so this is where a swap would go unseen. Whatever needs
      the model then says Gemma isn't ready and names Settings. **It is never replaced by Claude or Gemini without the
      user choosing:** a colleague chose Gemma to keep the text on the computer. This is unlike D56 (speech), where the
      fallback only costs money. `settings.ts` today replaces any saved project model it doesn't know with the default;
      a saved Gemma id is always known in the desktop build (the id is stable, decision 10), and the spec checks it is
      kept while the model isn't ready.
    - Nothing of this is in the web build: `verify:single-file` gains its markers.
12. **No key, no data notice, no cost; a Settings band.**
    - No key is asked for or checked. `pipeline.ts`'s key check and `chat.ts`'s "needs a key" skip `local`.
    - The data notices ("Only the transcript text goes to Anthropic", Add to project's "The transcript text is sent to
      …") aren't shown for Gemma: nothing is sent.
    - No cost: `MODEL_PRICES` has no entry, so `estimateCostUsd` gives `null`, which the chat already shows as no cost.
    - **Settings, desktop only: a band after *Transcribe on this computer*,** `LocalModelSection.vue` with
      `stores/localModel.ts` (the shape of `speechPack.ts`): the status, **Download Gemma (14.4 GB)** with its progress
      and Cancel, **Remove**, and the model's credit and licence (as `SpeechModelsCredit.vue`).
      - **Always there in the desktop build; Download only when a card is listed.** The band calls `refreshDevices()`
        when Settings opens, as the speech band does when ready. Without a card it shows one line in place of Download:
        "Gemma needs a graphics card, and DeScribe didn't find one." Hiding the band instead would leave the model
        lists' "download in Settings" pointing at nothing, since the lists can't know about cards (nothing lists them
        at launch, Phase 37's decision 2). The card list comes from the speech engine's Vulkan ggml (`stt_devices`),
        so a computer whose AVX2 check fails (`cpu.rs`) lists none: Gemma's experts on the processor need AVX2 too.
      - **Run on**, only with two or more cards: a radio group of the cards (no **Processor**), saved as `llmDevice`
        (optional, so D18 doesn't apply). With one card there's no choice to show (D13).
      - The last request's **Timings** behind a closed disclosure, as D56's: the card and placement, the load time, the
        tokens read and written, and each per second. They help when a colleague reports slowness.
    - **Clear saved data** leaves the model, as it leaves the speech models (D54).
13. **The failures.** `no-card`, `memory`, `too-long` and `gpu` are the worker's and Rust's kinds, not
    `ProviderErrorKind`s, which are `auth`, `quota`, `validation`, `rate_limit`, `server`, `network`, `aborted`,
    `refused`, `bad_output` and `unknown`. `local/errors.ts` maps each to one of those, with the reason in a new
    `opts.local` field so the stores can tell them apart, and the worker's detail behind **Technical details** (D41):

    | Reason | `ProviderError` | Draft message |
    |---|---|---|
    | not ready | `validation`, `fixIn: 'settings'` (the existing **Settings** button) | "Gemma isn't downloaded on this computer. Download it in Settings, or choose another model." |
    | `no-card` | `validation` | "Gemma needs a graphics card, and DeScribe didn't find one. Choose Claude or Gemini for this." |
    | `memory` | `server`, `retryable: false` | "Gemma doesn't fit in this computer's memory now. Close other programs, or wait for a transcription to finish, then try again." |
    | `too-long` | `validation` | "This is too long for Gemma on this computer. Choose Claude or Gemini for it." In the chat: "This chat is too long for Gemma on this computer. Use /compact, start a new chat, or choose Claude or Gemini." *(Reworded on 2026-12-23: a chat keeps its model, and a first question has nothing to compact; audit BUG-4.)* |
    | `gpu` | `server`, `retryable: false` | "The graphics card (NAME) stopped while Gemma was working." with **Try again**. No processor offer. |
    | unreadable | `bad_output` | "Gemma sent a reply that DeScribe couldn't read. Try again." |
    | cancelled | `aborted` | "Cancelled." |

    - `retryable: false` on `memory` and `gpu`, since `server` is retryable by default: an automatic retry would load
      14 GB again into a computer that just ran out of memory.
    - **The pipeline's queue stops** on not ready, `no-card`, `memory` and `gpu` (`stopsQueue` reads `opts.local`), as
      it stops on `auth`: each would fail every session after it, and each failure could take a minute's load first.
      `too-long` fails only its session.
    - **While the model loads** (the first request, or after 10 idle minutes), the chat's activity line and the
      pipeline's status say "Loading Gemma…". A minute of nothing would otherwise look like a hang. While a request
      waits behind another, they say "Waiting for Gemma…" (decision 3).
14. **Speech and Gemma together.** A transcription on the computer and a Gemma request may run at once, even on the same
    card. If memory runs out, the one that couldn't load fails with its own `memory` message. LM8 measures it.
    - **An idle Gemma makes way.** Its worker keeps up to 14 GB loaded for ten minutes after a request, so a
      transcription started meanwhile on the same card would fail with `memory` for no visible reason. When a speech
      job starts on Gemma's card and Gemma has no request running or queued, Rust ends Gemma's worker first; the next
      Gemma request loads again ("Loading Gemma…"). A transcription that starts while Gemma works doesn't wait or end
      it.
    - A download of either pack, and a removal, exclude each other's pack only (D54's rule, per pack).
    - Closing the window while Gemma works asks first, from Rust's own state as for a download (D54), and F5 cancels
      the request.
15. **What doesn't change:** the HTML file, apart from Task 1's readers and Gemma's label (decision 10); the features'
    prompts and checks (the quote check, D44, guards Gemma's quotes as it guards the others', and its misses show as
    the usual marks); Setup, Glossary and Output apart from the Translate dialog's third radio; the speech engines.

## Tasks

Each task ends green (typecheck, lint, `npm test`, `cargo test`).

1. **Widen the readers (the first commit, decision 10).**
   - `TranslationSchema.provider` and `SessionSummaryFileSchema.provider`: any non-empty string. The types: a known
     provider or `(string & {})`, as D52's `TranscriptionRequestInfo.provider`.
   - The export's translation line and anything else that names a translation's provider shows an unknown one as it was
     saved.
   - DECISIONS.md: **D63** with the maintainer's decisions and decisions 1–5 above, and the readers' widening, with
     its consequence for 1.1.0 to 1.4.0 and the maintainer's word that no colleague uses the app yet (as D52).
   - Tests: a transcript translated with `'local'` and with an unknown provider reads; a summary with `'local'` keeps it.
2. **The engine build (decision 2).**
   - `src-tauri/llm-runtime.json`: llama.cpp, the release tag (the newest when this task starts; b12833 on 2026-11-28)
     and its commit, the CMake flags, the Vulkan SDK, `engineFiles`, the MSVC and OpenMP runtimes, the folder `llm`.
   - `.gitignore`: `src-tauri/llm-runtime/`, its build folder and `.llm-pack/`, beside the speech engine's entries.
   - `scripts/build-llm-runtime.ps1` (`npm run desktop:llm-runtime`): clone at the commit, build, copy into
     `src-tauri/llm-runtime/` with a `built.json` (version, backend, sizes, SHA-256), and check each DLL's imports with
     `dumpbin /dependents`, as `build-stt-runtime.ps1` does: every import in the folder or Windows, `ggml.dll` importing
     `ggml-vulkan.dll`, and that importing `vulkan-1.dll`. `-From <bin>` copies an existing build. It refuses a build
     with `GGML_CUDA` or `GGML_BACKEND_DL` on.
   - Write the pinned `llama.h`'s functions and structs the worker uses into a new `reference/local-llm.md`
     (*The engine*), from that tag's header.
3. **The model pack (decision 1).**
   - Confirm, signed out (`curl.exe -I`), that the file downloads without a token. **If the repository is gated, or the
     licence page the card links to adds terms to Apache 2.0, stop and tell the maintainer** (D50 needs an ungated file
     with a licence the app can ship).
   - `src-tauri/llm-pack/pack.json`: the file, its bytes and SHA-256 (from Hugging Face's API for the pinned commit),
     the URL pinned to that commit, the name, the card, `Apache-2.0`, "© Google LLC", `changes: null`, and
     `contextTokens` and `replyTokens` (decision 6).
   - **One download and check for both packs:** `stt/pack.rs` and `stt/download.rs` become `src-tauri/src/packs/`,
     taking a pack (its compiled list, its folder name, its receipt), so speech and Gemma share WinHTTP, the redirects,
     the `.part` files, the receipt and the kinds of failure (D54). `pack::is_pinned` and its `cargo test` cover both
     lists. The speech commands keep their names and behaviour.
   - **Each pack cleans up only its own root.** `pack.rs` treats a folder under its root with a receipt for another
     pack as the app's leftovers to remove. With two packs, a speech pack update must never remove Gemma's 14 GB, nor
     a Gemma update the speech models: the roots are separate folders, and a spec puts a receipt of each pack in the
     other's root and checks it's left alone.
   - The folder: the package's `LocalCache\llm-pack\<pack id>\` (unpackaged: under `%LOCALAPPDATA%\…\llm-pack\`).
   - **Free space first:** a download starts only with the file's size and 1 GB more free, else `disk` at once, not 14 GB
     in.
   - `scripts/notices/models/Apache-2.0.txt`, and the desktop notices' models part lists Gemma
     (`speechModels.mjs` reads both packs, or a sibling does). If the repository has a `NOTICE` file, Apache 2.0
     (section 4d) asks for its text too.
   - `npm run desktop:fetch-models -- --llm` puts the file in `.llm-pack/` for debug builds, not in the speech
     pack's `.speech-pack/` (`--from <folder>` copies a verified one); `DESCRIBE_LLM_PACK_DIR` and
     `DESCRIBE_LLM_PACK_TEST_LIST` as the speech pack's switches.
4. **The worker (Rust, decisions 3, 5–9).** `src-tauri/src/llm/`:
   - `llama.rs`: the pinned `llama.h` functions through `libloading`, from the engine folder (`LoadLibraryExW` with the
     folder first, as `nemo.rs`), plus ggml's device functions (`ggml.dll` and `ggml-base.dll`, Phase 37's finding).
   - `protocol.rs`: one JSON line per message. In: `load { model, device, nCtx }`, `generate { id, segments, grammar?,
     lazyGrammar?, maxTokens, sampling }`, `cancel { id }`. Out: `loading`, `ready { card, placement }`, `prompt { done,
     total }`, `token { text, special }` (decision 7), `done { id, stop: 'end' | 'length', usage, timings }`,
     `error { id, kind, detail }`. Rust adds `waiting` for a queued request (decision 3).
   - The worker writes no prompt or reply text to stderr, a log or an error's detail: a transcript never leaves the
     pipe between it and Rust.
   - `placement.rs` (decision 5), `prefix.rs` (the common prefix, decision 9), the segments' tokenising with special
     tokens on or off (decision 7), the samplers (the card's settings, then the grammar), stopping at the end of the
     turn, the abort flag, the too-long check before work.
   - `--llm-worker --template`: prints the file's chat template; `--llm-worker --probe`: loads the model, writes 16
     tokens, prints the placement and timings (for LM6, and for Task 6's fixtures).
   - `fake.rs`: `DESCRIBE_LLM_FAKE=<script.json>` makes a fake worker that streams scripted replies, tool calls, delays
     and failures (`gpu`, `memory`, `too-long`, a malformed call), so the UI can be checked over CDP without a card or the
     14 GB file. Release builds ignore it.
   - With the real file on the PC: the template saved (`fixtures/local-llm/chat-template.jinja`), placement on the RTX
     2070 SUPER and the UHD 770, and the context's memory (decision 6). Into local-llm.md.
5. **Rust's commands.** `llm_status` (missing, downloading, ready, or unusable with the speech pack's reasons: `cpu`
   without AVX2, `damaged`, `outdated`), `llm_download { downloadId,
   onProgress }`, `llm_download_cancel`, `llm_remove_model`, `llm_generate { requestId, request, onEvent }`,
   `llm_cancel { requestId }`.
   - Listed in `COMMANDS`, `build.rs` and the capability, as the others.
   - The worker's lifetime, the queue, the idle timer and the 5-second cancel (decision 3); the close guard and F5
     (decision 14); `llm_remove_model` ends the worker first; a speech job on Gemma's card ends an idle worker
     (decision 14).
   - The engine folder found as `engines()` finds the speech engines: `llm\` beside the exe; in a debug build
     `DESCRIBE_LLM_RUNTIME_DIR` or `src-tauri/llm-runtime/`.
6. **The page's provider (decisions 7–9, 13).** `src/providers/llm/local/`:
   - `bridge.ts`: the commands through `src/desktop/ipc.ts`, with zod schemas for every event, built when first used
     (rule 1).
   - `format.ts`: Gemma's turns as segments; `scripts/make-gemma-fixtures.mjs` and its goldens in
     `fixtures/local-llm/` (edit the script, not the goldens).
   - `grammar.ts`: JSON Schema to GBNF, and the lazy tool-call grammar.
   - `provider.ts` (`LlmProvider`), `agent.ts` (`AgentProvider` on `runAgentLoop`, with decision 6's room guard on the
     tools), `errors.ts` (decision 13's table; `ProviderError` gains the optional `opts.local`).
   - `src/providers/index.ts`: `getLlmProvider('local', …)` and `getAgentProvider('local', …)` in the desktop build only;
     `getLocalLlmBridge()`, with a test override as the others have.
   - `models.ts`: `LOCAL_MODEL` (the stable id, label, context, the two reply caps, the chat's reading levels,
     `longChatTokens`), `LOCAL_THINKING_FOR`, Gemma in `PROJECT_MODELS` when `__DESKTOP__`, and its label in
     `projectModelLabel` in both builds (decision 10).
7. **Stores and UI (decisions 6, 10–14).**
   - `stores/localModel.ts`; `settings.ts`: `llmDevice`, `PrefsSchema.translationProvider` accepting `'local'` in the
     desktop build, the model lists' entries, Gemma's readiness; `agentLimits` per model.
   - `translation.ts`, `pipeline.ts`, `chat.ts`: no key for `local`; "not ready" instead of a fallback; "Loading
     Gemma…" and "Waiting for Gemma…"; `stopsQueue` for decision 13's reasons; `isLong` per model.
   - `ProjectModelSelect.vue`, `TranslateDialog.vue` (the third radio: its label and description are `__DESKTOP__ ? … : ''` constants, as Phase 37
     found for **Try on the processor**, so no text of it reaches the web build), `LocalModelSection.vue`, `SettingsView.vue`
     (the band; About's data flow says Gemma runs on the computer and is downloaded from Hugging Face, which About lists
     already).
   - `TranslateButton.vue`, `KeyDialog.vue` and the rest that take a provider: the compiler finds them once the type
     changes.
   - Over CDP with the fake worker (debug exe, a scratch WebView2 profile): LM2, LM5's Stop, LM10 and LM11.
8. **Packing and notices.**
   - `pack-desktop.mjs` checks the `llm\` engine as `checkEngine()` checks the speech engines and stages it; it stops,
     naming `npm run desktop:llm-runtime`, when it's missing. The MSIX's size before and after goes in desktop.md.
   - `make-notices.mjs`: llama.cpp (MIT) and its ggml, and anything its Vulkan build compiles in (the same checks Phase
     37's Task 6 made: Vulkan-Headers, SPIRV-Headers, and whatever this tag adds); Gemma in the models part.
   - `verify-single-file.mjs`: `TAURI_MARKERS` gains `llm_generate`, `llm_download`, `gemma-4-26B_q4_0-it.gguf` and
     `Download Gemma`.
   - The MSIX manifest and the CSP don't change.
9. **Docs.**
   - AGENTS.md: the Desktop row of the stack table (the `llm\` engine), the commands (`desktop:llm-runtime`,
     `desktop:fetch-models -- --llm`), **hard rule 2** (Rust also downloads the URLs in `src-tauri/llm-pack/pack.json`,
     under the same rules), and rule 4 if the layering changed.
   - `reference/local-llm.md` (new): the file, the engine and its pinned API, the template, placement, the context's
     memory, the debug switches, the numbers from LM3–LM8 and LM13. `reference/llm-providers.md`: a Gemma section.
     `reference/desktop.md`: the commands, the switches, the LM rows.
   - DECISIONS.md: **D64**, as built (what the tasks found, and anything changed from this file).
   - PRIVACY.md: with Gemma chosen, transcripts, summaries and chats stay on the computer; the download is from Hugging
     Face, as the speech models'.
   - USER_GUIDE.md: downloading Gemma, choosing it, what to expect of its speed, and the failures.
   - RELEASING.md: a new Gemma file means a new pack id and another 14 GB download for everyone (the model's id stays).
   - The Store listing's description names the optional download of about 14.4 GB from Hugging Face, beside the speech
     models' (Store policies 10.1.1 and 10.2.4, as Phase 33's D4 found for them).
   - TESTING.md: the opt-in tests and the LM rows. ROADMAP: §2's scope line, §5's layout, the table.

## The checklist (reference/desktop.md)

On the maintainer's PC with the development-signed app (LM1–LM12) and on the work laptop with the app from the Store
(LM1, LM2, LM13). The agent's rows over CDP with the fake worker where the real model isn't needed. Times are recorded,
and none is a gate.

| ID | Check |
|---|---|
| LM1 | Settings with a card: **Download Gemma (14.4 GB)**, its progress, Cancel and a second Download (resumed where the network honours Range), *ready*, **Remove**. Without a card (`DESCRIBE_STT_PRETEND_NO_GPU`, since the list is the speech engine's): the band's one line and no Download. On the work laptop, through the company network (as S1). |
| LM2 | Before the download, Gemma is greyed out in the Analyse header and Add to project, and the Translate dialog's **This computer** radio is too; after it, it can be chosen; after **Remove**, greyed again, still the saved choice, and **Summarise**, a chat question and **Translate** each say it isn't ready rather than using Claude or Gemini. |
| LM3 | **Translate to English** with Gemma: a 37-minute German and a French transcript. Every turn translated, reads sensibly beside Claude's; the time and Timings. |
| LM4 | **Add to project** with Gemma: translate and summarise a German session. The summary has its sections, and its quotes are found (or marked, as usual); the time. |
| LM5 | The chat with Gemma: three questions, one a follow-up, with searches and reads; then `/compact`. Quotes are checked; **Stop** during an answer stops within 2 s, and the next question works. Low and High effort both answer. |
| LM6 | Placement and memory on the PC: the RTX 2070 SUPER (expected: experts on the processor) and the UHD 770. For each: what ggml reports and the budget placement used, the placement, load time cold and warm, peak RAM in use, committed memory (repacking off, decision 5), the card's dedicated and shared memory, at a short prompt and near the full context. The laptop's Radeon 740M is LM13's. |
| LM7 | Prefix reuse: the second question of a chat reads far fewer prompt tokens than the first (cached tokens in the usage), and which of decision 9's two ways the pinned tag allowed. After a translation batch between them, the next question reads in full, as decision 9 expects. |
| LM8 | A local transcription and a Gemma summary at once, on the same card: both finish, or the one that can't fit says `memory`. Then a transcription started within ten minutes of a Gemma request, Gemma idle: Gemma's worker ends (Task Manager), and the transcription runs. |
| LM9 | Network off (Wi-Fi off, cable out): LM3–LM5 work with Gemma. Resource Monitor shows no connection from DeScribe meanwhile. |
| LM10 | Closing the window during a Gemma request asks first; F5 cancels it; ten idle minutes end the worker (Task Manager), and the next request says "Loading Gemma…". |
| LM11 | The failures with the fake worker: not ready, `no-card`, `memory`, `too-long` (a session and a chat), `gpu`, `bad_output`. Each message as drafted; **Summarise all** stops at the first not ready, `no-card`, `memory` or `gpu`; "Waiting for Gemma…" while a chat question waits behind a summary; screen reader: announced, buttons reachable. |
| LM12 | The MSIX: its size before and after, all three engines inside, the Windows App Certification Kit passes. |
| LM13 | **The work laptop** (the maintainer, the Store build): LM6's measures on the Radeon 740M, then LM3, LM4 and one LM5 question, plugged in and on battery; Settings' Timings for each. Measured, not a gate. |

## Acceptance criteria

- [ ] With the model downloaded and a card found, translation, a session summary, a chat question and `/compact` all
      work with Gemma, and nothing is sent anywhere (LM9).
- [x] Gemma is the last entry in the project model list, and the Translate dialog's third radio; both are greyed out
      until it is ready. A saved project model of Gemma that isn't ready is never replaced by a cloud model.
- [ ] The download, Cancel and Remove work as the speech models' do, from a pinned, checked file.
- [x] Placement chooses between the card alone and experts on the processor, and refuses what can't fit, before loading.
- [x] Transcript text can't produce Gemma's control tokens in the prompt. In a reply, calls and thoughts are read only
      from special tokens, and the grammars bound what a special token can start: structured output can't contain
      one, and a call can only be to a listed, read-only tool (reworded in Task 6, from Task 4's finding).
- [x] A chat question stays inside the context: past the room guard, tools answer as spent and the model answers.
- [x] Every schema the app sends converts to a grammar, or the spec fails.
- [x] The readers' widening (Task 1) landed first; a transcript or summary made with Gemma opens in this build and in
      this release's HTML file.
- [x] A saved Gemma choice survives a new Gemma file (the stable id).
- [x] Claude and Gemini behave exactly as before; the HTML file is unchanged, and `verify:single-file` passes.
- [ ] New UI reviewed against D13, and for keyboard and screen-reader use.
- [x] LM1–LM13 have results, or *not run* with a reason (LM13 doesn't gate the phase).
- [ ] The Definition of Done in AGENTS.md.

## Required tests

- **cargo:** the protocol round-trips; `placement` (fits on the card, experts on the processor, refuses; an integrated
  card reporting more free than total, or only its carve-out; a card reporting no memory; too little RAM for the
  experts); the common prefix (none, partial, whole, a shorter prompt); segments with special tokens off keep a marker
  as text (with a fake tokenizer), and a marker's text in the reply streams with `special: false`; the queue and its
  `waiting` event, cancel within 5 s and the end after it; the idle timer, and a speech job on the same card ending an
  idle worker but not a busy one; `too-long` before work; the shared pack code for both packs (pinned URLs, a test
  pack's check, free space first, each root's clean-up leaving the other pack alone); the engine folder found;
  `llm_remove_model` ends the worker; the command list matches `build.rs`. Opt-in
  (`--ignored`, with `DESCRIBE_LLM_PACK_DIR`): load the real file on a card and write 16 tokens; a grammar holds a reply
  to a tiny schema.
- **Vitest:** `format.ts` against the goldens; `grammar.ts` on every schema the app sends, and unsupported keywords
  throwing; the provider (a reply streamed into JSON and checked, `bad_output`, `aborted`, the reply cap, `too-long`);
  the agent adapter (text, a tool call, a malformed call resent once, thought text dropped, a call marker's text that
  isn't a special token staying text, effort to thinking, usage with cached tokens, the room guard answering tools as
  spent, `resume`); the errors (each reason's kind, `retryable` and `opts.local`); `LOCAL_MODEL` matching
  `llm-pack/pack.json`; the stores (no key for `local`, not ready without a fallback, a saved Gemma project model and
  **This computer** kept, `stopsQueue` on decision 13's reasons, `llmDevice` with a gone card, the chat's limits and
  `isLong` per model); `ProjectModelSelect` (the disabled entry and its label); `TranslateDialog` (the third radio,
  disabled with its visible note until ready, Gemma alone in the list, no key field or notice for it, a saved **This
  computer** that isn't ready opening on Claude); `LocalModelSection` (Download only with a card and the one line
  without, **Run on** only with two); the schemas (Task 1); the export line; `projectModelLabel` for Gemma.
- **E2E (web build):** the existing suite, unchanged; Gemma isn't offered anywhere (no model entry, no **This
  computer**, no Settings band).
- **Desktop:** LM1–LM13.
- **No real API calls** unless the maintainer asks for them in the session (CLAUDE.md). Gemma isn't an API, but the LM
  rows that compare with Claude's translation use the maintainer's own runs.

## Out of scope

- Gemma on the processor, and a **Processor** choice for it.
- Other Gemma sizes (E4B, 31B), other quantisations, or a choice of them; another local model.
- Images and audio (the image projector).
- Gemma in the HTML file; any HTTP server.
- Installing the file from a folder the user already has (D50's follow-up, for both packs).
- Prompt changes for Gemma in `src/features/` beyond what the provider adds; tuning summaries for it (if LM4 reads
  poorly, a follow-up may turn thinking on for summaries with a lazy grammar after the thought block).
- The future AI audit (F1) on Gemma.

## Risks and unknowns

1. **Memory on the laptop.** 14.4 GB of weights, the KV cache and buffers, on 32 GB of RAM shared with the card, Teams
   and Word. Windows lets a card use at most half the RAM as shared memory (16 GB there), and ggml-vulkan may report an
   integrated card's memory as its small carve-out or as the shared heap (the UHD 770 reported more free than total).
   Decision 5's budget for integrated cards and placement's second option are the way out; LM6 and LM13 show which
   happens. Phase 37 saw committed memory double on a card, which the memory map limits only while ggml-cpu doesn't
   repack the experts (decision 5).
2. **Speed on the 740M.** The estimate above says minutes per summary and longer for a translation. It ships whatever
   the speed, as D55 and D58 did, and LM13 measures it.
3. **Quality against Claude.** A 4-billion-active model translates and summarises less well, and may follow 30 tool
   calls less reliably. The quote check (D44), the summary's retry and the chat's budgets limit the harm; LM3–LM5 read
   it. Not measured beyond that.
4. **The engine's API moves.** On master, `llama_decode` is deprecated and `use_mmap` became `load_mode`. Pinning a tag
   and reading its header (Task 2) keeps the worker stable; a later update of llama.cpp is its own change.
5. **The tool-call syntax** isn't on the card. Decision 7's goldens from the file's own template settle it before the
   adapter is written.
6. **Prefix reuse with sliding windows** may need several times the KV memory (`swa_full`), or checkpoints may not be
   in the pinned tag; the fallback is correct but reads every prompt in full, which on the laptop is minutes per chat
   step.
7. **The download: 14.4 GB, and the company network ignores Range** (Phase 33's D5). An interruption there starts the
   file again. Installing from a file (*Out of scope*) is the follow-up if LM1 fails on the laptop.
8. **The driver's 2-second limit (TDR).** A long prompt batch on a weak card could take longer than Windows allows and
   reset the driver. Task 4 uses a smaller micro-batch on integrated cards if LM6 sees it; a reset ends only the
   worker.
9. **Languages.** Gemma names 35+ languages out of the box against DeScribe's 36; a recording in another may translate
   poorly. Nothing stops it.
10. **The Vulkan SDK.** If the pinned llama.cpp needs a newer SDK than 1.4.363.0, the maintainer installs it (winget),
    as for Phase 37.
11. **A 64K context is small for the chat.** The room guard (decision 6) keeps a question inside it, but a question
    that needs many searches gets cut short where Claude would read on, and a long chat needs `/compact` sooner. LM5
    reads whether answers stay useful.

## Sources (read 2026-11-28)

- Gemma 4: [google/gemma-4-26B-A4B](https://huggingface.co/google/gemma-4-26B-A4B),
  [google/gemma-4-26B-A4B-it](https://huggingface.co/google/gemma-4-26B-A4B-it),
  [google/gemma-4-26B-A4B-it-qat-q4_0-gguf](https://huggingface.co/google/gemma-4-26B-A4B-it-qat-q4_0-gguf/tree/main),
  the [Gemma 4 licence page](https://ai.google.dev/gemma/docs/gemma_4_license) (linked from the card, not yet read:
  Task 3).
- Other files: [ggml-org](https://huggingface.co/ggml-org/gemma-4-26B-A4B-it-GGUF/tree/main),
  [unsloth](https://huggingface.co/unsloth/gemma-4-26B-A4B-it-qat-GGUF/tree/main),
  [bartowski](https://huggingface.co/bartowski/google_gemma-4-26B-A4B-it-GGUF/tree/main).
- llama.cpp: [`include/llama.h`](https://github.com/ggml-org/llama.cpp/blob/master/include/llama.h) and
  [`src/llama-arch.cpp`](https://github.com/ggml-org/llama.cpp/blob/master/src/llama-arch.cpp) on master,
  [`ggml/CMakeLists.txt`](https://github.com/ggml-org/llama.cpp/blob/master/ggml/CMakeLists.txt), the
  [release workflow](https://github.com/ggml-org/llama.cpp/blob/master/.github/workflows/release.yml), the
  [releases](https://github.com/ggml-org/llama.cpp/releases), and PRs
  [#21326](https://github.com/ggml-org/llama.cpp/pull/21326), [#21343](https://github.com/ggml-org/llama.cpp/pull/21343),
  [#21390](https://github.com/ggml-org/llama.cpp/pull/21390), [#21418](https://github.com/ggml-org/llama.cpp/pull/21418).
- Phase 37's research on the Radeon 740M, Vulkan on integrated cards and `GGML_VK_PREFER_HOST_MEMORY`.

## Handoff

*(What each task found and changed from this file, the texts as shipped and what was trimmed, LM1–LM13, and anything
the next release needs.)*

**Planning (2026-11-28):** written from the maintainer's request. Nothing has been built or run, and nothing was
downloaded. The model and engine facts above were read from the web pages listed under *Sources*. The same day the
maintainer chose the Translate dialog's layout from two mockups: the radios stay, with **This computer** as a third
(decision 11).

**Plan audit (2026-11-28):** the plan was checked against the code (nothing built or run, no web pages read again).
Changes, so the next agent knows what's new:
- **Errors (decision 13):** `no-card`, `memory`, `too-long` and `gpu` aren't `ProviderErrorKind`s. They now map to
  existing kinds with `opts.local`; `memory` and `gpu` aren't retryable; the pipeline's queue stops on the reasons that
  would fail every session; `no-card` says what to do next; `too-long` has a chat wording.
- **The model's id (decision 10):** stable (`gemma-4-26b-a4b`), not the pack id, which a new file changes and which
  `settings.ts` would have replaced with Sonnet 5.5: the silent swap decision 11 forbids. `PrefsSchema.translationProvider`
  must accept `'local'`, and `LLM_MODELS`/`isKnownModel` stay cloud-only. `projectModelLabel` names Gemma in both builds.
- **Builds before this one (decision 10):** 1.2.0 to 1.4.0 were released after D52's "no colleague has a build", so
  the plan asked again. The maintainer (2026-11-28): colleagues are not yet using the app, so Task 1 stays this phase's
  first commit, with no release of its own.
- **The chat's context (decision 6):** search hits and the tool-call levels aren't bounded by the reading budgets, so a
  question could outgrow 65,536 tokens. A room guard on the tools, `longChatTokens` 24,000 (48,000 left no room for a
  medium question), and the reply caps raised for summaries (16,384; 8,192 for chat requests). The numbers live in
  `pack.json` and `LOCAL_MODEL`, checked to agree.
- **Placement (decision 5):** an integrated card's reported memory can't be trusted (Phase 37's UHD 770); a budget rule
  for it, a RAM check for experts on the processor, ggml-cpu's repacking (which would defeat the memory map), and
  `memory` was cross-referenced to decision 11 instead of 13.
- **Prefix reuse (decision 9):** `swa_full` multiplies the KV memory; window-cache checkpoints are preferred if the
  pinned tag has them. Interleaved requests lose the chat's prefix. "A chat started on Gemma continues on Gemma" holds
  only while it's open, as `chat.ts` does for every model.
- **Prompt injection from replies (decision 7):** the worker marks special tokens, and the adapter reads calls and
  thoughts only from them.
- **The grammar (decision 8):** optional properties, booleans, empty objects and `exclusiveMinimum` added; the tools'
  inputs need them.
- **UI:** the Settings band is always there in the desktop build (hiding it without a card left "download in Settings"
  pointing at nothing); the disabled radio's reason is visible, not only for screen readers; "Waiting for Gemma…" while
  queued; an idle Gemma worker ends when a transcription starts on its card.
- **Small fixes:** the OpenMP runtime in `llm\`, `.gitignore` entries, `.llm-pack/` instead of `.speech-pack/`, each
  pack's clean-up kept to its own root, the Apache `NOTICE`, `llm_status`'s reasons as the speech pack's, no transcript
  text in the worker's logs, the Store listing's size note, LM6 for the PC only (the laptop's in LM13).

**Task 1 (2026-11-28):** the readers are widened, and D63 records the maintainer's decisions and this file's decisions
1–5. `Translation.provider` and `SessionSummaryFile.provider` are `LlmProviderId | (string & {})`; `TranslationSchema`
and `SessionSummaryFileSchema` take any non-empty string (an empty or malformed summary provider still reads as
missing, so Claude). Nothing reads a summary file's provider yet; the export's **Language** line was the only reader
of a translation's, and shows an unknown provider as saved, so a `'local'` translation reads "translated … with
local, gemma-4-26b-a4b" until Task 6. `PROVIDER_NAMES` in `src/features/export/docxModel.ts` is a
`Record<LlmProviderId, string>`, so the compiler asks for Gemma's name ("Gemma 4 on this computer", decision 10) once
`LlmProviderId` gains `'local'`. `LlmProviderId` itself is unchanged.

**Task 2 (2026-11-28):** `src-tauri/llm-runtime.json`, `scripts/build-llm-runtime.ps1` (`npm run desktop:llm-runtime`)
and `reference/local-llm.md` (*The engine*, *The pinned API*). Built on the maintainer's PC in 2.9 minutes: 9 files,
49.7 MB, all imports checked; `-From` reproduces the same hashes. What changed from this file, and what Task 4 needs:
- **The tag is `b12840`** (`115deee8…`), the newest when the task started; the plan named b12833. It builds with the
  Vulkan SDK `stt-runtime.json` pins (1.4.363.0), so `llm-runtime.json` pins the same one.
- **Flags beyond the plan's:** b12840 also has `LLAMA_BUILD_COMMON` and `LLAMA_BUILD_APP` (both default on when
  standalone) and `LLAMA_OPENSSL` (on), all turned off; `LLAMA_CURL` is deprecated and not passed. Every flag the
  script checks is passed explicitly, and the script refuses a definition that turns `GGML_CUDA`, `GGML_BACKEND_DL`
  (or the others) on before it clones anything. `-DCMAKE_PREFIX_PATH=%VULKAN_SDK%` lets ggml-vulkan find the SDK's
  `SPIRV-Headers` config. `GGML_CPU_REPACK` stays on at build time; the worker turns repacking off with
  `use_extra_bufts = false`. A `-Definition <file>` switch exists only to test the refusals.
- **The API moved again (risk 4):** besides `llama_decode`, `llama_batch_get_one`/`_init`/`_free` are deprecated too.
  Task 4 uses `llama_batch_ext_*` and `llama_process(ctx, LLAMA_PROCESS_TYPE_DECODE, batch)`, and sets positions
  itself. New fields since the plan: `lazy_mode`, `no_alloc` (a dry run that could serve placement),
  `moe_cache_size`/`moe_cache_cpu_share` (an experimental card cache for experts on the processor).
- **Decision 9's preferred way is there:** `llama_state_seq_get/set_data_ext` with
  `LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY` (the window layers' state), so checkpoints rather than `swa_full`.
- **The abort callback works only on the processor,** says the header: on the card a cancel is seen between
  `llama_process` calls, so Task 4 keeps prompt batches small enough for decision 3's 5 seconds.
- **The device functions are in `ggml-base.dll`,** except `ggml_backend_dev_count`/`_get` in `ggml.dll`.
- `ggml-base.dll` imports `vcomp140.dll` as well as `ggml-cpu.dll`.
- `.gitignore`, `.prettierignore` and `eslint.config.js`'s ignores gain `src-tauri/llm-runtime/`, `.llm-runtime-build/`
  and `.llm-pack/` (the clone carries its own ESLint config, which broke `npm run lint` until it was ignored).

**Task 3 (2026-11-29):** `src-tauri/llm-pack/pack.json`, the shared `src-tauri/src/packs/`, Gemma in the desktop
notices, and `--llm` for `desktop:fetch-models`. The file, its commit and what was checked are in
`reference/local-llm.md` (*The file*). What changed from this file, and what later tasks need:
- **The gate passed, signed out:** the repository isn't gated, and the pinned resolve answers 302 to
  `us.aws.cdn.hf.co` without a token. The card's licence link now redirects to `gemma.ai/resources/apache-2/`, which
  is plain Apache 2.0. The Gemma Terms of Use exclude Gemma 4 and point to that page. There is no `NOTICE` file. The
  commit is `d1c082be…`, the file 14,439,363,584 bytes.
- **The layout:** `packs/mod.rs` has `ModelDef` (shared, with `role` optional: only the speech pack's files have
  one), the `Listed` trait both lists implement, and `Place` (a pack's folder, kind, switches and margin).
  `files.rs` has the check, receipt, remove and clean-up, from `stt/pack.rs`. `download.rs` and
  `download_tests.rs` were moved from `stt/` with `git mv`. `speech.rs` has the speech list and `ReadyPack`;
  `llm.rs` has `LlmPackDef` (`contextTokens`, `replyTokens { structured, chat }`), `LLM`, `check()` (`Ready` with
  the model's file) and `root()`. `stt/commands.rs` imports `packs::speech as pack`, so the speech commands read as
  before. `lib.rs` cleans both packs' stale parts at start.
- **Kept apart by the receipt's `kind`:** each new receipt names it (`"speech"` or `"llm"`), and a receipt without
  one counts as speech (Phase 35's). The clean-up, **Remove** and *outdated* only consider folders of their own kind,
  so even both roots in one folder can't touch each other. Older builds ignore the field.
- **Free space counts a `.part`:** `needed` is each file's bytes less its `.part`'s, plus the margin (1 GB for
  Gemma, 100 MB for speech, as before). A resumed 14 GB download isn't refused for the room it already holds. The
  speech pack gets this too, and it only ever asks for less than before.
- **`io_error` takes the `Place`,** so a detail names the root `<llm-pack>` or `<speech-pack>`.
- **Notices:** a **Language model** part follows **Speech models** (heading, disclaimer naming Google, "Google's own
  file, unchanged."). The speech part's text is unchanged. `speechModelsPartOf` (the `--web` check) covers both parts.
  The Apache text is `scripts/notices/models/Apache-2.0.txt`, from apache.org.
- **The test server, not `--llm`:** `scripts/speech-pack-test-server.mjs` always serves a made-up `gemma.gguf` beside
  the speech files and writes `test-llm-pack.json` too, so Task 7's LM1 over CDP needs no flag.
- **For Task 5:** `llm_status` reads `packs::llm::check(&root, definition())`. `llm_download` calls
  `packs::download::download(packs::llm::definition(), …)` with `allow_loopback_http: packs::llm::is_test_list()`.
  `llm_remove_model` calls `packs::files::remove`. The speech `Stt` slot is the speech pack's, so Gemma's download
  needs its own slot (D54's rule is per pack).
- **For Task 6:** `LOCAL_MODEL`'s spec can read `src-tauri/llm-pack/pack.json`, as `limits.ts` reads the speech
  pack's.
- `vite.config.ts`'s watcher ignores `.llm-pack/` and `.llm-runtime-build/`. Nothing in the web build changed, and
  `verify:single-file` passes.

**Task 4 (2026-11-29):** the worker, `describe.exe --llm-worker`, in `src-tauri/src/llm/`. The real file was
downloaded (`desktop:fetch-models -- --llm`, size and SHA-256 checked) and run on both of the maintainer's cards.
The module list, the template, placement and the measured numbers are in `reference/local-llm.md`. Nothing in `src/`
changed. What changed from this file, and what later tasks need:
- **No `libloading`.** llama.cpp loads through `LoadLibraryExW` and `sym!`, as the speech engine does. Both moved from
  `stt/nemo.rs` into a shared `src-tauri/src/dll.rs`, so there's no new crate. The speech worker's `Emitter` takes any
  `stt::run::Line`, so both workers share it, and `ToApp::new` is public.
- **Placement reads the GGUF header itself** (`gguf.rs`). llama.cpp's dry run (`no_alloc` with
  `llama_get_memory_breakdown`) returns a C++ map from `src/llama-ext.h`, which Rust can't call.
  - Its KV figure matched llama.cpp's exactly (1.66 GB at 65,536). Its other figures are high, which is safe.
  - The context stays **65,536** (decision 6's fallback isn't needed).
- **`no_host = true` and whole batches with the experts on the processor** (decision 5, risk 1).
  - With llama.cpp's defaults, the experts' `gate_up` tensors went into the card's pinned `Vulkan_Host` memory, which
    the memory map doesn't back.
  - Each `llama_process` call of 32 tokens or more uploads the experts to the card, so chunks sized to a second read
    the prompt at 42 tokens/s on the RTX. Plain memory-mapped experts and 512-token chunks read it at 175–178.
  - The probe's `--host`, `--min-chunk` and `--no-op-offload` flags reproduce the comparison.
- **`swa_full` defaults to `true` at b12840.** The worker sets it to `false` explicitly.
- **The grammar comes first in the sampler chain,** not after the draw as this file put it ("then the grammar"). After
  the draw it would constrain nothing.
- **Prefix reuse uses checkpoints** (decision 9's preferred way).
  - They follow llama-server's `get_reuse`, and one is saved at the end of each prompt of 2,048 tokens or more.
  - **At most three are kept, not four:** each is about 300 MB of RAM.
  - On the real file, a chat step restored one and read 28 of 3,202 tokens, and its greedy answer matched a full read.
- **Timings are measured in `generate.rs`,** not read from `llama_perf_context`. They give the same numbers without
  another binding.
- **The template** (`fixtures/local-llm/chat-template.jinja`, 18,683 bytes) is Google's "canonical" one of
  2026-07-09, newer than llama.cpp's copy for the 31B model. This matters for Task 6:
  - **Tool-call arguments aren't JSON:** `call:NAME{key:value,…}`, with strings between `<|"|>` special tokens. The
    lazy grammar and the parser follow the template's `format_argument`.
  - `<|tool_response>` ends generation, so a reply stops after `<tool_call|>`.
- **A finding for Task 6 and the acceptance criterion on control tokens.** Tokenising with special tokens off works: a
  transcript's `<|tool_call>` stays plain text in the prompt. But asked to *repeat* such text, Gemma wrote a real
  `<|tool_call>` special token itself.
  - The page can't treat a special token in a reply as proof that the model meant it.
  - It can rely on the grammars: structured output can't contain the token, and in the chat the lazy grammar holds a
    call to a listed, read-only tool.
  - The criterion ("Transcript text can't produce Gemma's control tokens, in the prompt or in a reply") holds for the
    prompt and for what the worker *reads*, not for what the model chooses to write. Task 6 or the maintainer should
    word it so.
- **For Task 5:**
  - **Send `load` first, then `generate`s one at a time.** A `generate` before `load` answers `engine`.
  - **Cancel** sets a flag that's checked between prompt chunks and between tokens, and is confirmed with
    `error { kind: cancelled }`. The model stays loaded.
  - **Exit codes:** 1 is a failed load (its `error` has no id); 3 is an app that has gone (stdin closed or stdout
    broken); 5 is after a `gpu` error, when the next request must load again.
  - **`load.fake`** names a script in debug builds: fill it from `DESCRIBE_LLM_FAKE`. The scripts are
    `fixtures/local-llm/fake-*.json` (structured, a chat tool call, a malformed call, a marker as text, `gpu`,
    `memory`, `no-card`, `too-long`, slow).
  - **Engine folder and stderr:** with no `--engine`, the worker uses `llm\` beside the exe, else
    `src-tauri/llm-runtime/`. stderr carries only llama.cpp's error lines.
- **Risk 8 and the laptop (LM13).**
  - Integrated cards use 256-token batches. With the experts on the processor, every chunk is a whole batch.
  - If a batch takes more than 5 s on the Radeon 740M, decision 3's 5-second kill would end the worker on Cancel.
    LM13 should time it.
  - The UHD 770 ran everything on the card, at 27 prompt and 7–8 output tokens/s, with 12.5 GB committed.
- **Not done here:** `lazy_mode` stays `OFF` and `moe_cache_*` stays 0 (neither was tried), and LM6 near the full
  context and LM8 still need measuring.

**Task 5 (2026-11-29):** Rust's commands, in `src-tauri/src/llm/commands.rs`, `host.rs` and `worker.rs`. The shapes,
the rules and the debug switches are in `reference/local-llm.md` (*The commands*). Nothing in `src/` changed, and
nothing ran against the real file (the fake worker covers the host). What changed from this file, and what later
tasks need:
- **The host is a state machine** (`host.rs`: inputs in, actions out, no processes or clocks), so every rule of
  decisions 3 and 14 has a unit test. `worker.rs` carries it out on one thread. `src-tauri/tests/llm_worker.rs` runs
  the built exe's fake worker through that driver.
- **`not-ready` is a new `LlmErrorKind`**, the app's own: not downloaded and checked, damaged, outdated, or being
  downloaded or removed. A processor without AVX2 is `no-card`, as the worker says it. Task 6 maps both (decision 13).
- **`llm_generate { requestId, device, request, onEvent }`.** `device` is the saved `llmDevice` or null; `request`
  has no paths (`deny_unknown_fields`). Rust caps `maxTokens` with `pack.json`'s `replyTokens` (structured with a
  `grammar`, else chat), so the page may ask for more. `onEvent` carries `waiting`, `loading`, `prompt`, `token`;
  the answer is `{ stop, usage, timings }` with the card, placement, `loadSec` and `loadedNow` for Settings' Timings.
- **Decided here:**
  - **A failed load fails every request waiting behind it** with the same error, so a queue of summaries doesn't
    load 14 GB again per session to fail the same way. A crash mid-request fails only that request.
  - **A request cancelled while the model loads ends at once,** and the load carries on for the next request.
  - **Remove is refused (`in-use`) while a request runs or waits,** as the speech pack's removal is during a run;
    otherwise it ends the idle worker and waits for it to exit (its memory map holds the file).
  - **A request for another card** (*Run on* changed) ends the idle worker and loads on the new one.
  - **`DESCRIBE_LLM_FAKE` doesn't make the pack ready,** unlike `DESCRIBE_STT_FAKE`. LM2 over CDP needs Gemma greyed
    out first, and the test server already serves a made-up `gemma.gguf` (Task 3).
  - **Also added:** a power request while a request runs (a summary can take ten minutes on the laptop), and
    `DESCRIBE_LLM_IDLE_SECS` (debug builds) to check LM10 without waiting ten minutes.
- **Decision 14's "same card"** compares the speech job's `device` with the card Gemma's `ready` named, both
  `{ name, nth }` among each engine's own cards (`gpu_index`). A transcription on the processor never ends Gemma.
- **Shared, not copied:** `stt::Slot`, `stt::worker::Stopper` and `hidden_command` are `pub(crate)`. The close guard
  and F5 in `lib.rs` include Gemma, and `stt_start` asks Gemma to make way.
- `npm run desktop:test` (220 unit tests and 6 integration tests), typecheck, lint, `npm test`, build and
  `verify:single-file` pass. `cargo check --release` too. The six `permissions/autogenerated/llm_*.toml` are generated
  by the build.

**Task 6 (2026-11-29):** the page's provider, in `src/providers/llm/local/`: `bridge.ts`, `format.ts`, `grammar.ts`,
`reply.ts`, `errors.ts`, `provider.ts` and `agent.ts`. The layout and the commands are in `reference/local-llm.md`
(*The page's provider*). No UI offers Gemma yet, and nothing ran against the real model except the grammar check
below. What changed from this file, and what Task 7 needs:
- **The type split landed here, with minimal fixes (the maintainer, 2026-11-29).**
  - `LlmProviderId` is `CloudLlmProviderId | 'local'`, with `isCloudLlmProvider()` in `domain/transcript.ts`.
  - Typed on `CloudLlmProviderId`: `PROVIDER_NAMES` (UI), `KeyDialog`'s prop, `TranslateDialog`, `TranslateButton`,
    `translation.ts`, `settings.translationProvider`, `pipeline.ts`'s `keyMissing`, `isKnownModel` and `verifyLlmKey`.
  - Where the project provider can now be `'local'`, only the key is skipped: `pipeline.ts` (`needsKey`, the run's
    key check), `chat.ts` (`needsKey`, `keyOf`), `AddToProjectDialog`, `SummariseDialog` and `ChatPane` (no key field,
    no data notice, no KeyDialog). The run's unreachable "no provider" branch now throws `unknown`, not a Claude key
    message. Everything else in decisions 11–13 is still Task 7's.
- **For Task 7: the factories take a fourth argument,** `local?: { device?, onActivity? }`. `device` is the saved
  `llmDevice`. `onActivity` hears `waiting`, `loading`, `reading { done, total }` and `writing`, for "Waiting for
  Gemma…" and "Loading Gemma…", so `AgentEvent` and the features don't change. `getLocalLlmBridge()` has `status`,
  `download`, `removeModel` and `lastTimings()` (Settings' Timings). `src/testing/localLlmBridge.ts` is a scriptable
  fake bridge.
- **Errors:** decision 13's table as drafted, plus `engine` (a grammar that doesn't parse, an unreadable message) as
  `unknown`: "Gemma had a problem on this computer. Try again." (a new draft). `gpu` names the card from the saved
  `device`, else the last request's card, else none. `ProviderError.opts.local` has the reason, `engine` included.
- **The goldens:** `scripts/make-gemma-fixtures.mjs` renders the pinned template with `@huggingface/jinja` (a dev
  dependency) into `fixtures/local-llm/golden/` (10 cases, ignored by Prettier as generated). All ten matched
  `format.ts` on the first run.
  - The renderer's `dictsort` ignores case, as Jinja's does, and `format.ts` sorts the same way.
  - **An error result goes in the template's `tool_responses` form,** as the mapping `{ error }`. `role: 'tool'` takes
    text only: a mapping there breaks the template in Jinja too.
  - **`strip_thinking` isn't copied:** our model text never holds thoughts. Copying it would cut transcript text that
    quotes a marker.
- **The grammars:**
  - Markers are GBNF token terminals (`<|"|>`, `<|tool_call>`, `<tool_call|>`), which b12840 supports
    (`llama-grammar.cpp`, `parse_token`).
  - **A call's string can't contain `<`,** so no special token can stand inside it. A search for `<` can't be written.
  - zod's `.int()` writes the safe integers' bounds, which are accepted. Any other bound, a pattern, a length, a union,
    a record, a tuple, a literal, an open object or a `$ref` throws.
  - `src/testing/gbnf.ts` is a small GBNF matcher, so the specs check what each grammar accepts and refuses, on the app's
    real schemas and tools.
  - `fixtures/local-llm/grammars/*.gbnf` are what `grammar.ts` writes (`UPDATE_GEMMA_GRAMMARS=1` rewrites them).
  - **Checked on the real file:** the new opt-in `cargo test -- --ignored the_pages_grammars` loads only the vocabulary
    and parses all three with llama.cpp, the lazy one with its trigger token. It passed on the maintainer's PC
    (2026-11-29). It added `Model::parses_grammar` (test-only) to `llama.rs`.
- **The room guard:** before a call, at least `LARGEST_RESULT_TOKENS` (6,000) must be left after the last request,
  its reply cap and the results since. After a call, the result's estimated tokens must fit, counted high (a token per
  3 characters, a token per CJK character). Otherwise the call throws `NO_ROOM`, which the loop returns to the model.
- **After tool results with thinking on,** the prompt opens the thought, so the reply starts inside it
  (`startsInThought`). A reply that never closes the thought gives an empty answer.
- **The web build has none of it.** `llm_generate`, `<|tool_call>`, `<|"|>`, `Gemma 4 (this computer)` and the
  provider's messages aren't in `dist/describe.html`. Each `local` case in `index.ts` sits behind `__DESKTOP__`. The
  modules do no work at import: the agent's conversation registry is made when first used, and nothing makes a `Set`
  or a `Symbol` at the top level. Task 8's markers can rely on this. "Gemma 4 on this computer" (the export's name)
  and "Gemma 4" (`projectModelLabel`) are in both builds, as decision 10 says.
- typecheck, lint, `npm test` (2,371), build, `verify:single-file`, `npm run test:e2e` (167) and `npm run
  desktop:test` (220 + 6) pass. One full e2e run had two specs fail under load
  (`a11y.e2e.ts:233`, `project-add.e2e.ts:490`). Both pass alone, and the next full run passed.

**Task 7 (2026-11-29):** the stores and the UI. Gemma can now be downloaded, removed and placed in Settings, chosen
in the project model list and as **This computer** in the Translate dialog, and used by translation, summaries and the
chat. Nothing ran against the real model; the desktop rows ran over CDP with the fake worker (below). What changed
from this file, and what later tasks need:
- **New:** `stores/localModel.ts` (the shape of `speechPack.ts`, with `ready` and `lastRun`), `LocalModelSection.vue`
  (the band, after *Transcribe on this computer*), `GemmaCredit.vue` (About), `OpenSettingsButton.vue`, and
  `providers/llm/local/credit.ts` (the credit, from `llm-pack/pack.json`). `main.ts` reads Gemma's status at launch,
  beside the speech pack's, so the model lists know whether it is ready.
- **The bridge keeps the last request's usage too** (`lastRun()` beside `lastTimings()`), so Settings' Timings show
  the tokens read, reused and written.
- **`downloadErrors.ts` takes the pack's wording** (`PackWording`): the speech texts are unchanged; Gemma's say
  "Gemma needs 14.4 GB", "Wait for Gemma to finish, then try again.", and so on.
- **Settings:** `translationProvider` accepts `'local'` (read as Claude in the web build); `llmDevice` (optional),
  `llmDeviceOptions` (cards only) and `checkedLlmDevice` (the saved card if listed, else the first dedicated card,
  else the first); `agentLimitsFor(model)` and `readingLevelsFor(model)`. `agentBudgetLimits` and `readingHours` in
  `features/agent/limits.ts` take the levels as an optional third argument; no prompt changed. **`readingHours`
  shows tenths below 5 hours** (Gemma's levels read 0.7, 1.5 and 2.2 h; whole hours would read 1, 1 and 2).
- **The stores:** translation, the pipeline and the chat pass `{ device: llmDevice, onActivity }` for `local`, and
  expose `gemma` (`'waiting' | 'loading' | null`). The pipeline's `stopsQueue` also stops on `opts.local` of
  `not-ready`, `no-card`, `memory` and `gpu`. The chat's `isLong` and limits follow its frozen model. Nothing falls
  back to a cloud model: Rust's `not-ready` comes back as the provider's error.
- **The texts as shipped** (drafts trimmed or added, D13):
  - The band's heading is **Gemma on this computer**. Missing: "Translates, summarises and answers questions
    without sending anything, using Google's Gemma 4." with **Download Gemma** ("14.4 GB from huggingface.co"). Ready:
    "Gemma is installed." with **Remove Gemma** ("Remove Gemma?" / "To use it again, you'll need to download it again
    (14.4 GB)."). Outdated, damaged and `cpu` have one line each, as the speech band's.
  - The model list: **Gemma 4 (download in Settings)** while not ready. The chat settings' hint with Gemma: "Per
    question. Higher takes longer." (nothing costs money).
  - The Translate dialog's note: "Download Gemma in Settings", visible only while the radio is disabled.
  - "Loading Gemma…" and "Waiting for Gemma…": in the Translate button's line, the pipeline's line (lower case after
    "Adding to project ·" or "Summarising 1 of 2 ·"), the chat's live status, and beside the chat's spinner.
  - **Open Settings** beside every failure with `fixIn: 'settings'`: the chat's answer and compaction, the summary
    pane, the pipeline's failure, the stopped queue's foot, and the translation's error. `JobStatus.vue` keeps its own.
  - About: translation and Analyse each gain one desktop-only sentence; Hugging Face is listed as "(speech models and
    Gemma)".
- **Changed from this file:** the model's credit is in About beside the speech models' (as `SpeechModelsCredit`), not
  in the band (decision 12 said the band; D13: one place for credits).
- **The web build has none of it.** Every new desktop text is a `__DESKTOP__ ? … : ''` constant or behind a
  desktop-only component; `dist/describe.html` has no "Download Gemma", "download in Settings", "Loading Gemma",
  "takes longer" or the About sentences. Task 8's markers can rely on this. The new `tests/e2e/gemma-web.e2e.ts`
  checks the web build offers Gemma nowhere.
- **Over CDP** (debug exe, a scratch WebView2 profile, `DESCRIBE_STT_FAKE_DEVICES` for one card, the stand-in server's
  8 MB test pack, `DESCRIBE_LLM_IDLE_SECS=6`; the script is gitignored scratch, as Phase 37's):
  - **LM2:** greyed out before the download; chosen after it; greyed again after **Remove**, still the saved choice; a
    chat question and **Summarise all** each say Gemma isn't downloaded, with **Open Settings**, and the queue stops at
    the first session. *Translate wasn't driven* (it needs a transcript on Output): its dialog can't choose Gemma
    while it isn't ready, which `TranslateDialog.spec.ts` covers.
  - **LM5:** **Stop** during an answer showed "Stopped" in about 20 ms; the next question answered.
  - **LM10:** the first question said "Loading Gemma…"; after the idle time the next did again. F5 while the model
    loaded cancelled the page's requests and the load carried on (decision 3), and a new question answered. *The close
    prompt wasn't run:* it is a native task dialog.
  - **LM11:** each message as in decision 13's table; **Summarise all** stopped at the first session on not ready,
    `no-card`, `memory` and `gpu`, and went on past `too-long` and `bad_output`; the chat's `too-long` names /compact;
    "Waiting for Gemma…" while a chat question waited behind a summary. Screen readers: the live regions carry the
    same lines (unit specs); not checked with Narrator.
- **For Task 8 or later:** the `gpu` message names no card when none is saved and no request has finished in this
  run (the fake run showed "The graphics card stopped while Gemma was working."). It could name
  `checkedLlmDevice`, but that needs the card list, which nothing asks for at launch.
- typecheck, lint, `npm test` (2,426), build, `verify:single-file`, `npm run test:e2e` (170) and `npm run
  desktop:test` (220 + 6) pass. One full e2e run failed `a11y.e2e.ts:233` under load again; it passes alone.

**Task 8 (2026-11-29):** the MSIX carries Gemma's engine in `llm\`, the desktop notices list it, and the web build's
check knows Gemma's markers. Nothing under `src/` or `src-tauri/` changed. What changed, and what Task 9 needs:
- **`pack-desktop.mjs`:** `checkEngine()` takes its runtime (`base`, the definition and its file name), so the same
  check covers the speech engines and `src-tauri/llm-runtime/`: `built.json` there, `llm-runtime.json`'s version,
  backend `vulkan`, its Vulkan SDK, and every file with its size and SHA-256. It stages them in `llm\`
  (`llm-runtime.json`'s `folder`, which must match `ENGINE_FOLDER` in `src-tauri/src/llm/commands.rs`). There's no
  switch to leave it out.
  - Checked by hand, each stopping before the build: no folder, no `built.json`, another SDK, the wrong backend,
    another version, a changed `ggml-vulkan.dll` and a missing `vcomp140.dll`. Each was run on a copy of the folder,
    and the original was put back unchanged.
- **The notices:** a `NATIVE_LLM` table beside `NATIVE_DESKTOP`, checked against `llm-runtime.json` (`b12840`, SDK
  `1.4.363.0`). Either one changing stops `make-notices.mjs` until the list is checked again. Both tables go through
  one `nativeEntries()`.
  - Entries, noted "in the language model engine": **llama.cpp** b12840 (its `LICENSE` is ggml's text, byte for byte,
    so it sits under ggml's licence), **Vulkan-Headers** and **SPIRV-Headers** of the same SDK (`ggml-vulkan`
    includes `vulkan.hpp`, `vulkan_core.h` and `spirv.hpp`, as the speech engine's does), and the MSVC and OpenMP
    runtimes. No new licence files.
  - **Not listed, on purpose:** llama.cpp's `vendor/` code (nlohmann/json, whose licence is in `licenses/`,
    cpp-httplib, miniaudio, stb, the hashes). Only `common/` and `tools/` use it, and the build turns both off.
    Nothing in `src/`, `include/` or `ggml/src/` includes it, and the five DLLs hold none of their names or copyright
    lines. Gemma's model part was Task 3's. `THIRD-PARTY-NOTICES.txt` is unchanged.
- **`verify-single-file.mjs`:** `TAURI_MARKERS` gains `llm_generate`, `llm_download`, `gemma-4-26B_q4_0-it.gguf` and
  `Download Gemma`, as planned. Each is in `dist-desktop/` and not in `dist/describe.html`. A copy of the HTML file
  with two of them planted fails the check. "Gemma 4" and "Gemma 4 on this computer" aren't markers (decision 10).
- **LM12, the agent's half** (in desktop.md's *Size* and log):
  - The MSIX is **37.7 MB** (39,479,851 bytes), against 21.3 MB (22,327,449) from the same tree without `llm\`.
    Installed, it's 115.8 MB against 66.1 MB.
  - All 28 engine files are inside with their `built.json` hashes: 9 beside the exe, 10 in `vulkan\`, 9 in `llm\`.
    No `ggml*.dll` in `llm\` is byte-identical to a speech engine's.
  - The staged release exe, with no `--engine`, loads `llm\` from beside it. `--llm-worker --template` printed the
    fixture's template byte for byte. `--probe` ran Gemma on the RTX 2070 SUPER (experts on the processor, 2.1 s load
    from a warm file cache, 169 prompt and 20 output tokens/s, cached prefix on the warm run).
  - **Still the maintainer's:** the Windows App Certification Kit on this MSIX, and installing it. `npm run
    desktop:pack` makes it again. The agent restored the earlier `release/DeScribe-v1.4.0-x64.msix` (2026-11-22)
    after measuring, so the new one isn't in `release/`.
- **For Task 9:** desktop.md's `desktop:pack` row and *What `pack-desktop.mjs` stages* now name `llm\`. Its Phase 37
  line "In the MSIX: …" (under *On the graphics card*) and AGENTS.md's `desktop:pack` row still name only the speech
  engines. The MSIX manifest and the CSP didn't change.
- typecheck, lint, `npm test` (2,426), `notices --check` (both forms), build, `verify:single-file`, `npm run
  desktop:test` (220 + 6) pass. `npm run test:e2e`: 169 passed, and `a11y.e2e.ts:233` failed under load again. It
  passes alone.

**Task 9 (2026-11-29):** the docs. Only Markdown changed. Nothing ran on a card: the maintainer chose docs only, so LM
rows nobody has run are recorded as *not run*, with the reason. What was written, and what the next agent or the
maintainer needs:
- **AGENTS.md:** the Desktop row (`llm\`, the worker), `desktop:llm-runtime`, `desktop:fetch-models -- --llm`,
  `desktop:pack` with `llm\`, and hard rule 2 (both `pack.json` lists; Gemma has no host). Rule 4 is unchanged: the
  layering didn't change.
- **DECISIONS.md D64:** what the build found and changed from this file, from Tasks 2–8's Handoffs.
- **reference/local-llm.md:** as built. The stale *Task 4 decides* lines now say what the worker does (`crate::dll`,
  not `libloading`; `lazy_mode` `OFF`; `no_host`; `no_alloc` and `moe_cache_*` unused; timings from `generate.rs`).
  New: *The page's UI and stores (Task 7)* and *The measurements (LM3–LM8, LM13)*.
- **reference/desktop.md:** a *Gemma on this computer (Phase 40)* section with the commands, the switches and the
  **LM1–LM13 table**; the command count (fifteen; it had read "eight" since Phase 37 added `stt_devices`); `llm\` in Phase 37's MSIX
  line; and the Store's Phase 40 rows, with drafts for the description and the certification note under *Input for
  Phase 25*.
- **reference/llm-providers.md:** the Gemma section (caps, room guard, usage, the `engine` message), the desktop
  app's three extra clauses in the data-flow statement (quoted from `SettingsView.vue`), and a verification row M1.
- **PRIVACY.md** (dated 29 November 2026), **USER_GUIDE.md** (a *Gemma on this computer (Windows app)* subsection
  under §6, the Model paragraph, §9, and a troubleshooting row for each of `errors.ts`'s messages), **RELEASING.md**
  (*The desktop app's model packs*: a new Gemma file, its template, a new llama.cpp tag), **TESTING.md** (Gemma's opt-in
  tests and LM1–LM13), **ROADMAP.md** (§2, §5's layout, the status row).
- **Also, beyond this task's list:** a CHANGELOG *Unreleased → Added* entry for Gemma, since a release needs one.
- **The User Guide's speed line** gives the plan's estimate for a laptop's built-in graphics (5–12 minutes for a
  summary of an hour), marked as an estimate (D55's rule), until LM13 has the laptop's numbers.
- **A correction to *Required tests*:** the opt-in cargo tests read the file from `.llm-pack/` (`run.rs`'s `real()`),
  not from `DESCRIBE_LLM_PACK_DIR`. TESTING.md says so.
- **Still open, for the maintainer:**
  - LM3, LM4, LM5's real questions, LM6 near the full context, LM7 in the app, LM8's memory, LM9, LM10's close
    prompt and LM11 with Narrator;
  - the certification kit for LM12, and LM13 on the work laptop;
  - submitting desktop.md's Store wording.
  - The acceptance criteria for real use, the download's Cancel and resume with the real file, the screen reader and
    the Definition of Done's commit stay unticked until then.
- `npm run lint` passes (Prettier included) after these edits.

### Fix: the download seemed to stop at "14.4 GB of 14.4 GB" (2026-11-29)

- **Cause:** once the file is in, `packs::download` hashes all 14.4 GB before naming it. The page wasn't told, and
  Cancel did nothing until the hash was done. In a debug build `sha2` ran unoptimised (about 85 MB/s, so about three
  minutes); release runs at about 2.5 GB/s, but a slow disk still makes the check take a minute or more.
- **Fixed:** `src-tauri/Cargo.toml` builds `sha2` with `opt-level = 3` in the dev profile. `files::sha256_with` reports
  each megabyte hashed and stops when asked. `download::Report` carries `checked` while a file is hashed, and the page
  gets it as `checkedBytes` (left out otherwise). Cancel ends the check and keeps the whole `.part`, so the next attempt
  only checks it. Gemma's band shows *Checking the download…* with the check on the bar, and announces it once.
- **Speech pack:** its bridge ignores `checkedBytes`, so its band is unchanged. Its files are small enough that the
  check is quick.
- **Not checked yet:** a real 14.4 GB check in the app (Cancel during it, then Download again).

### Speed: the last layers' experts on a dedicated card (2026-11-29)

- **Why:** a 37-minute interview's summary felt slow, with the RTX 2070 SUPER at 13 %. With the experts on the
  processor, writing waits on the processor reading them from RAM.
- **Measured first** with new `--probe` switches (`--card-experts`, `--kv`, `--threads`, `--threads-batch`,
  `--moe-cache-*`, `--reply-tokens`). The table is in local-llm.md, *Speeding up the RTX*.
- **Shipped:** `placement.rs` gives a dedicated card the last layers' experts (all but `ffn_down_exps`), as many as fit
  with `CARD_EXPERTS_HEADROOM` (768 MiB) left beyond the estimates. `Budget.cardExpertLayers` reports it (Rust only;
  the page doesn't read `Budget`). On the RTX: 8 layers, writing about 21 → 24 tokens/s, reading 237 → 255 (D64).
- **Not shipped:** 8 writing / 16 reading threads (+4–7 %, near the noise, and only measured on a 13700K), a q8_0 KV
  cache and llama.cpp's MoE cache (no gain).
- **Still open:** the app with other programs holding card memory, LM8 (Gemma now leaves less of the card for a
  transcription that starts while it works), and showing the layer count in Settings' Timings if it helps support.

### Speed: the grammar checks the token drawn (2026-11-30)

- **Found:** the same summary, re-run after the change above, wrote 2,042 tokens at 9.7 tokens/s. The probe's new
  `--grammar-file` (llama.cpp's `json.gbnf`) showed why: 8.6 tokens/s with the grammar, 23.7 without. The grammar ran
  first in the chain, over all 262,144 tokens, for each token written.
- **Fixed** in `llama.rs`: the chain draws, the grammar checks that token, and only a refused token is redrawn with
  the grammar over the whole vocabulary (D64, local-llm.md *Samplers*). The opt-in real-file tests pass, the grammar's
  included.
- **Open: experts on the card with other programs running.** ggml's free memory for the card stayed at about
  7,430 MiB while `nvidia-smi` showed other programs' use go from 0.8 to 1.6 GB. With Chrome, Rider and Spotify open,
  8 layers wrote anywhere from 15.8 to 22.2 tokens/s, against about 19 with none. Placement needs the card's real use
  (Task Manager's figure, from the GPU performance counters) before it can be trusted, or the layers should stay off.

### Speed: the card's real use decides the layers (2026-11-30)

- **Done:** `src-tauri/src/llm/card_use.rs` reads the card's dedicated memory in use by every program: DXGI for the
  adapter's LUID, matched to ggml's card by name, then PDH's `GPU Adapter Memory` counter. Placement's budget for a
  dedicated card is now ggml's free memory capped by the total less that use. When it can't be read, no experts go
  on the card. New `windows` features: `Win32_Graphics_Dxgi` and `Win32_System_Performance` (no new crate).
- **Measured:** on the busy PC (about 1.35 GB in use), 6 layers and 21.1–21.6 tokens/s with a JSON grammar, steady,
  where 8 fixed layers swung from 15.8 to 22.2. The counter matched `nvidia-smi` within a few MiB.
- **Not checked yet:** a quiet run, the summary in the app, and the MSIX (the packaged worker reading the counters).
- **Then (same day):** in the app the summary wrote 18.9 tokens/s (busy) and 16.4 (quiet, 8 layers), below the
  probe. The probe now reads real text (`--prompt-file`) and reports the grammar's refusals; with real prose 8 layers
  still wrote 21–22 against 19 with none. Settings → Timings now shows "Experts on the processor, except the last
  8 layers'" and, when there were any, "Redrawn: N tokens the format refused" (`cardExpertLayers` and
  `grammarRefusals` in the result's timings). The next in-app runs decide whether the gap is the grammar's refusals,
  the card or the processor's other work.
