# AGENTS.md — DeScribe

Instructions for any coding agent working in this repository. Read this file first, then
[docs/ROADMAP.md](docs/ROADMAP.md), then the phase file you have been assigned in
[docs/phases/](docs/phases/). For release 2 (Phases 10–20), also read [docs/PROJECTS.md](docs/PROJECTS.md).

## What we are building

**DeScribe** is a transcription tool distributed as **one self-contained HTML file**. Colleagues download it
from SharePoint and double-click it; it runs from `file://` in Edge or Chrome with no install and no server.
It sends an audio/video file to the ElevenLabs Speech-to-Text API, or an audio file to the user's own Microsoft
Foundry resource (D70), shows a speaker-labelled, timestamped transcript, plays audio from any turn, optionally
translates to English (Claude or Gemini), and exports `.docx`.
The same source also builds a **Windows desktop app** (Tauri 2, packed as MSIX for the Microsoft Store; D35,
[docs/reference/desktop.md](docs/reference/desktop.md)).

## Stack

| Concern | Choice |
|---|---|
| UI | Vue 3, Composition API, `<script setup lang="ts">` single-file components |
| Language | TypeScript 6.0 (`~6.0`; `typescript-eslint` does not support 6.1+/7 yet), `strict: true`. Node ≥ 22.12. |
| Build | Vite + `vite-plugin-singlefile` → `dist/describe.html` |
| Desktop | Tauri 2 (`src-tauri/`, WebView2) embedding `vite build --mode desktop` → `dist-desktop/`; MSIX via Microsoft's `winapp` CLI. `__DESKTOP__` is the only switch in `src/`. Transcription on the computer (D50, D53): NVIDIA's NeMo-Speech.cpp in a worker process (`src-tauri/src/stt/`), as two engines: the processor's, and a Vulkan one in `vulkan\` for the graphics card the user chooses (D58). Gemma on the computer (D63, D64): llama.cpp built for Vulkan, in `llm\`, run by a worker process that stays (`src-tauri/src/llm/`, `describe.exe --llm-worker`). What the features share is in `src-tauri/src/shared/` (D80). It converts a recording for Microsoft Foundry (`src-tauri/src/foundry/`). |
| Microsoft Foundry | In both builds, with the user's own resource and key (D66, D70): MAI-Transcribe-2.5 (`src/providers/transcription/foundry/`) and Claude (`src/providers/llm/foundry/`). A recording has two routes there: the desktop app's (`convertedRoute.ts`: converted by Rust, a long one in parts) and the HTML file's (`wholeFileRoute.ts`: the file as it is). |
| State | Pinia |
| Styling | Plain scoped CSS + design tokens in `src/ui/styles/tokens.css`, each colour as `light-dark(<light>, <dark>)` (D99). No UI kit, no CSS framework. |
| Unit / component tests | Vitest + `@vue/test-utils` + `happy-dom` (+ `fake-indexeddb` where needed) |
| E2E tests | Playwright, run against the **built** `dist/describe.html` over `file://`, with API calls mocked by `page.route()` |
| Runtime deps (allowed) | `vue`, `pinia`, `zod`, `idb-keyval`, `docx`, `@anthropic-ai/sdk`, `@anthropic-ai/foundry-sdk` 0.6.x (D66, D70), `@google/genai`, `@tiptap/*` (D76; all on one version); in the desktop build only, `@tauri-apps/api` (D53) |

Adding any other runtime dependency requires a one-line entry in [docs/DECISIONS.md](docs/DECISIONS.md)
explaining why. Dev dependencies are fine when needed.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Vite dev server (no CSP in dev) |
| `npm run typecheck` | `vue-tsc -b` (app and Node-side tsconfigs, via project references) |
| `npm run lint` | ESLint (flat config, includes the layering rules below) + Prettier check |
| `npm test` | Vitest unit + component tests |
| `npm run bench` | Vitest benchmarks (`src/**/*.bench.ts`): keyword search on a generated 300-hour corpus |
| `npm run build` | Production build → `dist/describe.html` |
| `npm run verify:single-file` | Asserts `dist/` contains exactly one self-contained HTML file, whose script parses |
| `npm run test:e2e` | Builds, then runs Playwright (`chromium` project) against `file://.../dist/describe.html` |
| `npm run test:perf` | Builds, then times a generated 3-hour transcript (`perf` project; opt-in, see `docs/TESTING.md`) |
| `npm run notices` | Regenerates `THIRD-PARTY-NOTICES.txt` and `THIRD-PARTY-NOTICES-DESKTOP.txt` (D36); `-- --check` only compares |
| `npm run release` | On a clean tree: all checks, then `release/DeScribe-v<version>.html` + `.sha256` (`docs/RELEASING.md`) |
| `npm run desktop:dev` | The desktop window on the Vite dev server in desktop mode, with hot reload |
| `npm run build:desktop` | `vue-tsc -b && vite build --mode desktop` → `dist-desktop/` (Tauri's `beforeBuildCommand`) |
| `npm run desktop:build` | `tauri build --no-bundle` → `src-tauri/target/release/describe.exe` |
| `npm run desktop:pack` | The release exe, both speech engines' DLLs and Gemma's engine (`llm\`) as an unsigned x64 MSIX + `.sha256` in `release/`, for the Store. On a clean tree, after all checks and `cargo test` (D84, `docs/RELEASING.md`). `-- --sign` makes a signed `-trial.msix` for this PC, without them |
| `npm run desktop:stt-runtime` | Builds both speech engines (NeMo-Speech.cpp, `src-tauri/stt-runtime.json`) into `src-tauri/stt-runtime/` and its `vulkan/` (gitignored). The Vulkan one needs the LunarG Vulkan SDK that `stt-runtime.json` pins. `-- -Only cpu\|vulkan` builds one; `-- -Only <engine> -From <bin>` copies an existing build |
| `npm run desktop:llm-runtime` | Builds Gemma's engine (llama.cpp, `src-tauri/llm-runtime.json`) for Vulkan into `src-tauri/llm-runtime/` (gitignored), with the same Vulkan SDK. `-- -From <bin>` copies an existing build |
| `npm run desktop:fetch-models` | Puts the speech models `src-tauri/speech-pack/pack.json` lists into `.speech-pack/` (gitignored) for debug builds; `-- --llm` puts Gemma's file (`src-tauri/llm-pack/pack.json`, 14.4 GB) into `.llm-pack/`; `-- --from <folder>` copies verified files |
| `npm run desktop:test` | `cargo test` for `src-tauri/` |

## Hard rules

1. **Single file.** The web build (`npm run build`) must emit exactly one HTML file with all JS/CSS inlined. No
   code-split chunks, no separately loaded workers (use `?worker&inline` if a worker is ever needed), no fonts,
   images or icons from the network (inline SVG only). `npm run verify:single-file` must pass, and it fails on any
   Tauri code in the web build. The desktop build (`dist-desktop/`) is a normal multi-file build. Only
   `src/desktop/ipc.ts` imports Tauri (rule 4), and everything that reaches it sits behind `__DESKTOP__`. A module only
   the desktop build uses does no work at import (no top-level zod schemas or parsing: make them when first used), so
   the web build can leave it out.
2. **Allowed network hosts only.**
   - **The page,** in both builds, talks only to `https://api.elevenlabs.io`, `https://api.anthropic.com`,
     `https://generativelanguage.googleapis.com` and the user's own Microsoft Foundry resource:
     `https://*.cognitiveservices.azure.com` and `https://*.services.ai.azure.com` (DECISIONS.md D66, D70). These are
     enforced by the CSP injected at build time, and in the desktop app by the CSP in `src-tauri/tauri.conf.json`.
     Adding a host means updating the CSP (`API_HOSTS` in `vite.config.ts`), `connect-src` in `tauri.conf.json`,
     `ALLOWED_HOSTS` in `scripts/verify-single-file.mjs` (which fails when the three disagree), `docs/DECISIONS.md`, and
     the data-flow text in Settings' About section.
   - **Foundry's addresses** are built only in `src/providers/foundry/resource.ts`, from a checked resource name, and by the
     Foundry SDK. The same script fails if the web build contains the desktop app's conversion of a recording for Foundry
     (`foundry_prepare`, in `DESKTOP_MARKERS`).
   - **Rust, in the desktop app,** downloads only the URLs in `src-tauri/speech-pack/pack.json` and
     `src-tauri/llm-pack/pack.json` (Gemma's, D63), compiled into the exe: each one HTTPS on `huggingface.co`, pinned
     to a commit (`pack::is_pinned`, checked by `cargo test` for both lists), and the HTTPS hosts its redirects name.
     Only when the user clicks **Download speech models** or **Download Gemma**, and sending nothing about the user
     (DECISIONS.md D54). The web view's CSP never sees these requests, and the page never talks to Hugging Face. No
     command takes a URL, a host or a folder from the page. A new model file means a new `pack.json`, its licence in
     the notices, and a new app version.
   - **Gemma runs without a host.** The page reaches its worker through Tauri commands (`llm_*`), not HTTP: no local
     server, no port, and the CSP doesn't change (D63).
3. **Secrets.** API keys are read and written only through `src/storage/secrets.ts`. In the desktop app it keeps them in
   Windows Credential Manager, or in Rust's memory if **Remember keys** is unticked (DECISIONS.md D67). Never log keys, put them in
   URLs, include them in error messages, or commit them. Tests use obviously fake keys (`test-key`).
4. **Layering.**
   - `src/domain/**` is pure TypeScript: no imports from `vue`, `pinia`, DOM globals, or any other layer
     (`providers/`, `features/`, `media/`, `desktop/`, `storage/`, `stores/`, `ui/`).
   - `src/providers/**` implements the interfaces in `providers/*/types.ts` and never imports Vue or stores.
   - `src/features/**` (translation, export) may use domain + provider interfaces, never Vue or stores. From
     `providers/` that means `errors.ts`, `*/types.ts` and `llm/models.ts` (D85), and nothing from `media/` or `desktop/`.
   - `src/media/**` (browser media helpers such as `probeDuration`) never imports Vue, stores or UI.
   - `src/desktop/**` (the desktop app's Rust side: the recording handed over, the close guard) never imports Vue,
     stores, storage or UI. `src/desktop/ipc.ts` is the only code that imports `@tauri-apps/api` or touches
     WebView2's `chrome.webview` (D53).
   - `src/providers/foundry/**` is what the two Foundry providers share: the resource, signing in, errors.
     `src/providers/llm/foundry/client.ts` is the only code that imports `@anthropic-ai/foundry-sdk` (D66).
   - `src/providers/packs/**` is what the speech models and Gemma share: status, download, removal, credits (D88).
     `src/providers/llm/**` imports nothing from `providers/transcription/` but `types`.
   - `src/ui/editor/**` is the only code that imports `@tiptap/*`, and takes ProseMirror from `@tiptap/pm` (D76).
   - Stores (`src/stores/**`) orchestrate providers, features, media and storage, and never import from `src/ui/`.
     Components talk to stores. Only stores use `src/storage/`; a component takes a type from there through a store.
     From `providers/`, the UI may use what the features may: errors, types and `llm/models.ts` (D85).
     `llm/modelFacts.ts`, the models' records, is for `llm/models.ts` and specs: features, stores and the UI use
     `llm/models.ts` (D95).
   - `src/storage/**` never imports Vue, stores or UI.
   - `src/storage/folder.ts` is the only code that calls the File System Access API (`showDirectoryPicker` and
     the handles it returns).
   - `src/lib/**` is below every layer: it imports none of them, nor Vue. `src/testing/**` is only for specs and benchmarks.
   - App code has no `import()`, as a value or a type, and no `import.meta.glob`; specs may use them (D85).
   - ESLint enforces the import side of these rules (`restrictImports` in `eslint.config.js`, checked by
     `scripts/layering.spec.ts`: a new restriction goes in both), and
     `no-restricted-globals` / `no-restricted-properties` keep `showDirectoryPicker` in `folder.ts` and Tauri's
     globals in `ipc.ts`.
   - The desktop app's commands are listed in `src-tauri/build.rs` (`AppManifest::commands`), so each needs a
     permission, and `src-tauri/capabilities/default.json` grants exactly those, nothing from Tauri's plugins.
   - In `src-tauri/src/`, `stt/`, `llm/` and `foundry/` never name each other. What they share is in `shared/`, which names
     none of them, nor `packs/` or `keys/`; `lib.rs` joins them. `src-tauri/tests/layering.rs` enforces it (D80).
5. **One canonical model.** UI, export and translation consume `TranscriptDoc` from `src/domain/transcript.ts`.
   Provider-specific response shapes never leave their provider folder.
6. **TypeScript.** No `any` (use `unknown` + narrowing or zod). No `@ts-ignore`; a justified
   `@ts-expect-error` with a comment is acceptable.
7. **Storage.** Keys are namespaced `describe.v1.<name>`. Every `localStorage`/`sessionStorage`/IndexedDB access is
   wrapped in try/catch (storage can be unavailable) and goes through `src/storage/*`. In the desktop app no API key is in
   web storage, except a remembered one where Credential Manager is blocked, or one that 2.0.0 saved and that hasn't moved
   yet. `describe.v1.rememberKeys` (the checkbox's last choice) and `describe.v1.keysUnencrypted` (the keys in
   `localStorage` are newer than Credential Manager's) are there only for that, and neither holds a key
   (D67). The IndexedDB databases are `describe-v1` (the last transcript, its project link under
   `describe.v1.lastTranscriptLink`, the project folder's handle under `describe.v1.projectFolder`, and the recent folders under `describe.v1.recentProjects`) and
   `describe-v1-corpus` (the projects' session-text cache).
8. **Large data.** Hold `TranscriptDoc` in a `shallowRef` and replace it immutably; never make word arrays deeply
   reactive.
9. **Accessibility.** Real `<button>`/`<input>`/`<label>` elements, keyboard reachable, visible focus, status changes
   announced via `aria-live`.
10. **Stay in scope.** Implement only your phase. If you discover necessary work outside it, write it in the
    phase file's *Handoff* section instead of doing it.

## Definition of Done (every phase)

- [ ] `npm run typecheck`, `npm run lint`, `npm test` pass
- [ ] `npm run build && npm run verify:single-file` pass
- [ ] `npm run test:e2e` passes (all existing specs, plus the new ones the phase requires)
- [ ] `npm run desktop:test` (`cargo test`) passes
- [ ] Every acceptance criterion in the phase file is met
- [ ] New UI reviewed against D13: no repeated wording, detail only when needed
- [ ] Status updated in the table in `docs/ROADMAP.md`; new API findings written to `docs/reference/*`
- [ ] Committed on a branch named `phase-N-<slug>` with message `phase N: <summary>`

## External APIs

- Default to fixtures in `fixtures/` and Playwright route mocks. Make real API calls only for the documented
  *live checks*, using a key the user provides at runtime (e.g. the `ELEVENLABS_API_KEY` env var for Node scripts).
  If no key is available, record the item as *pending* in the reference doc and continue with the documented
  assumption.
- Do not guess SDK APIs. Follow [docs/reference/llm-providers.md](docs/reference/llm-providers.md) and the official
  SDK documentation. Claude Code agents must load the `claude-api` skill before touching
  `src/providers/llm/claude.ts` or `src/providers/llm/claudeAgent.ts`, or the prompts in `src/features/summary/` and
  `src/features/agent/`.

## Conventions

- Vue components: `PascalCase.vue`. TS modules: `camelCase.ts`. Unit tests are colocated as `*.spec.ts`; e2e tests
  go in `tests/e2e/*.e2e.ts`.
- Times are seconds (`number`) internally. Format only at the UI/export edge via `formatTimestamp()`.
- IDs come from `crypto.randomUUID()` (available on `file://` in Chromium, which counts as a secure context).
- UI text is English: plain and short. Error messages say what happened and what to do next.
- **Minimal UI ([DECISIONS.md](docs/DECISIONS.md) D13).**
  - **Say each thing once.** No heading or help text that repeats a placeholder, button or nearby label.
  - **Show detail only when it's needed:** put it behind `<details>`, or show a message only when it applies.
  - **Don't announce what the user can see happen.** For example, no on-screen "Added 3" when the list grows.
  - **Keep it accessible when you remove text:** use a visually hidden label, or announce through `aria-live`.
  - **UI text in phase files is a draft.** Trim it to fit, and note what changed in the Handoff.
- Never use `console.log` in app code (`src/`). Use `console.warn`/`console.error` only for genuine faults, and
  never with secrets. Node CLI scripts in `scripts/` may print freely.
- E2E specs import `test`/`expect` from `tests/e2e/helpers.ts`, not from `@playwright/test`. Its `test` fails on
  any console error, page error or CSP violation. Open the app with `openApp(page)` (Home, then **Transcribe**) or
  `openHome(page)`, and reload with `reloadApp(page)`, not `page.reload()`, since the app always opens on Home. Click a
  page in the top row with `clickInHeader(page, name)`: the row names only the current page until it's hovered (D32).
- Stub parameters that are intentionally unused are prefixed with `_` (allowed by the lint config).
- Import zod only as `import { z } from '<relative path>/lib/zod'` (DECISIONS T8: jitless mode, so it never needs
  eval under our CSP). ESLint rejects direct `zod` imports.
- To replace or add a model, follow [docs/reference/model-updates.md](docs/reference/model-updates.md). In a spec, use a
  role from `src/testing/modelRoles.ts`, not a model's version.
- Test fixtures under `fixtures/elevenlabs/` are generated by `node scripts/make-elevenlabs-fixtures.mjs`, and those
  under `fixtures/foundry/` by `node scripts/make-foundry-fixtures.mjs`. Edit the script, not the JSON files.
- `fixtures/audio/tone-5s.wav` (the e2e test recording) is generated by `node scripts/make-test-audio.mjs`. Edit the
  script, not the WAV.
- `THIRD-PARTY-NOTICES*.txt` (shown in Settings → About → Licences) are generated by `npm run notices`. Run it after
  adding, removing or updating a dependency, and commit the result: `npm run release` and `npm run desktop:pack`
  fail while they're out of date. Edit `scripts/make-notices.mjs` or `scripts/notices/`, not the files. The desktop
  file's **Speech models** part comes from `src-tauri/speech-pack/pack.json` and the licence texts in
  `scripts/notices/models/<licence>.txt` (D54): a model whose licence has no file there fails both checks.
