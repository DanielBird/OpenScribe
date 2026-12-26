# DeScribe — security audit, 23 December 2026

A read-only review of both builds, the single HTML file and the Windows desktop app, for security vulnerabilities.
Nothing in the code was changed while auditing. Every finding below is written down, not fixed.

Line numbers are those of `5ee0bef` (branch `Refactoring`, version 2.6.0). The working tree also had uncommitted changes,
and some files were edited by others during the audit (`gemini.ts` and `geminiAgent.ts` among them), so those may differ
from what was read.

**Result:** no critical vulnerability, and nothing found that lets a remote attacker run code or steal keys. Two findings
are Medium and six are Low.

**Verified the same day:** each finding was checked again against the code, and tested where possible. All eight stand.
What changed:
- **SEC-1** is wider than first written: planting one key also exposes the user's unticked keys.
- **SEC-2** was reproduced in the app.
- **SEC-3** is confirmed, and is now Low instead of Medium.
- **SEC-5:** `serde_json` 1.0.157 fixes all three of its advisories, not two.
- **SEC-7:** the suggested fix works in Edge and Chrome.
- **Section 4** now says when the desktop app's keys aren't in Credential Manager.

**Fixed on 25 December 2026:** SEC-2, with regression tests, SEC-3 and SEC-4. **On 26 December 2026:** SEC-5 and SEC-7,
and SEC-1 in part. Their entries describe the code before the fix. The other findings are open.

## 1. Scope and method

- **Threats considered:** a hostile file in a shared project folder; hostile text in a transcript, a model's reply or the
  clipboard; another HTML file opened on the same computer; tampered model downloads; vulnerable dependencies; leaked
  keys and certificates.
- **Read:**
  - the content security policies, the Tauri configuration and capabilities, and the build, release and packing scripts;
  - `src/storage/`, the rendering, editing and pasting of model text, the providers' requests and errors, the export, and
    the prompts;
  - in `src-tauri/src/`: the window, `packs/`, `keys/`, `foundry/`, the tokens for recordings, the worker processes, the
    MP4 reader and the audio decoder, and the commands of `stt/` and `llm/`.
- **Tested:** SEC-1 and the fix for SEC-7 in real browsers, with throwaway profiles and fake keys. The parser behind SEC-2
  was timed on hostile text, and the freeze reproduced in the built HTML file. SEC-3's password was tried on the
  certificate file. The scripts were kept out of the repository.
- **Checked:** npm packages with `npm audit`; the 448 Rust crates in `Cargo.lock` against the OSV database; the git
  history for certificate and `.env` files and for text shaped like a provider's key, a GitHub token or a private key.
- **Not covered:**
  - Not read in full: the stores, the UI, the agent loop, and the unsafe code that calls the speech and Gemma engines.
  - Not tested: the engines themselves (NeMo-Speech.cpp and llama.cpp), malformed media files, and the installed
    desktop app.
  - Not run: the test suites and the other quality gates.

Severity here is about security, so it isn't the scale of the other audits:

| Severity | Meaning |
|---|---|
| **High** | An attacker gets keys, recordings or code execution in a likely situation. |
| **Medium** | The same, but only after another step such as opening a hostile file; or a hostile file makes the app unusable. |
| **Low** | Hardening: no way to exploit it was found, or the effect is small. |

## 2. Summary

| ID | Severity | Area | Finding |
|---|---|---|---|
| SEC-1 | Medium · **Partly fixed** | HTML file | Another local HTML file can read DeScribe's stored data, replace its keys, and expose unticked ones |
| SEC-2 | Medium · **Fixed** | Summaries, chat | A crafted heading can freeze DeScribe |
| SEC-3 | Low · **Fixed** | Development | The development signing certificate has a publicly known password |
| SEC-4 | Low · **Fixed** | Desktop app | The window's navigation isn't restricted, and any page in it gets file-system access |
| SEC-5 | Low · **Fixed** | Desktop app | Two Rust crates have known crash advisories |
| SEC-6 | Low | Development | Six moderate npm advisories, in development tools only |
| SEC-7 | Low · **Fixed** | HTML file | The content security policy allows any inline script |
| SEC-8 | Low | Prompts | Text in a transcript can influence a translation or a summary |

SEC-2 was the one to fix first: the change is small, and one file in a shared folder can affect a whole team.

## 3. Findings

### SEC-1 — Another local HTML file can read the stored data and replace the keys (Medium)

- **Partly fixed (26 December 2026):** suggestions 1 to 3 below. The maintainer declined 4 and 5
  ([D3](DECISIONS.md)): the HTML file is meant to be convenient, and sensitive interviews belong in the desktop app.
  - A tab with a key of its own reads none from `localStorage`, for any provider, and its box starts unticked. Starting
    DeScribe moves no key.
  - Settings, the user guide, PRIVACY.md and D3 say what other local files can read and replace, and recommend the desktop
    app.

  Tested with the built file in Edge 159 and Chrome 159: with an unticked Claude key, a planted ElevenLabs key and a reload,
  the planted key wasn't used and the Claude key didn't reach `localStorage`. An end-to-end test covers it.
- **Corrected the same day.** A review of that fix found three bugs in it, now fixed, with tests:
  - another local file could put a key in its own `sessionStorage` and open DeScribe, which got a copy and used it over a
    remembered one, with the box unticked. DeScribe now deletes the keys in `sessionStorage` unless the page was reloaded;
  - ticking the box deleted remembered keys that the tab didn't show. It now keeps and shows them;
  - **Forget all keys** wasn't offered when only such keys were left.
- **Wider than first written: the project folder.** Another local file can load the folder's handle from `describe-v1`.
  Tested in Edge 159 and Chrome 159 with two test pages and a dummy folder, not with DeScribe itself:
  - while the page with access was open, a file in another folder listed the folder and read a file in it, without a prompt;
  - once that page was closed, and after a browser restart, `queryPermission` said `prompt` and reading failed;
  - not tested: writing. The test page had read access only, and DeScribe asks for write access too.
- **What remains:** the stored data and an open project folder can be read. A planted key is still used in a tab with no key of
  its own, and a key typed there is then saved to `localStorage`. A file opened in DeScribe's own tab can read or replace its
  unticked keys.
- **Where:** [secrets.ts:73](../src/storage/secrets.ts#L73) (`loadKey`), and everything the HTML file keeps in
  `localStorage` and IndexedDB. The desktop app isn't affected.
- **What:** Chromium gives every page opened from `file://` in a browser profile the same storage. D3 accepts this for
  remembered keys, and Settings, the user guide and [PRIVACY.md](PRIVACY.md) warn that other local pages can read them.
  Three consequences aren't covered:
  - **Transcripts are exposed too.** The last transcript and the cache of the project's text are in the same storage,
    whether or not **Remember keys on this computer** is ticked.
  - **Keys can be replaced.** `loadKey` reads `localStorage` before `sessionStorage`, so a key planted there wins, also
    over an unticked one.
  - **Unticked keys can be exposed.** If any key is in `localStorage`, the box starts ticked and the other keys move
    there too ([settings.ts:396](../src/stores/settings.ts#L396), D3). So planting one key makes DeScribe save the user's
    unticked keys where the other file can read them, the next time it starts or reloads in that tab.
- **Tested:**
  - In Edge 159, Chrome 159 and Chromium 156, a second file in another folder read a fake remembered key and a record in
    an IndexedDB database made for the test. It could also see that `describe-v1` was there.
  - In all three, DeScribe loaded a key that the second file had planted over the user's. No request was sent with it.
  - In all three, a planted ElevenLabs key and a reload of DeScribe moved an unticked Claude key to `localStorage`, where
    the second file read it.
  - A key in `sessionStorage` wasn't visible from another tab. It was visible to another file opened in the same tab.
- **Impact:** a user who opens a hostile HTML file, such as an attachment, can lose their remembered keys and the last
  transcript, and also their unticked keys if DeScribe is open in a tab that is then reloaded. With a planted ElevenLabs
  key, later recordings would be uploaded to the attacker's account.
- **Not tested** in the audit: whether another local file can also use the saved handle to the project folder. It can: see
  above.
- **Suggested fix:** the app can't separate itself from other local files, so:
  1. recommend the desktop app for sensitive interviews;
  2. say in PRIVACY.md, the user guide and D3 that transcripts can be read, and that keys can be replaced;
  3. don't move unticked keys to `localStorage` at start because another key is there: only when the user ticks the box;
  4. offer not to keep transcripts in the browser;
  5. consider encrypting the stored data with a passphrase. With authenticated encryption, and unencrypted keys refused,
     this would address both reading and planting.

### SEC-2 — A crafted heading can freeze DeScribe (Medium)

- **Fixed (25 December 2026):** as suggested below, and in the other patterns that hostile text could slow down, which the
  audit hadn't listed:
  - lists written on one line, with many spaces in them (about 19 s for 100,000 spaces, with the heading fixed);
  - list items with a Unicode line separator (U+2028 or U+2029) after many spaces;
  - bold and italic that are opened and never closed;
  - writing a summary's text back while it is edited (`formatInlines` and `cleanBlockText`);
  - joining a turn's lines when a session is summarised or a turn is edited (`joinLines`).

  A review on 26 December found two more, fixed the same day:
  - a list on one line after many spaces: each item got a copy of the spaces, so 200,000 characters took 11 s and 3.4 GB,
    and 300,000 ran out of memory. At most 100 spaces are kept now (`MAX_INDENT`);
  - many short lines, while a summary is edited or searched (`tidyLines`).

  Each now takes well under a second for 120,000 characters. Random texts gave the same result as before the fix. The one
  difference is meant: a heading or list item with a Unicode line separator in it is now always read as one. Chat answers go
  through the same parser, and have a test too.
- **Where:** `HEADING` in [richText.ts:64](../src/domain/richText.ts#L64), used by `parseText` and `tidyLines`.
- **What:** three parts of the pattern can match the same spaces, so the time grows with about the cube of their number.
  A heading such as `# a`, many spaces, then `x` is enough.
- **Measured** with `parseText`, in Node:

  | Spaces | Time |
  |---|---|
  | 2,000 | 1.4 s |
  | 4,000 | 8 s |
  | 8,000 | 72 s |

  Emphasis that is opened and never closed (`INLINE`, line 34) is slow too, but far less: about 1 s for 8,000 markers.
- **How it is reached:** a session's summary in the project folder is checked for its shape but not its length
  ([schemas.ts:102](../src/storage/schemas.ts#L102)), and is parsed when it is shown
  ([SessionSummary.vue:301](../src/ui/components/SessionSummary.vue#L301)). Chat answers go through the same parser.
- **Reproduced in the app:** in the built HTML file in Chromium 156, opening a session with such a synopsis blocked the
  page for 0.3 s with 2,000 spaces and 2.2 s with 4,000. That is faster than the table, but grows just as steeply. Chat
  answers weren't tried.
- **Impact:** anyone who can write to a shared folder can make DeScribe hang for everyone who opens that summary. No data
  is exposed.
- **Suggested fix:** match only the opening marks with a pattern, `/^(#{1,6})\s+(.*)$/`, and take the closing marks and
  spaces off in code. A prototype gave the same result as `HEADING` on 300,000 random short strings, and took under 1 ms
  for 100,000 spaces. Take the closing `#`s off with a loop: the prototype's `/#+$/` needed 2.4 s for 100,000 of them.
  Add a regression test with a time limit.

### SEC-3 — The development certificate has a publicly known password (Low)

- **Fixed (25 December 2026):** `scripts/dev-cert.ps1` now makes the certificate and signs with it, for
  `desktop:pack -- --sign` and the Phase 33 spike:
  - the password is random, kept in `~\.describe-dev\`, and encrypted by Windows for this user on this PC;
  - the copy that `winapp cert generate` leaves in **Personal**, with an exportable key, is removed. The audit hadn't
    said where those copies came from;
  - the copy of the key that `winapp sign` leaves in the user's Windows key store (`%APPDATA%\Microsoft\Crypto\Keys`)
    each time is removed too (added on 26 December 2026: the first fix missed it, and that copy signs without the
    password);
  - only the public half, `devcert.cer`, is trusted, so no key goes into the computer's store;
  - a `devcert.pfx` with no saved password, such as the old one, is refused before the build.

  Tested with a small package and throwaway certificates. A full `desktop:pack -- --sign` made a signed package on 26
  December 2026, before the key store fix. Not tested: a full one since, and trusting the `.cer`, which needs an
  administrator.
- **On the maintainer's PC:** the old `devcert.pfx` was deleted on 25 December 2026, and the three certificates were removed
  from **Personal** and **Trusted People**. None is left in any certificate store. Four copies of the old
  file's key (certificate `739DF8E0…`) and one of the new certificate's were still in the Windows key store, and were
  deleted on 26 December. The third certificate, `CN=DanielBird`, matches this project's first
  development certificate: the log in [reference/desktop.md](reference/desktop.md#verification-log) names it on 31 October 2026.
- **Where:** [pack-desktop.mjs:229](../scripts/pack-desktop.mjs#L229), for `npm run desktop:pack -- --sign`.
- **What:** the script makes `devcert.pfx` without giving a password, so `winapp` uses its default, `password`, which its
  own help calls publicly known. [reference/desktop.md](reference/desktop.md) says so too, and calls the file "for
  development only".
- **Confirmed:** the default password opens the `devcert.pfx` on the maintainer's PC, private key included.
- **On that PC,** the computer's **Trusted People** store has two certificates for the app's Publisher, valid until 31
  October and 15 November 2027. The file holds the second. A third, `CN=DanielBird` (until 31 October 2027), is trusted
  too; whether it came from this project wasn't established. The private keys of all three are also in the user's
  **Personal** store, and the one checked (the file's) can be exported.
- **Impact:** anyone who gets a copy of the file could sign a package that this PC accepts as DeScribe's. Only PCs
  that trust the certificate are affected, not Store users, whose packages Microsoft signs.
- **What limits it:** the file is in `.gitignore`, was never committed, and can be read only by the user,
  administrators and Windows. An attacker who can read it there can already run code as the user, so the risk is a copy
  that leaves the PC, such as in a backup. That is why this is Low.
- **Suggested fix:** remove the certificates that are no longer needed from both **Trusted People** and **Personal**, delete
  the file, and make the script generate a random password that is kept outside the repository.

### SEC-4 — The window's navigation isn't restricted (Low)

- **Fixed (25 December 2026):** as suggested below, in [own_page.rs](../src-tauri/src/own_page.rs) and `lib.rs`:
  - the window refuses every page but the app's own: `http://tauri.localhost`, or the dev server under `tauri dev` only.
    Other debug builds have the page inside, so they don't allow the dev server;
  - file-system access is allowed only while the app's own page is showing. Any other page would get WebView2's prompt.

  Tested in a debug exe, against a local web server: a script's navigation, a link without `target="_blank"` and a `blob:`
  page were all refused, where an exe from before the fix followed them. Reloading, saving a file and access without a prompt
  still work. Refusing file-system access to another page was tested only in the address check's unit tests, since no
  such page can be shown any more.
- **What remains:** WebView2 still sent the first request to the refused address, though its page never showed. So this
  keeps other sites out of the window, but isn't a block on network requests.
- **Where:** [lib.rs:180](../src-tauri/src/lib.rs#L180).
- **What:** the window has no `on_navigation` handler, and `on_permission_request` allows file-system access without
  looking at which page asks.
- **Impact:** if the window ever showed another site, that site would get file-system access without WebView2's own
  prompt. No way to make it navigate was found: every link in the app opens a new window, which goes to the default
  browser. The capability names no remote site, so such a page shouldn't reach the app's commands; that wasn't
  tested.
- **Suggested fix:** allow navigation only to the app's own address (and the dev server in debug builds), and check the
  page's origin before allowing the permission.

### SEC-5 — Rust crates with known advisories (Low)

- **Fixed (26 December 2026):** `serde_json` is now 1.0.157, `url` 2.5.9 and `cookie` 0.18.4, with `form_urlencoded` 1.2.3,
  which came with `url`. The notices are regenerated and `npm run desktop:test` passes. Checked against OSV again, none of
  the five advisories in the table is left. The six other crates below are still reported.
- **Not done:** `cargo audit` before each release.
- **Where:** `src-tauri/Cargo.lock`.

  | Crate | Advisory | Fixed in | In DeScribe |
  |---|---|---|---|
  | `serde_json` 1.0.154 | RUSTSEC-2026-0650 (stack overflow), -0649, -0659 | 1.0.157 (-0659 already in 1.0.156) | No route from untrusted input found |
  | `url` 2.5.8 | RUSTSEC-2026-0592 (stack overflow) | 2.5.9 | No route from untrusted input found |
  | `cookie` 0.18.2 | RUSTSEC-2026-0594 | 0.18.3 | Not affected: the advisory rules out Windows |

  The other crates reported (`chrono`, `glib`, `proc-macro-error`, `zbus_names`, `zvariant`, `zvariant_derive`) are
  unmaintained or unsound, and none is in the Windows build.
- **Why no route was found:** the `url` crash is only in `Url::origin()`, which the app, Tauri and wry never call.
  -0659 needs a map with `bool` keys, which the app doesn't have. The app's own Rust code parses JSON only from its own
  files and worker processes.
- **Suggested fix:** update `serde_json`, `url` and `cookie`, then run `npm run desktop:test` and `npm run notices`.
  Consider running `cargo audit` before each release.

### SEC-6 — npm advisories in development tools (Low)

- **What:** `npm audit` reports six packages with moderate vulnerabilities: `glob`, `minimatch`, `editorconfig` and `js-beautify` through
  `@vue/test-utils` (the fifth), and `postcss-selector-parser`. `npm audit --omit=dev` reports none, so nothing that ships is listed.
- **Suggested fix:** `npm audit fix` for `postcss-selector-parser`. The rest would mean downgrading `@vue/test-utils`, so
  wait for its update.

### SEC-7 — The HTML file's policy allows any inline script (Low)

- **Fixed (26 December 2026):** as suggested below. The build puts the inlined script's SHA-256 hash in `script-src`
  ([vite.config.ts](../vite.config.ts)), `verify:single-file` fails if `script-src` is anything but that hash, and T1 is
  corrected. An end-to-end test checks that an added inline script and an inline event handler don't run.

  Tested over `file://` in Edge 159, Chrome 159 and Chromium 156: DeScribe opens on Home, and both are blocked.
- **What remains:** styles still need `'unsafe-inline'`. Pasting HTML that has an event handler into a summary can log a
  blocked handler in the console of older browsers (seen in Chromium 156, not in Edge or Chrome 159). It never ran, before
  the fix either.
- **Where:** [vite.config.ts:21](../vite.config.ts#L21).
- **What:** with `script-src 'unsafe-inline'`, the policy wouldn't stop a script that got into the page. No way to inject
  one was found: model text and pasted text never become HTML in the page. The desktop app uses `script-src 'self'`.
- **Suggested fix:** put a SHA-256 hash of the inlined script in the policy at build time, instead of `'unsafe-inline'`.
  T1 calls `'unsafe-inline'` unavoidable for a single file, but it isn't. Have `verify-single-file.mjs` check
  `script-src`, which it doesn't now, and correct T1.
- **Tested:** a copy of the built file with the hash opened on Home and ran over `file://` in Edge 159, Chrome 159 and
  Chromium 156, and an inline script added to the page was blocked. With a wrong hash, the app didn't start. The
  end-to-end tests weren't run with it.

### SEC-8 — Text in a transcript can influence a translation or a summary (Low)

- **Where:** [translation/prompt.ts](../src/features/translation/prompt.ts) and
  [summary/prompt.ts](../src/features/summary/prompt.ts).
- **What:** the translation prompt doesn't say that the segments are data whose instructions must be ignored. The summary
  prompt does say so, but puts the transcript between tags without escaping it, so its text could contain a closing tag.
- **Impact:** wrong or altered text in the result. The reply must match a schema, summary quotes are checked against the
  transcript, and the chat's tools can only read the project.
- **Suggested fix:** add that sentence to the translation prompt, and escape or replace the tags in transcript text.

## 4. What held up

- **Rendering:** no `v-html`, `eval` or `new Function` in the app's code. Model text becomes text nodes, and pasted HTML is
  parsed in an inert document and then by the editor's schema.
- **Keys:** they are removed from the providers' error messages. The desktop app keeps remembered keys in Windows
  Credential Manager and unticked ones in memory. Where an organisation blocks Credential Manager, remembered keys are
  unencrypted in the app's own web storage, and Settings says so (D67). The search of the git history found none.
- **Network:** the build checks that each policy's hosts match the list, and a Foundry address is built only from a
  checked resource name.
- **Project folders:** files are checked with zod, and path parts such as `..` are refused.
- **Desktop commands:** only the app's own commands are granted, and none takes a path, a URL or a host from the page.
  Recordings are named by random tokens.
- **Model downloads:** HTTPS only, pinned to a commit, and checked by size and SHA-256 before use. After that, a file
  whose size and modified time haven't changed isn't hashed again. Getting around that takes write access to the user's
  own files.
- **Engines:** DLLs are loaded only from their own folder and from Windows' system folder.
- **Gemma:** only the template's own markers become special tokens, so a transcript can't forge a tool call's marker.
