# The desktop app (Tauri, MSIX, Microsoft Store) — reference for DeScribe

*Written 2026-10-31 in Phase 24 ([DECISIONS.md](../DECISIONS.md) D35), from the runs in the
[verification log](#verification-log) on the maintainer's PC. The Store listing and the work-laptop half of the
[checklist](#checklist) are still to do. Run the checklist again for each desktop release.*

Official docs: [Tauri 2](https://v2.tauri.app/) ·
[Tauri: Microsoft Store](https://v2.tauri.app/distribute/microsoft-store/) ·
[Microsoft Learn: winapp CLI with Tauri](https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/guides/tauri) ·
[winapp CLI usage](https://learn.microsoft.com/en-us/windows/apps/dev-tools/winapp-cli/usage) ·
[MSIX app package requirements](https://learn.microsoft.com/en-us/windows/apps/publish/publish-your-app/msix/app-package-requirements)

## What the desktop app is

The same Vue app as the HTML file, in a Tauri 2 window, which draws with WebView2 (the Edge engine). `vite build
--mode desktop` writes a normal multi-file build to `dist-desktop/`, and Tauri embeds it in `describe.exe`.
`__DESKTOP__` is the only switch in `src/`. The Rust side is configuration, the launch splash, the window's theme, the close
guard and transcription on the computer ([below](#transcribing-on-this-computer-phase-34)) with its speech models' download
([below](#the-speech-models-download-phase-35)), and Gemma on the computer
([below](#gemma-on-this-computer-phase-40)), and the conversion of a recording for Microsoft Foundry
([below](#the-recording-converted-for-microsoft-foundry-phase-42)), and the API keys in Windows Credential Manager
([below](#api-keys-in-windows-credential-manager-phase-43)): twenty-three commands of its own, no plugins, and a capability that grants
only those. The app is packed as MSIX with Microsoft's `winapp` CLI,
not Tauri's bundler, and the Store signs, hosts and updates it.

## Prerequisites

Installed on the maintainer's PC on 2026-10-31:

| Tool | Version | Check |
|---|---|---|
| Rust | rustup 1.29.2; rustc and cargo 1.99.1; default toolchain `stable-x86_64-pc-windows-msvc` | `rustup show active-toolchain` |
| MSVC C++ build tools | Visual Studio Community 2022 17.14 (Build Tools 2019 is also installed) | `vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64` |
| Windows SDK | 10.0.22621.0 | `Windows Kits\10\Include` |
| `winapp` CLI | 0.7.1 (`winget install microsoft.winappcli`) | `winapp --version` |
| WebView2 runtime | 156.0.4314.56 | Settings > Apps |

In the repo: `@tauri-apps/cli` 2.12.4 (dev dependency); the crates `tauri` 2.12.5, `tauri-build` 2.7.4 (`wry` 0.57.1,
`webview2-com` 0.39.1).

`winapp` sends anonymous usage data unless `WINAPP_CLI_TELEMETRY_OPTOUT` is `1`. `scripts/pack-desktop.mjs` sets it;
set it yourself for any `winapp` command run by hand.

## Build and pack

| Command | What it does |
|---|---|
| `npm run desktop:dev` | `tauri dev`: the window on the Vite dev server in desktop mode, with hot reload. Rust changes rebuild and restart the window. |
| `npm run desktop:build` | `tauri build --no-bundle`: runs `build:desktop`, then makes `src-tauri/target/release/describe.exe`. |
| `npm run desktop:pack` | `scripts/pack-desktop.mjs`, for the Store. It refuses uncommitted changes, a version without a dated CHANGELOG entry, and one already packed (D84). It checks the three engines against their `built.json` (the speech engines from `desktop:stt-runtime`, Gemma's from `desktop:llm-runtime`) and that the third-party notices are up to date (D36), and runs every check of `npm run release` and `cargo test`. Then it runs `desktop:build` and makes an unsigned x64 MSIX, `release/DeScribe-v<version>-x64.msix`, and a `.sha256` that also names the commit. The speech processor engine goes beside the exe, the speech Vulkan engine in `vulkan\`, and llama.cpp in `llm\` (D63). |
| `npm run desktop:pack -- --sign` | A trial for this PC, never for the Store: `release/DeScribe-v<version>-x64-trial.msix`, signed with a development certificate, `devcert.pfx`. It checks only the engines and the notices, accepts uncommitted changes, and replaces the last trial. |

**Sizes (2026-10-31, version 1.0.0):**
- `dist-desktop/`: `index.html`, one JS file (1.43 MB), one CSS file (129 KB) and two small chunks.
- `describe.exe`: 9.0 MB, a windowed app (PE subsystem 2), so no console window opens.
- The MSIX: 3.0 MB.

**The MSIX version** is `package.json`'s `x.y.z` with `.0` added. The Store reserves the fourth number, which must be
0, and each of the others is 0–65535, the first above 0 (*App package requirements*, "Version numbering for Windows
10 and 11 packages"). The script stops for any other version. An update needs a higher version.

**What `pack-desktop.mjs` stages** in `src-tauri/target/msix/` (gitignored): `describe.exe`, the speech processor
engine beside it, the speech Vulkan engine in `vulkan\`, Gemma's llama.cpp in `llm\`, and `src-tauri/msix/Assets/`.
The manifest, with the version written in, goes beside the stage in
`src-tauri/target/msix-manifest/`. The committed manifest never changes, and its `Version` is a placeholder.

**Signing for this PC:** `scripts/dev-cert.ps1` makes `devcert.pfx` with the manifest's Publisher, and `devcert.cer`, its
public half. Trust that one once, as administrator: `winapp cert install devcert.cer`. Then double-click the MSIX, or
`Add-AppxPackage`. Never sideload a development build on the work laptop.
- **The password** is random, not `winapp`'s publicly known default. It is in `~\.describe-dev\`, encrypted by Windows
  for this user on this PC, so a copy of the repository folder can't sign anything.
- **The key is only in the file.** `winapp cert generate` also leaves the certificate, with an exportable key, in the
  user's **Personal** store, and `winapp sign` leaves the key in the user's Windows key store
  (`%APPDATA%\Microsoft\Crypto\Keys`), a copy each time, which no certificate store shows. The script removes both. After
  a `winapp sign` or `winapp pack --cert` run by hand, the next `--sign` removes that certificate's copies. Trusting the
  `.cer` puts no key in the computer's store either.
- **`--sign` stops before the build** if `devcert.pfx` has no saved password (made before 25 December 2026, or on another
  PC) or is for another Publisher, and says to delete it. The next `--sign` makes a new one, to trust once more. Remove
  the old one from **Trusted People** (`certlm.msc`) and **Personal** (`certmgr.msc`).

**Facts about `winapp` 0.7.1:**
- `winapp manifest generate` makes the manifest and the default assets, with no SDKs and no certificate. It refuses
  to run unless the target folder exists and the `--executable` exists in the working directory. It writes
  `Executable="$targetnametoken$.exe"` (we set `describe.exe`) and a file with mixed CRLF and LF line ends.
- `winapp manifest update-assets <image> --manifest <path>` makes every tile and logo from one image, and takes SVG.
- `winapp pack <folder>` packs every file in the folder. It writes `resources*.pri`, `pri.resfiles` and
  `priconfig.xml` into it (the scaled assets need the PRI files). A manifest left in the folder would be packed too,
  hence the separate manifest folder. `--no-sign` delivers an unsigned package, for the Store. On first use it
  downloads `Microsoft.Windows.SDK.BuildTools` (10.0.28000.2957) into its own cache.
- `winapp cert generate` appends `devcert.pfx` to `.gitignore`, though `*.pfx` already covers it. The line is kept so
  the tree stays clean.

## The manifest (`src-tauri/msix/Package.appxmanifest`)

Made by `winapp manifest generate`, then edited:
- `Identity`: `Name="Dtype.DeScribe"`, `Publisher="CN=91C9FF05-C619-4D52-8155-375ADA47D090"`, and
  `PublisherDisplayName` `Dtype`, from Partner Center's **Product management → Product identity** (2026-10-31).
  `ProcessorArchitecture="x64"`. The package family name (the `Packages…` folder) follows from Name and Publisher,
  so the earlier test builds' `DeScribe_gsbrz2a1s0qx4` is gone.
- `DisplayName` DeScribe; `Application Id="DeScribe"` (it fixes the app's ID in Windows, so it doesn't change);
  `Executable="describe.exe"`; `EntryPoint="Windows.FullTrustApplication"`.
- `TargetDeviceFamily` `Windows.Desktop`, `MinVersion` 10.0.18362.0, `MaxVersionTested` 10.0.26200.0, as generated.
- One language, `en-us`. One capability, `runFullTrust`, which every packaged desktop app declares.
- `uap10:PackageIntegrity` with content enforcement on, as generated.
- The assets come from `src-tauri/icons/source.svg`, the favicon mark from `index.html` at 1024 px, which
  `npx tauri icon` also used for the exe and window icons in `src-tauri/icons/`.

## The window and the web view

- **Origin:** `http://tauri.localhost`. `isSecureContext` is true, so `crypto.randomUUID`, the clipboard and the
  File System Access API are there. The user agent is Edge 156's.
- **Storage** is the app's own WebView2 profile, not shared with the HTML file or any local page (so D3's warning
  doesn't apply). It is best-effort (`navigator.storage.persisted()` is false), with a quota of about 10.7 GB.
  - **Installed (MSIX):** in the package's own folder, `%LOCALAPPDATA%\Packages\<family name>\LocalState\EBWebView`,
    which uninstalling removes (DECISIONS T17). `lib.rs` sets the window's `data_directory` to
    `ApplicationData.Current.LocalFolder` when the app has package identity.
  - **Unpackaged** (`tauri dev`, the bare exe): Tauri's default, `%LOCALAPPDATA%\io.github.danielbird.describe\EBWebView`
    (123 MB after a few runs, most of it WebView2's own profile).
  - **Why it's set:** WebView2's `msedgewebview2.exe` runs outside the package, so Windows doesn't redirect its
    writes. Installed 1.0.0, without `data_directory`, kept its profile in the unpackaged folder, shared with
    `tauri dev`, where an uninstall would have left it (keys included).
- **Capabilities:** `src-tauri/capabilities/default.json` grants the app's twenty-three commands and nothing else
  (`build.rs` lists them with `AppManifest::commands`, so each needs its `allow-…` permission). Any other call is
  denied: `plugin:opener|open_url` ("opener.open_url not allowed"), `plugin:window|close`, an unknown command.
- **DevTools:** debug builds have them. Release builds don't, because the `devtools` feature isn't enabled
  (Tauri's `devtools` window option: "requires `devtools` feature flag to enable it in release builds").
- **Drag and drop:** since Phase 34 the window sets `dragDropEnabled: true`: Tauri takes a dropped file natively and
  WebView2's own HTML drop no longer reaches the page. Rust hands the file to `FileDrop` with where it landed (D53).
- **Window:** titled DeScribe, opens maximised (1280 × 860 when restored), at least 800 × 600. It starts
  light, with a white background (`"theme"` and `"backgroundColor"`), as the default theme is. `create` is false in
  `tauri.conf.json`: `src-tauri/src/lib.rs` builds the window from that config, with an `on_new_window` handler.
- **Theme (D99):** the page sends its choice with `set_window_theme { theme }` (`system`, `light` or `dark`;
  `src-tauri/src/window_theme.rs`) whenever it loads and on every change.
  - The command sets the window's theme, and with it the title bar and the page's `prefers-color-scheme`, which **System**
    follows. `ThemeChanged` then sets the colour behind the page to that theme's `--color-bg`. It also comes when Windows
    changes under **System**.
  - It is a sync command, so it runs on the main thread. The page sends one at a time, and the last choice wins
    (`src/desktop/windowTheme.ts`).
  - **Two open windows share one WebView2 profile,** and so one `prefers-color-scheme`. In a dark Windows, a page on **System**
    turns light for about 130 ms when a second window opens. If the second is on **Light**, it stays light under a dark title
    bar until the theme is chosen again.
  - Under **System** with Windows' high contrast on, the window is light (from tao's source, not tried).
- **Launch (DECISIONS T20):** `src-tauri/src/splash.rs` shows the mark in a borderless window, 128 px at 100 % and
  scaled for the monitor under the pointer, as soon as the exe starts. The main window is built hidden.
  `src-tauri/src/launch.rs` shows it when the page has finished loading (`on_page_load`) and the window has the page's
  theme, at most 1 s after the load. A watchdog shows it after 15 s whatever happens. tao records "maximised" on a hidden
  window and applies it on show, so the window never appears at 1280 × 860. WebView2 doesn't paint while its window is
  hidden, so the first paint comes after the window appears. That moment is blank, in the theme's background colour, during
  Windows' own open animation.
  - **Why it waits for the theme:** without that, the window was shown before its theme was set in all 100 measured warm
    starts, by 7–8 ms (median). In dark, a light title bar was seen for 14–44 ms in all 12 starts that were filmed. With it,
    none of 100 was shown early, none of 24 filmed looked light, and the start was no slower.
- **Folder access:** WebView2's File System Access prompts name the origin ("http://tauri.localhost will be able to
  edit files in …") and come twice, view then edit (W10, 1.0.0); their wording can't be set. The window's
  `on_permission_request` answers `PermissionKind::FileSystemAccess` (WebView2's `FILE_READ_WRITE`) with **Allow**,
  since the user has just chosen the folder in Windows' picker, but only while the app's own page is showing
  (`own_page.rs`); every other permission keeps WebView2's default (DECISIONS T18).
  **Confirmed on the installed build:** no prompts any more, including Chromium's three-way prompt for a remembered
  folder ("Allow this time / Allow on every visit / Don't allow") on Reconnect.
- **Links:** WebView2 opens nothing for a link with `target="_blank"` (W8, 1.0.0). The handler refuses every new
  window and opens `http`/`https` URLs in the default browser with `tauri_plugin_opener::open_url`. The plugin isn't
  registered, so it injects no script and needs no capability (DECISIONS T16). All the app's external links (Settings'
  About) have `target="_blank"`; a link without it does nothing, because of the next point.
- **Navigation:** `on_navigation` refuses every page but the app's own (`src-tauri/src/own_page.rs`):
  `http://tauri.localhost`, or `devUrl` under `tauri dev`. Turning on `useHttpsScheme` would need `own_page.rs` changed
  too; a test fails if it is. WebView2 still sends the first request to a refused address, but never shows the page.

### The CSP

As shipped, in `src-tauri/tauri.conf.json` (`app.security.csp`):

```
default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:;
media-src blob:; font-src 'self' data:;
connect-src ipc: http://ipc.localhost https://api.elevenlabs.io https://api.anthropic.com https://generativelanguage.googleapis.com https://*.cognitiveservices.azure.com https://*.services.ai.azure.com;
base-uri 'none'; form-action 'none'
```

As the web view received it (W13): the same directives, with three `'sha256-…'` sources added to `script-src` for
Tauri's own scripts. The hashes change with each build. `npm run verify:single-file` fails if `connect-src` here
(without `ipc:` and `http://ipc.localhost`), `API_HOSTS` in `vite.config.ts` and its own `ALLOWED_HOSTS` aren't the same
five hosts, or if this CSP loses `default-src 'none'` or gains `'unsafe-eval'`. The two Azure wildcards are for the
user's own Microsoft Foundry resource (D66, Phase 42), and are in the HTML file's CSP too (D70, Phase 44). The CSP
above is the one in the repository; W13 read the web view's before they were added.

## The Store

The steps for each release are in [RELEASING.md](../RELEASING.md#the-desktop-app).

**On the Store: 1.1.0** (the maintainer, 2026-11-16). The steps below weren't recorded when it was submitted; record
Partner Center's exact wording with the next submission.

| Step | What was done, and Partner Center's wording |
|---|---|
| Product | **DeScribe**, reserved 2026-10-31 as an *MSIX or PWA app*. |
| Product identity | In the manifest (2026-10-31): `Dtype.DeScribe`, `CN=91C9FF05-C619-4D52-8155-375ADA47D090`, `Dtype`. |
| Package | `release/DeScribe-v1.0.0-x64.msix` from `npm run desktop:pack`: unsigned (no `AppxSignature.p7x`), 3.0 MB, with that identity. Windows App Certification Kit 10.0.22621.5040: **PASSED** (see below). *Upload: not done yet.* |
| Visibility | *Available, but not discoverable: only the direct link reaches it. Record the setting's wording.* |
| Price and properties | *Free; category; the privacy policy URL; age rating; one screenshot.* |
| `runFullTrust` | *If asked: it's a desktop app.* |
| Certification notes | *The app needs the user's own API keys (ElevenLabs, and Claude or Gemini to translate).* From Phase 35, add the speech models' note below. |
| Description (from Phase 35) | The draft below, at the start of the description (Policy 10.2.4). *Record the submitted wording.* |
| Direct link | *The listing's URL, for the work laptop.* |
| Description (from Phase 36) | After Phase 35's sentence, among the features: "Transcribe on your computer: with NVIDIA's speech models, the recording stays on your computer and no ElevenLabs key is needed. It's slower than ElevenLabs and works in 25 European languages." *Record the submitted wording.* |
| What's new in 1.3.0 | "Transcribe on your computer, without ElevenLabs: download the speech models in Settings, then choose This computer on Setup." |
| Description (from Phase 40) | Phase 40's draft below, after Phase 35's sentence at the start (Policies 10.1.1 and 10.2.4), and a line among the features. *Record the submitted wording.* |
| Certification notes (from Phase 40) | Phase 40's note below, after Phase 35's. |
| Phase 36's checkpoint | `release/DeScribe-v1.3.0-x64.msix` (2026-11-16): unsigned, 5.4 MB, version 1.3.0.0. It has Phases 34–35 and Phase 36's checkpoint: the choice on Setup, progress, the last run in Settings, and About's Hugging Face text. *Submit it with Phase 35's description and certification note, after publishing PRIVACY.md.* |

### The certification kit

Run on 2026-10-31 (Start → **Windows App Cert Kit**, as administrator → **Validate Store App**): **overall result
PASSED**. All the required tests passed: package compliance, Windows security features, manifest resources, special
use capabilities, Windows Runtime metadata and high-DPI support.

One optional test, which the report says isn't used for Store onboarding, failed: **Blocked executables**.
`describe.exe` contains references to `CreateProcessW`, `ShellExecuteW` and `ShellExecuteExW`, and the strings
`cmd.exe` and `bash`. The kit's concern is Windows 10 in S mode, where launching other programs is restricted.
- **Where they come from:** the app never starts `cmd` or `bash`. `ShellExecuteW` is how the opener crate hands a link
  to the default browser (T16). The other references come from the libraries compiled in: Rust's standard library
  has the code that runs `.bat` files through `cmd.exe`, whether or not it's used.
- **Left as it is:** removing the opener crate wouldn't clear the test, because the standard library's references
  stay. The kit says to ignore entries that don't launch programs outside the app.

## Checklist

Maintainer's PC: Windows 11, WebView2 156.0.4314.56. The agent's rows ran on the debug exe with its own data folder,
driven over CDP (below) with the e2e mocks, so no real API was called. The maintainer's rows ran on the installed
1.0.0 MSIX (signed with the development certificate), with real keys. Work laptop: the app installed from the direct
link.

| ID | Check | Maintainer's PC | Work laptop |
|---|---|---|---|
| W1 | Install: a Start menu entry with the name and icon. The size of the MSIX and of the installed app. | **Pass.** The Start menu entry and the icon are right; it's in Installed apps. The MSIX is 3.0 MB, installed 8.7 MB. | *not run* |
| W2 | Opens on Home with no console window. Resizes down to its minimum without breaking the layout; sharp at 125 % and 150 %. | **Pass**, but it didn't open maximised. **Fixed:** the window now opens maximised (debug exe: 2560 × 1369 on a 2560 × 1392 work area; **confirmed on the installed build**). | *not run* |
| W3 | With **Remember keys** ticked, keys survive closing and reopening the app. Unticked, they're gone after a restart. | **Pass** (the maintainer, and over CDP). | *not run* |
| W4 | Choose a recording with the button and by drag and drop. Upload progress moves, and the transcript appears. | **Pass**, with the button and by drag and drop. | *not run* |
| W5 | **Translate to English** with Claude and with Gemini. | **Pass, mocked:** one request to each, and the turns read in English. *Real APIs: work laptop.* | *not run* |
| W6 | Click a turn: playback starts there, for an MP3, an M4A and an MP4. | **Pass** for all three. | *not run* |
| W7 | **Download .docx:** what happens, and where the file goes. | **Works:** the file goes to Downloads with no Save dialog. The app shows no sign that it saved. The maintainer wants a confirmation and "Save as .docx" in the app (Phase 25). **Done (D61, 2026-11-28):** **Save as .docx** opens Windows' Save dialog, then shows a tick. | *not run* |
| W8 | The links in Settings open in the default browser, not in the app window. | **Failed, fixed.** In the installed 1.0.0 the links did nothing. With the `on_new_window` handler, **ElevenLabs API keys page** opened in Chrome (the default browser), the app stayed put, and no error was logged (debug exe, over CDP). **Confirmed on the installed build.** | *not run* |
| W9 | The Copy buttons put text on the clipboard. | **Pass** (the maintainer). Over CDP, **Copy list** said "Copied 1 term."; reading the clipboard back from the page raises a WebView2 permission prompt. | *not run* |
| W10 | **Open project** with the existing folder code: the picker, **Add to project**, access after a restart. On the work laptop: does Edge's folder-write block (D34) apply inside the app? | **Pass, with Reconnect.** The picker opens, **Add to project** saves (the file is there after a restart). After a restart **Reconnect** is needed, and it asks for permission twice (view, then edit), in prompts that name `http://tauri.localhost`. The app now grants folder access itself, and the prompts are gone (**confirmed on the installed build**). The Reconnect screen had no **New project…**, though refusing a folder pointed to it; it has now, in both builds (**confirmed on the installed build**), on the same row as the other buttons when the window has room. | *not run* |
| W11 | The last transcript and the glossary survive a restart, and **Clear saved data** clears them. | **Pass.** Both were there after a restart; after **Clear saved data** ("…from this app.") and a restart, both were gone and the key stayed. | *not run* |
| W12 | Mouse Back and Forward, Alt+Left and Alt+Right (D28), F5, Ctrl+R, Ctrl+F, Ctrl+P, Ctrl+plus and Ctrl+minus: which do something. | **Pass.** All of them work except Ctrl+plus and Ctrl+minus, which is fine (no fix wanted). | *not run* |
| W13 | Debug build: the CSP the web view reports, and the Network panel shows only the three API hosts (plus Tauri's `ipc`), and the user's own Foundry resource once it's set up (Phase 42). | **Pass.** The CSP is [above](#the-csp). Requests over a whole run went to `http://tauri.localhost` and the three API hosts only, with no `ipc` traffic (the app makes no IPC calls). No console errors. | *not run* |
| W14 | **Update:** submit a second version. It updates and keeps keys, glossary and the last transcript. | *Store only* | *not run* |
| W15 | **Uninstall:** saved data goes too. Record where it lived. | **Failed in 1.0.0, fixed.** Installed 1.0.0 kept its data outside the package, in `%LOCALAPPDATA%\io.github.danielbird.describe\EBWebView`. With `data_directory`, a side-by-side test package (`DeScribe.Test`) kept it in `Packages\DeScribe.Test_gsbrz2a1s0qx4\LocalState\EBWebView` (7.6 MB on first launch), and uninstalling removed that folder. **Confirmed by the maintainer** on the installed build: after uninstalling, `PackagesDeScribe_gsbrz2a1s0qx4` was gone. | *not run* |
| W16 | **Launch:** the mark appears at once and looks sharp, with no taskbar button. The app then appears already maximised, with no blank window or jump, and Tab works without a click. In **Dark**, the title bar and the blank moment are dark (DT2). Check after a reboot (a cold start), at 100 % and 150 %, on a second monitor and on a blue wallpaper. | **Order and timing pass** (the agent, release exe, an empty profile). The splash was up within about 60 ms in four of five runs. The window appeared maximised at 600–730 ms and was never visible at 1280 × 860. Tab reached **Transcribe** with no click. With the page-load reveal disabled, the watchdog opened the window at 15.2 s. **How the mark looks on screen is still to check:** a full-screen, always-on-top window covered it in the agent's runs. *Cold start, 150 %, the second monitor and **Dark**: not run.* | *not run* |

**How my rows ran:** the debug exe was built with `CARGO_TARGET_DIR=src-tauri/target/cdp npx tauri build --debug
--no-bundle`. It was started with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` and
`WEBVIEW2_USER_DATA_FOLDER` set to a scratch folder, so it didn't touch the dev app's data. Playwright then connected
with `chromium.connectOverCDP` and used `tests/e2e/helpers.ts`'s mocks. Each restart closed the window gracefully
(`taskkill` without `/F`). The script isn't in the repo: automated desktop tests are Phase 25's.

## Transcribing on this computer (Phase 34)

DECISIONS.md D50, D51, D53; the engine and models in [local-stt.md](local-stt.md).

- **The commands** (`src-tauri/src/stt/commands.rs`; `stt_choose_recording` is in `shared/recording.rs`, since every provider's
  recording comes from it, and `set_close_guard` in `close_guard.rs`):

  | Command | What it does |
  |---|---|
  | `stt_choose_recording { multiple }` | Windows' Open dialog, for one file or several; hands the files to the page and returns their tokens in the message's order, or an empty list if the user cancelled |
  | `stt_status` | `ready`, `missing` or `unusable` (`damaged`, `outdated`, `cpu`), with the pack's info |
  | `stt_start { token, runId, onProgress }` | One run at a time; progress on the channel; the words, segments and timings |
  | `stt_cancel { runId }` | Ends that run's worker; its `stt_start` then fails with `cancelled` |
  | `set_close_guard { active }` | Whether closing the window should ask first |

- **Cancel and its run** (AUDIT-2026-11-19, BUG-3):
  - `runId` is the page's `crypto.randomUUID()` for the run.
  - `stt_cancel` is a sync command, so it runs on the main thread, and nothing orders it after `stt_start` taking the
    run's place. A cancel for a run that hasn't begun is kept, for that id only (the last 8), and the run fails with
    `cancelled` as it begins.
  - A cancelled run holds its place while its worker is ended and its pipes close, tens of milliseconds. **Start
    again** sits where **Cancel** was, so a new `stt_start` waits up to 3 s for a cancelled run to leave. A run that
    wasn't cancelled is refused with `busy` at once.
  - The place is freed by a guard's `Drop`, so a panic can't leave it held.
  - A worker that a hung driver keeps from exiting is let go of 2 s after its result, its failure or a cancel
    (`EXIT_WAIT` in `shared/ask.rs`; AUDIT-2026-12-21, BUG-2). The worker says how the run ended before it frees the models.
- **The recordings:** Rust chooses them (the dialog, or a native drop) and posts the page a read-only file handle for each with
  `PostWebMessageAsJsonWithAdditionalObjects`. The page calls `getFile()` (`src/desktop/recordings.ts`). The other way
  round fails: wry's message handler runs first and stops WebView2 calling later ones for any non-string message
  (D53).
  - One choice or drop is one message, `{ kind: "describe.recording", tokens, via, x?, y? }`, with the handles in the tokens' order
    (D92). `via` is `dialog` or `drop`; a drop says where it landed.
  - All of the files are handed over, or none. Folders in a drop are left out.
  - Rust takes at most 20 files at once (`MAX_CHOSEN`, the page's `MAX_SESSION_FILES`). It remembers each
    recording once WebView2 has taken it, for 24 hours (`KEEP_FOR`), with no limit on their number.
  - WebView2 may refuse the handover: a runtime without `ICoreWebView2_23` or `ICoreWebView2Environment14`, or a file
    it won't open.
  - `stt_choose_recording` waits for the answer and then fails with `recording`, or `recordings` if there were several. More than
    20 files fail with `too-many`.
  - A drop is reported with a plain `describe.drop-failed` message: `{ x, y, reason, detail }`, with the same three reasons.
  - The page also gives up if `getFile()` fails or no file arrives within 10 s. `FileDrop`, or the order window, then says it
    couldn't open the file, or all of them (AUDIT-2026-11-19, BUG-2).
- **The worker:** `describe.exe --stt-worker`, in a job object with `KILL_ON_JOB_CLOSE`. Job on stdin (or
  `--job <file>` for timing runs by hand), JSON events on stdout. If the job object can't be made, Cancel ends the
  process by its handle, and the worker exits (code 3) when a write to stdout fails, since the app has gone. It loads `nemo_speech_asr_c.dll` from beside the
  exe, or in a debug build from `DESCRIBE_STT_RUNTIME_DIR` or `src-tauri/stt-runtime/`. A run on a graphics card loads
  the Vulkan engine from `vulkan\` under the same folder ([Phase 37](#on-the-graphics-card-phase-37)).
- **Keep awake:** a `PowerRequestSystemRequired` power request is held for the run.
- **Closing:** while the page's guard is set, or a local run or a conversion is going, closing the window shows a task dialog
  (**Keep open** / **Close**). Checked first: WebView2's `beforeunload` didn't stop the window closing.
- **Debug-build switches** (none work in a release build):

  | Variable | Effect |
  |---|---|
  | `DESCRIBE_SPEECH_PACK_DIR` | The folder holding `<pack id>/` (`npm run desktop:fetch-models` fills `.speech-pack/`) |
  | `DESCRIBE_STT_RUNTIME_DIR` | Where the engine's DLLs are, if not `src-tauri/stt-runtime/` |
  | `DESCRIBE_STT_FAKE` | A script from `fixtures/local-stt/` instead of the engine: progress, then a result, a failure or a crash |
  | `DESCRIBE_STT_PICK` | The files the Open dialog returns without showing, for CDP: paths separated by `;` (one with a `;` in it in double quotes). Empty is a cancel. When one file is asked for, only the first counts |
  | `DESCRIBE_STT_PRETEND_NO_AVX2` | `1`: as if the processor lacked AVX2 |
  | `DESCRIBE_LLM_FAKE`, `DESCRIBE_LLM_RUNTIME_DIR`, `DESCRIBE_LLM_IDLE_SECS` | Gemma's (Phase 40): [local-llm.md](local-llm.md#the-commands-task-5) |

- **The engine pref:** until Phase 36 there is no UI. In DevTools, set `localStorage['describe.v1.prefs']` to include
  `"transcriptionEngine": "local"` and reload. `"localTextCleanUp": false` keeps the text verbatim.
- **The certification kit:** `release/DeScribe-v1.2.0-x64.msix` with the engine **passed** (the maintainer, 2026-11-15).
  So did `release/DeScribe-v1.3.0-x64.msix` with both engines (the maintainer, 2026-11-20; Phase 37's G10).
- **Size:** the MSIX is **5.3 MB** with the engine (version 1.2.0, 2026-11-15), against 3.0 MB without. The engine's
  DLLs are 6.7 MB uncompressed.
  - **With the Vulkan engine** (Phase 37, version 1.3.0, 2026-11-20, unsigned): the MSIX is **21.1 MB** (22,115,564 bytes),
    against 5.5 MB (5,743,233 bytes) from the same tree with the processor engine only. Installed, it's 65.5 MB against
    16.6 MB. `vulkan\` adds 48.9 MB uncompressed, 44.3 MB of it `ggml-vulkan.dll`, and about 15.6 MB to the MSIX.
    D58 lifts D50's 40 MB for this.
  - **With Gemma's engine** (Phase 40, version 1.4.0, 2026-11-29, unsigned): the MSIX is **37.7 MB** (39,479,851
    bytes), against 21.3 MB (22,327,449 bytes) from the same tree without `llm\`. Installed, it's 115.8 MB against
    66.1 MB. `llm\` adds 49.7 MB uncompressed (43.7 MB of it `ggml-vulkan.dll`) and about 16.4 MB to the MSIX. The
    model itself (14.4 GB) is a download, never in the package.

| ID | Check | Maintainer's PC | Work laptop |
|---|---|---|---|
| E1 | A real local run: speakers, word times, no key, no request to the API hosts. Playback, export. | **Pass** (the agent, debug exe over CDP, the 5-minute English recording): 10 turns, two speakers; 16.9 s in the engine; peak 1.09 GB; playback from turn 4 at 62.1 s; the `.docx` downloaded; requests only to `tauri.localhost` and IPC; no console errors; the worker gone afterwards. **The maintainer** (2026-11-15, `npm run desktop:dev`, a real recording): transcribed; renaming speakers and editing text worked. Add to project worked, but **translated an English transcript first** (6 batches): Parakeet reports no language, so with Auto-detect the doc's language is '' (open, see the phase's Handoff). *Translate on Output: by hand.* | *Phase 36* |
| E2 | Progress; Cancel; Try again. | **Pass** (fake engine): the worker gone 237 ms after Cancel, "cancelled" shown; Try again started a new worker. | |
| E3 | Each failure has its own message, with Technical details. | **Pass:** missing, damaged, outdated, the processor (pretended), an Ogg Opus file (Media Foundation's real `0xC00D36C4`, no path in the detail), out of memory and a crash (`0xC0000409`). Try again only for the last two. | |
| E4 | Closing mid-run asks first. | **Pass:** during a run the dialog appeared and the app stayed; with nothing running, closing closed. **The maintainer:** the dialog appears when closing during a run. | |
| E10 | A real drop on the window. | **Pass** (the maintainer, `npm run desktop:dev`): on Setup's zone the file is chosen; elsewhere in the window nothing happens. | |
| E5 | The capability grants only the app's commands. | **Pass:** `plugin:opener|open_url`, `plugin:window|close` and an unknown command were refused. | |
| E6 | *Laptop* profile: 1 h and 3 h within Phase 33's thresholds, within 15 % of the harness, word times at the end. | **Pass** (2026-11-15; the release exe's worker, pinned to `0xfff0`, "DeScribe laptop emulation" at 3,375 MHz, measured clock 3,294 MHz): **1 h in 328.3 s (11.0×)**, against the harness's 334.1 s; **3 h in 972.6 s (11.1×)**, against 998.2 s. Target 400 s for an hour, floor 600 s. Peak commit 4.9 GB; GPU 0.0 %. In the last 10 minutes of the 3-hour file, 1,533 of 1,644 words match the same word in the first copy, all within 0.5 s (median 0.08 s). | *Phase 36* |
| E7 | No GPU used with **Processor** chosen; the processor engine has no GPU backend (Phase 37: the Vulkan engine is a separate folder, G3). | **Pass:** `pinrun` saw 0.0 % on every GPU engine in the 5-minute and 1-hour runs; the build has `GGML_CUDA` and `GGML_VULKAN` off and no GPU DLL. | |
| E8 | No connections during a local run. | **Pass from the page** (E1's requests). *Rust's side by capture: by hand.* | |
| E9 | The C API's words as fast as the CLI's; both models in one worker. | **Pass** (pinned to `0xfff0`, full clock): 5 min in 18.8 s (Phase 33: 19.4 s), 1 h in 224.6 s (229.1 s). | |

## The speech models' download (Phase 35)

DECISIONS.md D54; the downloader as built and the S checks in [local-stt.md](local-stt.md#the-download-as-built-phase-35).

- **The commands** (`src-tauri/src/stt/commands.rs`), beside Phase 34's:

  | Command | What it does |
  |---|---|
  | `stt_status` | Also `downloading`, with `receivedBytes` and `totalBytes`, while a download runs |
  | `stt_download { downloadId, onProgress }` | Downloads the files `pack.json` lists, progress on the channel; fails with a kind (`blocked`, `offline`, `busy`, `disk`, `write`, `mismatch`, `gone`, `cancelled`, `in-use`, `other-window`) and a detail |
  | `stt_download_cancel { downloadId }` | Stops that download; the `.part` file is kept. One that comes before the download begins is kept, as for `stt_cancel` |
  | `stt_remove_models` | Deletes the models, their parts and receipts, and older packs' folders |

  None takes a URL, a host or a folder. A run, a download and a removal refuse each other (`in-use`, or
  `downloading` for `stt_start`).
- **Two open copies of the app** share the models, so each pack has a lock between them (`packs/lock.rs`; AUDIT-2026-12-21,
  BUG-3): Windows' lock on `speech-pack.lock` or `llm-pack.lock`, beside the pack's folder. A download or a removal has
  the pack to itself (`other-window` if it can't). A run, and Gemma's worker for as long as it lives, share it; they are
  refused with `downloading` or `not-ready` while another copy changes the pack. The files are empty and stay.
- **Where the models live:** `%LOCALAPPDATA%\Packages\<family name>\LocalCache\speech-pack\<pack id>\` installed
  (removed on uninstall, kept across updates: Phase 33's D7); `%LOCALAPPDATA%\io.github.danielbird.describe\speech-pack\`
  unpackaged. `receipt.json` beside the files remembers their hashes.
- **Closing** during a download asks first, as during a run. F5 cancels it.
- **Debug-build switches** (none work in a release build):

  | Variable | Effect |
  |---|---|
  | `DESCRIBE_SPEECH_PACK_DIR` | The root the downloads go to (and are checked in), instead of the app's folder |
  | `DESCRIBE_SPEECH_PACK_TEST_LIST` | A list to use instead of the compiled `pack.json`; its URLs may be `http://127.0.0.1:<port>/…` |

- **Trying it without Hugging Face:** `node scripts/speech-pack-test-server.mjs` serves two made-up files and writes
  `.speech-pack-test/test-pack.json` for `DESCRIBE_SPEECH_PACK_TEST_LIST`. Its scenarios (`ok` at 400 kB/s, `fast`,
  `no-range`, `redirect`, `drop`, `403`, `404`, `410`, `429`, `503`, `html`, `to-http`, `altered`) switch with
  `GET /scenario/<name>`.
- **The agent's rows** (local-stt.md's S table) ran on the debug exe built with
  `CARGO_TARGET_DIR=<repo>/src-tauri/target/cdp npx tauri build --debug --no-bundle` (an absolute path: Tauri runs
  cargo in `src-tauri/`, so a relative one lands in `src-tauri/src-tauri/`), against the stand-in, over CDP as
  above.

## Transcribe on this computer: the choice (Phase 36)

DECISIONS.md D50; the phase file's L checks. The agent's rows ran on the debug exe over CDP, with an empty pack folder
(`DESCRIBE_SPEECH_PACK_DIR`), the stand-in's list (`DESCRIBE_SPEECH_PACK_TEST_LIST`, scenario `fast`) and
`DESCRIBE_STT_PICK`. **With `DESCRIBE_STT_FAKE` set, `stt_status` always answers *ready*,** so the download, the choice
and Remove ran without it, and the run with `fake-slow.json` in a second launch on the same data folder.

| ID | Check | Maintainer's PC | Work laptop |
|---|---|---|---|
| L1 | Before the models are downloaded: Setup has no choice, and Settings offers **Download speech models**. | **Pass (the agent, 2026-11-16):** Setup's bands Recording, API key, Options. | |
| L2 | With the models downloaded: Setup offers the choice; ElevenLabs is chosen the first time; the choice survives a restart. | **Pass (the agent):** a group named "Transcribe with", ElevenLabs checked; This computer still checked after closing and reopening. | |
| L3 | This computer with no ElevenLabs key saved: Setup doesn't ask for one, and the run works with the network off. | **Pass from the page (the agent):** no API key band, no Zero retention or Number of speakers, 26 languages; the fake run made requests only to the app and IPC. *The network off: the maintainer.* | |
| L4 | An English, a German and a French recording, each locally: language, speakers, playback from a turn, rename, edit, translate, **Download .docx**, **Add to project**. | *The maintainer, with the real models.* Setup now asks for the language with This computer, so each transcript has one (D56). | |
| L5 | Progress moves and reads sensibly with a screen reader; Cancel; Try again. | **Pass (the agent, fake engine):** "Preparing…", then "Transcribing… 00:00:02", a bar and "00:00:20 of 00:10:00"; **Cancel** → "Transcription cancelled." and **Start again**, which ran again; a crash (`fake-crash.json`) → "Transcribing on this computer stopped unexpectedly. Try again." with Technical details, and **Try again** ran again. *A screen reader: the maintainer (Narrator).* | |
| L6 | The models removed after choosing This computer: Setup falls back to ElevenLabs; Settings offers the download again. | **Pass (the agent):** after Remove, Setup's bands Recording, API key, Options; after a new download, This computer was chosen again. | |
| L7 | A local transcript added to a project opens in the HTML file of the same release, on Output and in Analyse, and names its engine. | **Pass in e2e** (`localTranscript.e2e.ts`, seeded): Output's header and the `.docx` say "On this computer (NVIDIA Parakeet, Nemotron Diarization)"; the project session is read. *With a real local transcript: the maintainer.* | |
| L8 | About shows the Speech models part, says the models come from Hugging Face, and lists Hugging Face under Privacy and terms. The same before and after the download. | **Pass (the agent)** before and after. Licences: the Speech models part names each model, its copyright and card, "NVIDIA's own file, unchanged", then the licence's full text. | |
| L9 | The work laptop's real numbers. | | *The maintainer: [local-stt.md](local-stt.md#the-work-laptops-numbers-phase-36-l9).* |
| L10 | During a local run, a debug build makes no request at all: none from the page, and none from Rust (a capture of the app's connections). | **The page (the agent, fake engine):** requests only to `tauri.localhost`, `ipc.localhost` and `blob:`. *Rust's side, with the real engine and a capture: the maintainer.* | |

Also checked:
- after the fake run, Settings showed "Last recording: 00:10:00 of audio in 00:01:00." with its Timings;
- Language had no Auto-detect with This computer, and showed English;
- axe (WCAG 2.2 AA tags, as `a11y.e2e.ts`) on Setup and Glossary with This computer, Output while transcribing and
  after a failure, and Settings with Timings open: no serious or critical violations once the pointer was moved away
  and the page left still. Run straight after a click, axe caught the step nav and the header mid-change (contrast,
  target size); neither is this phase's UI;
- no console errors.

## On the graphics card (Phase 37)

DECISIONS.md D58; the engines and the numbers in [local-stt.md](local-stt.md#as-built-phase-37).

- **The commands** (`src-tauri/src/stt/commands.rs`), beside Phase 34's:

  | Command | What it does |
  |---|---|
  | `stt_devices` | The graphics cards, `{ name, kind: 'gpu' \| 'integrated-gpu', memoryBytes }[]` in ggml's order, from the Vulkan engine's probe (`--stt-worker --devices`, ended after 15 s). Empty without a `vulkan\` engine, without AVX2, or when the probe fails, and for the rest of the session once listing the cards has hung (audit GPU-2). Settings calls it when the band shows *ready*; nothing calls it at launch. |
  | `stt_start { …, device }` | `device` is optional, `{ name, nth }`. Left out, or with no Vulkan engine, the run is on the processor. On `device-missing` the same job runs once more on the processor, with no message. The worker must say `device-found` or `device-missing` within 15 s. If it doesn't, it's ended and not waited for, the job runs on the processor, and until the app restarts runs skip the card (audit GPU-2). In a run on a card, `engine`, `out-of-memory` and a worker that dies become `gpu`. The timings gain `device` (the card as the job named it, `{ name, nth }`, or null), and `threads` is null on a card. A run that asked for a card and ran on the processor has `fellBack: { device, reason }` (else null): the card it didn't use, `{ name, nth }`, and why, from `device-missing`'s `reason`, a hang, a hang earlier in the session, or no Vulkan engine (audit GPU-3). |

- **Debug-build switches** (none work in a release build), beside Phase 34's:

  | Variable | Effect |
  |---|---|
  | `DESCRIBE_STT_FAKE_DEVICES` | A JSON array of cards for `stt_devices` to return. With `DESCRIBE_STT_FAKE`, the fake worker looks for the job's card in it and says `device-missing` when it isn't there, so the real fallback runs. |
  | `DESCRIBE_STT_PRETEND_NO_GPU` | `1`: no cards, and `stt_start` ignores the device |

  The fake script's `cardFailure` (a kind, such as `gpu`) ends a run on a card with that failure, as given; on the
  processor the script runs as usual. `fixtures/local-stt/fake-gpu.json` is `fake-run.json` with `cardFailure: gpu`.
  Its `lingerMs` keeps the worker running that long after its result or failure, as a hung driver would.

  **Which failures are the card's (`gpu`):** in a run on a card, the worker gives `gpu` for the models' failures
  (loading, recognising, out of memory) and for the Vulkan engine not loading. The app adds a worker that dies without
  saying why (its crash and out of memory; an illegal instruction stays `cpu`). The decoder's failures (Media Foundation)
  and the app's own (finding the app, starting the worker) keep their kind, since the processor would fail the same
  way (audit GPU-1). A panic in the decoder thread still reads as the card's: the worker dies, and a crash can't say
  where it came from.
- **In the MSIX:** the processor engine beside `describe.exe` and the Vulkan engine in `vulkan\`, and since Phase 40
  Gemma's llama.cpp in `llm\` ([Size](#transcribing-on-this-computer-phase-34)). `vulkan-1.dll` is the graphics
  driver's and isn't in the package.
- **The agent's rows** ran on the debug exe over CDP, as in Phase 36, with `DESCRIBE_STT_PICK=tone-5s.wav`, and with
  the fakes where a row says so. The script isn't in the repo.

| ID | Check | Maintainer's PC | Work laptop |
|---|---|---|---|
| G1 | With the models ready: Settings shows **Run on** with **Processor** checked and each card by name. The choice survives a restart. Without the models: no group. | **Pass (the agent, 2026-11-20):** with `fake-gpu.json` and one made-up card, **Processor** was checked first, and the card stayed checked after a restart. With the real engine the probe listed the RTX 2070 SUPER and the UHD 770 (227 ms). Without the models: `SpeechPackSection.spec.ts`. | *The maintainer: the Radeon 740M.* |
| G2 | A 5-minute recording on each card: a transcript with speakers; Timings says **Ran on** the card; Task Manager shows the card busy and the processor mostly free. | **In part (the agent):** in the app, `tone-5s.wav` on each card said **Ran on** that card, with no console errors. The app's worker on the 5-minute recording: speakers on both cards, the card busy (42 % and 100 % max) and 1.9 and 1.1 logical processors busy ([local-stt.md](local-stt.md#as-built-phase-37)). *The 5-minute recording in the app, with Task Manager: the maintainer.* | *The maintainer.* |
| G3 | **Processor** chosen: the run is as before (E7's GPU 0.0 %), Timings says "Processor (8 threads)". | **Pass (the agent):** the processor runs (Tasks 3–5) showed no card use, and Timings said "Processor (8 threads)". The MSIX's processor files are Phase 33's, byte for byte (Task 6). | |
| G4 | Cancel during a run on a card: it stops at once, and the next run starts normally. Closing the window during one asks first, as today. | **Pass for the worker (the agent):** ended in 80–133 ms on each card, the card's memory freed, the next run finished. *In the app, and closing the window: the maintainer.* The close guard is E4's, unchanged. | *The maintainer.* |
| G5 | A failure on the card (`fake-gpu.json`): the message names the card; **Try on the processor** runs it on the processor; Settings still says the card. Screen reader: the message is announced, both buttons reachable. | **Pass (the agent):** "The graphics card (NAME) stopped while transcribing." with **Try again** and **Try on the processor**. The second gave a transcript, Settings still had the card, Timings said "Processor (8 threads)". No console errors. *A screen reader: the maintainer (Narrator).* | |
| G6 | The saved card gone (`DESCRIBE_STT_FAKE_DEVICES` without it): Settings checks **Processor**; a run uses the processor without a message; the card back, the choice is back. | **Pass (the agent).** | |
| G7 | No Vulkan (`DESCRIBE_STT_PRETEND_NO_GPU=1`): no group; runs as before. | **Pass (the agent).** | |
| G8 | A 1-hour recording on the RTX 2070 SUPER and on the UHD 770: times, peak memory, the cards' memory. | **Pass (the agent, the app's worker):** 25.8 s and 335.2 s, against 201.9 s on the processor. Peak commit 9.4 and 8.7 GB; the RTX 1.6 GB of its own memory, the UHD 770 1.1 GB shared. No empty 30 s window. In [local-stt.md](local-stt.md#as-built-phase-37). | |
| G9 | The work laptop: Phase 36's L9 recordings on the Radeon 740M, plugged in and on battery, and the 1-hour one during a Teams call. Measured, not a gate (D58). | | *The maintainer: [local-stt.md](local-stt.md#the-work-laptop-on-its-graphics-card-phase-37-g9).* |
| G10 | The MSIX: its size before and after, both engines inside, the Windows App Certification Kit passes. | **Pass.** The agent (2026-11-20): 21.1 MB against 5.5 MB without the Vulkan engine; installed 65.5 MB against 16.6 MB; all 19 engine files inside with their built hashes. **The maintainer** (2026-11-20): the certification kit passed on the latest build, `release/DeScribe-v1.3.0-x64.msix` with both engines. | |

## Gemma on this computer (Phase 40)

DECISIONS.md D63, D64; the file, the engine, the worker, placement and the numbers in [local-llm.md](local-llm.md).

- **The commands** (`src-tauri/src/llm/commands.rs`), beside the speech commands. Their arguments and answers are in
  [local-llm.md](local-llm.md#the-commands-task-5):

  | Command | What it does |
  |---|---|
  | `llm_status` | `missing`, `downloading`, `ready`, or `unusable` (`cpu`, `damaged`, `outdated`), with the pack's info |
  | `llm_download { downloadId, onProgress }` | Downloads the file `llm-pack/pack.json` lists, as `stt_download` does (D54), with 1 GB to spare checked first |
  | `llm_download_cancel { downloadId }` | Stops that download; the `.part` file is kept |
  | `llm_remove_model` | Ends an idle worker, then deletes the file, its part and receipt; `in-use` while a request runs or waits, `other-window` while another copy of the app has Gemma |
  | `llm_generate { requestId, device, request, onEvent }` | Queues one request; starts the worker on the first; events `waiting`, `loading`, `prompt`, `token` |
  | `llm_cancel { requestId }` | Drops a waiting request, or cancels the running one (the worker is ended if it hasn't confirmed in 5 s) |

- **The worker:** `describe.exe --llm-worker`, in a job object as the speech worker. It loads llama.cpp from `llm\`
  beside the exe, or in a debug build from `DESCRIBE_LLM_RUNTIME_DIR` or `src-tauri/llm-runtime/`. It keeps the model
  loaded for 10 minutes without a request, and makes way when a transcription starts on its card while it's idle.
- **Where the file lives:** the package's `LocalCache\llm-pack\<pack id>\`, or
  `%LOCALAPPDATA%\io.github.danielbird.describe\llm-pack\` unpackaged, beside `speech-pack\`. Each pack's clean-up and
  **Remove** touch only folders whose receipt is of their kind. **Clear saved data** leaves it.
- **Closing** during a request (running or waiting) or Gemma's download asks first. F5 cancels the page's requests
  and the download; the model stays loaded. A power request keeps Windows awake while a request runs.
- **Debug-build switches** (none work in a release build):

  | Variable | Effect |
  |---|---|
  | `DESCRIBE_LLM_FAKE` | A script from `fixtures/local-llm/fake-*.json` instead of the engine. Gemma stays *missing* until the (test) pack is downloaded |
  | `DESCRIBE_LLM_RUNTIME_DIR` | Where llama.cpp's DLLs are, if not `src-tauri/llm-runtime/` |
  | `DESCRIBE_LLM_IDLE_SECS` | The idle time in seconds instead of 10 minutes |
  | `DESCRIBE_LLM_PACK_DIR` | The root the file goes to (and is checked in). `npm run desktop:fetch-models -- --llm` fills `.llm-pack/` |
  | `DESCRIBE_LLM_PACK_TEST_LIST` | A list to use instead of the compiled `pack.json`. `scripts/speech-pack-test-server.mjs` writes `.speech-pack-test/test-llm-pack.json`, for an 8 MB made-up `gemma.gguf` |
  | `DESCRIBE_STT_FAKE_DEVICES`, `DESCRIBE_STT_PRETEND_NO_GPU` | The card list Gemma's band reads is the speech engine's (`stt_devices`), so these switch it too |

- **The agent's rows** ran on the debug exe over CDP, as in Phase 36, with a scratch WebView2 profile, one made-up
  card (`DESCRIBE_STT_FAKE_DEVICES`), the stand-in server's test pack, the fake worker and `DESCRIBE_LLM_IDLE_SECS=6`.
  The script isn't in the repo.

| ID | Check | Maintainer's PC | Work laptop |
|---|---|---|---|
| LM1 | Settings with a card: **Download Gemma (14.4 GB)**, its progress, Cancel and a second Download (resumed where the network honours Range), *ready*, **Remove**. Without a card: the band's one line and no Download. On the work laptop, through the company network (as S1). | **In part (the agent):** the test pack downloaded to *ready* and **Remove Gemma** removed it, during LM2. The real file came down through `desktop:fetch-models -- --llm`, not the app (Task 4). The download code is the speech models' (S1–S10). Without a card, and **Run on** with two: `LocalModelSection.spec.ts`. *Cancel and resume with the real file in the app, and the band without a card: the maintainer.* | *not run* |
| LM2 | Greyed out until the download, choosable after, greyed again after **Remove** but still the saved choice; **Summarise**, a chat question and **Translate** each say it isn't ready. | **Pass (the agent):** the project model list greyed out before the download, choosable after it, greyed again after Remove and still the saved choice; a chat question and **Summarise all** each said Gemma isn't downloaded, with **Open Settings**, and the queue stopped at the first session. *Translate wasn't driven* (it needs a transcript on Output): `TranslateDialog.spec.ts` covers the disabled radio and its note. | *not run* |
| LM3 | **Translate to English** with Gemma: a 37-minute German and a French transcript, beside Claude's; the time and Timings. | *Not run: the maintainer's transcripts and Claude's runs.* | *LM13* |
| LM4 | **Add to project** with Gemma: a German session translated and summarised; its quotes found or marked; the time. | *Not run: the maintainer.* | *LM13* |
| LM5 | The chat: three questions, one a follow-up, then `/compact`; quotes checked; **Stop** within 2 s; Low and High effort. | **Stop (the agent, fake worker):** "Stopped" in about 20 ms, and the next question answered. *The real questions, `/compact` and the efforts: the maintainer.* | *LM13* |
| LM6 | Placement and memory on the RTX 2070 SUPER and the UHD 770, at a short prompt and near the full context. | **In part (the agent, `--probe`):** at a 2,166-token prompt, the RTX put the experts on the processor and the UHD 770 everything on the card; both fit the 65,536 context ([local-llm.md](local-llm.md#placement-and-memory-task-4-part-of-lm6)). *Near the full context: not run.* | *LM13* |
| LM7 | Prefix reuse: the second question reads far fewer tokens; after a translation batch, the next reads in full. | **In the worker (the agent):** a restored checkpoint read 28 of 3,202 tokens, with the same greedy answer. *In the app: not run.* | |
| LM8 | A local transcription and a Gemma summary at once on one card; then a transcription within ten idle minutes ends Gemma's worker. | **The rule (the agent):** `llm_worker.rs` and `host.rs` end an idle worker for a transcription on its card, and not a busy one. *Real memory on one card: not run.* | |
| LM9 | Network off: LM3–LM5 work; no connection from DeScribe. | *Not run: the maintainer, with LM3–LM5.* | |
| LM10 | Closing during a request asks first; F5 cancels it; ten idle minutes end the worker, and the next request says "Loading Gemma…". | **Pass (the agent):** "Loading Gemma…" on the first question, and again after the idle time; F5 while the model loaded cancelled the page's requests and the load carried on, and a new question answered. *The close prompt: not run (a native task dialog).* | *not run* |
| LM11 | The failures with the fake worker, each message, **Summarise all**'s stops, "Waiting for Gemma…", a screen reader. | **Pass (the agent):** each message as in the User Guide's troubleshooting; **Summarise all** stopped at the first session on not ready, `no-card`, `memory` and `gpu`, and went on past `too-long` and `bad_output`; the chat's `too-long` names /compact; "Waiting for Gemma…" behind a summary. *Narrator: not run* (the live regions are unit-tested). | |
| LM12 | The MSIX: size before and after, all three engines inside, the certification kit passes. | **In part (the agent):** 37.7 MB against 21.3 MB without `llm\`; all 28 engine files inside with their hashes; the staged exe runs Gemma from `llm\` ([Size](#transcribing-on-this-computer-phase-34)). *The certification kit and installing it: the maintainer.* | |
| LM13 | The Store build on the work laptop: LM6's measures on the Radeon 740M, then LM3, LM4 and one LM5 question, plugged in and on battery. Measured, not a gate. | | *The maintainer.* |

## Microsoft Foundry (Phase 42)

Transcription with MAI-Transcribe-2.5 and Claude, in the user's own Foundry resource (DECISIONS.md D66). The page makes
every request; Rust only converts the recording ([below](#the-recording-converted-for-microsoft-foundry-phase-42)). Facts about
the service and the live checks FY1–FY8 are in [foundry.md](foundry.md).

**The agent's results** are from the debug exe over CDP, with a new WebView2 profile, a local HTTPS server in place of
Foundry and every other host blocked (2026-12-15). The maintainer's are from a real resource. The installed MSIX hasn't run.
The recording has to be outside `AppData` on a first launch.

| ID | Check | Maintainer's PC | Work laptop |
|---|---|---|---|
| MF1 | Settings → **Microsoft Foundry**: paste the endpoint and the key, tick the deployed models, **Verify** says that transcription and each model are fine. A wrong key, endpoint and deployment name each say what to do. Restart without **Remember keys**: Foundry is still chosen on Setup, and Next waits for the key. | **In part (the agent):** set up in the debug app, and the restart. Verify with stubbed replies, in the dev server's desktop mode. **The maintainer (2026-12-15):** Verify passes both halves on a real resource, in a debug build, before Settings took a deployment for each model. *Left: the wrong key, endpoint and deployment name (FY7).* | *not run* |
| MF2 | Transcribe a 3-hour `.m4a` with several speakers: "Preparing the recording…", then "Uploading part 2 of 4" and "Transcribing part 2 of 4…"; one label per person, nothing lost or doubled at the cuts. | **In part (the agent):** a generated 130-minute `.m4a` in 3 parts, with all 7,800 words back once each. *Real speech: the maintainer, with FY3.* | *not run* |
| MF3 | Transcribe a stereo `.wav` with a glossary: speakers are told apart, and the terms are spelled right. | *Not run: the maintainer, with FY2 and FY8.* | *not run* |
| MF4 | Cancel while converting, and again while uploading: it stops at once, and `foundry-uploads\` is empty. The same after a failed run. | **Pass (the agent)** for the cancels, also while waiting for the reply. A failed run: in the specs. | *not run* |
| MF5 | Close the window while converting, and again while uploading: DeScribe asks first. After closing anyway, `foundry-uploads\` is empty. | *Not run.* | *not run* |
| MF6 | With **Claude in Foundry**: translate a transcript, **Add to project** with a summary, ask a question and a follow-up. The summary's details name the Claude model, and the HTML file opens the session. With both models deployed, choose the other one as the project's model: the open chat goes on with its own, and **New chat** starts on the other. Each request reaches its own deployment. | *Not run: the maintainer, with FY4.* | *not run* |
| MF7 | Narrator reads each phase once ("Preparing the recording…", the upload, each part), Verify's two results, and an error with its buttons. | *Not run: the maintainer.* | *not run* |
| MF8 | The installed MSIX: its **first launch**, then a Foundry transcription, then no file in `foundry-uploads\`. The Windows App Certification Kit passes. | *Not run: the maintainer.* | *not run* |

## The recording, converted for Microsoft Foundry (Phase 42)

Phase 42's decision 6. The page's side is `src/providers/transcription/foundry/bridge.ts`.

- **The commands** (`src-tauri/src/foundry/commands.rs`). None takes a path:

  | Command | What it does |
  |---|---|
  | `foundry_prepare { token, runId, onProgress }` | Converts the recording to a 16-bit mono WAV; returns `{ job, bytes, sampleRate, dataStart }`. One at a time. Progress: `{ phase: 'converting', doneSec, totalSec }` |
  | `foundry_read { job, start, length }` | That range of the copy, as an `ArrayBuffer`: all of it or an error, at most 16 MiB at once |
  | `foundry_cancel { runId }` | Ends that conversion; its `foundry_prepare` then fails with `cancelled`, also if the cancel came first |
  | `foundry_release { job }` | Deletes the copy; one that is already gone is fine |

- **The worker:** `describe.exe --convert-worker` (`foundry/worker.rs`), in a job object as a local run is. It reads `{ recording, output }` on stdin,
  writes the file itself, and needs no speech engine or model.
- **Errors** (`foundry/error.rs`): `busy`, `recording`, `unreadable`, `out-of-memory`, `engine`, `cancelled`, `ogg-opus` (Windows can't decode it, and the page can upload it as it is) and `disk`
  (less free space than the copy needs plus 100 MB).
- **The copies** are in `foundry-uploads\` in the app's folder (`app_folder.rs`), named by job id, 115 MB an hour.
  - Each is deleted on release, on a failed or cancelled conversion, on reload and when the window closes. One left by a crash is
    deleted at the next start.
  - The app holds each one open, so a second DeScribe can't delete it.
  - Windows is kept awake from the start of the conversion until the copy is released, so during its upload too.
- **Why the page doesn't get a `File`:** a first launch can't open files in the app's folder (WebView2 159): `getFile()` fails with `SecurityError` until DeScribe is
  restarted. It affects `%LOCALAPPDATA%`, `C:\ProgramData` and dot folders in the home folder, not Documents, Desktop, Music,
  Downloads or an ordinary folder in the home folder. Found with a new, unpackaged profile; the installed MSIX is untested.
  `foundry_read` needs no file handle, so it works then too. A recording chosen from one of those folders still fails.

## Several recordings in one session (Phase 48)

DECISIONS.md D92. The desktop app's part is choosing several files at once: the command and the message are under
[Transcribing on this computer](#transcribing-on-this-computer-phase-34).

| ID | Check | Maintainer's PC | Work laptop |
|---|---|---|---|
| MS2 | A real interview in two files with **This computer**, and again with **Microsoft Foundry**: the turns at the break, the speakers, and **Match speakers across files** | *Not run: the maintainer.* | *not run* |
| MS3 | Choose several files at once in the Open dialog, and again by dropping them on Setup. Drag them into another order in **Order the recordings**. | *Not run: the maintainer.* | *not run* |

MS1 and MS4 are row 32 of the [manual checklist](../TESTING.md#manual-checklist-before-every-release).

## API keys in Windows Credential Manager (Phase 43)

DECISIONS.md D67. The page's side is `src/desktop/keys.ts` (the commands), `src/storage/desktopKeys.ts` (the rules) and
`src/storage/keyCopies.ts` (what is in `localStorage`), all behind `src/storage/secrets.ts`. The full rules are in
[the phase file](../phases/43-credential-manager.md#decided-in-this-file-the-maintainer-can-change-them).

- **The commands** (`src-tauri/src/keys/commands.rs`). `provider` is `elevenlabs`, `claude`, `gemini` or `foundry`, and anything
  else is refused, so the page can't reach another program's entries. One thread does what they ask, in order:

  | Command | What it does |
  |---|---|
  | `keys_load` | Returns `{ blocked, keys }`, with each provider's key as `none`, `known`, `unread` (there may be one, but Windows couldn't open it) or `undeleted` (forgotten, but its entry is still there) |
  | `keys_save { provider, key, remember }` | `remember`: writes the entry and reads it back to compare. Otherwise: keeps the key in memory until the app closes, and deletes the entry |
  | `keys_forget { provider }` | Deletes the key from both. One that isn't there is fine |

- **Errors:** `{ kind, code }`: `save`, `forget` or `blocked`, with Windows' error code. Never a key.
- **The entries:** generic credentials, kept on this computer only, with the key as UTF-16LE text of at most 1,280 characters.
  - The installed app's are `Dtype.DeScribe/<provider>`. Every build without package identity (`tauri dev`, the bare exe)
    shares `Dtype.DeScribe.dev/<provider>`.
  - To list them, use PowerShell (Git Bash turns `/list` into a path): `cmdkey /list | Select-String DeScribe`
  - Uninstalling the app leaves them.
- **Starting an unpackaged build moves the keys its profile has** in `localStorage` to the `.dev` entries. For tests, set
  `WEBVIEW2_USER_DATA_FOLDER` to a new folder. The `.dev` entries are still shared, so delete what you add.
- **Where an organisation blocks Credential Manager,** remembered keys stay in `localStorage`, unencrypted.
- **Publish PRIVACY.md with the release** that has this, not before: it says where the keys are.

**The results so far** are the agent's, with fake keys, on a release exe without package identity unless the row says otherwise.

| ID | Check | Maintainer's PC | Work laptop |
|---|---|---|---|
| CM1 | Save, restart, untick, F5, restart, **Forget all keys**: the entries come and go. | **Pass.** | *not run* |
| CM2 | After CM1, the fake key is nowhere in the profile's `EBWebView` folder. | **Pass.** After an update from 2.0.0, its old text was still in `Local Storage`, as expected: Chromium rewrites those files in its own time. | *not run* |
| CM3 | Change an entry's password in Windows' Credential Manager window and restart: DeScribe uses the new key. | *Not run.* If it doesn't, the window saves another encoding than `cmdkey`. | |
| CM4 | With the organisation's policies: save and restart in the installed app. | | **In part (the maintainer):** `DisableDomainCreds` is 0, and an entry saved with `cmdkey` was there after signing out and in. *Left: the installed app.* |
| CM5 | Uninstall: the entries stay. Reinstall: the keys are found. | **In part:** yes to both, with a small test package. *Left: DeScribe itself.* | *not run* |
| CM6 | Update from 2.0.0 with saved keys: they work, and the old `localStorage` entries are gone. | **In part:** yes to both, with 2.0.0's bare exe. *Left: the Store's package.* | *not run* |
| CM7 | Start-up: how long reading the keys takes, the first start after signing in to Windows included, and whether a blank window shows. | **In part:** 11–15 ms over 11 starts, and the first paint no later than in 2.0.0. *Left: the first start after signing in, and a look at the window.* | *not run* |
| CM8 | Narrator reads a failure's line once, whether it appears while Settings is open or was there before (then on the checkbox). The Windows App Certification Kit passes. | *Not run: the maintainer.* | *not run* |
| CM9 | Paste a key and close at once; **Forget all keys** and close at once. Both hold after a restart. | **Pass**, closed by a script. | *not run* |

**Not seen for real:** a computer where Credential Manager is blocked, and an entry that Windows won't delete. Both have been tested
only with stand-in replies.

## Input for Phase 25

**Can stay as it is** (it works in the web view): the API calls (CORS accepts `http://tauri.localhost`, D35), the
transcription upload with progress, translation, playback from a blob URL, `clipboard.writeText`, IndexedDB and
localStorage in the app's own profile, the keys' Remember setting, and Clear saved data.

**To replace or decide, once the open rows are in:**
- **Folders:** W10 decides whether the web view's File System Access is enough, or whether Tauri's `fs` and `dialog`
  plugins are needed (with access that survives a restart).
- **Export (W7):** the `.docx` lands in Downloads with no sign in the app. The maintainer wants a confirmation, and
  the button named "Save as .docx" in the app, which suggests a **Save** dialog. **Done:** D61.
- **Reconnect is still needed (W10):** the app now grants folder access without prompts, but after a restart the
  remembered folder still needs the **Reconnect** click. Tauri's native file access would keep it across restarts.
- **Keys:** they sit in the app's localStorage. **Done:** they are in Windows Credential Manager (D67, Phase 43), and
  `secrets.ts` stayed synchronous, since the keys are read once, before the app starts.
- **Wording:** messages that say "browser" are wrong in the app, beyond the three Settings texts already done:
  "This browser can't open project folders", "The browser didn't let DeScribe use this folder… ask IT", "This browser
  isn't saving …", and the folder notices. Phase 23's read-only mode adds more (it asks the browser to "upload" the
  folder).
- **Closing mid-run:** done in Phase 34 (D53): closing asks first while a job, a translation or the pipeline runs.
- **A forced kill loses recent localStorage writes.** With `taskkill /F`, a key saved half a minute earlier was gone
  after a restart, while IndexedDB kept the transcript. A crash or a forced shutdown could do the same.
- **Phase 35's wording, drafted** (Store Policies 7.20: 10.2.2 no dynamic code, 10.1.1 describe the important
  limitations, 10.2.4 disclose a dependency at the start of the description). The maintainer submits it and records
  what Partner Center took:
  - **At the start of the description:** "Transcribing on this computer is optional: when you ask, DeScribe downloads
    about 0.8 GB of NVIDIA speech models from Hugging Face. Otherwise DeScribe transcribes with ElevenLabs, using your
    own API key."
  - **Certification notes:** "In Settings, Download speech models fetches two NVIDIA model files (about 0.8 GB) from
    huggingface.co, only when the user clicks it. They are data, not code: the speech engine that reads them ships
    in the package, and the app checks each file's size and SHA-256 before using it. Nothing is downloaded at
    launch or in the background."
- **Phase 40's wording, drafted** (the same policies). The maintainer submits it with the release that has Gemma:
  - **At the start of the description, after Phase 35's sentence:** "Gemma is optional too: when you ask, DeScribe
    downloads Google's Gemma 4 model, about 14.4 GB, from Hugging Face, to translate, summarise and answer questions
    on your computer. It needs a graphics card and is slower than Claude or Gemini."
  - **Among the features:** "Translate, summarise and ask about projects on your computer: with Google's Gemma 4,
    transcripts, summaries and chats aren't sent anywhere, and no Claude or Gemini key is needed."
  - **Certification notes:** "In Settings, Download Gemma fetches one Google model file (about 14.4 GB) from
    huggingface.co, only when the user clicks it, and only on a computer with a graphics card. It is data, not code:
    the engine that reads it (llama.cpp) ships in the package, and the app checks the file's size and SHA-256 before
    using it. Nothing is downloaded at launch or in the background. The model runs in a process the app starts and
    makes no network connections."
- **Storage isn't persistent:** `navigator.storage.persist()` could ask for it, so Windows doesn't evict it under
  storage pressure.
- **One instance, ARM64, moving data over from the HTML file:** still out of scope (the app starts with no saved
  data).

## Verification log

| Date | Where | What | Result |
|---|---|---|---|
| 2026-10-31 | Maintainer's PC | `npx tauri info`; `desktop:dev` and `desktop:build` | Pass (the maintainer, then Phase 24). The release exe is windowed. |
| 2026-10-31 | Maintainer's PC, debug exe over CDP | Startup with no permissions; the CSP header; `isSecureContext`; browser APIs | Opens on Home with no console errors. See [the window and the web view](#the-window-and-the-web-view). |
| 2026-10-31 | Maintainer's PC, debug exe over CDP, e2e mocks | W3, W4 (button), W5 (mocked), W6 (WAV), W9, W11, W13 | As in the [checklist](#checklist). |
| 2026-10-31 | A clean worktree of `99fb67b`, after `npm ci` | `npm run desktop:pack` | An unsigned x64 MSIX, 3.0 MB. |
| 2026-10-31 | Maintainer's PC | `npm run desktop:pack -- --sign` | A signed MSIX (development certificate, `CN=DanielBird`). |
| 2026-10-31 | Maintainer's PC, the installed 1.0.0 MSIX, real keys | W1, W2, W4, W6, W7, W8, W9, W10, W12 (the maintainer) | As in the checklist. W8 failed. |
| 2026-10-31 | Maintainer's PC, debug exe over CDP | W2 and W8 after the fixes | Opens maximised; the link opened in Chrome. |
| 2026-10-31 | Maintainer's PC, the installed 1.0.0 MSIX | Where it keeps its data (W15, first half) | In `%LOCALAPPDATA%\io.github.danielbird.describe\EBWebView`, outside the package. |
| 2026-10-31 | Maintainer's PC, a test package (`DeScribe.Test`, same certificate) beside the installed app | W15 with `data_directory`: install, launch, uninstall | Data in the package's `LocalState\EBWebView`; gone after uninstalling. The installed app wasn't touched. |
| 2026-10-31 | Maintainer's PC, the rebuilt MSIX (with T17, T18, the light title bar) | W2, W8, W10 (no folder prompts), W15 | All confirmed by the maintainer. |
| 2026-10-31 | Maintainer's PC, Windows App Certification Kit 10.0.22621.5040 (Windows 11 26200), the unsigned 1.0.0.0 MSIX | **Validate Store App** | **Passed.** Every required test passed. One optional test failed, *Blocked executables*: see [the certification kit](#the-certification-kit). |
| 2026-11-08 | Maintainer's PC, release exe, a scratch profile (the agent) | W16: a script polling the app's own windows, `PrintWindow`, and CDP for the page's paint timings, focus and reload | As in the checklist. In the run with paint timings: page loaded at 686 ms, window shown at 727 ms, first paint at 803 ms after the process started. |
| 2026-11-08 | Maintainer's PC, debug exe with the page-load reveal disabled (not committed) | The 15 s watchdog | The window appeared and the splash closed at 15.2 s. |
| 2026-11-16 | Maintainer's PC, debug exe over CDP, the stand-in server (the agent) | Phase 35's S1 (missing, installed), S2, S4, S5, S6, S9 | As in local-stt.md's S table. |
| 2026-11-20 | Maintainer's PC, debug exe over CDP (the agent) | Phase 37's G1, G5, G6, G7, and runs on each card with the real engine | As in the [G table](#on-the-graphics-card-phase-37). |
| 2026-11-20 | Maintainer's PC (the agent) | `npm run desktop:pack`, before and after the Vulkan engine | 5.5 MB, then 21.1 MB; the engine files checked against `built.json` inside the MSIX. |
| 2026-11-20 | Maintainer's PC (the maintainer) | Windows App Certification Kit on the 1.3.0 MSIX with both engines (G10) | **Passed.** |
| 2026-11-29 | Maintainer's PC, debug exe over CDP, the fake Gemma worker and the stand-in server (the agent) | Phase 40's LM2, LM5's Stop, LM10 (idle end, F5) and LM11 (not ready, `no-card`, `memory`, `gpu`, `too-long` in a session and in the chat, `bad_output`, "Waiting for Gemma…") | All pass; details in the phase file's Handoff (Task 7). LM10's close prompt wasn't run: the task dialog is native. |
| 2026-11-29 | Maintainer's PC (the agent) | `npm run desktop:pack`, before and after Gemma's engine (Phase 40's LM12, first half) | 21.3 MB, then 37.7 MB. All 28 engine files are in the MSIX with their `built.json` hashes, in three folders. The staged release exe's `--llm-worker --template` and `--probe` load `llm\` from beside it, and Gemma runs on the RTX 2070 SUPER. |
| 2026-12-16 | Maintainer's PC, the release exe on a scratch profile over CDP, and a signed test package (the agent) | Phase 43's task 1: where keys reach the disk, and Credential Manager from a package | Today's keys are in plain text in the profile, unticked ones too until the next start. Credential Manager works from a package. Details in the phase file's Handoff. |
| 2026-12-16 | Maintainer's PC, a release exe on scratch profiles over CDP, fake keys (the agent) | Phase 43's CM1, CM2 and CM9, and CM6 and CM7 in part | All pass. Keys saved by 2.0.0's exe moved to Credential Manager. Reading the keys takes 11–15 ms, and the first paint is at 280 ms, against 276 ms in 2.0.0. Details in the phase file's Handoff (Task 5). |
| 2026-12-16 | Maintainer's PC, a release exe on a scratch profile over CDP, fake keys (the agent) | Phase 43's task 6: what Settings says when a key can't be read, saved or moved, with failures caused in Windows | All pass. `forget` and `blocked` were seen only with stand-in replies. Details in the phase file's Handoff (Task 6). |
| 2026-12-16 | Work laptop (the maintainer) | Phase 43's CM4 in part, with `cmdkey` | `DisableDomainCreds` is 0. A generic entry is saved, and is still there after signing out and in. |
| 2026-12-25 | Maintainer's PC, a debug exe on a scratch profile over CDP (the agent) | Navigation (security audit, SEC-4): a script's, a link without `target="_blank"` and a `blob:` page; F5, a download, and read-write access to a file | All three refused; the rest work, access without a prompt. An exe from 2026-12-16 followed all three. |
| 2026-12-28 | Maintainer's PC, a scratch Tauri app with the real `recording.rs` and `recordings.ts`, WebView2 159 (the agent) | Phase 48: one message with 1, 3 and 20 file handles | All arrive in order, each with its token. A file deleted after Rust's check fails in `getFile()`; one that another program has locked arrives, but can't be read. |
| 2027-01-01 | Maintainer's PC, a patched scratch copy with a small window and no splash (the agent) | Phase 52: 100 warm starts without the wait for the theme and 100 with it (in each, 80 dark and 20 light), some of them filmed; two windows at once | As under **Launch** and **Theme** in [the window and the web view](#the-window-and-the-web-view). Not tried: a real change of Windows' theme, the installed MSIX, a cold start, a maximised window after the splash. |
| – | Work laptop | W1–W16 from the direct link | Not run |
