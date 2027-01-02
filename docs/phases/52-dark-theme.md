# Phase 52 — A dark theme

**Goal:** Settings offers **System**, **Light** and **Dark**, in the HTML file and the desktop app. The choice is remembered, applies
at once, and covers the whole window, including the desktop app's title bar.

**Out of scope:** other colour themes, a high-contrast theme, a switch outside Settings, the `.docx` export (always dark text on
white), the launch splash, and Windows' own dialogs (the file pickers and **DeScribe is still working**).

**Depends on:** Phases 0, 24, 32 (the hidden start) and 43 (`main.ts` reads the keys first). Branch `phase-52-dark-theme` from `main`.

**Read first:** DECISIONS.md D13, D67, D87 and T20; `docs/reference/desktop.md` (**Window**, **Launch**);
`src/main.ts`; `src/stores/settings/prefs.ts`.

## Decisions

| Question | Answer |
|---|---|
| The choices | **System**, **Light**, **Dark** |
| The default, also after an update and after **Clear saved data** | **Light** (the maintainer, 2027-01-01): dark is opt-in, and an update changes nothing for anyone |
| Where it is saved | `theme` in the preferences (`describe.v1.prefs`), so nothing new is stored |
| Other open tabs of the HTML file, or windows of the app | They change when reloaded or restarted |
| Text copied with **Ctrl+C**, and a printed page | Always as in light (the maintainer, 2027-01-01) |

Record these in DECISIONS.md as the next free number (D99 when this was written).

## What is there today

- Every component takes its colours from `src/ui/styles/tokens.css`. No component has a colour of its own, but many mix tokens with
  `color-mix()`, and those mixes were only ever looked at in light. Icons use `currentColor`.
- The browser draws some parts itself: the audio player, progress bars, checkboxes, radios, native lists and scrollbars. They follow
  `color-scheme`, so they need no rules, only a look.
- `tokens.spec.ts` reads each token it checks as one `#rrggbb` value, so it has to change with the file.
- The desktop window has `"theme": "Light"` and `"backgroundColor": "#ffffff"` in `tauri.conf.json`.

## Tasks

### 1. The palette (`tokens.css`, `tokens.spec.ts`)

- `:root` keeps `color-scheme: light`, so **Light** needs no attribute. `:root[data-theme='dark']` sets it to `dark`, and
  `:root[data-theme='system']` to `light dark`, which follows Windows without any more script.
- Each colour token in the table becomes `light-dark(<today's value>, <dark value>)`. The light values don't change. `--color-button`
  stays `var(--color-surface)`, and the speaker colours stay as they are.
- Vite's CSS minifier rewrites `light-dark()` into variables (`--lightningcss-light`, `--lightningcss-dark`), which it sets wherever a
  rule has `color-scheme`, and a `prefers-color-scheme` query for `light dark`. So the theme changes only through a `color-scheme` in
  our CSS, never one set from script (`style.colorScheme`) or a `<meta>`. Tried in a throwaway build on 2027-01-01 (Vite 8.4.4, our
  `es2022` target): all three choices work in Chromium 156 and Edge 159, and **System** follows a change while the page is open. Check
  the **built** file, not only `npm run dev`.
- Starting values. They pass every ratio in `tokens.spec.ts`, by calculation only (recalculated in the audit). Adjust them on screen:

| Token | Dark | Token | Dark |
|---|---|---|---|
| `--color-bg` | `#15191e` | `--color-on-accent` | `#0b1a2b` |
| `--color-surface` | `#1e242b` | `--color-danger` | `#ff8f85` |
| `--color-button-hover` | `#25364a` | `--color-danger-hover` | `#ffaaa2` |
| `--color-text` | `#e6eaef` | `--color-warning` | `#e3b341` |
| `--color-text-muted` | `#a3adb8` | `--color-warning-bg` | `#33290f` |
| `--color-text-subtle` | `#8f9aa6` | `--color-success` | `#5cc977` |
| `--color-border` | `#38424d` | `--color-highlight` | `#574500` |
| `--color-border-strong` | `#7d8894` | `--color-focus` | `#7ab8f5` |
| `--color-accent` | `#7ab8f5` | `--color-disabled` | `#6b7682` |
| `--color-accent-hover` | `#9ccaf8` | `--color-backdrop` | `rgb(0 0 0 / 60%)` |

- The accent is both text and button fill, so in dark it is light, with dark text on it (`--color-on-accent`).
- The speaker colours stay: all ten are at least 3.8:1 on the dark background and 3.4:1 on the dark surface, and they are only used for
  marks.
- `tokens.spec.ts` runs every contrast check for both themes, and adds the speaker colours at 3:1 in dark. In dark it also checks the
  text colours (4.5:1) and `--color-border-strong` (3:1) on `--color-surface`; they pass now. Don't add that for light:
  `--color-text-subtle` is 4.27:1 there today, and the light values don't change.
- `--color-text-muted` on `--color-highlight` is 4.1:1 in dark. Nothing shows that today (`<mark>` is in normal text): keep it so.
- `@media print`: `:root`, whatever its `data-theme`, gets `color-scheme: light`. Browsers leave backgrounds out when they print, so a
  page printed in dark would be pale text on white paper. The selector must be as specific as `:root[data-theme='dark']`, and come after it.

### 2. What the tokens alone don't fix

- **Shadows.** Ten are mixed from `--color-text`, which would glow in dark. Add `--color-shadow` (dark in both themes) and use it in
  `base.css`, `BriefDialog`, `ChatList`, `ChatPane`, `MentionList`, `ProjectModelSelect`, `ReplaceDialog` (two), `SessionList` and
  `ProjectView`, with each mix's own percentage. In dark the percentages may be too weak to see: the edge then has to come from the
  border. Leave the rings (`inset 0 0 0 1px …`, `0 0 0 4px …`): they are outlines. So are `OutputView`'s two, which are `--color-bg`
  and cover the turn behind the pinned name.
- **Raised parts.** In light, `--color-bg` is lighter than `--color-surface`, so a selected tab or row looks raised. In dark it is
  darker, so it looks sunken. Look at the sliding switches (`BriefDialog`, `ChatPane`, `ProjectView`) and the rows in `ChatList`,
  `SessionList` and `ReplaceDialog`, whose hover is 60–70 % of `--color-bg`. The same goes for the buttons on a grey panel, where
  `--color-button` is `--color-bg` (`ProjectView`, `JobStatus`, `GlossaryEditor`, `FileDrop`, `ChatMessage`, `ChatCompaction`,
  `SessionSummary`), and for the fields (`.control`). If needed, add one `--color-raised` token that is `--color-bg` in light.
- **The switches' tracks** are 7 % of `--color-text`, which lightens them in dark and darkens them in light. The selected tab against its
  track is 1.36:1, or 1.18:1 in `ChatPane` (in light 1.22:1 and 1.14:1).
- **Faint tints.** The 4–10 % mixes: the playing turn and the turn being deleted (`TurnItem`), `SearchHit`, `ReplaceDialog`,
  `ProjectModelSelect`, `SettingsButton` and Home's cards. Where one can't be seen in dark, make its percentage a token. By calculation
  they stand out about as much as in light (1.08–1.21:1). Also look at the 22 % selection in `ReplaceDialog`.
- **Dialogs** need an edge against the darker page: check the border and the backdrop on each.
- **Turned round on purpose:** the tips (`.icon-tip`, text colour behind background colour) become light in dark, and the checkbox of a
  turn to delete (`accent-color: var(--color-text)`) becomes nearly white. Both are fine if they read well.
- **Copied text.** Chromium writes the page's colours into what **Ctrl+C** copies, so a passage copied in dark is pasted into Word as pale
  text on a dark block. On the document's `copy` event, when the page is dark and nothing has handled the event
  (`defaultPrevented`; the summary editor copies by itself), remove `data-theme` and put it back in a `setTimeout`, not a microtask,
  which runs before the browser copies. Tried on 2027-01-01 on a plain paragraph in Chromium and Edge: the copy has the light colours.
  Check an element whose colour has a transition, which may still be dark when it is copied, and that nothing flickers. The app's
  **Copy** buttons write plain text and aren't affected.
- Comments that say "white" or "black" where they mean a token are corrected when their rule is touched (`ChatList`, `SessionList`,
  `SessionSearch`, `SpeakerPanel`, `ReplaceDialog`, `ProjectView`, `TurnItem`).

### 3. The setting

- `theme: z.enum(['system', 'light', 'dark']).catch('light')` in `PrefsSchema` (`stores/settings/prefs.ts`), returned by
  `stores/settings.ts`. Saving and resetting come with it (D87). `prefs.spec.ts` needs a changed value for it in `CHANGED`.
- `stores/settings/theme.ts`: `applyTheme(theme)` sets `data-theme` on `<html>`, or removes it for **Light**, and in the desktop app
  also tells the window (Task 4). The settings store calls it whenever `theme` changes, which covers **Clear saved data**. Components only set
  `settings.theme`.
- `applySavedTheme()`, in the same file, reads the saved choice (through a small function in `prefs.ts`, which has the schema and the key)
  and applies it. Where storage is blocked that is **Light**. `main.ts` calls it first, before `openKeys()`: in the desktop app that
  can take 3 seconds, and the settings store must not be created before it (D67). `main.ts` can't import `storage/`, so this is
  exported by a store module, as `openKeys` is.
- **The HTML file may be white for a frame** before it is dark: its one script runs after the page is parsed. In the throwaway build, with
  the processor slowed four times, that showed in one of four loads. The CSP allows only the app's own script (T1), so an earlier inline
  script isn't an option, and `<meta name="color-scheme" content="light dark">` would darken **Light** on a dark Windows. Accept it
  unless DT1 finds it disturbing.
- In Settings, an **Appearance** band, always open, above **Key storage**: a `fieldset` of three radios named by the band's
  heading (`aria-labelledby`), as Setup's **Transcribe with** is. No help text (D13).
- `SettingsView.spec.ts` lists the bands (twice), the labels, and the first three bands without links: all change.

### 4. The desktop app

- `tauri.conf.json` keeps `"theme": "Light"` and the white background: the window starts as the default, and only another choice
  changes it.
- `src-tauri/src/window_theme.rs`: a command `set_window_theme` that takes `system`, `light` or `dark`, calls
  `WebviewWindow::set_theme` (`None` for system). Anything else is refused.
- The background: `lib.rs` sets it (`set_background_color`, which covers the window and the web view) to the theme's `--color-bg` on
  `WindowEvent::ThemeChanged`. From tao 0.37.2's source, that event comes both from `set_theme` and from Windows changing under **System**, and only
  when the theme in use really changes. So the command needn't set it too; the window starts light and white, which match.
- The new command goes in `build.rs`, `capabilities/default.json`, the `generate_handler!` list, and a `COMMANDS` of its own in the
  module, which `the_command_lists_match` in `lib.rs` checks. The comment in `build.rs` and the capability's description name what the commands are for.
- `set_window_theme` is added to `DESKTOP_MARKERS` in `scripts/verify-single-file.mjs`, so the HTML file can't contain it.
- `src/desktop/windowTheme.ts` calls it, through `ipc.ts` and behind `__DESKTOP__`. A failure is a `console.error`, and the page
  keeps its theme.
- From the sources of `tauri-runtime-wry` 2.12.3 and `wry` 0.57.1: when the window's theme changes, WebView2's preferred colour scheme
  changes with it. So the page's `prefers-color-scheme` is the window's, and **System** only works in the page once the window has
  been told. Confirm it in the app. F5 keeps the window's theme, and the page sends its choice again.
- **The flash** concerns only **Dark**, and **System** on a dark Windows. The window is hidden until the page has loaded (T20), and
  the page sends its choice before it mounts. Nothing guarantees that the command is done first. Nor may
  `openKeys()` be done when the page has loaded, so the window can also open on an empty page: it must have the right background. If a
  light title bar or a white page is seen for a moment, hold the reveal until the command has run, and keep the 15-second watchdog.

### 5. Tests

- **Unit:** the preference's default, a bad value, saving and resetting; `applyTheme` for all three; that the saved theme is applied
  without creating the settings store, and with storage blocked; that the desktop app's window is told and the HTML file tells nothing;
  the **Appearance** radios.
- **E2E** (`tests/e2e/theme.e2e.ts`, on the built file), with Playwright's `colorScheme` as light and as dark:
  - With nothing saved, the page is light under both. **Light** and **Dark** win over it.
  - **System** follows it, also when it changes while the page is open.
  - The choice is there after `reloadApp(page)`, and **Clear saved data** goes back to **Light**.
  - In dark, text copied with **Ctrl+C** has the light colours and the page is still dark afterwards, and with
    `emulateMedia({ media: 'print' })` the text is dark.
- **Existing specs stay in light.** `project.e2e.ts` checks light colours by value.
- **Accessibility:** check every state in `a11y.e2e.ts` in dark as well, without running its flows twice. After its check,
  `expectAccessible` sets `data-theme='dark'`, waits for the colour transitions as it does now, runs only the rules about colour
  (`withRules(['color-contrast', 'link-in-text-block'])`) and puts the theme back. Measure what that adds: the long tests are near their
  limit (TESTING.md, *Slow `a11y` tests*). If it is too much, run dark on one state of each page and every dialog.
  - Axe checks text only, and can't judge some backgrounds, such as the tint behind a turn. Borders, shadows and tints are looked at.
- **`cargo test`:** the command's three values and a wrong one, and that the two background colours are the same as `tokens.css`'s, and
  the light one as `tauri.conf.json`'s.
- No CSP change is needed: no inline script is added.

### 6. Documents

- USER_GUIDE.md: where the theme is chosen. *Remember keys on this computer* says that its checkbox is at the top of Settings, which is
  no longer so.
- CHANGELOG.md (**Unreleased**), DECISIONS.md, and the status in ROADMAP.md.
- TESTING.md: a manual row (35 when this was written) with DT1–DT3, `theme` in the table of e2e specs, `a11y`'s row, and the unit tests'
  table.
- `docs/reference/desktop.md`: **Window** says that the app is light-only, **Launch** that the first moment is white,
  and the table of commands grows.
- The comments in `tokens.css`: the one at the top ("Light theme only for now") and the speaker colours' ("on white").

## Acceptance criteria

- [x] Settings has **System**, **Light** and **Dark**. A choice applies at once and is there after a restart, in both builds.
      (The maintainer, in the desktop app, 2027-01-02. The HTML file passes in the e2e tests.)
- [ ] **System** follows Windows, also when Windows changes while DeScribe is open. (The desktop app passes, 2027-01-02.
      DT1: the HTML file, only simulated so far.)
- [x] Nobody gets the dark theme without choosing **Dark** or **System**, whatever Windows is set to.
- [x] The light theme looks as it did before.
- [x] Every contrast check in `tokens.spec.ts` passes in both themes, and axe finds nothing serious in dark.
- [ ] No text, border, selection, shadow or focus ring is lost in dark on any page or dialog, looked at one by one. (DT3)
- [x] In the desktop app the title bar matches the page, for all three choices and both Windows settings. (The maintainer, 2027-01-02)
- [ ] An exported `.docx` is the same whichever theme is on. Text copied from a dark page, and a printed page, are dark on white.
      (Pasted text passes, 2027-01-02. DT1: the print preview. The e2e tests pass.)
- [x] The checks in AGENTS.md's Definition of Done pass.

**The maintainer's checks**

| # | Check |
|---|---|
| DT1 | The HTML file in Edge and in Chrome: each choice, with Windows light and then dark. Look for a white flash when opening it. In dark, copy a passage into Word, and look at the print preview |
| DT2 | The desktop app, the same, started from cold: the title bar, and no flash between the splash and the page |
| DT3 | An hour of real work in dark: reading a transcript, editing a summary, the chat |

## Handoff

Built on 2027-01-01 on `phase-52-dark-theme`. Typecheck, lint, 5,086 unit tests, the build,
`verify:single-file`, 298 e2e tests and 338 `cargo` tests pass.

**The maintainer's checks, 2027-01-02:** in the desktop app, **System** follows a real change of Windows' theme, the choice is kept, the
title bar matches the page, and it opens in **Dark** with no flash. Text copied from a dark page pastes dark on white.

**Still open** (manual row 35 in TESTING.md): the HTML file by hand in Edge and Chrome, the print preview, the first start after a reboot,
and DT3.

**Where it differs from the tasks above:**
- **Four more tokens:** `--color-raised`, `--color-track`, `--color-placeholder` and `--color-shadow`. Dark `--color-disabled` is
  `#7a8591`. The faint tints, the rings and the fields stayed as they were.
- **Copied text:** taking `data-theme` away and putting it back in a `setTimeout` copied text pale where its colour was still fading,
  and could show a light frame. `useLightCopy.ts` sets `data-copying` instead, ends the fades, and puts the page back before the next
  frame.
- **The window waits for its theme** (`launch.rs`). Without that, it was shown before its theme was set in all 100 measured starts, and
  a light title bar was seen in all 12 dark ones that were filmed
  ([desktop.md](../reference/desktop.md#the-window-and-the-web-view), **Launch**).
- **Axe in dark** ends the fades instead of waiting for them. It checks every state.
- **The `.docx`** has no test of its own: the export never reads the page or the theme.

**Looked at in dark:** every page and dialog that `a11y.e2e.ts` reaches, at full size, with hover, focus and selection, open lists,
tips, a file dragged over and the ten playing tints; the **Appearance** band; and the desktop app's own parts of Settings and Setup, in
its page with a fake Rust side.

**Known limits:**
- Text **dragged** from a dark page into Word probably keeps its dark colours (not tried).
- Copying in dark takes about 0.2 s with about 3,000 turns.
- Two open windows of the desktop app affect each other's **System** (desktop.md, **Theme**).

**For the next agent:**
- `a11y.e2e.ts` now waits for three still frames, because "Setup, empty and filled in" failed now and then in light. The probable cause
  is a check made just before Vue starts a fade; it isn't proven.
- Axe couldn't judge 206 nodes in dark, counted over all states. Look at borders, shadows and tints after a change.

**Seen, not changed** (in light too):
- In "Output, adding failed", the error squeezes the recording's name into a narrow column.
- A printed primary icon button is an empty box.
