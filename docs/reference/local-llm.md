# Gemma on this computer (llama.cpp, Vulkan): reference for DeScribe

*Started 2026-11-28 in Phase 40, Task 2 ([the phase file](../phases/40-local-llm.md)); as built on 2026-11-29
(DECISIONS.md D63, D64). This file has the model file (Task 3), the engine (Task 2), the worker, the chat template,
placement and the context's memory (Task 4), the commands (Task 5), the page's provider (Task 6) and its stores and UI
(Task 7). The [measurements](#the-measurements-lm3lm8-lm13) say which LM rows have numbers and which wait for the
maintainer. The checklist itself is in [desktop.md](desktop.md#gemma-on-this-computer-phase-40).*

## The file

Google's own quantisation-aware-trained Q4_0 file of the instruction-tuned model, text only (the phase's decision 1).
`src-tauri/llm-pack/pack.json` lists it, and Rust compiles that list into the exe.

| | |
|---|---|
| **Repository** | [`google/gemma-4-26B-A4B-it-qat-q4_0-gguf`](https://huggingface.co/google/gemma-4-26B-A4B-it-qat-q4_0-gguf) |
| **Commit** | `d1c082be9cf3c8a514acf63b8761f4b41935842e` (`sha` from the model API, 2026-11-29) |
| **File** | `gemma-4-26B_q4_0-it.gguf`: 14,439,363,584 bytes |
| **SHA-256** | `3eca3b8f6d7baf218a7dd6bba5fb59a56ee25fe2d567b6f5f589b4f697eca51d` (the file's `lfs.oid` in the tree at that commit, and the resolve's `X-Linked-ETag`) |
| **Not listed** | `gemma-4-26B-it-mmproj.gguf` (1,194,828,160 bytes), the image projector: DeScribe sends no images |
| **Pack id** | `google-gemma-4-26b-a4b-it-q4_0-1`, version `1.0.0`. A new file means a new id (RELEASING.md, Task 9); the model id the page saves (`gemma-4-26b-a4b`) stays |
| **Context and caps** | `contextTokens` 65,536; `replyTokens` 16,384 structured, 8,192 a chat request (decision 6). `LOCAL_MODEL` repeats them (Task 6) |

### Checked signed out (2026-11-29, Task 3)

- **Not gated:** the model API answers `gated: false`, `private: false`, `disabled: false`.
- **Downloads without a token:** `curl.exe -I` on the pinned resolve URL, with no token or cookie, answers `302 Found`
  to `us.aws.cdn.hf.co`, with `X-Repo-Commit` the pinned commit, `X-Linked-Size` the file's bytes and
  `Accept-Ranges: bytes`. `X-HF-Warning` only asks unauthenticated clients to set a token for higher rate limits.
- **Licence:** the card's metadata says `license: apache-2.0`, and `license_link` is
  `https://ai.google.dev/gemma/docs/gemma_4_license`. That link answers `301` to `https://gemma.ai/resources/apache-2/`,
  which has the Apache License 2.0 text and nothing added. The Gemma Terms of Use (`gemma.ai/resources/terms/`, last
  modified 2026-04-01) cover the Gemma models in its Appendix and send Gemma 4 to its own licence page; Gemma 4 isn't
  listed. The Prohibited Use Policy (2024-02-21) reaches users only through those terms. So the file ships under plain
  Apache 2.0 (D50's condition).
- **No `NOTICE`:** the repository has `.gitattributes`, `README.md` and the two `.gguf` files. Apache 2.0 §4(d) asks
  for nothing more than the licence's text, which the desktop notices carry
  (`scripts/notices/models/Apache-2.0.txt`).

### Where it's kept, and the switches

- **The folder:** the package's `LocalCache\llm-pack\<pack id>\`, or `%LOCALAPPDATA%\io.github.danielbird.describe\llm-pack\<pack id>\`
  unpackaged, beside `speech-pack\` and separate from it.
- **The shared code:** `src-tauri/src/packs/`. Both packs share the check (`files.rs`), the download
  (`download.rs`) and their tests. `speech.rs` and `llm.rs` hold each pack's list and `Place`: its folder, kind,
  switches and margin.
- **Kinds:** each receipt names its pack's kind (`"speech"` or `"llm"`), and a receipt without one is the speech pack's
  (Phase 35 wrote none). A pack treats as its own leftovers only the folders whose receipt is of its kind, so the
  speech pack's clean-up or **Remove** never touches Gemma's file, and Gemma's never touches the speech models, even
  if both roots were one folder.
- **Free space:** a download starts only when the drive has the bytes the files still need plus the pack's margin:
  1 GB for Gemma, 100 MB for the speech models. A `.part`'s bytes count as already there, so a resumed download isn't
  refused for room it already has. Otherwise `disk` before any request.
- **Debug builds:** `DESCRIBE_LLM_PACK_DIR` replaces the root, and `DESCRIBE_LLM_PACK_TEST_LIST` the list (with plain
  HTTP to 127.0.0.1 allowed while it's in use), as the speech pack's switches do. `scripts/speech-pack-test-server.mjs`
  serves a made-up 8 MB `gemma.gguf` and writes `.speech-pack-test/test-llm-pack.json` for it.
- **The real file for a debug build:** `npm run desktop:fetch-models -- --llm` downloads and checks it into
  `.llm-pack/<pack id>/` (gitignored), and `--from <folder>` copies a verified one instead.

## The engine

llama.cpp, built from source at a pinned release tag for Vulkan, shipped in its own `llm\` folder beside
`describe.exe` (the phase's decision 2). `src-tauri/llm-runtime.json` defines it; `npm run desktop:llm-runtime`
(`scripts/build-llm-runtime.ps1`) builds it into `src-tauri/llm-runtime/` (gitignored).

### The pin

| | |
|---|---|
| **Tag** | `b12840`, the newest release on 2026-11-28 when Task 2 started (the phase was planned on b12833) |
| **Commit** | `115deee8ecfbbacb1ab8a6137b62aac1f2f0724d` (a lightweight tag) |
| **Vulkan SDK** | 1.4.363.0, the one `stt-runtime.json` pins; b12840 builds with it |
| **MSVC** | Toolset 14.44.35207 (the newest installed, through `vcvars64.bat -vcvars_ver`), redistributable 14.44.35112 |

### Prerequisites

The speech engines' ([local-stt.md, Prerequisites](local-stt.md#prerequisites)): Visual Studio 2022 with the C++
tools, CMake, Ninja, git, the LunarG Vulkan SDK and `dumpbin`. Nothing else: ggml is in llama.cpp's tree, so there
are no submodules and no vcpkg. At b12840 `ggml-vulkan` needs `find_package(SPIRV-Headers CONFIG)`, which the SDK has
in `Lib\cmake\SPIRV-Headers\`; the script passes `-DCMAKE_PREFIX_PATH=%VULKAN_SDK%` so CMake finds it.

### The build

The flags are in `llm-runtime.json`, each passed explicitly so a default that changes in a later tag can't turn one
back; the script refuses a definition, or a `CMakeCache.txt`, that differs.

| Flags | Why |
|---|---|
| `GGML_NATIVE=OFF`; SSE4.2, AVX, AVX2, FMA, F16C, BMI2 on; AVX-VNNI, AVX-512 off | The speech engines' CPU set (the work laptop's), for the experts that run on the processor (decision 5) |
| `GGML_VULKAN=ON`, `GGML_CUDA=OFF` | The card through Vulkan only (D58) |
| `GGML_BACKEND_DL=OFF`, `GGML_CPU_ALL_VARIANTS=OFF`, `BUILD_SHARED_LIBS=ON` | One set of DLLs, linked to each other, as D58's engines |
| `GGML_OPENMP=ON` | As the speech engines; `ggml-cpu.dll` then imports `vcomp140.dll`, which ships |
| `LLAMA_BUILD_{COMMON,TESTS,TOOLS,EXAMPLES,SERVER,APP}=OFF`, `LLAMA_OPENSSL=OFF` | Only `llama.dll` and ggml: no server, no HTTP, no downloader (`LLAMA_CURL` is deprecated at b12840 and not passed) |
| `GGML_CPU_REPACK` (default ON) | Left on at build time: the worker turns repacking off at load (`use_extra_bufts = false`, below), so the choice stays Task 4's |

**Built on the maintainer's PC, 2026-11-28 (the agent):** configure and build in **2.9 minutes** (421 Ninja steps,
most of them the Vulkan shaders). CMake printed only its ASM policy notice and "ccache not found", the compiler only
warnings. `-From .llm-runtime-build\build-vulkan\bin` copies the same build with the same hashes.

| File | Bytes |
|---|---|
| `llama.dll` | 3,523,584 |
| `ggml.dll` | 60,928 |
| `ggml-base.dll` | 718,336 |
| `ggml-cpu.dll` | 1,114,624 |
| `ggml-vulkan.dll` | 45,791,232 |
| `msvcp140.dll`, `vcruntime140.dll`, `vcruntime140_1.dll`, `vcomp140.dll` | 925,216 together |
| **In all** (9 files) | **52,133,920 (49.7 MB)** |

`built.json` beside them has each file's SHA-256, which Task 8's `pack-desktop.mjs` check reads.

**Imports** (`dumpbin /dependents`, checked by the script), beyond Windows' own (`kernel32`, `advapi32`, the
`api-ms-win-crt-*` sets) and the MSVC runtime:

- `llama.dll` → `ggml.dll`, `ggml-base.dll`
- `ggml.dll` → `ggml-cpu.dll`, **`ggml-vulkan.dll`**, `ggml-base.dll`
- `ggml-vulkan.dll` → `ggml-base.dll`, **`vulkan-1.dll`** (the driver's, never shipped)
- `ggml-cpu.dll` → `ggml-base.dll`, `vcomp140.dll`; `ggml-base.dll` → `vcomp140.dll` too

So, as for the speech engine's Vulkan build, the whole engine fails to load without a Vulkan driver: `llm_status`
and the worker must treat a load failure as `no-card`, not a crash.

## The pinned API (b12840)

Read from `include/llama.h`, `ggml/include/ggml-backend.h` and `ggml/include/ggml-cpu.h` at the pinned commit (in
`.llm-runtime-build\llama.cpp\` after a build), not master. What Task 4's worker uses. The worker loads these through
`crate::dll` (`LoadLibraryExW` and `GetProcAddress`, as the speech engine; no `libloading`), so its `#[repr(C)]`
structs must follow the header's field order **at this tag**; any update of the tag re-reads them. `llama.rs` tests
their sizes and offsets.

### Model and context

| Function | Signature |
|---|---|
| `llama_backend_init` / `llama_backend_free` | `void (void)` |
| `llama_log_set` | `void (ggml_log_callback, void * user_data)`: the worker sends llama.cpp's log nowhere that holds text (decision 3's "no prompt or reply text in a log") |
| `llama_model_default_params` | `struct llama_model_params (void)` |
| `llama_model_load_from_file` | `struct llama_model * (const char * path_model, struct llama_model_params)` |
| `llama_model_free` | `void (struct llama_model *)` |
| `llama_model_get_vocab` | `const struct llama_vocab * (const struct llama_model *)` |
| `llama_model_chat_template` | `const char * (const struct llama_model *, const char * name)`: `name = NULL` for the default template (`--llm-worker --template`) |
| `llama_model_n_ctx_train`, `llama_model_n_swa` | `int32_t (const struct llama_model *)` |
| `llama_model_size`, `llama_model_n_params` | `uint64_t (const struct llama_model *)` |
| `llama_model_desc`, `llama_model_meta_val_str` | `int32_t (model, [key,] char * buf, size_t buf_size)` |
| `llama_context_default_params` | `struct llama_context_params (void)` |
| `llama_init_from_model` | `struct llama_context * (struct llama_model *, struct llama_context_params)` |
| `llama_free` | `void (struct llama_context *)` |
| `llama_n_ctx`, `llama_n_batch`, `llama_n_ubatch` | `uint32_t (const struct llama_context *)` |
| `llama_set_abort_callback` | `void (struct llama_context *, ggml_abort_callback, void * data)` |
| `llama_synchronize` | `void (struct llama_context *)` |
| `llama_supports_mmap`, `llama_supports_gpu_offload` | `bool (void)` |

**`llama_model_params`**, in order: `devices` (`ggml_backend_dev_t *`, NULL-terminated), `tensor_buft_overrides`
(`const struct llama_model_tensor_buft_override *`, NULL-terminated `{ const char * pattern; ggml_backend_buffer_type_t
buft; }`), `n_gpu_layers` (`int32_t`, negative = all), `split_mode` (enum; `LLAMA_SPLIT_MODE_NONE = 0` for one card),
`load_mode` (enum), `lazy_mode` (enum), `main_gpu` (`int32_t`), `tensor_split` (`const float *`),
`progress_callback` and its `void *` user data, `kv_overrides`, then the booleans together: `vocab_only`,
`check_tensors`, `use_extra_bufts`, `no_host`, `no_alloc`, `load_mtp`.

- **`load_mode`** (`enum llama_load_mode`): `AUTO = -1`, `NONE = 0`, `MMAP = 1`, `MLOCK = 2`, `MMAP_MLOCK = 3`,
  `DIRECT_IO = 4`. The worker passes **`LLAMA_LOAD_MODE_MMAP`** (decision 5), not `AUTO`.
- **`lazy_mode`** (`enum llama_lazy_mode`): `OFF = 0`, `AUTO = 1` (lazy only for marked tensors over 4 GiB; needs
  mmap), `ON = 2`. New since the plan was written. The worker passes **`OFF`**; the others weren't tried.
- **`use_extra_bufts`**: "use extra buffer types (used for weight repacking)". **`false`** keeps ggml-cpu from copying
  the Q4_0 experts into its interleaved layout, so they stay backed by the memory map (decision 5, risk 1).
- **`no_host`**: the worker passes **`true`**, so the experts on the processor stay in plain memory-mapped buffers,
  not the card's pinned host memory ([Placement and memory](#placement-and-memory-task-4-part-of-lm6)).
- **`no_alloc`**: "only load metadata and simulate memory allocations". **Not used:** the dry run reports through
  `llama_get_memory_breakdown`, a C++ map in `src/llama-ext.h` that Rust can't call, so placement reads the file's
  header itself (`gguf.rs`).

**`llama_context_params`**, in order: `n_ctx`, `n_batch`, `n_ubatch`, `n_seq_max`, `n_rs_seq`, `n_outputs_max`,
`n_outputs_max_per_seq` (all `uint32_t`), `n_threads`, `n_threads_batch` (`int32_t`), `ctx_type`,
`rope_scaling_type`, `pooling_type`, `attention_type`, `flash_attn_type` (enums), six RoPE/YaRN floats and
`yarn_orig_ctx`, `cb_eval` and its data, `type_k`, `type_v` (`enum ggml_type`), `moe_cache_size` (`size_t`),
`moe_cache_cpu_share` (`float`), `abort_callback` and its data, the booleans `embeddings`, `offload_kqv`, `no_perf`,
`op_offload`, `swa_full`, `kv_unified`, then `samplers` (`struct llama_sampler_seq_config *`), `n_samplers`
(`size_t`) and `ctx_other` (`struct llama_context *`).

- **`flash_attn_type`**: `AUTO = -1`, `DISABLED = 0`, `ENABLED = 1`.
- **`swa_full`**: a full-size cache for the sliding-window layers (decision 9's second way). **It defaults to `true`
  at b12840** (`llama_context_default_params`), so the worker sets it to `false` (Task 4).
- **`moe_cache_size`, `moe_cache_cpu_share`** (*experimental*): a device cache for experts kept in host memory. New
  since the plan; it bears on placement's option 2. **Left at 0:** not tried.
- **The abort callback** "currently works only with CPU execution", says the header. So on the card a cancel is seen
  between `llama_process` calls, not inside one: the worker reads the prompt in chunks so that the 5-second cancel
  (decision 3) holds ([The worker](#the-worker-task-4)).

### Tokens

| Function | Signature |
|---|---|
| `llama_tokenize` | `int32_t (const struct llama_vocab *, const char * text, int32_t text_len, llama_token * tokens, int32_t n_tokens_max, bool add_special, bool parse_special)`; negative = the count needed. **`parse_special = false`** for transcript text, `true` only for the template's markers (decision 7) |
| `llama_token_to_piece` | `int32_t (const struct llama_vocab *, llama_token, char * buf, int32_t length, int32_t lstrip, bool special)`; no NUL written |
| `llama_vocab_get_attr` | `enum llama_token_attr (const struct llama_vocab *, llama_token)`; `LLAMA_TOKEN_ATTR_CONTROL = 1 << 3`, `USER_DEFINED = 1 << 4` |
| `llama_vocab_is_eog`, `llama_vocab_is_control` | `bool (const struct llama_vocab *, llama_token)`: the end of the turn, and the `special` flag on `token` events (decision 7) |
| `llama_vocab_eos` | `llama_token (const struct llama_vocab *)` |

### Decoding: `llama_process` and the extended batch

At b12840 **`llama_decode`, `llama_encode`, `llama_batch_get_one`, `llama_batch_init` and `llama_batch_free` are all
`DEPRECATED`**. Their replacement:

| Function | Signature |
|---|---|
| `llama_batch_ext_init` / `_free` / `_clear` | `struct llama_batch_ext * (struct llama_context *)`; `void (struct llama_batch_ext *)` |
| `llama_batch_ext_add_token` | `int32_t (batch, llama_seq_id, llama_token)`: the index, or `-1` full, `-2` invalid token, `-3` invalid sequence |
| `llama_batch_ext_set_pos` | `bool (batch, int32_t idx, const llama_pos * pos)`: positions are the caller's (no automatic tracking) |
| `llama_batch_ext_set_output_logits` | `bool (batch, int32_t idx, bool value)`: on for the last prompt token and each generated one |
| `llama_process` | `int32_t (struct llama_context *, enum llama_process_type, struct llama_batch_ext *)` with `LLAMA_PROCESS_TYPE_DECODE` (`= 1`; `ENCODE = 0`) |
| `llama_get_logits_ith` | `float * (struct llama_context *, int32_t i)` |

`llama_process` returns what `llama_decode` did: `0` success; `1` no KV slot (smaller batch or larger context);
`2` aborted (processed micro-batches stay in memory); `-1` invalid batch; `< -1` fatal (processed micro-batches stay).
After `2` or a fatal error the worker reads `llama_memory_seq_pos_max` to know what is cached.

### Memory and prefix reuse (decision 9)

| Function | Signature |
|---|---|
| `llama_get_memory` | `llama_memory_t (const struct llama_context *)` |
| `llama_memory_clear` | `void (llama_memory_t, bool data)` |
| `llama_memory_seq_rm` | `bool (llama_memory_t, llama_seq_id, llama_pos p0, llama_pos p1)`: removes `[p0, p1)`; **false if a partial removal can't be done** (the sliding-window layers' case) |
| `llama_memory_seq_pos_min` / `_max` | `llama_pos (llama_memory_t, llama_seq_id)`; `-1` when empty |
| `llama_memory_can_shift` | `bool (llama_memory_t)` |
| `llama_state_seq_get_size_ext` | `size_t (ctx, llama_seq_id, llama_state_seq_flags)` |
| `llama_state_seq_get_data_ext` | `size_t (ctx, uint8_t * dst, size_t size, llama_seq_id, llama_state_seq_flags)` |
| `llama_state_seq_set_data_ext` | `size_t (ctx, const uint8_t * src, size_t size, llama_seq_id dest, llama_state_seq_flags)` |

Flags: `LLAMA_STATE_SEQ_FLAGS_NONE = 0`, **`LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY = 1`** ("work only with partial
states, such as SWA KV cache", also kept as `_SWA_ONLY`), `LLAMA_STATE_SEQ_FLAGS_ON_DEVICE = 2` (keeps the copy on
the card; getting a new one invalidates the last). **So decision 9's preferred way, a checkpoint of the window layers'
cache where the newest turn begins, is available at this tag**: `get_data_ext` with `PARTIAL_ONLY` (and perhaps
`ON_DEVICE`) after the shared prefix, `set_data_ext` to restore it, then `llama_memory_seq_rm` from that point on the
full-attention layers. `swa_full` is the fallback. Task 4 confirms it on the real file and LM7 measures it.

### Samplers

| Function | Signature |
|---|---|
| `llama_sampler_chain_default_params` | `struct llama_sampler_chain_params (void)` (`{ bool no_perf; }`) |
| `llama_sampler_chain_init` / `_add` | `struct llama_sampler * (struct llama_sampler_chain_params)`; `void (chain, struct llama_sampler *)`, the chain owns what's added |
| `llama_sampler_init_top_k` / `_top_p` / `_temp` / `_dist` | `(int32_t k)`, `(float p, size_t min_keep)`, `(float t)`, `(uint32_t seed)`: the card's 64, 0.95, 1.0 |
| `llama_sampler_init_grammar` | `(const struct llama_vocab *, const char * grammar_str, const char * grammar_root)`; NULL if the grammar doesn't parse |
| `llama_sampler_init_grammar_lazy_patterns` | `(vocab, grammar_str, grammar_root, const char ** trigger_patterns, size_t n, const llama_token * trigger_tokens, size_t n)`: the tool call's grammar, triggered by the call marker's token (decision 9) |
| `llama_sampler_sample` | `llama_token (struct llama_sampler *, struct llama_context *, int32_t idx)` |
| `llama_sampler_accept` / `_reset` / `_free` | `void (struct llama_sampler *[, llama_token])` |

### Timings

`llama_perf_context` → `struct llama_perf_context_data { double t_start_ms, t_load_ms, t_p_eval_ms, t_eval_ms;
int32_t n_p_eval, n_eval, n_reused, n_reallocs_same, n_reallocs_diff; }`; `llama_perf_context_reset`. **Not
bound:** the worker measures the same times itself in `generate.rs`, so Settings' Timings (decision 12) need no other
binding.

### ggml's devices

From `ggml-backend.h` and `ggml-cpu.h`; which DLL exports each is below.

| Function | Signature |
|---|---|
| `ggml_backend_dev_count` / `_get` | `size_t (void)`; `ggml_backend_dev_t (size_t index)` |
| `ggml_backend_dev_name` / `_description` | `const char * (ggml_backend_dev_t)` |
| `ggml_backend_dev_type` | `enum ggml_backend_dev_type (ggml_backend_dev_t)`: `CPU = 0`, `GPU = 1`, `IGPU = 2`, `ACCEL = 3`, `META = 4` |
| `ggml_backend_dev_memory` | `void (ggml_backend_dev_t, size_t * free, size_t * total)` |
| `ggml_backend_dev_get_props` | `void (ggml_backend_dev_t, struct ggml_backend_dev_props *)`: name, description, free, total, type, `device_id` (PCI bus id or NULL), caps |
| `ggml_backend_dev_buffer_type` | `ggml_backend_buffer_type_t (ggml_backend_dev_t)` |
| `ggml_backend_cpu_buffer_type` | `ggml_backend_buffer_type_t (void)`: **the plain CPU buffer type for the experts' override** (`ffn_.*_exps`), not an extra (repacking) one |

**Which DLL exports what** (`dumpbin /exports`, as Phase 37 found for the speech engine's ggml): `llama.dll` the
`llama_*` functions (268 exports); `ggml.dll` only the registry, `ggml_backend_dev_count` and `ggml_backend_dev_get`
(16 exports); **`ggml-base.dll` the device functions** (`ggml_backend_dev_name`, `_description`, `_type`, `_memory`,
`_get_props`, `_buffer_type`) and `ggml_backend_cpu_buffer_type`. `llama.rs` (Task 4) loads all three from the
engine folder.

## The chat template (Task 4)

`fixtures/local-llm/chat-template.jinja` is the file's own template, byte for byte, as
`describe.exe --llm-worker --template <gguf>` prints it (`llama_model_chat_template(model, NULL)`). It is 18,683 bytes,
SHA-256 `ae53464bf3be25802b3a5b37def7fd89667067d7577049b3b2d74c4d8de4c6d4`. It is inside the pinned file, so it can't
change under the app. A new file means a new template to check (Task 6's goldens).

- **It is newer than llama.cpp's own copy** (`models/templates/google-gemma-4-31B-it.jinja` at b12840). Its header
  calls it the "Google Gemma 4 Canonical Chat Template", published 2026-07-09, with fixes to tool-calling loops, turn
  endings and the order of thinking. The goldens are made from this one, not from llama.cpp's copy.
- **Its markers** are all special tokens in the vocabulary:

  | Marker | What it wraps |
  |---|---|
  | `<\|turn>` … `<turn\|>` | a turn |
  | `<\|channel>thought\n` … `<channel\|>` | a thought |
  | `<\|think\|>` | turns thinking on, at the start of the system prompt |
  | `<\|tool>` … `<tool\|>` | tool declarations |
  | `<\|tool_call>call:NAME{…}<tool_call\|>` | a call |
  | `<\|tool_response>` … `<tool_response\|>` | a result |
  | `<\|"\|>` | a string inside a declaration or a call |

- **A call's arguments aren't JSON.** They are `key:value` pairs, with strings between `<|"|>` tokens. Task 6's lazy
  grammar and parser follow the template's `format_argument` macro.
- `<|tool_response>` ends generation: llama.cpp lists it as an end for Gemma 4 (`llama-vocab.cpp`). So a turn that
  calls a tool stops after `<tool_call|>`.
- **The model can write a marker itself.** Tokenising with special tokens off keeps a transcript's `<|tool_call>` as
  text in the prompt (21 ordinary tokens on the real file). Asked to repeat such text, though, Gemma wrote a real
  `<|tool_call>` special token in its reply (2026-11-29, over stdin). The grammars bound what follows: structured output
  can't contain it, and in the chat the lazy grammar holds the call to a listed tool, all of which only read. Task 6
  still reads calls only from special tokens.

## The worker (Task 4)

`describe.exe --llm-worker`, in `src-tauri/src/llm/`. It stays running: one `load`, then any number of `generate`s,
one at a time, and a `cancel` at any moment.
- **The protocol** (`protocol.rs`) is one JSON message per line each way.
- **Output:** stdout carries only those messages. stderr gets nothing of a prompt or reply, only llama.cpp's
  error-level log lines.

| Module | What it does |
|---|---|
| `protocol.rs` | The messages: in, `load`, `generate`, `cancel`; out, `loading`, `ready`, `prompt`, `token`, `done`, `error`. The page hears its own events (*The commands*) |
| `llama.rs` | The pinned C API, loaded through `crate::dll` (`LoadLibraryExW`, as for the speech engine; no `libloading`): the `#[repr(C)]` structs, with their sizes and offsets tested, and the RAII wrappers |
| `gguf.rs` | Reads only the file's header: the tensor sizes (experts and the rest) and the shape the KV cache's size needs |
| `placement.rs` | Decision 5's budget and layout (pure) |
| `tokens.rs` | Tokenises segments with special tokens on only where the page says so, and streams tokens as `{ text, special }` in whole UTF-8 characters |
| `prefix.rs` | Decision 9's reuse: keep the cache, restore a checkpoint, or read everything, following llama-server's `get_reuse` |
| `generate.rs` | Serves one request, against an `Engine` trait (llama.cpp, or a fake in tests) |
| `run.rs` | The process: the card, placement, loading, the request loop, `--template` and `--probe` |
| `fake.rs` | Debug builds only: plays scripted replies from `fixtures/local-llm/fake-*.json`, named in `load.fake` (the app fills it from `DESCRIBE_LLM_FAKE`) |

- **The card.** The saved card, found by name and place among this engine's cards (`shared::gpu::gpu_index`, so both
  workers name cards the same way). Without a saved card, or when it's gone, the first dedicated card, else the first
  integrated one. No card, an engine that won't load (no Vulkan driver) and a processor without AVX2 are all `no-card`.
- **Loading the model:**
  - `devices = [card]`, `n_gpu_layers = -1`, `split_mode = NONE`, `load_mode = MMAP`, `lazy_mode = OFF`;
  - `use_extra_bufts = false` (no repacking) and **`no_host = true`** (see *Placement and memory*);
  - with the experts on the processor, the override `ffn_.*_exps` → `ggml_backend_cpu_buffer_type()`;
  - on a dedicated card with room, the last *n* layers keep their other experts on the card: the override becomes
    `ffn_down_exps|^blk\.(0|…|29−n)\.ffn_.*_exps` (see *Speeding up the RTX*).
- **The context:**
  - `n_seq_max = 1`, flash attention auto, `swa_full = false`;
  - `n_ubatch` = `n_batch` = 512 on a dedicated card, 256 on an integrated one;
  - threads: half the logical processors, from 4 to 16;
  - `moe_cache_*` stays 0 (experimental, not tried).
- **Samplers:** a chain of top-k 64, top-p 0.95, temperature 1.0 and the draw (`llama_sampler_sample`), and the
  grammar apart from it (a lazy one is triggered by the markers' tokens).
  - The grammar checks the token drawn, as a one-candidate array (`llama_sampler_apply`). Only when it refuses it does
    the worker copy the logits (`llama_get_logits_ith`), apply the grammar to all of them, then the chain, and draw
    again. This is llama.cpp's own `common_sampler_sample` with `grammar_first = false`.
  - **Why:** applied first, the grammar checked all 262,144 tokens for each one written. With llama.cpp's
    `json.gbnf` at a 10,530-token prompt the RTX wrote 8.6 tokens a second, against 23.7 without a grammar. This way
    it writes the same with or without one (18.8 against 19.1 with no experts on the card, on a busier PC).
  - Copying the logits for every token cost 15 % in a debug build, so the usual draw stays in llama.cpp.
  - A drawn token is slightly likelier than with the grammar first: a refused draw is redrawn, not renormalised away.
    llama.cpp's server works the same way.
- **The prompt is read in chunks,** one `llama_process` call each, with the cancel flag checked between them (the
  abort callback only works on the processor's share).
  - Chunks are sized to take about a second each, from 32 tokens up to a whole batch.
  - **With the experts on the processor, every chunk is a whole batch.** Each call of 32 tokens or more uploads the
    experts to the card, so small chunks made reading 4× slower (see *Placement and memory*).
- **Checkpoints** hold the window layers' state (`PARTIAL_ONLY`).
  - One is saved at the end of each prompt of 2,048 tokens or more, and at most three are kept: each is about 300 MB
    of RAM at 65,536.
  - On the real file, a chat step restored one and read only 28 of 3,202 tokens. Its greedy answer matched reading
    the whole prompt (`a_restored_checkpoint_reads_as_the_whole_prompt_on_the_real_file`).
- **Failures:**
  - `llama_process` returning 1 is `memory`, 2 is `cancelled`, -1 is `engine`, and anything below -1 is `gpu`;
  - after `gpu` the worker exits (code 5), and the next request loads the model again;
  - a load that fails exits with code 1, and the worker exits with code 3 when the app has gone (stdin closed, or
    stdout broken);
  - details have the model's and the engine's paths replaced.

## Placement and memory (Task 4, part of LM6)

**What `gguf.rs` reads from the file's header:**
- 30 layers: 25 with the 1,024-token window and 5 global (layers 5, 11, …, 29);
- 8 KV heads of 256 on the window layers, 2 of 512 on the global ones, and no layers sharing KV;
- a vocabulary of 262,144, and 658 tensors (392 F32, 265 Q4_0, 1 Q6_K);
- **experts 12,846,382,080 bytes, the rest 1,577,156,728.**

| Context | KV cache | With `swa_full` | One checkpoint |
|---|---|---|---|
| 32,768 | 0.99 GB | 7.38 GB | 0.31 GB |
| 65,536 | **1.66 GB** | 14.76 GB | 0.31 GB |

- `swa_full` would cost 13 GB more at 65,536, so checkpoints are the way (decision 9).
- **The context stays 65,536** (decision 6): it fits on both cards below.
- llama.cpp's own KV figure on the RTX was 1,280 + 300 MiB, exactly the estimate.

**Measured on the maintainer's PC, 2026-11-29.** A debug build's `--probe` read a 2,166-token prompt, then the same
prompt plus 14 tokens, writing 16 tokens each time, on a PC with 64 GB of RAM.

| | RTX 2070 SUPER (8 GB) | UHD 770 (integrated) |
|---|---|---|
| ggml reports | 7.79 GB free of 8.60 | 34.23 GB free of 34.23 |
| Budget | 7.79 GB | 34.23 GB (half the RAM) |
| Placement | experts on the processor | all on the card |
| Counted for the card / RAM | 4.44 / 15.17 GB | 18.22 / 0.87 GB |
| llama.cpp, on the card | model 1,504 MiB, KV 1,580 MiB, compute 541 MiB | model 9,672 MiB, KV 1,530 MiB, compute 270 MiB |
| llama.cpp, on the processor | 12.8 GB of experts, memory-mapped; compute 132 MiB | 578 MiB, memory-mapped |
| Load (file in the cache) | 1.9 s | 7.0 s |
| Reading the prompt | 175 tokens/s | 27 tokens/s |
| Writing | 23–26 tokens/s | 7–8 tokens/s |
| Reading 14 more (prefix reused) | 0.2 s | 0.9 s |
| Committed (private), after load / at the end | 4.9 / 6.0 GB | 12.5 / 13.0 GB |
| Peak working set | 13.4 GB | 26.4 GB |

- **The estimates are high, not low, which is safe.** Placement counts the whole file for the card, but llama.cpp
  keeps `token_embd` (578 MiB) on the processor. On the UHD 770 the card's model buffer is also smaller than the
  weights (ggml-vulkan on a shared-memory card). The compute estimate (768 MiB at 512) is high too.
- **Where the experts live, measured four ways on the RTX** (with `--host`, `--min-chunk` and `--no-op-offload`):

  | Experts' buffer | Chunks | Reading the prompt |
  |---|---|---|
  | the card's pinned host buffer (`no_host = false`, llama.cpp's default) | about a second each | 42 tokens/s |
  | the same | whole batches | 111 tokens/s |
  | plain and memory-mapped (`no_host = true`) | whole batches | **178 tokens/s** |
  | the same, without offloading the processor's share to the card | about a second each | 130 tokens/s |

  With `no_host = false`, llama.cpp put each layer's `ffn_gate_up_exps` (272 MiB) in `Vulkan_Host`. That is pinned
  memory the memory map doesn't back (decision 5). Hence `no_host = true` and whole batches.
- **Cancel:**
  - On the RTX a 512-token chunk took about 2.9 s, inside decision 3's 5 seconds.
  - On the UHD 770, chunks are sized to a second (about 32 tokens).
  - **The work laptop still needs checking (LM13).** If a 256-token batch with the experts on the processor takes
    longer than 5 s there, the app's kill after 5 s (*The commands*) ends the worker.
- **Not measured yet:** near the full context, a transcription beside it (LM8), and the laptop (LM13).

### Speeding up the RTX (2026-11-29)

The maintainer found a 37-minute interview's summary slow, with Task Manager showing the RTX 2070 SUPER at 13 %. With
the experts on the processor, writing is bound by the processor reading them from RAM, and the card waits. A debug
build's `--probe` (new switches below) read a 10,530-token prompt, then wrote 256 tokens, with the card reporting
7,431 MiB free. Two baseline runs differed by 3 %.

| Setting | Writing | Reading |
|---|---|---|
| The app today (12 threads) | 20.4 / 21.0 tokens/s | 237 / 239 tokens/s |
| `--threads 8` | 21.5 | 225 |
| `--threads 8 --threads-batch 16` | 21.8 | 237 |
| `--card-experts 4` | 21.6 | 247 |
| `--card-experts 7` | 23.1 | 256 |
| `--card-experts 9` | 24.5 | 266 |
| **`--card-experts 9 --threads 8 --threads-batch 16`** | **25.4** | **266** |
| `--card-experts 10` | 21.0 | 262 |
| `--card-experts 11` | 15.1 | 262 |
| `--kv q8_0 --card-experts 14` | 14.1 | 229 |
| `--moe-cache-mib 1536`, CPU share 1 or 0 | 20.9 / 21.5 | 234 |

- **Only `ffn_gate_up_exps` (272 MiB a layer) moves to the card.** Each layer's `ffn_down_exps` (136 MiB) stays in
  `CPU_Mapped` without an override: the Vulkan backend turns it down. So `--card-experts n` costs n × 272 MiB of the
  card, and nine layers move 2.4 GB, a fifth of the experts' bytes.
- **There's a cliff.** At nine layers the card holds 1,504 + 2,448 MiB of weights, 1,580 of KV and 541 of compute
  (6,073 MiB), and writing is fastest. At ten (6,345 MiB) it's back to the baseline, and at eleven (6,617) it's
  slower than the baseline, presumably the driver spilling into shared memory. Keep about 1.1 GB of the reported free
  memory unused, not 10 %.
- **The free memory moves, and ggml doesn't see it.** While the maintainer's summary ran, Task Manager showed 5.4 GB
  used on the card. On 2026-11-30, `nvidia-smi` showed other programs using 0.8–1.6 GB while ggml-vulkan reported
  7,430 MiB free every time, and 8 layers then wrote anywhere from 15.8 to 22.2 tokens/s (about 19 with none).
- **So the worker reads the card's real use** (`card_use.rs`), Task Manager's figure, before placing:
  - DXGI lists the adapters (`EnumAdapters1`, `GetDesc1`, skipping software ones). The one whose `Description`
    matches ggml's card name (trimmed, ignoring case) gives its LUID. With two of that name, the busier one counts.
  - PDH reads `\GPU Adapter Memory(luid_0x<high>_0x<low>_phys_0)\Dedicated Usage` (`PdhAddEnglishCounterW`, one
    sample of a gauge). On the RTX it read 1,622 MiB with `nvidia-smi` at 1,621.
  - A dedicated card's budget is then the smaller of ggml's free and the total less that use.
  - When the use can't be read (no match, no counter, any error), no experts go on the card.
  - `Budget.cardInUseBytes` records it, and the probe prints it.
- **With other programs open** (1,336–1,380 MiB in use), placement chose 6 layers, and with `json.gbnf` it wrote
  21.1, 21.5 and 21.6 tokens/s in three runs (20.7–20.9 warm).
- **The repeated sentence flatters.** With 42,000 characters of real prose (`--prompt-file`, the User Guide and
  Privacy notes, 10,275 tokens) and a 1,024-token reply under `json.gbnf`: 0 layers read at 176–197 tokens/s and
  wrote 18.6–18.9; 8 layers read at 209–220 and wrote 21.2–22.3, with the card peaking at 7,719 MiB and no slowdown.
- **In the app** the same 37-minute summary wrote 22.0, 18.9 and 16.4 tokens/s (the last with 8 layers and the card
  at 7,132 MiB). Not explained yet. The summary's own grammar (exported from `grammar.ts`) refused 8 % of the probe's
  tokens, but the probe's prompt doesn't show the schema, so that rate isn't the app's. Settings → Timings now names
  the layers and the tokens the format refused, for the next runs.
- **Threads:** 8 for writing (the 13700K's performance cores) and 16 for reading gave +4–7 %, near the noise.
  `threads()` gives 12 on 24 logical processors, and some of those land on efficiency cores.
- **No gain:** a q8_0 KV cache only pays where it lets more layers fit, and here it didn't help past the cliff. The
  experimental MoE cache gave nothing with this prompt.
- **Shipped: placement counts the layers** (`placement.rs`, D64). On a dedicated card, with the experts on the
  processor, the layers are the card's budget less the estimate for the rest (already about 0.6 GB above llama.cpp's
  own figures) and `CARD_EXPERTS_HEADROOM` (768 MiB), divided by `gguf::Sizes::card_experts_per_layer`
  (`ffn_gate_up_exps`, 285,474,816 bytes). The override names `ffn_down_exps` for every layer, so the count is exact
  whatever the engine would choose. At 7,431 MiB free that is **8 layers**: one short of the best, since the cliff
  costs far more than a layer (about 3 %). With 1 GB less free, 5. Placement counted 6.73 GB for the card, and
  llama.cpp's buffers on the card came to 5,803 MiB (6.08 GB).
- **Measured with placement's count:** 23.7 tokens/s writing and 255 reading at 10,530 tokens (8 layers); the
  opt-in real-file tests pass with it, the restored checkpoint included.
- **Not changed:** threads (+4–7 % is too close to the noise to ship on one processor), the F16 cache, the MoE cache.
- **Still to check:**
  - a quiet run (8 layers expected);
  - the summary in the app, busy and quiet;
  - the MSIX, whose worker must still read the counters (full trust, so it should; if not, no experts on the card);
  - a transcription on the same card beside a working Gemma (LM8: Gemma now leaves less of the card free);
  - the work laptop (LM13, an integrated card, so no change there).

### Debug switches and commands

- `describe.exe --llm-worker --template <gguf> [--engine <dir>]`: prints the chat template to stdout.
- `describe.exe --llm-worker --probe <gguf> [--device <name> <nth>] [--ctx <n>] [--prompt-tokens <n>] [--engine <dir>]
  [--reply-tokens <n>] [--grammar-file <gbnf>] [--prompt-file <text>] [--host] [--no-op-offload] [--min-chunk <n>] [--card-experts <layers>] [--kv q8_0]
  [--threads <n>] [--threads-batch <n>] [--moe-cache-mib <n>] [--moe-cache-cpu-share <f>]`: prints one JSON line.
  `--engine` must be an absolute path. `--engine` defaults to `llm\` beside the exe,
  else `src-tauri/llm-runtime/`.
- Opt-in tests, with `DESCRIBE_LLM_TEST_GPU=<n>` to pick the card by its place:
  - `cargo test -- --ignored gguf::tests::the_real_files_header --nocapture`: the file's shape and sizes;
  - `cargo test -- --ignored llm::llama`: the defaults read back, and the cards;
  - `cargo test -- --ignored on_the_real_file --test-threads 1`: 16 tokens, a grammar, and a restored checkpoint.
- The app's switches are under *The commands*.

## The commands (Task 5)

`src-tauri/src/llm/commands.rs`, `host.rs` (the rules, as a state machine with no processes or clocks) and
`worker.rs` (carries them out with real processes, on one thread). Listed in `build.rs`, `lib.rs` and the capability.
None takes a URL, a host or a folder from the page.

| Command | Arguments | Answer |
|---|---|---|
| `llm_status` | — | `{ state: 'missing' \| 'ready', pack }`, `{ state: 'downloading', pack, receivedBytes, totalBytes }`, or `{ state: 'unusable', pack, reason: 'cpu' \| 'damaged' \| 'outdated' }`; `pack` is `{ id, version, downloadBytes }` |
| `llm_download` | `downloadId`, `onProgress` (`{ receivedBytes, totalBytes }`) | nothing, or a `DownloadError` `{ kind, detail }` as the speech pack's |
| `llm_download_cancel` | `downloadId` | — |
| `llm_remove_model` | — | nothing, or a `DownloadError`; `in-use` while a request runs or waits, `other-window` while another copy of the app has Gemma |
| `llm_generate` | `requestId`, `device` (`{ name, nth }` or null), `request`, `onEvent` | `{ stop, usage, timings }`, or an `LlmError` `{ kind, detail }` |
| `llm_cancel` | `requestId` | — |

- **`request`** is `{ segments: [{ text, special? }], grammar?, lazyGrammar?: { grammar, triggers }, maxTokens,
  sampling?: { temperature, topP, topK, seed? } }`, and nothing else (unknown fields are refused). `maxTokens` is
  capped at `replyTokens.structured` (16,384) with a `grammar`, else at `replyTokens.chat` (8,192), from `pack.json`.
- **`onEvent`:** `{ event: 'waiting' }` (behind another request), `{ event: 'loading' }` (this request waits for the
  model to load), `{ event: 'prompt', done, total }`, `{ event: 'token', text, special }`.
- **`timings`:** `card` (`{ name, nth }`), `placement` (`card` or `experts-on-processor`), `loadSec` (the worker's
  load), `loadedNow` (this request waited for it), `promptSec`, `outputSec`, `promptPerSec`, `outputPerSec`.
- **`LlmError.kind`:** the worker's `no-card`, `memory`, `too-long`, `gpu`, `cancelled`, `engine`, and the app's
  `not-ready` (not downloaded and checked, damaged, outdated, or being downloaded or removed). A processor without AVX2
  is `no-card`; a worker that exits without saying why is `gpu`, or `memory` for `STATUS_NO_MEMORY`.
- **Checked before a request queues:** the id, Gemma's download or removal, AVX2, the pack (`packs::llm::check`, which
  hashes only a file that differs from its receipt) and the engine folder.

**The rules** (`host.rs`):
- One request at a time; the rest wait in order, each told `waiting`.
- The first request starts the worker (`loading`); `generate` goes only after `ready`. A request for another card than
  the idle worker was loaded for ends it and starts another.
- **Cancel:** a waiting request is dropped at once. One waiting for the load ends at once, and the load carries on.
  A running one is sent `cancel`; without the worker's confirmation in **5 s** the worker is ended, and the next
  request loads again.
- **The worker ends** after **10 minutes** ready with nothing to do, after a `gpu` error (it exits itself), when a
  transcription starts on its card while it is idle (`stt_start` asks first, and waits for it to exit), before
  **Remove**, and with the app (its job object).
- **A failed load** (or a crash while loading) fails the request and every one waiting behind it with the same error.
  A crash mid-request fails only that request.
- **F5** cancels the page's requests and Gemma's download; the model stays loaded. **Closing** the window asks first
  while a request runs or waits, or Gemma downloads.
- A power request keeps Windows awake while a request runs.

**Debug switches** (none work in a release build):

| Variable | Effect |
|---|---|
| `DESCRIBE_LLM_FAKE` | A script from `fixtures/local-llm/fake-*.json` instead of the engine. **Unlike `DESCRIBE_STT_FAKE`, the pack's state still counts**: Gemma stays *missing* until the (test) pack is downloaded, so LM2 can be checked over CDP |
| `DESCRIBE_LLM_RUNTIME_DIR` | Where the engine's DLLs are, if not `src-tauri/llm-runtime/` |
| `DESCRIBE_LLM_IDLE_SECS` | The idle time in seconds instead of 10 minutes (LM10 over CDP) |
| `DESCRIBE_LLM_PACK_DIR`, `DESCRIBE_LLM_PACK_TEST_LIST` | The pack's folder and a stand-in list (*Where it's kept*) |

**Tests (the commands):** `host.rs`'s unit tests cover every rule above with a made-up clock. `src-tauri/tests/llm_worker.rs` runs the
built `describe.exe --llm-worker` with the fake scripts through the real driver: a reply and a warm second request,
waiting and a confirmed cancel, `gpu` and a fresh load, a failed load failing the waiting requests, the idle end, and
making way for a transcription.

## The page's provider (Task 6)

`src/providers/llm/local/`, in the desktop build only: `getLlmProvider` and `getAgentProvider` with a `local`
setup (`LocalLlmSetup`) in `src/providers/index.ts`, each behind `__DESKTOP__`. None of it is in the HTML file. Its modules do no work at
import (AGENTS.md rule 1).

| Module | What it does |
|---|---|
| `bridge.ts` | The six commands through `src/desktop/ipc.ts`, each reply parsed with zod. `generate` names the request and sends `llm_cancel` on abort. `lastTimings()` keeps the last answer's timings |
| `format.ts` | The template's turns as segments: only its markers are `special`, and neighbouring text is one segment. Also the tools' declarations, from their zod schemas |
| `grammar.ts` | JSON Schema to GBNF for structured output (`jsonGrammar`), and the lazy tool-call grammar in the template's call syntax (`toolCallGrammar`, triggered by `<\|tool_call>`). Markers are token terminals. It throws for any keyword it doesn't cover |
| `reply.ts` | Reads streamed tokens: thoughts and calls only from special tokens, a call's strings between `<\|"\|>` tokens |
| `errors.ts` | Decision 13's table: each kind as a `ProviderError`, with `opts.local` |
| `provider.ts` | `LlmProvider`: structured output, thinking off, the reply capped at 16,384 and checked with zod |
| `agent.ts` | `AgentProvider` on `runAgentLoop`: thinking per effort (low off, medium and high on), a malformed call sent again once, and the room guard (decision 6) |

- **The factories' fourth argument:** `{ device, onActivity }`. `device` is the saved card. `onActivity` hears
  `waiting`, `loading`, `reading { done, total }` and `writing`.
- **The prompt follows the pinned template exactly.** `node scripts/make-gemma-fixtures.mjs` renders it with
  `@huggingface/jinja` (it refuses a template whose SHA-256 differs) into `fixtures/local-llm/golden/`, which
  `format.spec.ts` compares. The template's own rules that matter:
  - A model turn shows its thought, its calls, their results, then its text, and runs on into the next model turn.
  - Thoughts are kept only after the last user turn.
  - With thinking off, the reply starts after an empty thought block. After tool results with thinking on, it starts
    inside an open thought.
  - A result is `response:NAME{value:…}`, and an error `response:NAME{error:…}`.
- **The grammars on the real engine:** `fixtures/local-llm/grammars/*.gbnf` are what `grammar.ts` writes for the
  translation batch, the session summary and the chat's tools (`grammar.spec.ts` checks;
  `UPDATE_GEMMA_GRAMMARS=1 npx vitest run grammar` rewrites them). `cargo test -- --ignored the_pages_grammars` parses
  them with llama.cpp and the real file's vocabulary. Only the vocabulary is loaded, so it needs no card. It passed on
  2026-11-29.

## The page's UI and stores (Task 7)

Desktop only. Every text below is a `__DESKTOP__ ? … : ''` constant or sits in a desktop-only component, so the HTML
file has none of it (`verify:single-file`'s markers, Task 8).

| Where | What |
|---|---|
| `stores/localModel.ts`, on `modelPack.ts` (D88) | Gemma's status (`ready` for the model lists), the download with its progress, Cancel, Remove, and the last request's timings and usage (`lastRun()`) for Settings. `main.ts` reads the status at launch, beside the speech pack's |
| `LocalModelSection.vue`, on `ModelPackSection.vue` (D88) | Settings' band **Analyse on this computer**, after *Transcribe on this computer*: **Download Gemma** ("14.4 GB from huggingface.co") only when a card is listed, else "Gemma needs a graphics card, and DeScribe didn't find one."; **Run on** with two cards or more; **Timings** (closed); **Remove Gemma** |
| `AboutSection.vue` | Gemma's credit, beside the speech models' (from `providers/llm/local/credit.ts`, which reads `llm-pack/pack.json`) |
| `ProjectModelSelect.vue` | **Gemma 4 (this computer)**, last; disabled as **Gemma 4 (download in Settings)** until ready, and kept as the saved choice |
| `TranslateDialog.vue` | The third radio, **This computer**, disabled with the visible note "Download Gemma in Settings" until ready; Gemma 4 alone in the Model list; no key field or data notice |
| `OpenSettingsButton.vue` | **Open Settings** beside every failure with `fixIn: 'settings'` |

- **`settings.ts`:** `translationProvider` accepts `'local'` (read as Claude in the web build); `llmDevice`
  (optional), `llmDeviceOptions` (cards only), `checkedLlmDevice` (the saved card if listed, else the first dedicated
  card, else the first). `agentLimitsFor(model)` gives Gemma `LOCAL_MODEL`'s reading levels (`chatLimitsOf`, D83): 12,000, 24,000 and 36,000 tokens. The chat settings show them as 0.7, 1.5 and 2.2 hours (`readingHours`
  shows tenths below 5 hours).
- **The stores:** translation, the pipeline and the chat pass `{ device: llmDevice, onActivity }` for `local`, and
  expose `gemma` (`'waiting' | 'loading' | null`). That shows as "Loading Gemma…" or "Waiting for Gemma…" in the
  Translate button's line, the pipeline's line and the chat. **Summarise all** stops on an error that is `lasting` (D83):
  `not-ready`, `no-card`, `memory` and `gpu`. The chat's `isLong` follows its frozen model (`longChatTokens` 24,000
  for Gemma). Nothing falls back to a cloud model.
- **Not run against the real model:** the UI rows ran with the fake worker over CDP
  ([desktop.md](desktop.md#gemma-on-this-computer-phase-40)).

## The measurements (LM3–LM8, LM13)

Measured, not a gate (D63). What exists on 2026-11-29, and what's still open:

| Row | Status | Where, or why not |
|---|---|---|
| LM3 Translation | *Not run* | Needs the maintainer's German and French transcripts, read beside Claude's translation of them |
| LM4 Summary | *Not run* | Needs a real German session in a project, and reading the summary's quality |
| LM5 Chat | **In part** | **Stop** within 2 s, with the fake worker (Task 7). Three real questions, `/compact` and the efforts: the maintainer |
| LM6 Placement and memory | **In part** | Both of the PC's cards at a 2,166-token prompt ([Placement and memory](#placement-and-memory-task-4-part-of-lm6)). Near the full context: not run (the maintainer chose docs only for Task 9) |
| LM7 Prefix reuse | **In the worker** | The checkpoint is restored, and 28 of 3,202 tokens are read (Task 4's opt-in test), with the warm `--probe` run's cached prefix (Task 8). In the app, between chat questions and after a translation batch: not run |
| LM8 Speech and Gemma together | *Not run* | The making-way rule is tested with the fake worker (`src-tauri/tests/llm_worker.rs`); real memory on one card: the maintainer |
| LM13 The work laptop | *Not run* | Needs the Store build on the laptop (the maintainer). The cancel time of a 256-token batch with the experts on the processor matters there ([Placement and memory](#placement-and-memory-task-4-part-of-lm6)) |

When a row is run, its numbers go here and its result in desktop.md's LM table.
