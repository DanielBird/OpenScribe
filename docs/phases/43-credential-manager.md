# Phase 43 — API keys in Windows Credential Manager (desktop app)

**Goal:** in the desktop app, a remembered API key is kept in Windows Credential Manager, encrypted under the user's
Windows sign-in, instead of as plain text in the web view's `localStorage`. The user pastes a key into Settings once, as
now, and DeScribe reads it back each time it starts. Keys that are already saved move over by themselves.
Where an organisation blocks Credential Manager, keys stay where they are today, and DeScribe says so (decision 15).

The HTML file doesn't change: a page opened from `file://` can't reach Credential Manager.

**Programming best practices:** Implementation should aim to follow the SOLID programming principles. Don't commit changes:
leave that to the maintainer, the Definition of Done's commit included.

**Status of the plan:** planned on 2026-12-16 from the maintainer's request ("would it be possible to store the API key
in Windows Credential Manager via DeScribe … the user pastes the key into DeScribe's settings once, and then the app
saves it to Credential Manager behind the scenes"). The request was about the Microsoft Foundry key. The planner widened
it to all four keys (decision 1). Everything under *Decided in this file* is the planner's, and the maintainer can change
it. It becomes DECISIONS.md **D67**. All UI text here is a draft (D13). Revised the same day after an audit against the code:
decisions 6 to 11, and 15. Decision 15 is the maintainer's (2026-12-16). So is the box that comes ticked (decision 13),
added the same day after the phase was built.

**Depends on:** Phases 24 (the desktop app), 34 (its commands and capability) and 42 (the Foundry key). Branch
`phase-43-credential-manager` from `main`.

**Size:** small to medium. One new Rust module, one new bridge, the desktop half of `secrets.ts` (most of the work, and of
the risk), a few lines in `main.ts`, the settings store and Settings, and the docs.

**Read first:**
- AGENTS.md, especially rules 1 (what the web build may contain), 3 (secrets), 4 (layering) and 7 (storage);
- DECISIONS.md D3 (Remember keys), D53 (the commands and the capability), D66 (Foundry), T17 (the app's data folder);
- [reference/desktop.md](../reference/desktop.md), *Input for Phase 25* (keys, and what a forced kill loses);
- `src/storage/secrets.ts`, `src/storage/local.ts`, `src/stores/settings.ts` (*API keys*), `src/main.ts`,
  `src/desktop/ipc.ts`, `src/providers/transcription/foundry/bridge.ts` (how a bridge parses Rust's replies),
  `src-tauri/src/app_folder.rs`, `src-tauri/src/foundry/commands.rs` (the command-list test), `src-tauri/build.rs`.

## What this protects against

| Threat | Today | After this phase |
|---|---|---|
| The profile folder is copied, backed up or read from a stolen disk; a tool searches files for keys | The key is readable | Encrypted under the user's Windows sign-in |
| A program running as the user | Can read the key | **Can still read it.** Windows lets any ordinary program the user runs read generic credentials |
| A malicious script inside DeScribe's own page | Can read the key | **Can still read it.** The page makes the API calls, so it holds the keys |

Where an organisation blocks Credential Manager, the first row stays as it is today (decision 15).

PRIVACY.md and the changelog must not promise more than the first row, nor that it holds everywhere.

The last row would need the API calls to move to Rust. The Foundry key could also go altogether, with Microsoft Entra ID.
Both are out of scope (below).

## What Microsoft documents (read 2026-12-16)

| Fact | Source |
|---|---|
| `CredWriteW` creates a credential, or replaces the one with the same target name and type. | `CredWriteW` |
| `CRED_PERSIST_LOCAL_MACHINE` keeps it for this user on this computer. `CRED_PERSIST_ENTERPRISE` also shows it to the user's sessions on other computers, where their profile roams. | `CREDENTIALW` |
| The secret is at most 2,560 bytes (`CRED_MAX_CREDENTIAL_BLOB_SIZE`). | `CREDENTIALW` |
| For a generic credential, the app defines what the secret's bytes mean, and Windows ignores the user name. Microsoft suggests a target name that starts with the company's name. Target names ignore case. | `CREDENTIALW` |
| `CredReadW` and `CredDeleteW` fail with `ERROR_NOT_FOUND` when there is none. What `CredReadW` returns must be freed with `CredFree`. | `CredReadW`, `CredDeleteW` |
| All three can fail with `ERROR_NO_SUCH_LOGON_SESSION`: the session has no credential set. | all three |
| `CredGetSessionTypes` gives the longest persistence the session allows for each type. `CRED_PERSIST_NONE` means that the type isn't supported "or has been disabled by policy". | `CredGetSessionTypes` |
| A desktop app that isn't in an AppContainer can read every app's `PasswordVault` locker, and lockers can roam with a Microsoft account. | `PasswordVault`, *Credential locker* |

**Not documented anywhere that was read:**
- whether the entries of an installed (MSIX) app stay after it is uninstalled. Windows redirects a packaged app's files
  and registry writes, and the page doesn't mention Credential Manager. **Task 1's test package: they stay**, and a
  reinstall finds them (CM5);
- whether the policy *Network access: Do not allow storage of passwords and credentials for network authentication*
  (`DisableDomainCreds`) also blocks generic credentials. Some organisations set it. Microsoft's page on it speaks only of
  domain authentication. KB 968264 gives it as the cause of error 1312 (`ERROR_NO_SUCH_LOGON_SESSION`) when mapping a
  network drive, "by design", and doesn't mention generic credentials. Assumed: it may block them (CM4, decision 15).

## Decided in this file (the maintainer can change them)

1. **All four keys, not only Foundry's.** ElevenLabs, Claude, Gemini and Foundry share one checkbox (D3) and one
   weakness. Two places for keys would need two explanations in Settings.
2. **The `windows` crate, not `keyring`.** `windows` 0.62.2 is already a dependency. Its `Win32_Security_Credentials`
   feature has the five functions this needs, so no crate is added. `keyring` saves with enterprise persistence, so a key
   could roam to the user's other computers. Version 3 also needs its `windows-native` feature: without a platform's
   feature, it uses a mock store that keeps nothing.
3. **On this computer only:** `CRED_TYPE_GENERIC` with `CRED_PERSIST_LOCAL_MACHINE`.
4. **One entry for each key,** named `Dtype.DeScribe/<provider>` (`Dtype.DeScribe/foundry`). Without package identity
   (`tauri dev`, the bare exe) the name starts with `Dtype.DeScribe.dev/`, so a developer's builds don't share keys with
   the installed app, as T17 has it for the data folder. The entry's comment says whose key it is, for someone who finds
   it in Credential Manager. The secret is UTF-16LE, as `cmdkey` saves it (task 1). Windows' own
   window is expected to do the same (CM3).
5. **The page never names an entry.** The commands take one of the four provider names and refuse anything else, so a
   script in the page can't use DeScribe to read other programs' credentials.
6. **Keys are read once, when the app starts.** Reading before each call would add nothing, since the page holds the
   key anyway: Settings shows it, and `ErrorDetails` needs it to redact messages. `main.ts` waits for the read before it
   creates the app. So `secrets.ts` keeps its synchronous functions, and the providers don't change.
   - **The wait is for the read only,** at most 3 seconds. Moving old keys (decision 11) happens after the app has started.
     After the 3 seconds every key counts as unread (decision 8). A later reply gives no key: it only says which providers
     have none, so that those stop counting as unread.
   - **The splash doesn't cover the wait.** It closes when WebView2 reports the page loaded (T20), which doesn't wait for a
     script's promises, so the window is blank until the app mounts. The read is expected to take a few milliseconds. If
     CM7 finds that it shows, the page must tell Rust when it has mounted, and `reveal` wait for that: ask the maintainer.
   - The web build waits for nothing and mounts exactly as now, in the same task.
7. **An unticked key is kept in memory, in Rust, until the app closes.** Today it goes to `sessionStorage`, which
   Chromium writes to the profile folder as well: task 1 found an unticked key there in plain text, also after the app had
   closed, until its next start. In Rust it still survives F5. So once the
   old keys have moved, **the desktop app has no key in web storage at all**, which is simple to state and to test. The one
   exception is a remembered key where an organisation blocks Credential Manager (decision 15).
8. **A key that couldn't be read is *unread*, not empty, and nothing but the user replaces or deletes it.** Today the
   settings store saves all four keys again when it is created, ticking or unticking the box saves them all again, and
   saving an empty key deletes it. After a failed read, each of those would wipe keys that are still in Credential
   Manager. So in the desktop app each provider's key has a state: *none*, *known* or *unread*. (A fourth, *undeleted*,
   is a key the user forgot whose entry Windows couldn't delete: *Contracts*.)
   - `saveKey` with an empty value does nothing to an unread key, whatever **Remember keys** says. This covers the store's
     start, ticking and unticking. So unticking leaves an unread entry where it is: if a later start can read it, the key and
     the ticked box come back, and the user can then untick or forget it. **F5 is different** when Rust's memory has an
     unticked key and the box's last choice was unticked: the box stays unticked, and the entry, readable now, goes as the
     other keys' did. Otherwise it would tick the box again, and the store's start would save the unticked keys.
   - A key the user enters replaces the unread one, and is *known* from then on, so clearing the field deletes it.
   - **Forget all keys** deletes unread entries too. Its button also shows when a key is unread or couldn't be deleted,
     not only when a field has a key.
   - `saveKey` does nothing when the key and **Remember keys** are what was last *saved*, not what was last asked for, so a
     save that failed is tried again.
   - **The box keeps the user's last choice.** If it came up unticked after a failed read, a key entered again wouldn't be
     remembered, and the entry would be deleted. So the desktop app also writes the choice, which is no secret, to
     `localStorage` as `describe.v1.rememberKeys`: when the user changes the box, and as ticked once a key is saved. If it's
     missing, the box is as it comes (decision 13). It is used for an unread key, and decides the F5 case above. **Clear
     saved data** leaves it alone. **Forget all keys** removes it if it says ticked, and keeps an untick.
9. **Writes go in order, and closing waits for them.** The key field saves on every keystroke.
   - In the page, one write runs at a time for each key, and a newer value replaces one that is waiting. There is no delay
     before a write, so a paste goes to Rust at once.
   - In Rust, one thread does what the three commands ask, in the order they came, so after F5 `keys_load` waits for the
     writes the old page asked for.
   - When the window closes, Rust waits for the writes it has received, at most 2 seconds, as `Foundry::closing` does for
     its files.
   - What can still be lost is a value waiting in the page when it closes: the last characters of a key typed by hand,
     within milliseconds of closing.
10. **A failure is shown.** Failures are kept **for each provider**, so one key's success doesn't hide another's failure.
    Settings shows one line under the checkbox, for the first of these that any key has:
    1. saving failed: "Windows couldn't save your keys. DeScribe keeps them until you close it." The key works until then;
    2. deleting failed: "Windows couldn't delete a saved key (Claude), so it may come back. Delete it in Credential Manager."
       It names each such key. (The maintainer, 2026-12-16. "Try again" would have meant **Forget all keys**, which deletes
       the other keys too.) When the window gets focus while Settings is open, DeScribe tries these deletes again, so the
       line goes once the user has deleted the entry;
    3. reading failed: "Windows couldn't open your saved keys. Restart DeScribe, or enter them again." The entries stay;
    4. moving an old key failed: "Windows couldn't protect your saved keys. DeScribe will try again when it next starts."
       Its old copy stays, and it works.

    A provider's failure goes when a later save or delete of **that** key succeeds. No key is written to web storage
    because of a failure, except where an organisation blocks Credential Manager (decision 15). `console.warn` gets the
    Windows error code and the provider's name, never the key.
11. **Saved keys move by themselves.** The old copies are the `describe.v1.key.*` entries in `localStorage`.
    - **At the start,** for each provider with an old copy:
      - Credential Manager has a key: that key wins, and the old copy is deleted (decision 15 has the one exception);
      - it has none: the old copy is used at once as a remembered key, and moved once the app has started: Rust saves it,
        reads it back and compares, and only then is the old copy deleted;
      - the read failed: the old copy is used, and it isn't moved, since a newer entry may exist (unless decision 15's mark
        says that the copy is newer: then it moves). This counts as a failed
        move, not a failed read: the key works.
    - **An old copy in use counts as *known* and as saved** (decision 8), so the store's start writes nothing for it. Only
      the move, an edit or a change of the box does.
    - **The move is an ordinary write** in the queue of decision 9, so a key the user edits meanwhile wins.
    - **After a failed move and F5,** Rust still has the key in memory, as one that isn't saved. If it is the same as the old
      copy, it is moved again, and a new failure is again a failed move: the copy survives closing the app.
    - **An old copy never outlives the user's choice.** **Forget all keys**, clearing the field and unticking the box
      delete it at once, before Rust is asked and whatever Rust answers. A successful save deletes it too. Otherwise the
      next start would bring back a key the user had removed.
12. **Deleting the old copy doesn't scrub the disk.** Chromium's storage files can hold deleted text until they are
    rewritten, and DeScribe can't force that. The changelog advises replacing the keys with new ones at the provider.
13. **The checkbox keeps its name and its meaning, and comes ticked** (the maintainer, 2026-12-16; it was opt-in at first, as
    D3 has it). The HTML file's stays opt-in. **Clear saved data** still leaves keys alone.
    - **Where Credential Manager is blocked it comes unticked.** If only a save finds the block, a box that the user hasn't
      ticked is unticked before any key reaches `localStorage`, and the key stays in memory.
    - **Once a key is saved, the box counts as ticked by the user,** as 2.0.0's keys do: it was opt-in there. So if a block
      comes later the box stays ticked, and decision 15's message shows.
    - **Forget all keys** deletes the entries and leaves the box as it comes, or unticked if the user had unticked it.
      Unticking it there would lose the next key entered.
    - **Its help** is "Untick on shared computers."
14. **After uninstalling, the entries are expected to stay** (CM5), where today's storage is deleted. An MSIX package
    can't run code on uninstall. The User Guide and PRIVACY.md say to choose **Forget all keys** first. Keys left behind
    are found again after a reinstall.
15. **Where an organisation blocks Credential Manager, remembered keys stay in `localStorage`, and DeScribe says so**
    (maintainer, "for now"). The box keeps working there as it does today.
    - **Blocked means** that `CredGetSessionTypes` says generic credentials can't be kept on this computer, or that a read or
      a save fails with `ERROR_NO_SUCH_LOGON_SESSION`. A signed-in user's session has a credential set, so that error is
      taken to be the policy. Any other failure is decision 10's, and puts nothing in `localStorage`: there the user would
      think the key is protected. If `CredGetSessionTypes` itself fails, the reads and saves decide.
    - **The message,** under the checkbox whenever Windows is blocked, ticked or not, so the user knows before ticking:
      "Your organisation blocks Windows Credential Manager, so remembered keys are stored unencrypted in DeScribe's local
      storage on this computer." It replaces every line of decision 10 but the first: a key that `localStorage` refuses too
      isn't stored anywhere. Rust is then given the key, so F5 doesn't lose it. Two variants, for keys saved before the block:
      - Windows can still read them: "…, so keys you enter now are remembered unencrypted, in DeScribe's local storage on
        this computer.";
      - it can't, the box was ticked when DeScribe last ran, and no key has been stored unencrypted yet: the message, and
        "Windows can't open keys you saved before: enter them again."
    - **Ticked:** the key is written to `describe.v1.key.<provider>`, where 2.0.0 keeps it, and then dropped from Rust's
      memory. Keys from 2.0.0 stay where they are. If the block shows only when a save fails, that save goes to
      `localStorage` instead, so nothing is lost. Once the block is known, the page writes there first and doesn't ask
      Rust to save, so closing at once loses nothing.
    - **Unticked:** the key is in Rust's memory only (decision 7), and the copy in `localStorage` is deleted at once.
    - **If the block is lifted,** the next start moves the keys (decision 11). The copies are then newer than any entry from
      before the block, so here **the copy wins**. `describe.v1.keysUnencrypted`, which is no secret, marks this: it is
      written with the first key stored this way, and removed when no copy is left. **Clear saved data** leaves it alone.
    - **If the block comes later,** keys already in Credential Manager can't be read. The user enters them again. An unread key
      doesn't make **Forget all keys** show while Windows is blocked, since every provider may look unread then. An entry
      that Windows won't let DeScribe delete could come back if the block is lifted.

**Considered and not chosen:**
- **A file encrypted with DPAPI** (`CryptProtectData`) in the app's own folder. It gives about the same protection, it is
  deleted with the app, and the policy in CM4 shouldn't affect it. Credential Manager is what the maintainer asked for, users
  can see and delete the entries themselves, and IT departments know it. It remains the way to encrypt keys where Credential
  Manager is blocked, if decision 15 turns out not to be enough.
- **`PasswordVault`:** no better isolated for a desktop app, and it can roam with a Microsoft account.

## Tasks

1. **Before any code**
   - With a fake key (`test-key-…`) in the debug app, note which files under the profile's `EBWebView` folder contain it
     when **Remember keys** is ticked, and when it isn't. If `sessionStorage` never reaches the disk, decision 7 is still
     right for the simpler rule, but correct its reason.
   - **The work laptop's policy (CM4), which needs no build.** The maintainer runs these there and notes each answer. The
     first says whether `DisableDomainCreds` is set. The others save, list and delete a made-up entry:

     ```powershell
     reg query HKLM\SYSTEM\CurrentControlSet\Control\Lsa /v DisableDomainCreds
     ```
     ```powershell
     cmdkey /generic:Dtype.DeScribe.test /user:test /pass:test-key
     ```
     ```powershell
     cmdkey /list:Dtype.DeScribe.test
     ```
     ```powershell
     cmdkey /delete:Dtype.DeScribe.test
     ```

     If the laptop refuses, keys there stay in `localStorage` (decision 15): note the error, and carry on. If the error
     isn't 1312, tell the maintainer, since decision 15 then has to recognise it too. Either way the installed app is still
     to be checked there once it comes from the Store.
   - Write, read and delete one entry from an installed, signed MSIX on the maintainer's PC (`npm run desktop:pack --
     --sign`), with throwaway code, and see what `CredGetSessionTypes` gives there.
   - `docs/DECISIONS.md`: add D67 (below), and a line in D3 that points to it. `docs/ROADMAP.md`: Phase 43 to ◐.

   ```md
   ### D67 — The desktop app keeps API keys in Windows Credential Manager (2026-12-16; Phase 43)
   - **Decision:** in the desktop app, a remembered key is a generic credential in Windows Credential Manager, one for
     each provider, on this computer only. An unticked key stays in the app's memory until it closes. No key is in web
     storage once the saved ones have moved over, when the app first starts. Where an organisation blocks Credential
     Manager, remembered keys stay in `localStorage`, unencrypted, and Settings says so. The HTML file keeps D3's storage.
   - **Why:** `localStorage` is plain text in the user's profile folder: a copy, a backup or a stolen disk gives the keys
     away. Credential Manager encrypts them under the Windows sign-in.
   - **Consequences:**
     - It doesn't stop a program that runs as the user, or a script inside the page, which holds the keys to call the APIs.
     - The `windows` crate, not `keyring`: no new dependency, and no roaming to other computers.
     - The keys are read once, before the app is created, so `secrets.ts` stays synchronous.
     - A key that couldn't be read is never taken for an empty one, so a fault can't delete it.
     - Where it is blocked, nothing is gained over D3, but **Remember keys** still works. DPAPI could encrypt them later.
     - Uninstalling leaves the entries: **Forget all keys** first.
   ```

2. **Rust: `src-tauri/src/keys/`**
   - `credentials.rs`: read, write and delete one entry (decisions 3 and 4), and ask whether the session can keep generic
     credentials on this computer (decision 15), with the `Win32_Security_Credentials` feature added to `Cargo.toml`. All
     its `unsafe` code is here. What `CredReadW` returns is freed on every path.
   - `mod.rs`: the four provider names, the entry names, and the thread that owns the keys (decision 9), in managed state.
     The credentials are behind a small trait, so the tests use a fake store. `closing()` waits for what was asked for,
     called from `WindowEvent::Destroyed` in `lib.rs`, beside Foundry's.
   - `vault.rs`: the keys in memory (decision 7), and the rules of *Contracts*, without Tauri or Windows.
   - `commands.rs`: `keys_load`, `keys_save` and `keys_forget` (*Contracts*), each queued for that thread.
   - The type that holds a key has no `Debug`, so it can't be logged. An error has a kind and the Windows code only.
   - The commands in `build.rs`, `lib.rs` and `capabilities/default.json`, and in the list test in
     `foundry/commands.rs`, which fails until they match.
3. **The bridge: `src/desktop/keys.ts`.** It calls the three commands and parses the replies with zod. It makes its schemas
   when first used (AGENTS.md rule 1).
4. **`src/storage/secrets.ts`**
   - The desktop half behind `__DESKTOP__`: `openKeys()`, the copy in memory with each key's state (decision 8), the queue
     of writes (decision 9), the failures (decision 10), the old copies (decision 11) and `localStorage` where Windows
     is blocked (decision 15). Put it in a file of its own beside `secrets.ts` if that reads better. `secrets.ts` stays the
     only module the stores import for keys (AGENTS.md rule 3).
   - `loadKey`, `saveKey`, `isRemembered` and `forgetKey` keep their signatures. The web half doesn't change.
   - Before `openKeys()` has run, the desktop half keeps keys in memory only, so specs that stub `__DESKTOP__` need no
     bridge. That memory outlives a test, where clearing web storage used to be enough: export a reset for specs.
5. **`src/main.ts`:** wait for `openKeys()` before `createApp`, in the desktop build only (decision 6). Only stores use
   `src/storage/` (AGENTS.md rule 4), so `stores/settings.ts` re-exports `openKeys`, as it does `KeyProvider`, and `main.ts`
   imports it from there. It is a plain function: calling it doesn't create the store.
6. **The store and Settings**
   - `settings.keyNotice`: the one line to show: `blocked`, `blockedKept` or `blockedLost` where Windows is (decision 15),
     unless a save failed, or else the first failure of any key (decision 10). `settings.canForgetKeys`: a field has a key, or a key is unread or couldn't be deleted (decision 8).
     **Forget all keys** shows on that, in place of `hasKeys`.
   - The line sits under **Remember keys on this computer**, announced through `role="status"`. It also describes the
     checkbox, since one that was there when Settings opened may not be announced.
   - About's *On this computer* says that remembered keys are in Windows Credential Manager, or unencrypted in the app's own
     storage if the user's organisation blocks it.
   - Every new text, the lines included, is a constant behind `__DESKTOP__`, so the web build has none of it (as
     `ABOUT_FOUNDRY`).
7. **Build checks:** add `keys_load`, a piece of About's new words and a piece of decision 10's and 15's lines to `TAURI_MARKERS` in
   `scripts/verify-single-file.mjs`. `npm run notices -- --check` must still pass, since no crate is added.
8. **Docs**
   - PRIVACY.md: the **API keys** row, *Data stored on your computer* (uninstalling doesn't delete the keys) and
     *Security*. Keep to the table in *What this protects against*, and say where keys are if an organisation blocks
     Credential Manager.
   - USER_GUIDE.md, *Remember keys on this computer*: where the Windows app keeps keys, and **Forget all keys** before
     uninstalling, and what the message of decision 15 means. The text there now describes the browser only.
   - AGENTS.md: rule 3 (where the desktop app keeps keys) and rule 7 (no key in web storage in the desktop app, unless
     Credential Manager is blocked; `describe.v1.rememberKeys` and `describe.v1.keysUnencrypted`).
   - reference/desktop.md: the three commands, the entry names, the rows CM1–CM9, and *Input for Phase 25*'s line on keys.
   - RELEASING.md (*Saved data across versions*, with the same two entries), TESTING.md, ROADMAP.md's
     folder layout, README and the CHANGELOG, with decision 12's advice.

## Contracts introduced

**Rust commands**

| Command | Takes | Gives |
|---|---|---|
| `keys_load` | – | `{ blocked, keys: { [provider]: … } }`, with all four providers. Each is `{ state: 'none' }`, `{ state: 'known', key, remember, saved }`, `{ state: 'unread', code }` or `{ state: 'undeleted', code }` |
| `keys_save` | `provider`, `key`, `remember` | Nothing. Keeps the key in memory first. `remember`: then writes the entry, reads it back, compares, and drops the copy in memory. Otherwise: then deletes the entry |
| `keys_forget` | `provider` | Nothing. Deletes both. One that isn't there is fine. If the entry can't be deleted, `keys_load` says `undeleted` until it is gone, a new key is saved, or the app closes |

- `provider` is `elevenlabs`, `claude`, `gemini` or `foundry`. Anything else is refused.
- **In `keys_load`,** a key in memory wins over its entry, since it is newer. `remember` is what the user asked for, and
  `saved` is whether Credential Manager matches it: an entry if ticked, none if not. So after a failed save and F5, the key
  is still there, the box is still ticked, and the store's start tries again.
- **One unreadable entry is that provider's alone:** the other keys load. `ERROR_NOT_FOUND` is `none`. An entry whose bytes
  aren't text is `unread`, with `ERROR_INVALID_DATA`. If the command itself fails, the page takes all four as unread.
- **`blocked`** is decision 15's, from `CredGetSessionTypes` or any entry's read. `keys_save` with `remember` then fails with
  `kind: 'blocked'` and keeps the key in memory: the page stores it and then calls `keys_forget`, so F5 in between doesn't
  lose it. Without `remember` it keeps the key in memory. It and `keys_forget` still try to delete the
  entry, so an unticked key doesn't come back once the block is lifted, and a refusal isn't an error.
- **On a load with a copy in `localStorage` and a key in memory:** a key in memory with `remember` wins, since it is the same
  as the copy or newer, and while blocked the page stores it again. One without `remember` loses, since unticking deletes
  the copy first, so a copy that is there is newer.
- **`undeleted`** means that the user forgot the key and its entry is still there. The page has no key for it, and shows
  decision 10's second line. Loading never deletes: the store's start asks again with `keys_forget`, as it does for a
  failed save.
- `keys_save` and `keys_forget` fail with `{ kind: 'save' | 'forget' | 'blocked', code }`, where `code` is the Windows error
  code, or 0 if `CredGetSessionTypes` gave the answer. An entry that reads back differently is `save` with
  `ERROR_INVALID_DATA`, and is deleted, so the next start can't take it for the key and delete the old copy. An unknown provider is refused by Tauri with a text, not this object. `kind` is `forget` when it was the entry that couldn't be
  deleted, also in `keys_save`. The page knows the provider, since it made the call.

**TypeScript**

```ts
// src/desktop/keys.ts. It may not import src/storage, so it doesn't know the providers' names.
export type LoadedKey =
  | { state: 'none' }
  | { state: 'known'; key: string; remember: boolean; saved: boolean }
  | { state: 'unread'; code: number }
  | { state: 'undeleted'; code: number };
export interface LoadedKeys {
  /** The organisation blocks Credential Manager: remembered keys stay in localStorage (decision 15). */
  blocked: boolean;
  keys: ReadonlyMap<string, LoadedKey>;
}
export interface KeyBridge {
  load(): Promise<LoadedKeys>;
  save(provider: string, key: string, remember: boolean): Promise<void>;
  forget(provider: string): Promise<void>;
}
export function createTauriKeyBridge(): KeyBridge;
/** What each method rejects with. It never holds a key, or any text from Rust. `load` is the page's own. */
export type KeyBridgeErrorKind = 'load' | 'save' | 'forget' | 'blocked';
export class KeyBridgeError extends Error {
  readonly kind: KeyBridgeErrorKind;
  readonly code: number;
}

// src/storage/secrets.ts, beside the four functions it has now.
/** What went wrong with a saved key. Never says why. */
export type KeyFault = 'save' | 'forget' | 'read' | 'move';
export interface KeyStatus {
  /** Remembered keys are in localStorage, unencrypted (decision 15). Also true from the first save that finds it. */
  blocked: boolean;
  /** Only the providers with a failure. */
  faults: ReadonlyMap<KeyProvider, KeyFault>;
  /** Only where it is blocked, about keys saved before that: still readable, or to be entered again. */
  beforeBlock?: 'kept' | 'lost' | undefined;
}
/** Desktop only: reads the saved keys, then starts moving the old ones. Call it once, before any store. Never rejects. */
export function openKeys(): Promise<void>;
/** Calls `listener` now and on each change. Returns a function that stops it. */
export function onKeyStatus(listener: (status: KeyStatus) => void): () => void;
/** Whether the checkbox is ticked when the app starts (decision 13). */
export function remembersKeys(): boolean;
/** The user ticked or unticked the checkbox. Moves no key. */
export function chooseToRemember(on: boolean): void;
/** Desktop only: ticked by the user or because a key is saved, and not only because it comes ticked. */
export function choseToRemember(): boolean;
/** Desktop only: tries again to delete what Windows couldn't. */
export function retryKeyDeletes(): void;
/** Resolves once everything asked for has been stored or deleted, or has failed. */
export function keysSettled(): Promise<void>;
/** Test only: forgets what the desktop half has in memory, as a new page would, and uses `bridge` from then on. */
export function resetKeysForTests(bridge?: KeyBridge): void;
```

## Acceptance criteria

- [x] In the desktop app with **Remember keys** ticked, a key survives closing and reopening the app, and Credential
      Manager lists it under `Dtype.DeScribe/…` (or `.dev/…`).
- [x] With it unticked, a key survives F5 and is gone after a restart. Credential Manager has no entry.
- [x] Ticking and unticking moves every key at once. **Forget all keys** deletes every entry. **Clear saved data** deletes
      none.
- [x] Keys saved by 2.0.0 work after the update without being entered again, and their `localStorage` entries are gone.
- [x] After that, no key is in `localStorage` or `sessionStorage` in the desktop app, ticked or not, unless Credential Manager
      is blocked.
- [ ] If Credential Manager can't be read, written or deleted from, the matching line of decision 10 shows, and no key is
      written to web storage. *(Failed reads and saves: seen in the app. A failed delete: only with stand-in replies.)*
- [ ] Where an organisation blocks it, Settings shows decision 15's message, a remembered key survives a restart, and an
      unticked key is never in web storage. Once the block is lifted, the next start moves the keys to Credential Manager.
      *(Only with stand-in replies.)*
- [x] After a failed read, entering one key and ticking or unticking the box leaves the other saved keys in Credential
      Manager, and the key entered is remembered if the user had the box ticked before.
- [x] A key that was forgotten, cleared or unticked doesn't come back after a restart, also if moving it had failed. (Two
      exceptions: Windows couldn't delete it, which Settings says, or couldn't read it when the box was unticked.)
- [x] No message, Technical details, log or Rust error contains a key.
- [x] The HTML file stores keys exactly as before, and `verify:single-file` fails if it contains the new code.
- [x] D67, D3, AGENTS.md, ROADMAP, desktop.md, PRIVACY, About, USER_GUIDE, TESTING, RELEASING, CHANGELOG and README are
      updated.
- [x] The Definition of Done, `cargo test` included, apart from the commit, which is the maintainer's.

## Required tests

- **Unit**
  - `secrets.spec.ts`, the web half: unchanged, and passing.
  - `secrets.spec.ts`, the desktop half with a fake bridge (`src/testing/keyBridge.ts`):
    - loads before the first `loadKey`; a key that didn't change writes nothing; an edit, an empty value, ticking and
      unticking; web storage has no key;
    - fast edits end with the last value, and never two writes at once for one key;
    - a read that fails, for one key or all, or takes over 3 seconds, and then: the settings store is created, the box is
      ticked, the box is unticked, one key is entered. The unread entries are neither saved nor forgotten each time, and
      **Forget all keys** does forget them. A reply after the 3 seconds only says which providers have none;
    - an unread key with the box's choice saved as ticked, as unticked, and missing;
    - two keys fail to save and one then succeeds: the other's failure stays. Saving the same key again after a failure
      tries again.
  - Blocked, found on the load and found by a save: the message shows; a ticked key is in `localStorage`, is there after a
    second `openKeys()`, and isn't left in the bridge's memory; an unticked one is only in the bridge; unticking, clearing
    and **Forget all keys** delete the copy. A ticked key still in the bridge's memory wins over the copy. Once the block is
    known, `save` isn't called for a ticked key. Unblocked again: the copy wins over an older entry, moves, and the mark goes. A
    save that fails with any other code writes nothing to `localStorage`.
  - Moving: one key, all four, none; Credential Manager already has one; the save fails (the old copy stays and works); the
    read fails (the same, and it isn't moved); an edit while a move runs; run twice. After a failed move, forgetting,
    clearing and unticking each delete the old copy, also when Rust fails, and a second `openKeys()` doesn't find it.
  - An undeleted key: none to use, the second line shows, **Forget all keys** shows, and the store's start forgets it again.
  - An unknown provider in the bridge's reply (ignored), and a provider missing from it (unread).
  - `desktop/keys.spec.ts`: a good reply, one unreadable entry, an unreadable reply, each error, and no key in an error.
  - `settings.spec.ts`: the store created after a failed read calls neither `save` nor `forget`; `keyNotice`'s order, and
    blocked with the box ticked and unticked; `canForgetKeys`.
- **Components:** `SettingsView.spec.ts`: each line of decisions 10 and 15, none when all is well, **Forget all keys** with
  only an unread key, and About's text in both builds.
- **E2E** (the HTML file): the existing `settings.e2e.ts` covers it. Settings doesn't mention Credential Manager.
- **Rust (`cargo test`):** with a fake store: each command, an unknown provider, one unreadable entry beside three good ones,
  blocked by either sign, a failed save that keeps the key in memory with `remember` and without `saved`, a failed
  delete on unticking, a load that waits for a slow save, `closing()` waiting for one and giving up after 2 seconds,
  forgetting twice, the entry names with and without package identity, and no key in an error. With the real Credential
  Manager, under a random test name deleted at the end: write, read back, replace, delete; a key with characters outside
  ASCII; one that is too long. The command lists and the capability match.
- **`verify-single-file.mjs`:** plant a marker in the web build once, and see it fail.

## Live checks

No real API key is needed: use a made-up one (`test-key-…`). The first start of a debug build with this phase moves
whatever keys its profile has, so the maintainer should know before an agent runs it on their PC. Record the results in
`reference/desktop.md`.

| Id | Check | Until it's run |
|---|---|---|
| CM1 | The debug app: save, restart, untick, F5, restart, **Forget all keys**. Credential Manager shows the entries come and go | **Pass** (the agent, 2026-12-16, a release exe without package identity, so the `.dev` names) |
| CM2 | After CM1, search the profile's `EBWebView` folder for the fake key. Only what 2.0.0 left may be found (decision 12) | **Pass** (the agent, 2026-12-16, the same exe). After an update from 2.0.0, its old text was still in `Local Storage`, as decision 12 expects |
| CM3 | Change an entry's password in Windows' Credential Manager window, and restart: DeScribe uses the new key | *Pending*. `cmdkey` saves UTF-16LE (Handoff). If the window saves it in another form, change decision 4's encoding |
| CM4 | The work laptop, with its organisation's policies: task 1's commands first, then the installed app from the Store: save and restart. Note whether `DisableDomainCreds` is set | **In part (the maintainer, 2026-12-16):** `DisableDomainCreds` is 0, and a generic entry saved with `cmdkey` was still there after signing out and in. *Left: `CredGetSessionTypes`, and the installed app.* If Windows refuses: decision 15's message shows, and a remembered key survives the restart. If it doesn't, decision 15 has been tested only with fakes: say so here |
| CM5 | Uninstall the installed app: do the entries stay? Reinstall: are the keys found? | **In part (the agent, 2026-12-16):** yes to both, with a test package (Handoff). *Left: DeScribe itself.* |
| CM6 | Update from the Store's 2.0.0 with saved keys: they work, and the old `localStorage` entries are gone | **In part (the agent, 2026-12-16):** yes to both, with 2.0.0's bare exe and then this build on one scratch profile. *Left: the Store's package.* |
| CM7 | Start-up: the time `openKeys()` takes, over 10 starts, the first after signing in to Windows included, and whether a blank window shows | **In part (the agent, 2026-12-16):** 11–15 ms over 11 starts, done before the first paint, which comes no later than in 2.0.0 (Handoff). *Left: the first start after signing in to Windows, and a look at the window itself.* |
| CM8 | Narrator reads a failure's line once. The Windows App Certification Kit passes | *Pending* |
| CM9 | Paste a key and close the window at once; choose **Forget all keys** and close at once. Both hold after a restart | **Pass** (the agent, 2026-12-16), closed by a script right after the edit; how soon after wasn't measured |

## Out of scope

- **Signing in to Foundry with Microsoft Entra ID**, which would leave no Foundry key to store. `FoundryAuth`
  (`src/providers/foundry/auth.ts`) is ready for it (D66). It is the stronger answer for Foundry, and a phase of its own.
- **API calls from Rust**, so that the page never holds a key.
- The HTML file's keys.
- Windows Hello or a password before the keys are used.
- Moving other data out of web storage (the glossary, the settings, the last transcript).
- Keys set by an organisation for its users.

## Risks and unknowns

- **An organisation's policy can block Credential Manager (CM4).** Keys are then no better protected than today, and
  Settings says so (decision 15). How Windows shows the block for generic credentials isn't documented: if it's neither
  `CredGetSessionTypes` nor error 1312, the user gets "Windows couldn't save your keys" and has to enter them at each start.
- **Uninstalling leaves the keys (CM5).** This is worse than today for someone who hands a computer on, and only the
  documentation says so.
- **Wiping keys after a failed read** is the worst bug this phase could have. Decision 8 and its tests exist for that.
- **A forced kill soon after the first start** can undo the deletion of the old `localStorage` entries (reference/desktop.md:
  recent writes are lost). The next start deletes them again. If the user forgot or unticked a key in between, that key
  could come back. Only a forced kill can do this: decision 11 covers the rest.
- **Two DeScribe windows** each read the keys when they start. The last one to save wins, as now.
- **Going back to 2.0.0** means entering the keys again, since it looks only in `localStorage`.

## Sources (read 2026-12-16)

- Microsoft Learn: [CREDENTIALW](https://learn.microsoft.com/en-us/windows/win32/api/wincred/ns-wincred-credentialw),
  [CredWriteW](https://learn.microsoft.com/en-us/windows/win32/api/wincred/nf-wincred-credwritew),
  [CredReadW](https://learn.microsoft.com/en-us/windows/win32/api/wincred/nf-wincred-credreadw),
  [CredDeleteW](https://learn.microsoft.com/en-us/windows/win32/api/wincred/nf-wincred-creddeletew),
  [CredGetSessionTypes](https://learn.microsoft.com/en-us/windows/win32/api/wincred/nf-wincred-credgetsessiontypes),
  [the policy](https://learn.microsoft.com/en-us/previous-versions/windows/it-pro/windows-10/security/threat-protection/security-policy-settings/network-access-do-not-allow-storage-of-passwords-and-credentials-for-network-authentication),
  [Credential locker](https://learn.microsoft.com/en-us/windows/apps/develop/security/credential-locker),
  [PasswordVault](https://learn.microsoft.com/en-us/uwp/api/windows.security.credentials.passwordvault),
  [How packaged desktop apps run](https://learn.microsoft.com/en-us/windows/msix/desktop/desktop-to-uwp-behind-the-scenes).
  The planner read them through a summarising fetch, so check the code against the pages.
- KB 968264, from [an unofficial mirror](https://mskb.pkisolutions.com/kb/968264).
- `keyring` 3.6.3: [its Windows store](https://docs.rs/crate/keyring/3.6.3/source/src/windows.rs) and
  [its features](https://docs.rs/crate/keyring/3.6.3/source/Cargo.toml), from search results. The mock store is from the
  planner's own knowledge of version 3.
- The `windows` crate 0.62.2, as installed: `Win32_Security_Credentials` has `CredWriteW`, `CredReadW`, `CredDeleteW`,
  `CredFree` and `CredGetSessionTypes`.

## Handoff

**Task 1 (2026-12-16, the maintainer's PC, the agent; fake keys only)**
- **Where 2.0.0's keys are on disk.** The release exe of 2026-12-15 on a scratch WebView2 profile, driven over CDP, its files
  searched for the key as 8-bit and UTF-16 text:

  | | 15 s after typing | After closing | After the next start and close |
  |---|---|---|---|
  | Ticked | `Default\Local Storage\leveldb\000003.log` | the same | the same |
  | **Unticked** | `Default\Session Storage\000003.log` | **the same** | nowhere |

  So PRIVACY.md's "keys are kept only until you close the app or the browser tab" isn't quite true of the desktop app today.
  This phase fixes that there. The HTML file uses `sessionStorage` too, and what Edge and Chrome do with it wasn't checked.
- **Credential Manager from a signed MSIX.** A test package (`DeScribe.KeyProbe`: DeScribe's manifest and certificate, a
  small Rust exe with decisions 3 and 4's calls, `windows` 0.62.2), removed afterwards with its entry:
  - write, read back and delete work with package identity, as they do from a bare exe. A key with characters outside ASCII
    comes back the same. `CredGetSessionTypes` gives 3 (enterprise) for generic credentials in both;
  - Windows doesn't keep a package's entries apart: the bare exe read the package's. Decision 4's separate names are needed;
  - the entry stayed after uninstalling, and the reinstalled package read it;
  - the package read an entry saved by `cmdkey`, so that is UTF-16LE. `cmdkey` uses enterprise persistence;
  - 1,280 characters fit. With 1,281, `CredWriteW` fails with `0x800706F7`, not an error that says "too long";
  - a write takes about 3 ms and a read under 1 ms, or about 30 ms straight after a write.
- **The work laptop:** CM4.

**Task 2 (2026-12-16, the agent; fake keys only)**
- **Built:** `src-tauri/src/keys/` (`mod.rs`, `vault.rs`, `credentials.rs`, `commands.rs`) and the three commands. No crate was
  added, only the `windows` features `Win32_Security_Credentials` and `Win32_Storage_Packaging_Appx`. Nothing in the page
  calls the commands yet, so no saved key has moved.
- **Changed from the plan,** with the maintainer's approval, and corrected above: a thread and its queue instead of a lock (a lock
  doesn't serve in order); unticking while blocked still tries to delete the entry; `vault.rs`.
- **Package identity** is `GetCurrentPackageFullName`. Only "no package" gives the `.dev` names, so another failure can't make
  the installed app look for its keys under a developer's names.
- **For task 3:** the arguments are `provider`, `key` and `remember`. `keys_load` can fail only if the app itself did, with a text.
  Rust doesn't trim a key or look for an empty one: the page does, and calls `keys_forget`. An entry with an empty secret
  loads as `none`. A key over 1,280 characters fails with `{ kind: 'save', code: 1783 }`.
- **"Received" is when the command starts,** a moment after the main thread takes the message, since Tauri starts async
  commands on its own threads. CM9 is still the check.
- **Checked** in the debug exe over CDP with a scratch profile, calling the commands directly: a ticked key survives F5 and a
  restart; an unticked one survives F5, leaves no entry, and is gone after a restart; a save asked for right before closing
  holds; other names are refused; neither key was in the profile's files. No `.dev` entry was left.
  *Not checked: an installed package, and a computer where Credential Manager is blocked (fakes only).*
- **For task 8:** reference/desktop.md says "nineteen commands" in two places. There are twenty-two now.

**Task 3 (2026-12-16, the agent; fakes only)**
- **Built:** `src/desktop/keys.ts` and its spec. Nothing imports it yet, so no saved key has moved, and the web build has
  none of it.
- **Changed from the plan,** with the maintainer's approval, and corrected above:
  - the bridge doesn't know the providers' names, so it passes on whatever names come. `secrets.ts` looks up its own four:
    one that is missing is unread, and others are ignored. Those two tests are task 4's, in `secrets.spec.ts`;
  - each method rejects with a `KeyBridgeError`: `load`, or one of Rust's three kinds, and a code.
- **For task 4:**
  - an entry the page can't parse is `unread` with code 13, beside the others. If `load()` rejects, all four are unread;
  - `save()` can reject with `forget`. Code 31 also stands for a failure in Tauri itself: its text is dropped, since it isn't
    known to be free of keys;
  - the bridge logs nothing, has no time limit and doesn't trim. The warning, the 3 seconds and the trimming are task 4's;
  - the fake bridge, `src/testing/keyBridge.ts`, is still to be written.
- *Not checked: the bridge against the real commands. Its spec uses the JSON that Rust's
  `the_page_gets_the_shapes_it_reads` expects.*

**Audit of tasks 2 and 3 (2026-12-16, the agent; fakes only).** Three failure paths fixed, and *Contracts* corrected above:
- an entry that reads back differently is deleted. It used to stay, so the next start took it for the key, and the old copy
  would have been deleted;
- a forgotten key whose entry couldn't be deleted is now `undeleted` after F5. It used to come back as a saved key;
- where Credential Manager is blocked, Rust keeps a ticked key until the page calls `keys_forget`. It used to drop it at once,
  so F5 could lose it. **For task 4:** once the block is known, write to `localStorage` first, then call `forget`.

**Task 4 (2026-12-16, the agent; fakes only)**
- **Built:** `src/storage/desktopKeys.ts` (the rules), `src/storage/keyCopies.ts` (what is in `localStorage`), the desktop half of
  `secrets.ts`, and the fake bridge, `src/testing/keyBridge.ts`, which follows `vault.rs`: change the two together.
- **Until task 5 a desktop build shows no saved keys,** since nothing calls `openKeys()`. It deletes nothing, but keys entered in it
  are lost when it closes or reloads. Don't pack one before then.
- **Changed from the plan,** with the maintainer's approval, and corrected above: when `describe.v1.rememberKeys` is removed
  (decision 8), and F5 after a failed move (decision 11).
- **For task 5:** `openKeys()` resolves once the keys are read. The moves start from a timer after that, so mount right away.
- **For task 6:**
  - `faults` still has `read` for unread keys where Credential Manager is blocked: `canForgetKeys` has to leave those out (decision 15);
  - a key that couldn't be deleted has no key and the fault `forget`. So has an unticked key whose entry is still there, with its key;
  - if a key fails while a newer value waits, nothing is published, so the line doesn't flash.
- **Specs** that turn `__DESKTOP__` on and set keys call `resetKeysForTests()` beside `sessionStorage.clear()`. It isn't in a Vitest
  `setupFiles`: that would load `desktop/ipc.ts` before `keys.spec.ts` can mock it. The tests that need the settings store are in
  `settings.spec.ts`.
- **Checked** by breaking 23 of the rules one at a time: a test failed each time. The web build has none of the new code.
- *Not checked: the desktop app itself, or the bridge against the real commands. Nothing calls `openKeys()` yet.*
- *Seen, not changed:* `OutputView.spec.ts`, "comes right after Edit text…", can fail when the tests run in a random order. It did before
  this task too.

**Task 5 (2026-12-16, the agent; fake keys only)**
- **Built:** `main.ts` does all of its start-up in `start()`, which the desktop build calls once `openKeys()` is done, and the web build
  at once. `stores/settings.ts` re-exports `openKeys`. `src/main.spec.ts` holds the order: with the app created first, two of its
  tests fail.
- **Why the order matters:** a settings store created before the read has empty fields, and ticking or unticking the box would then
  delete the saved keys. Don't create a store before `start()`.
- **From now on a desktop build moves the keys of the profile it starts on.** `npm run desktop:dev` does it to a developer's own, under
  the `.dev` names, which all unpackaged builds on a computer share. **Don't pack one before task 6:** a failure shows only
  as a `console.warn`.
- **Checked in the real app,** over CDP, with scratch profiles: CM1, CM2 and CM9, and CM6 and CM7 in part. This is the first run of the
  bridge against the real commands. No warning or error was logged.
- **Start-up,** 11 starts each, medians from the start of the navigation: the first paint came at 276 ms in 2.0.0 and at 280 ms now.
  `keys_load` took 13 ms and was done about 11 ms after the page had loaded. So `reveal` doesn't have to wait for the mount.
- **`cmdkey /list` doesn't work from Git Bash,** which turns `/list` into a path: it prints an error, and a `grep` then finds
  nothing. Use PowerShell.
- *Not checked: an installed package, the first start after signing in, or a computer where Credential Manager is blocked (fakes only).*
- *Seen, not changed:* an entry `Dtype.DeScribe.test43/foundry`, left from earlier testing. Nothing in DeScribe uses that name.

**Audit of tasks 4 and 5 (2026-12-16, the agent; fakes only).** Two faults fixed in `desktopKeys.ts`, with the maintainer's
approval, and decisions 8 and 11 corrected above:
- after unticking while one key was unread, F5 could read that key, tick the box again, and save the other keys. Now the
  box stays unticked, and that key's entry is deleted: the key is in memory until the app closes. A restart is as before;
- a copy marked as newer wasn't moved while its old entry couldn't be read, so it could stay unencrypted for good.

Seen, not changed:
- where Credential Manager is blocked and `localStorage` refuses a key, Rust isn't given it, so F5 brings back the old one;
- a write to Rust that never answers has no time limit, and shows no failure;
- clearing the last key by hand leaves `describe.v1.rememberKeys`: only **Forget all keys** removes it (decision 8);
- a key isn't trimmed when it is loaded, so one edited in Windows with a space may not be redacted in Technical details.

**Task 6 (2026-12-16, the agent; fake keys only)**
- **Built:** `settings.keyNotice` and `settings.canForgetKeys`, the line under the checkbox, and About's text. `keyLocations` is gone,
  since only `hasKeys` used it. The storage, the bridge and Rust didn't change.
- **The line** is a `role="status"` that is always in the desktop app's page, and empty when all is well. It describes the checkbox
  only where Credential Manager is blocked.
- **"Keys forgotten."** is announced once `canForgetKeys` is false, so not while a key that couldn't be read or deleted is still
  there. If the first delete of a key fails, it is announced and then the line corrects it: the page hears of the failure after.
- **Changed from the plan,** with the maintainer's approval, and corrected above: decision 10's second line.
- **Checked in the real app,** over CDP, with scratch profiles and failures caused in Windows: an entry of three bytes (read), a key
  of 1,281 characters (save), and an old key beside an unreadable entry (move). Each line showed and went as it should, the
  failed save also after F5, and no warning had a key.
- **Checked with stand-in replies from Rust,** on the built desktop page in Chromium: all five lines at 1280 and 800 px, with axe.
  `forget` and `blocked` have been seen only this way.
- *Not checked: Narrator (CM8), and a computer where Credential Manager really is blocked.*
- **For task 7:** pieces to mark are "organisation blocks Windows Credential Manager", "couldn't protect your saved keys" and
  "Remembered API keys are in". The web build has none of them now (searched by hand).
- *Seen, not changed:*
  - a key can also be entered in the Translate, Summarise, Add to project and key dialogs. A failed save there shows only in Settings;
  - `a11y.e2e.ts`, "Project: every state…", takes 26–29 s of its 30 s limit in a full run on this PC, and sometimes goes over. It is
    the same without this task (four runs each, alternating).

**Task 7 (2026-12-16, the agent)**
- **Built:** four markers in `verify-single-file.mjs`: `keys_load`, "protect your saved keys", "organisation blocks Windows Credential
  Manager" and "Remembered API keys are in". Each is in the desktop build. **If task 8 changes one of these texts, change its marker
  too:** a marker that matches nothing passes unnoticed.
- **Checked:** the web build passes. Each marker planted in a copy of it fails, and so do builds with `KEY_NOTICES` or `ABOUT_KEYS`
  no longer behind `__DESKTOP__`. `npm run notices -- --check` passes.

**Task 8 (2026-12-16, the agent)**
- **Changed:** every document the task names, and the part on About's text in `reference/llm-providers.md`. No text in the app
  changed, so the markers of task 7 still match.
- **Beyond the plan:** the User Guide's troubleshooting explains the four failure lines, and PRIVACY.md also says that traces of
  2.0.0's unencrypted keys can stay on the disk (decision 12).
- **For the release:** publish PRIVACY.md together with it, not before. Until then the Store's 2.0.0 still keeps keys unencrypted.
- **Checked:** every link in the changed documents, the messages the User Guide quotes, and the whole Definition of Done: 3,042 unit
  tests, 177 e2e tests and `cargo test` pass. Two acceptance criteria stay open: they were met only with stand-in replies.
- *Seen, not changed:* PRIVACY.md and the User Guide say that the HTML file keeps an unticked key "only until you close the
  tab". Task 1 found that the desktop app's `sessionStorage` reached the disk. Whether Edge and Chrome do the same wasn't checked.

**Audit of tasks 6 and 7 (2026-12-16, the agent; fakes only).** Seven faults fixed, with the maintainer's approval, and
decisions 6, 10 and 15 and *Contracts* corrected above:
- the "couldn't delete" line didn't say whose key, stayed after the user had deleted the entry, and the User Guide said to
  remove every entry. It now names the key, and a return to the window tries the delete again;
- a line that was there when Settings opened may not be announced, so every line now describes the checkbox. **For CM8:**
  listen to both a line that is already there and one that appears;
- a second failed **Forget all keys** was silent. The line is now announced again;
- "Keys forgotten." waits until Windows has deleted them. It could come before a failure, or long after one. Focus moves to
  the first field only once the button has gone;
- where Credential Manager is blocked, a key that `localStorage` refused was lost on F5, and the line said it was stored there.
  The line also has two new variants, for keys from before the block;
- after a load that took over 3 seconds, the "couldn't open" line stayed until all four keys were entered. If the command itself
  fails there is no reply to learn from, so there it still does;
- `verify:single-file` fails if one of DeScribe's own markers is no longer in the source, so Task 7's warning about changing
  them no longer applies.

**The box comes ticked (2026-12-16, the agent; fake keys only)**
- **Why:** the maintainer's Foundry key was gone at every start of the installed 2.1.0, with no entry in Credential Manager.
  Nothing had failed. The box was unticked, as it came, so the key was only in memory. The endpoint and the deployments stayed,
  **Verify** passed, and nothing said that the key wouldn't. The specs that cover a restart all ticked the box first.
- **Changed, as the maintainer decided:** decisions 8 and 13 above, and D67. `describe.v1.rememberKeys` is no longer written at
  each start, only when the user changes the box or a key is saved.
- **A profile that has run the first 2.1.0 build has `false` there,** written by that build at its first start, and not told
  apart from a user's own untick. So the box stays unticked in it until the user ticks it once.
- **Tests:** `SettingsView.spec.ts` sets Foundry up and restarts, as a user does. `credentials.rs` runs the vault on the real
  Credential Manager, under scratch names. Each new rule was broken in turn, and a test failed, but for one, which has a test now.
- **Checked in the real app,** the release exe over CDP on scratch profiles: a key entered without touching the box is back
  after a restart; with the box unticked there is no entry, and it stays unticked. **Forget all keys** keeps both as they were.
- *Not checked: the installed package, and a computer where Credential Manager really is blocked (fakes only).*

*(Still to come: the rest of CM3–CM8, and any change to decision 4's encoding.)*
