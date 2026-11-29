# Gemma on this computer (llama.cpp, Vulkan): reference for DeScribe

*Started 2026-11-28 in Phase 40, Task 2 ([the phase file](../phases/40-local-llm.md)). This file has the model file
(Task 3) and the engine so far. Later tasks add the chat template, placement and the context's memory (Task 4), and
the numbers from LM3–LM8 and LM13.*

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
`libloading`, so its `#[repr(C)]` structs must follow the header's field order **at this tag**; any update of the tag
re-reads them.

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
  mmap), `ON = 2`. New since the plan was written; Task 4 decides (probably `OFF` or the default) and LM6 measures.
- **`use_extra_bufts`**: "use extra buffer types (used for weight repacking)". **`false`** keeps ggml-cpu from copying
  the Q4_0 experts into its interleaved layout, so they stay backed by the memory map (decision 5, risk 1).
- **`no_alloc`**: "only load metadata and simulate memory allocations". A possible way for placement to measure a
  layout before loading; Task 4 may use it instead of computing sizes by hand.

**`llama_context_params`**, in order: `n_ctx`, `n_batch`, `n_ubatch`, `n_seq_max`, `n_rs_seq`, `n_outputs_max`,
`n_outputs_max_per_seq` (all `uint32_t`), `n_threads`, `n_threads_batch` (`int32_t`), `ctx_type`,
`rope_scaling_type`, `pooling_type`, `attention_type`, `flash_attn_type` (enums), seven RoPE/YaRN floats and
`yarn_orig_ctx`, `cb_eval` and its data, `type_k`, `type_v` (`enum ggml_type`), `moe_cache_size` (`size_t`),
`moe_cache_cpu_share` (`float`), `abort_callback` and its data, the booleans `embeddings`, `offload_kqv`, `no_perf`,
`op_offload`, `swa_full`, `kv_unified`, then `samplers` (`struct llama_sampler_seq_config *`), `n_samplers`
(`size_t`) and `ctx_other` (`struct llama_context *`).

- **`flash_attn_type`**: `AUTO = -1`, `DISABLED = 0`, `ENABLED = 1`.
- **`swa_full`**: a full-size cache for the sliding-window layers (decision 9's second way).
- **`moe_cache_size`, `moe_cache_cpu_share`** (*experimental*): a device cache for experts kept in host memory. New
  since the plan; it bears on placement's option 2, and Task 4 notes whether to use it.
- **The abort callback** "currently works only with CPU execution", says the header. So on the card a cancel is seen
  between `llama_process` calls, not inside one: Task 4 keeps prompt batches small enough that the 5-second cancel
  (decision 3) holds.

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
int32_t n_p_eval, n_eval, n_reused, n_reallocs_same, n_reallocs_diff; }`; `llama_perf_context_reset`. Settings'
Timings (decision 12) come from these.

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
