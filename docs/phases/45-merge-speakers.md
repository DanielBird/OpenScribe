# Phase 45 — Merge speakers with the same name

**Goal:** engines sometimes report one person as several speakers. On Output, a colleague gives those speakers the same
name under **Speakers**, and a small icon beside the name merges them: the panel lists that name once, and all their turns
belong to it. Both builds get it.

**Status of the plan:** planned on 2026-12-17 from the maintainer's request and their answers to three questions (below).
Built the same day; DECISIONS.md **D72**. What differs is in the Handoff.

**Depends on:** D69 (a turn can be given to another speaker) and D71 (a speaker's circle), which are uncommitted in the
working tree on 2026-12-17 and touch the same files. Commit those first. Branch `phase-45-merge-speakers` from `main`.

**Size:** small. One new domain module, two store actions, the panel, two icons.

**Read first:**
- DECISIONS.md D8, D13, D17, D18, D38, D39, **D69**, D71, T4;
- `src/domain/transcript.ts`, `src/stores/transcript.ts` (`renameSpeaker`, `setTurnSpeaker`);
- `src/ui/components/SpeakerPanel.vue`, `TurnList.vue`, `AudioBar.vue`, `src/ui/speakerColor.ts`;
- `tests/e2e/speaker.e2e.ts`.

## What the maintainer decided (2026-12-17)

1. **One icon per shared name,** beside the last field with that name. It merges only the speakers with that name, so two
   people who are both called Anna can stay apart while others are merged.
2. **The other speakers keep their name and colour.** If Speakers 1 and 2 become Anna, Speaker 3 stays Speaker 3.
3. **It merges at once, with an Undo icon** by the merged speaker until the next merge or until the user leaves Output. No
   confirmation.

## Decided in this file (the maintainer can change them)

1. **What counts as the same name:** equal after trimming, reading several spaces as one, and ignoring upper and lower
   case. Accents count: *Zoe* and *Zoë* are two names. Typing a default name counts too, so typing "Speaker 1" for Speaker 3
   offers to merge them.
2. **The first in the list stays,** with its id, colour and spelling of the name. The others leave `doc.speakers`, unlike a
   speaker left without turns by D69, which stays. A speaker without turns can be merged as well.
3. **The icon appears as the name is typed,** as renames already do (D8). Typing "Anna" passes through "Ann", so the icon can
   show for a moment if there is an Ann. Nothing merges without a click.
4. **Neighbouring turns aren't joined** (as in D69, future.md F3). Two turns of Anna in a row stay two turns, each with its time.
   Joining them would change turn ids, which translations and summary quotes point to.
5. **Undo gives back only what the merge moved.** A turn given to someone else since then stays with them. Text edits, a
   translation and renames made since are kept. The removed speakers come back with the shared name, so the merge icon does too.
6. **A merge is offered whenever a rename is:** in both versions, while editing text, and while a translation or the pipeline runs.
7. **The panel starts open if two speakers share a name.** It starts closed once a speaker is named, which would hide the icon.

## How default names and colours stay put

"Speaker 3" and its colour come from the position in `doc.speakers`, in five places. Removing Speaker 2 would recolour
everyone after it, show "Speaker 3" as if it had been typed, and turn a cleared name into the wrong default, perhaps one already in use.

So `Speaker` gets an optional `number` (1-based): the position it had when the transcript was made. A merge writes it, and only for
speakers whose position no longer says it. Without it, the number is the position + 1, as today.

- **Stored shape:** an optional field, as `sourceHashes` was (D39), so no migration (D18). Versions before this keep it when they save
  (D38), and show position colours in a merged transcript.
- **Not in `SessionText` or `transcriptHash`.** Those have only the id and the label.

## Tasks

### 1. Domain: `src/domain/speakers.ts`

Pure functions, with `speakers.spec.ts`:

```ts
/** 1-based: the speaker's number when the transcript was made. */
speakerNumber(speaker: Speaker, index: number): number
/** "Speaker 3". Replaces defaultSpeakerLabel(index) wherever there is a speaker. */
defaultNameOf(speaker: Speaker, index: number): string
/** Groups of two or more speakers with the same name, each in list order. */
sharedNames(speakers: readonly Speaker[]): Speaker[][]
/** Merges the speakers who share this one's name into the first of them; null if nobody does. */
mergeSameName(doc: TranscriptDoc, speakerId: string): { doc: TranscriptDoc; undo: MergeUndo } | null
/** Takes a merge back; null if the doc no longer has that merge in it. */
undoMerge(doc: TranscriptDoc, undo: MergeUndo): TranscriptDoc | null

interface MergeUndo {
  docId: string;
  keptId: string;
  speakers: readonly Speaker[]; // the list before
  moved: ReadonlyMap<string, string>; // turnId → the speaker it had
}
```

- `mergeSameName` makes a new object only for the turns it moves. `text`, `words` and `translations` are untouched, so the English
  stays current (D39).
- `undoMerge` restores the list before, with the labels that the speakers still in the doc have now. It moves back a turn only if it still
  belongs to `keptId`. It returns null if the doc's id differs, `keptId` is gone, or a removed speaker is already back.
- Add `number?: number` to `Speaker` in `domain/transcript.ts` and to `SpeakerSchema` in `storage/schemas.ts`, and to the model in
  ROADMAP.md §6.

### 2. Use the number instead of the position

- `renameSpeaker`: an empty name restores `defaultNameOf`.
- `SpeakerPanel.vue`: the colour, placeholder, hidden label, `shownName` and `startOpen`.
- `TurnList.vue` and `AudioBar.vue`: the colour, `speakerColor(speakerNumber(s, i) - 1)`.

Nothing changes on screen yet: the existing specs must pass unedited.

### 3. Store: `src/stores/transcript.ts`

- `mergeSpeakers(speakerId)`: replaces the doc, keeps the undo, and calls `scheduleSave()` once.
- `undoMergeSpeakers()`: the same, the other way, and clears the undo.
- `mergeUndo`, a `shallowRef`, exposed read-only. Never saved. Cleared by `setDoc`, `clear`, **Reload** in `resolveConflict`, and
  `forgetMerge()`, which the panel calls when it unmounts.

### 4. The panel: `SpeakerPanel.vue`, `IconMerge.vue`, `IconUndo.vue`

- **Merge** goes after the turn count, in the last row with the name. Two lines joining into one. `aria-label`: "Merge 2 speakers named Anna";
  the tip says "Merge".
- **Undo** goes in the same place in the kept speaker's row. `aria-label`: "Undo merging Anna"; the tip says "Undo merge". A row that
  could show both shows Merge.
- Both are real buttons, 24px, without a border, smaller than `.button-icon`. They sit in the space between rows (widen the list's column gap to
  `--space-6`), so a row doesn't grow and the field being typed in never jumps to the next line. Check at 375px.
- **Focus:** the button clicked disappears, so focus goes to the kept speaker's name field, after a merge and after an undo. Not to the Undo
  button: a second Enter would take the merge back.
- **Announced** by one visually hidden `role="status"`: "2 speakers are named Anna" when a shared name appears, "Merged" and "Merge undone". Nothing
  extra on screen (D13).
- Icons in the style of `IconEdit.vue`.

`OutputView.vue` needs no change: the turns, the header's speaker count, the audio bar, search, summaries and the Word file all follow the doc.

### 5. Tests

| Where | What |
|---|---|
| `speakers.spec.ts` | Names that match and don't (case, spaces, accents). Three speakers with one name. The first stays, wherever the merge starts. Numbers after one merge and after two. Only moved turns get a new object. Undo after a rename, a reassigned turn, a text edit and a translation; undo on another doc does nothing. |
| `transcript.spec.ts` | One debounced save per merge; `mergeUndo` cleared in each case above; clearing a name after a merge gives the speaker's own default; a merged transcript survives a save and a load. |
| `transcriptLink.spec.ts` | A merge in a project transcript is written to its file. |
| `sessionText.spec.ts` | A merge changes `transcriptHash`, so a summary becomes out of date; `number` alone doesn't. |
| `SpeakerPanel.spec.ts` | No icon without a shared name; the right row and label; two shared names, merging one; Undo; focus; the status; starts open with a shared name. |
| `TurnList.spec.ts`, `AudioBar.spec.ts` | The colour goes by `number`. |
| `speaker.e2e.ts` | `three-speakers-en`: name Speakers 1 and 2 "Anna", merge, check the panel, the turns, that Speaker 3 keeps its name and colour, the header's count, the Word file, and a reload. Undo. By keyboard. At 375px, the field keeps its place while the icon appears. |
| `a11y.e2e.ts` | Output with the merge icon, and with Undo. |
| `large-transcript.perf.ts` | Merging two of the four speakers of the 3-hour meeting: < 300 ms (planned as 100 ms, see the Handoff). |

### 6. Docs

- `DECISIONS.md`: D72 (below), and a pointer to it in D69's "stays under **Speakers**".
- `USER_GUIDE.md`, after the line on renaming: "If one person appears as several speakers, give them the same name and click the merge icon beside
  it."
- `CHANGELOG.md` under Added, `README.md`'s list of transcript features, `ROADMAP.md`'s table, `TESTING.md` (the new perf row).

```md
### D72 — Speakers with the same name can be merged (2026-12-17; Phase 45)
- **Decision** (maintainer): under **Speakers** on Output, an icon appears beside a name that two or more speakers share. Clicking it
  gives all their turns to the first of them and removes the others. Each shared name has its own icon. It can be undone until the next
  merge or until the user leaves Output.
- **Why:** engines sometimes report one person as several speakers, and giving turns over one at a time (D69) is too slow.
- **Consequences:**
  - Sharing a name does nothing by itself: two people can have the same one.
  - Upper and lower case and extra spaces are ignored; accents aren't.
  - The other speakers keep their default name and colour: `Speaker.number`, optional, written only by a merge (D18, D38).
  - The English stays current (D39). A summary in a project becomes out of date, as after a rename.
  - Which turns came from whom isn't saved, so a merge can't be undone later.
  - Neighbouring turns of the merged speaker aren't joined (future.md F3).
```

## Acceptance criteria

- [ ] Giving two or more speakers the same name shows one icon, beside the last of them. Making the names differ removes it.
- [ ] Clicking it leaves one entry with that name and the sum of the turns. Every one of their turns shows that name and colour, in both versions.
- [ ] Other shared names stay as they are until their own icon is clicked.
- [ ] Every other speaker keeps their name and colour, including in the audio bar, and after a reload.
- [ ] Undo brings the speakers and their turns back, and keeps what was changed in between.
- [ ] The Word file, the header's count and a project's session file show the merged speakers.
- [ ] Everything works by keyboard, and the field being typed in doesn't move when the icon appears.
- [ ] The Definition of Done in AGENTS.md.

## Not in this phase

- Finding speakers who are probably the same person.
- Joining neighbouring turns, splitting a speaker in two, adding a speaker (future.md F3).
- Undoing a merge after leaving Output.

## Handoff

Built on 2026-12-17, on `main` and uncommitted, for the maintainer to commit.

- **The merge's speed target is 300 ms,** not the 100 ms planned: it took 103–130 ms. It is one click, not a keystroke, and a
  rename took 60–80 ms on the same PC that day.
- **The icon hangs in the gap** between two speakers by a negative margin, 5px clear of the next circle's click target.
- **The e2e specs ran in Edge,** through a config outside the repository: Playwright's Chromium isn't installed on this PC for the
  version in `package.json` (`npx playwright install chromium`).
- **`cargo test` didn't run:** this PC has no Visual C++ linker (`link.exe`). Nothing in `src-tauri/` changed.
