# Phase 46 — A real editor for summaries

**Goal:** researchers spend long sessions editing summaries. **Edit** becomes one document with a proper text editor behind
it: Return starts a paragraph, text can be selected and deleted across sections, bold, italic and lists are shown as they
will be read, and one Ctrl+Z history covers everything. The summary's file, autosave and change check stay. Both builds get it.

**Status of the plan:** planned on 2026-12-17 from the maintainer's request. Tasks 1 to 9 are done (see the Handoff).

**Coding best practices:** follow the SOLID principles. Don't commit: the maintainer does.

**Depends on:** Phase 39 (D60), D74, D75. Branch `phase-46-summary-editor` from `main`.

**Size:** large. Two runtime dependency families, a new `src/ui/editor/`, a serialiser for `richText.ts`, and the removal of
`useSummaryEditing.ts` and `useBlockNavigation.ts`.

**Read first:**
- DECISIONS.md D13, D38, **D60**, D73, **D74**, **D75**, T1, T4, T13; AGENTS.md rules 1, 4, 8 and 9;
- [Phase 39](39-edit-summaries.md), its decisions and its Handoff;
- `src/domain/richText.ts`, `summaryEdit.ts`, `summaryReplace.ts`, `corpus/quoteCheck.ts`; `src/stores/summaryEdit.ts`;
- `SessionSummary.vue`, `QuoteCard.vue`, `FormattedText.vue`, `RichTextBlock.vue`, `useSummaryEditing.ts`;
- `tests/e2e/summary-edit.e2e.ts`;
- Tiptap's Vue 3 guide, and ProseMirror's guide on schemas, transactions and node views. Don't guess either API.

## What the maintainer asked for (2026-12-17)

1. Return makes a line break in the text. It doesn't move to the next item.
2. A better editing experience, with a text editor package if one fits. Phase 39 assumed light edits; people edit for a long time.
3. Few features: basic formatting, line breaks, easier selection to delete sections, and smoother editing.

## Why one document, and why Tiptap

Today each piece of text is its own `contenteditable`, so the browser can't select from one into the next, and its undo stays
inside one. An editor in each field would keep both limits. Phase 39 turned down a single surface only because it needed a library.

**Tiptap 3** (MIT) is a layer over ProseMirror. It has the marks, lists, undo and Vue node views we need, and ProseMirror's schema
can describe a summary: sections, entries and quotes, not free text. Sizes measured on 2026-12-17, minified, without Vue:

| Option | Size | Why not |
|---|---|---|
| **Tiptap 3.35** | 349 KB | Chosen. `describe.html` is about 1.75 MB; `verify:single-file` warns at 3 MB |
| ProseMirror alone | 213 KB | The fallback if size matters. Vue node views, input rules and marks would be ours to write |
| Lexical 0.54 | 260 KB | Vue only through a community package |
| Milkdown 7.25 | 403 KB | Made for free Markdown, not a fixed structure |
| Quill 2 | 151 KB | Poor fit for nested, structured content; last release January 2025 |
| Wordgard 0.8 | – | By ProseMirror's author, first released July 2026. Too early |

**A throwaway spike** (2026-12-17; Tiptap in Chromium from `file://`, under a copy of the web build's CSP without
`connect-src`, `media-src` and `font-src`) showed:
- deleting, and typing over, a selection from the overview into a finding works, and one Ctrl+Z takes the delete back;
- Ctrl+A then Backspace empties the texts and keeps every question;
- a quote card can be a Vue component in the document, with `provide`/`inject`, and removing it can be undone;
- axe finds nothing, no CSP error appears, and the editor runs in happy-dom, so component tests can drive it;
- cutting across sections works, and pasted HTML with a script in it doesn't run (both tried with ProseMirror alone).

**It also found the main risk:** without a guard, ProseMirror joins the two ends of such a selection, and **a research question
disappears**. Hence decision 5.

Not tried: the desktop app's WebView2, a screen reader, an input method (IME), and pasting from Word.

## Decided in this file (the maintainer can change them)

### The document

1. **Edit / Done stays,** with the same layout. Nothing moves when **Edit** is pressed, and `SessionSummary.vue`'s reading view
   doesn't change. While editing, `SummaryEditor.vue` takes the place of everything from the synopsis to the themes.
2. **The title stays a field of its own.** The date line and the pinned buttons are between it and the text. It is one line,
   `plaintext-only` as now, with the browser's own undo. Enter and ↓ go from it into the document, and ↑ at the document's start goes back.
3. **The document's shape** is the summary's:

   ```
   doc          = synopsis overview respondents questions themes
   respondents  = respondent*    respondent = respondentName attribute*    attribute = field value
   questions    = question*      question   = finding quote* quoteDraft?
   themes       = theme*         theme      = themeName themeDescription quote* quoteDraft?
   ```

   - **Text with paragraphs:** `synopsis`, `overview`, `finding`, `themeDescription`. They hold paragraphs, headings and lists.
   - **One line, no formatting:** `respondentName`, `field`, `value`, `themeName`, `quoteDraft`.
   - Section headings and a question's wording are drawn by their node and can't be edited.
4. **Entries carry what isn't text.** `respondent`, `attribute`, `question`, `theme` and `quote` have an `entry` attribute: the
   object from the summary. Turn ids, speaker ids and fields this build doesn't know (D38) come back from it, and so does a
   removed theme's whole entry on undo.
5. **The guard.** Two parts, both needed:
   - **A selection across fields is cleared field by field:** the selected text goes, and each field stays, empty if all of it was
     selected. Quotes wholly inside go. A theme goes if its name and description are both wholly inside, and a detail row likewise.
     This covers Backspace, Delete, typing, Enter, cut, paste, drop and an input method.
   - **A last check** (`filterTransaction`) refuses any change after which the questions or the respondents aren't the same
     entries in the same order. It should never fire; it is there for a path nobody thought of.

### Typing

6. **Return starts a new paragraph, and Shift+Return a line break,** in all four texts with paragraphs. In a list, Return
   starts the next item, and in an empty item it ends the list.
7. **In a one-line field, Return goes on to the next field.** At the end of a detail it still adds a row, and at the end of a
   respondent's name it adds their first, because no button does. **Return at the end of a theme's description no longer adds a
   theme:** it starts a paragraph, and **Add theme** adds themes.
8. **Backspace at the start of a field** goes to the end of the field above and joins nothing. In an empty theme or detail row it removes
   it, as now. Below a quote it selects the quote first, and a second press removes it.
9. **The arrow keys** cross fields by themselves, stopping on quotes. A quote that is stopped on is outlined.
10. **Tab** in a list item indents it, and Shift+Tab takes it out. Anywhere else Tab moves to the next control. **Escape** always goes
    to **Done**, so the keyboard is never caught in the text.
11. **Empty texts show a hint, and nothing changes under the caret.** An empty finding shows "Not discussed in this session." in
    grey and is saved as exactly that (`NOT_DISCUSSED`), so people no longer delete those words first. On **Done**, as now, themes and rows
    with nothing in them go. A theme with a description but no name gets back the name it had.

### Formatting

12. **Bold, italic, bulleted and numbered lists,** and nothing else: no headings, links, colours, underline or tables. A heading the model wrote
    is kept, shown and can be edited.
13. **The buttons** are in the pinned row after **Done**, where **Find and replace…** is when reading: Bold, Italic, Bulleted list,
    Numbered list, Undo, Redo. Icons with tips, as the others. They show what the caret is in, and the formatting ones are disabled in
    one-line fields. Wrapping to a second line is fine at 375px.
14. **Keys:** Ctrl+B, Ctrl+I, Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z, and Tiptap's own for lists. `- ` or `1. ` at the start of a line starts a list.
15. **Undo covers everything in the document,** including added and removed themes, rows and quotes. It starts with **Edit**, and
    ends with **Done** and **Reload**.

### What is saved

16. **The file keeps its shape** (no D18 migration). The four texts stay strings in D75's Markdown subset. Blank lines,
    lists, `**bold**` and `*italic*` are already read. Two additions to `richText.ts`:
    - **A line break is two spaces and a newline,** as in Markdown. Older versions show a space there. A single newline still means a space.
    - **`***bold italic***`.** Older versions show it as bold with a stray asterisk.
    The chat's answers use the same parser, so they gain both.
17. **A text that wasn't changed is saved exactly as it was.** Compare each field's node with the one it was loaded as, and keep the original
    string if they are equal, also after an undo. **Edit** then **Done** writes nothing.
18. **Empty paragraphs aren't saved.** They stay while editing. Paragraphs already have a gap between them.
19. **Text that looks like a list or formatting becomes it.** A typed "We need: - Cost - Time" is read as a list afterwards, as
    it is today. No escape characters: older versions would show them.
20. **Our own serialiser, not `@tiptap/markdown`:** that one is in beta, adds 62 KB, and reads a different Markdown from `richText.ts`.

### Pasting, quotes and accessibility

21. **Paste keeps bold, italic, lists, paragraphs and line breaks,** and drops the rest: a link keeps its words, a heading becomes a
    paragraph. Plain text goes through `parseText`, so a model's list arrives as a list. A one-line field takes it all as one line.
    - Word marks its lists in its own way. If the HTML has `mso-list`, use the plain text, which keeps the list and loses bold.
    - Text copied from the summary itself arrives as text: a quote or a theme is never pasted as one, so a quote can't end up looking
      verified in the wrong place.
    - Dropped text follows the same rules.
22. **Quotes** work as in D60: the words can't be edited, **Remove quote** removes one, and **Add quote** opens a line for the
    words and is hidden at 3. When the caret leaves that line, `findQuoteTurn` looks for the words, and the quote takes its place in one undo step.
23. **Screen readers:** the document is one text box named "Summary", with real headings and lists in it. The separate names the blocks had
    ("Finding: How do people…") go, so a visually hidden `aria-live` says the field's name when the caret enters another one. The buttons
    are a `role="toolbar"` with arrow keys between them and `aria-pressed`.
24. **The tint stays** on the field with the caret, and on the one pointed at. No boxes (D60).

## Where things live

- `src/domain/richText.ts`: the line break, bold italic, a heading's level, and `formatText`, the opposite of `parseText`. Pure, as now.
- `src/domain/summaryEdit.ts`: keeps what find and replace and **Done** use (`setBlockText`, `overviewParagraphs`, `tidySummary` and their
  helpers). Delete what only the old editor used, with its specs.
- `src/ui/editor/` (new), **the only code that imports `@tiptap/*`**. ESLint enforces it, as it does for Tauri:

| File | What |
|---|---|
| `summarySchema.ts` | The nodes and marks of decision 3 |
| `summaryDoc.ts` | `summaryToDoc`, `docToSummary` |
| `acrossFields.ts` | The guard (5) |
| `summaryKeys.ts` | Return, Backspace, Tab, Escape (6–10) |
| `summaryHints.ts` | The hints in empty fields (11) |
| `summaryCommands.ts` | **Add theme**, **Remove theme**, **Remove quote** |
| `summaryView.ts` | The editor's extensions, drawn with the reading view's elements and classes |
| `summaryPaste.ts` | Paste and drop (21) |
| `useSummaryEditor.ts` | The Tiptap editor: created from the draft, sends changes to the store, made anew when `generation` moves |
| `SummaryEditor.vue`, `EditorToolbar.vue`, `QuoteNode.vue`, `ThemeNode.vue` | The document, the buttons, `QuoteCard` as a node, a theme with **Remove theme** |
| `testing.ts` | What specs outside `src/ui/editor/` do to an editor |

- `stores/summaryEdit.ts` **doesn't change its contract:** the editor calls `change(next)` as the blocks did.
- `quoteCards` moves from `SessionSummary.vue` to a composable, so the reading view and `QuoteNode.vue` share it.

```ts
// src/domain/richText.ts
export type Inline = { kind: 'text' | 'bold' | 'italic' | 'boldItalic'; text: string }; // a line break is '\n' in the text
/** The blocks as text. parseText(formatText(b)) gives b back, except for text that looks like markup (decision 19). */
export function formatText(blocks: readonly TextBlock[]): string;

// src/ui/editor/summaryDoc.ts
export function summaryToDoc(summary: SessionSummary): JSONContent;
/** Same object when nothing changed. The title comes from `current`. Text that equals `loaded` keeps its string (17). */
export function docToSummary(
  doc: ProseMirrorNode, loaded: ProseMirrorNode, current: SessionSummary, isKnownTheme: IsKnownTheme,
): SessionSummary;

// src/ui/editor/acrossFields.ts
/** Clears a selection that covers more than one field. False, with nothing done, for any other selection.
 *  `keepStart` when text will take its place: the entry it starts in then stays, emptied. */
export function clearAcrossFields(tr: Transaction, keepStart?: boolean): boolean;
```

## Tasks

Do 1 to 3 first, tests first. They hold the risk, and none of them needs UI. If the guard can't be made safe, stop and say so.

1. **The text format** (16, 18, 19): `richText.ts` and `RichTextBlock.vue` (`white-space: pre-line`). `tidyLines` keeps the line break, and
   doing it twice still changes nothing.
2. **The document:** add the dependencies, the ESLint rule and the notices; then the schema and the conversion both ways (3, 4, 17).
3. **The guard** (5). From the spike:
   - every attribute needs a default, or ProseMirror refuses the schema (`question+` with a required attribute did);
   - don't use `deleteRange`: it widens to the parent node. Use `delete` between the first and last text positions in the field;
   - Ctrl+A is an `AllSelection`, whose ends are in no field, so test for it by type;
   - make each field `isolating`, so Backspace at its start can't join it to another;
   - an input method changes the page before ProseMirror sees it, so clear the selection when composition starts.
4. **The editor:** `useSummaryEditor`, `SummaryEditor.vue`, keys and hints (1, 2, 6–11), in place of the blocks in `SessionSummary.vue`. Use
   `injectCSS: false`, with ProseMirror's few rules in our own CSS.
5. **The buttons** and undo (12–15), with icons in the style of `IconEdit.vue` (`IconUndo.vue` exists).
6. **Quotes** (22), then **paste and drop** (21).
7. **Accessibility** (23, 24).
8. **Remove** `useSummaryEditing.ts`, `useBlockNavigation.ts`, `vBlockText`, the `[data-block]` CSS and the unused domain functions. Keep the
   title's small part.
9. **Docs:** D76 (below), with a pointer in D60 and D75; AGENTS.md (allowed runtime dependencies, and rule 4's line on `src/ui/editor/`);
   PROJECTS.md §5.6; USER_GUIDE's *Correct a summary*; TESTING.md; CHANGELOG under *Changed*; `future.md` F6 (undo is done); the ROADMAP table.

**Dependencies:** `@tiptap/core`, `@tiptap/pm`, `@tiptap/vue-3`, `@tiptap/extensions`, and `@tiptap/extension-` `paragraph`, `text`, `bold`,
`italic`, `hard-break`, `heading`, `list`, all on one version. Not `starter-kit`: it brings extensions we don't want. Nothing from Tiptap's paid
or cloud packages. Run `npm run notices` after.

```md
### D76 — Summaries are edited as one document, with Tiptap (Phase 46)
- **Decision** (maintainer): **Edit** opens the summary as one document in a Tiptap editor, in place of a `contenteditable` for each
  piece of text (D60). Return starts a paragraph and Shift+Return a line break. Bold, italic and lists are shown as they are read.
  Selection and undo cover the whole document, except the title.
- **Why:** people edit summaries for long periods. D60's blocks were made for small corrections: no selection or undo across them, and
  Return moved on.
- **Consequences:**
  - New runtime dependencies: `@tiptap/*` (MIT), over ProseMirror. About 350 KB more in both builds. Only `src/ui/editor/` imports them.
  - The research questions and the respondents can't be deleted. A guard clears a selection across sections field by field.
  - The file's shape doesn't change. The texts stay in D75's Markdown subset, which gains line breaks (two spaces and a newline) and
    bold italic. Older versions show a space, and a stray asterisk.
  - A text that isn't changed is saved as it was.
  - Quotes are still the transcript's words (T13), and pasted text never becomes a quote by itself.
```

## Acceptance criteria

- [ ] Return makes a paragraph and Shift+Return a line break in the synopsis, overview, findings and theme descriptions. Both are there
      after **Done** and after a reload.
- [ ] A selection from any section into any other can be deleted, cut and typed over, with mouse or keyboard. No research question or
      respondent is ever lost, and one Ctrl+Z brings everything back.
- [ ] Ctrl+A then Delete empties the texts and keeps the questions and respondents.
- [ ] Bold, italic and lists work from the buttons and the keyboard, and look the same while editing and reading.
- [ ] Undo brings back a removed theme with its quotes and turn ids, a removed quote and a removed row.
- [ ] **Edit** then **Done** with no change writes nothing. Changing one finding changes only that finding in the file, and unknown fields stay.
- [ ] Formatted text pastes with its bold, italic and lists and nothing else. Pasted HTML never runs.
- [ ] Adding, removing and checking quotes works as before, and so do autosave, **Reload**, **Keep mine** and Find and replace.
- [ ] Nothing moves when **Edit** is pressed, at 375px and full width.
- [ ] Everything works by keyboard, Escape goes to **Done**, and axe passes while editing.
- [ ] No CSP error in either build. `describe.html` grows by less than 450 KB; record the size in the Handoff.
- [ ] The Definition of Done in AGENTS.md.

## Required tests

| Where | What |
|---|---|
| `richText.spec.ts` | Line breaks and bold italic, in paragraphs and items. `formatText` then `parseText` on a few hundred generated texts (seeded, no new dependency). Spaces at the edge of bold. `tidyLines` twice |
| `summaryDoc.spec.ts` | There and back for every fixture: the same object. One changed field leaves the rest identical. Unknown fields. `NOT_DISCUSSED`. `isNew` after a rename and after renaming back |
| `acrossFields.spec.ts` | **Every pair of fields** as the two ends of a selection: the questions and respondents stay, and the result is a valid document. Whole and partial themes, rows and quotes. `AllSelection`. The last check refuses a removed question |
| `summaryPaste.spec.ts` | Word's lists, a web page, plain text with a list, a one-line field, a quote copied from the summary, HTML with a script and an `onerror` |
| `SummaryEditor.spec.ts`, `EditorToolbar.spec.ts` | Keys in each kind of field; hints; buttons' state; a new `generation` replaces the document and its undo; the field's name is announced |
| `SessionSummary.spec.ts` | The *Edit (Phase 39)* block, rewritten. The reading tests must pass unedited |
| `summary-edit.e2e.ts` | Rewritten for the document: selecting across sections with the mouse, and cut, type over and undo; line breaks in the file and after a reload; the buttons; a quote added by pasting; **Keep mine**. The Find and replace and pinned-row tests stay |
| `a11y.e2e.ts` | A summary while editing |

**By hand** (new rows in TESTING.md): Edge and the desktop app; a paste from Word with a list and bold; NVDA or Narrator through a
summary; an input method, such as the Windows emoji panel and a Japanese IME, over a selection across two sections; 30 minutes of real editing by a researcher.

## Not in this phase

- Headings, links, tables, comments, colours or a floating toolbar.
- Moving or reordering themes by dragging; adding or removing respondents.
- Find and replace while editing (D74).
- The same editor for transcripts (**Edit text**) or the brief.
- AI editing, edit history, and several people typing at once (future.md F6).

## Handoff

### Task 1, the text format (2026-12-17)

`richText.ts` reads line breaks and bold italic, a heading has its `level`, and `formatText` writes blocks back. `RichTextBlock.vue`
shows both. The chat's answers gained them too. Nothing uses `formatText` yet: `docToSummary` (Task 2) will.

What `formatText` does that this file didn't say, and Task 2 needs to know:
- **Two line breaks in a row** start a new paragraph. In an item they are one break, and in a heading any break is a space.
- **A list in an item with no text of its own takes that item's place.** "1." alone on a line is read as the end of a sentence, so it
  couldn't be saved as an empty item.
- **Two lists of a kind in a row become one,** because a list goes on after a blank line.
- **Spaces at the edges of bold and italic** go outside the markers, so a document's marks can come back a space shorter.
- A list follows its paragraph or heading on the next line, as `overviewParagraphs` expects. Other blocks have a blank line between them.

In an item, a line break's next line has to be indented: unindented, it is a new paragraph, as before. Beyond the text in decision 19, a
line that starts with `# ` or a list's marker after a line break is read as a heading or an item.

`prng` in `src/testing/corpus.ts` is exported, for the generated texts. `summary-edit.e2e.ts` has one test more, for a break and bold
italic in the old editor; Task 4 rewrites it with the rest.

### Task 2, the document (2026-12-17)

Tiptap 3.35.2 is installed, every package pinned to that version. `summarySchema.ts` has the nodes and marks (`summaryNodes`;
`getSchema(summaryNodes)` in a spec), and `summaryDoc.ts` the conversion both ways. The app doesn't use either yet, so the builds and the
notices are the same size as before: run `npm run notices` once Task 4 imports the editor.

What differs from the plan, or that it didn't say:
- **`doc` has an `entry` too,** the summary it was loaded from. `docToSummary` needs the synopsis and the overview as they were.
- **A text keeps its string when it would be saved the same,** not only when its node is equal. So an added empty paragraph changes nothing.
- **A theme with a description and no name** is saved with the name it was loaded with at once, not only on **Done**. The document still
  shows the name empty.
- **An entry the user adds** (a theme, a detail row) has `entry: null`, and `docToSummary` fills in the rest. A question or respondent
  without one is left out: the guard never lets one in.
- **One-line texts are trimmed as they are saved,** so typing a space at the end changes nothing.
- A list item holds one paragraph, then lists (`paragraph list*`): the file has no place for a second paragraph in an item.

For the next tasks:
- **Task 3:** the fields, the groups and the quote are `isolating` already, and every attribute has a default.
- **Task 4:** our own nodes have no `renderHTML` yet, so an `Editor` can't show the document until they have that or a node view.
- **Task 9:** D76 is in DECISIONS.md already, because AGENTS.md wants an entry with the dependency, and so are AGENTS.md's two lines. Take
  "being built" out of D76's heading at the end.

### Task 3, the guard (2026-12-17)

`acrossFields.ts` has `clearAcrossFields`, `keepsEntries` (the last check) and `AcrossFields`, the Tiptap extension that runs them on
every path: keys, typing, paste, cut, an input method, `beforeinput` for the rest (the emoji panel, dictation), and `filterTransaction`.
Its priority puts it before Tiptap's own Backspace. The spec tries every pair of fields, at the start, middle and end of each, both
ways round, deleting and typing over. A throwaway page outside the repo, running the real extension in Chromium 156 and Edge 159,
had one undo for each path. It ran Backspace, Delete, Enter, cut, paste, typing, an input method (CDP `Input.imeSetComposition`),
`Input.insertText` and Ctrl+A. Without the guard, Tiptap loses the question there.

Decided while building it (the maintainer approved the plan):
- **Typing, pasting or an input method over a whole theme or detail row keeps the one the selection starts in,** emptied, for the
  new text. Otherwise the text would land in the next entry. Delete, Backspace, Enter and cut remove it with its quotes, as decision 5 says.
- **The caret stays where the selection started,** or goes to the end of the field above when that entry is gone.
- **Enter over such a selection only clears it.**
- **A text that is wholly selected becomes one empty paragraph,** not an empty heading or item.
- **In the field where the selection ends, the delete starts at the field's start,** not at its first text position: otherwise what
  is left of a paragraph or an item became the heading above it.
- **Dragging a selection across fields does nothing.** ProseMirror removed the text and didn't put it anywhere.

What else changed in `summarySchema.ts`:
- The fields are in a `field` group, which the guard asks for.
- Only quotes, and what is inside a text, can be selected whole. Ctrl+click still climbs to a node's parent without asking whether it can be
  selected, so the last check also refuses such a selection.
- Every node has a plain `renderHTML` (`<div data-node="…">`), so an `Editor` opens and copying works. There is no `parseHTML`, so pasted
  HTML never makes one.

For the next tasks:
- **Task 4:** add `AcrossFields` to the editor. The page's checks above should become e2e tests: Playwright can drive an input method
  through CDP. `keepStart` ends with an empty step at the caret, so undo groups what is typed next with the clear. Keep that if
  you change it.
- **Task 5:** try the list buttons on a selection across fields. The guard doesn't cover commands.
- **Task 6:** dragging across fields, which is turned off. Also, ProseMirror writes the attributes of the nodes around a copied selection into
  the HTML (`data-pm-slice`), our `entry` included, when the selection is inside one entry. Pasted back, ProseMirror can rebuild those nodes from
  it (`addContext`). The last check would refuse a rebuilt question or respondent, but not a theme with a copy of its entry. Not tried.
  Drop that context on paste.

### Task 4, the editor (2026-12-17; partly in 374edec, the rest uncommitted)

**Edit** now opens one Tiptap editor (`SummaryEditor.vue`, keyed by the store's `generation`) in place of everything from the synopsis to
the themes. The title is a `plaintext-only` field of its own (`useTitleField.ts`). `SessionSummary.vue` no longer uses `useSummaryEditing` or
`vBlockText`; they, `useBlockNavigation` and `RichTextBlock.vue` stay on disk for Task 8 to delete. `describe.html` grew by 374,683 bytes
(366 KB, limit 450 KB) to 2,121,950, with Tiptap's notices.

Decided in the plan (the maintainer approved it):
1. **Quotes show as their cards, with Remove quote.** **Add quote** is gone until Task 6 brings it back.
2. **Remove theme stays,** an icon beside the theme's name. It, Remove quote and **Add theme** are each one undo.
3. **Hints:** Synopsis; `NOT_DISCUSSED` for a finding; Name, Detail, Value; Theme, Description. None for the overview, whose heading says it.
   Shown only when the whole field is empty (D13).
4. **A heading the model wrote is an `h4`,** as when read. `# ` and Ctrl+Alt+1 don't make one (decision 12).
5. **Done doesn't take empty themes and rows out of the document,** only out of the draft (`tidySummary`). If the save fails and
   editing goes on, the next change puts them back in the draft, and the next Done takes them out again.

Decided while building it:
- **The hints are our own decorations** (`SummaryHints` in `summaryHints.ts`), not Tiptap's Placeholder: Placeholder reads the editor's
  state, which is the old one while decorations are made.
- **The quote cards are given by `useQuoteCards.ts`** (moved out of `SessionSummary.vue` unchanged), and reach `QuoteNode.vue` by
  `provide`. Vue node views are trees of their own: `findAllComponents` doesn't see them, so specs find them by their elements.
- **`src/ui/styles/summary.css`** has the layout rules `SessionSummary.vue` had, global under `.session-summary`, because the editor's
  elements are ProseMirror's. `SummaryEditor.vue` adds ProseMirror's own few rules (`injectCSS: false`) and the text's.
- **An editable `QuoteCard` keeps its caption as wide as the buttons it has when read** (`.actions.remove`), so a card is as tall in both.
  The e2e test *nothing moves when Edit is pressed* checks the headings, questions, names and cards at 375 and 1280 px.
- **A changed text is saved in the format's own way.** A list now follows its paragraph on the next line (`formatText`), where a
  model's text may have had a blank line. The Phase 46 e2e test expected the blank line to stay; it now expects the format's form.
  A text that wasn't changed keeps its string.
- **The caret is scrolled clear of the pinned actions** with `scrollMargin`/`scrollThreshold` of 80 px at the top, since ProseMirror
  ignores `scroll-padding-top`.
- The editor's specs are in `SessionSummary.spec.ts` (*Edit (Phase 46)*), which has the whole fixture, not in a `SummaryEditor.spec.ts`.
  Specs outside `src/ui/editor/` can't import Tiptap, so `testing.ts` places the caret and starts a new undo for them. happy-dom fires
  `selectionchange` while ProseMirror is still selecting a quote, which turns it back into a caret: selecting a quote is tested in
  `summaryKeys.spec.ts` and in Chromium.

Checked: `summary-edit.e2e.ts` is rewritten for the document. It covers typing saved and reloaded, Return and Shift+Return, the keys and
the title, a selection across sections cut and typed over with one undo, an input method through CDP, a quote selected with ↓ and
removed, Keep mine, nothing moving at 375 and 1280 px, lists, a line break, Find and replace, and the pinned actions. It passed 4
times in a row in Chromium, and once in Edge (`channel: 'msedge'`). `a11y.e2e.ts` checks the document while editing; its quote
draft comes back with Task 6.

For the next tasks:
- **Task 5:** the toolbar goes in `SummaryEditor.vue` above `EditorContent`; `useSummaryEditor` returns the editor for it. Undo is
  Tiptap's `UndoRedo`, already in `summaryView.ts`.
- **Task 6:** bring back **Add quote** (as a `quoteDraft` field, which the schema and guard already have) and its e2e test. Turn
  dragging back on, or decide it stays off.
- **Task 7:** the document is one `role="textbox"` named *Summary*. Fields aren't announced yet.
- **Task 8:** delete `useSummaryEditing.ts`, `useBlockNavigation.ts`, `RichTextBlock.vue` and what only they use in `summaryEdit.ts`.

### Task 5, the buttons and undo (2026-12-18)

`EditorToolbar.vue` is in the pinned row after **Done**: Bold, Italic, Bulleted list, Numbered list, then Undo and Redo apart.
`SessionSummary.vue` shows it while editing, keyed by `generation` as the editor is, and hands it the editor that `SummaryEditor`
exposes. The formatting is in `summaryFormat.ts`: `toggleFormat`, `canFormat`, `isFormatted`, and `SummaryFormat`, the keys. New
icons: `IconBold`, `IconItalic`, `IconBulletList`, `IconNumberedList`, `IconRedo`. `describe.html` is 2,127,540 bytes, 380,273
(371 KB) more than before Tiptap.

Decided while building it:
- **The toolbar is where decision 13 put it, not above `EditorContent`** as Task 4's Handoff said: there it wouldn't be in the
  pinned row.
- **A list can be made only inside one text.** Tiptap's list commands on a selection across fields would work on the fields
  themselves, so the buttons and Ctrl+Shift+7 and 8 are refused there (the guard covers typing, not commands). Bold and italic
  across fields are allowed: they only mark the text.
- **The keys are taken even where they do nothing** (Ctrl+B in a one-line field, Ctrl+U anywhere): Chromium would otherwise make its
  own bold or underline in the page. `- ` and `1. ` do nothing in a one-line field, because a list has no place there.
- **The formatting buttons are disabled until the caret has been in the document, and while it is in the title.** The toolbar
  watches where focus goes: a text (the document or the title) moves the caret, a button doesn't.
- **A button pressed with the mouse leaves focus in the document** (`mousedown` is prevented). A formatting button pressed from the
  keyboard puts the caret back in the document; Undo and Redo leave focus on themselves, so they can be pressed again.
- **Done** and **Reload** end the history as before (a new editor); Undo is disabled after **Edit**.
- **In a window up to 30rem wide the buttons are narrower** (`padding-inline: var(--space-1)`), so at 375 px the row stays one
  line and nothing moves when **Edit** is pressed. A narrower window still wraps it.
- No shortcut in the tips (D13); each button has `aria-keyshortcuts`.

Done ahead of Task 7: the bar is a `role="toolbar"` named *Formatting*, one tab stop with ←, →, Home and End between the
buttons, and `aria-pressed` on the formatting ones. A disabled button has `aria-disabled`, not `disabled`, so the arrow keys still
reach it.

Checked: `summaryFormat.spec.ts`, `EditorToolbar.spec.ts`, a toolbar test in `SessionSummary.spec.ts` (*Edit (Phase 46)*), and
an e2e test in `summary-edit.e2e.ts` (the buttons and keys, `1. `, a one-line field, a removed theme undone and redone with its
quotes and turn ids by the buttons, Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z, and a new history after **Done**). All 207 e2e tests pass, the
new one 4 times in a row in Chromium. Not tried in Edge or the desktop app.

For the next tasks:
- **Task 6:** `OrderedList` has a `handlePaste` plugin of its own (`@tiptap/extension-list`), which `summaryPaste.ts` should take
  into account.
- **Task 7:** the toolbar's part of decision 23 is done; fields aren't announced yet.

### Task 6, quotes, and paste and drop (2026-12-18)

**Add quote** is back, and paste and drop follow decision 21. `quoteDrafts.ts` holds `QuoteDrafts`, `canAddQuote`, `addQuoteDraft`
and `commitDraft`. `summaryPaste.ts` holds `SummaryPaste`, which runs before the guard. `SessionSummary.vue` hands the editor
`findQuote` (`findQuoteTurn` on the session's text). The new icon is `IconAddQuote.vue`. `describe.html` is 2,133,544 bytes, 386,277
(377 KB) more than before Tiptap.

Decided with the maintainer:
- **Add quote is a button in the toolbar**, after Undo and Redo, not a link under each entry, which would move the summary
  when **Edit** is pressed (decision 1). It adds the line under the question or theme the caret is in. It is disabled
  elsewhere, at 3 quotes and while that entry's line is open, where decision 22 said "hidden". Pressing it puts the
  caret in the line. It has no key.

Decided while building it (the maintainer approved the plan):
- **The line becomes its quote when the selection has left it** (Return, the arrows, a click), or when the document
  loses focus to another part of the page (**Done**, Escape, Tab). When the window loses focus, the line stays, because
  the words may be being copied from somewhere else. A selection that still covers part of the line hasn't left it.
- **Undo:** opening the line is not a step, and neither is removing an empty one. Typing in the line is a step. The quote
  taking the line's place is one step of its own, so one Ctrl+Z gives the line back with its words. After an undo or a
  redo the line isn't made a quote at once, which would undo the undo. It waits for the caret to leave it, or the focus.
- The line's hint is "Quote", and it looks like the card it becomes. Its CSS moved from `SessionSummary.vue` to `SummaryEditor.vue`.
- At 375 px the toolbar's buttons are 2 px apart, with 4 px before each group, so the row with Add quote stays one line.
  Without that, it wrapped: the row has 328 px and needed 334.
- **Our `handlePaste` does ProseMirror's paste itself** when the guard isn't needed. Otherwise `OrderedList`'s own
  `handlePaste` took plain-text numbered lists, skipping `parseText` and the one-line rule.
- **Copying out:** a quote's HTML is now a `<blockquote>` of its words, and its plain text is its words, so they can be
  copied. Pasted back in, they are a paragraph.
- **Text copied from the summary** loses `data-pm-slice` and the elements that are drawn but aren't text: section headings
  and a question's wording. Any of our nodes still in a slice are made into their text (`normaliseSlice`). So no theme,
  question, quote or `entry` is made by a paste or a drop, from a copy or an internal drag.
- **Word:** HTML with `mso-list` is pasted as its plain text (`view.pasteText`), with `·`, `o`, `§`, `▪` and Symbol's
  bullets before a tab made `- `. Not tried with a real copy from Word (by hand, TESTING.md).
- **Pasting over a selected quote does nothing.**
- **Drop:**
  - a dragged quote, a drop outside any field, and a selection across fields dragged are refused;
  - in a one-line field, the text goes in as one line where it lands;
  - elsewhere, ProseMirror's own drop, with the cleaned slice.
  - `transformPasted` can't tell a drop from a paste, so a flag set by the DOM's `drop` and `paste` events says which.
- **Dragging a selection across fields stays off.** Cut and paste moves it.

Checked:
- `quoteDrafts.spec.ts` and `summaryPaste.spec.ts` (a web page, plain text with a list, a numbered list pasted once, Word, one-line
  fields, copies from the summary, a quote copied, `<script>`, `onerror` and `onclick`, a selected quote, the guard);
- Add quote in `EditorToolbar.spec.ts` and `SessionSummary.spec.ts`;
- in `summary-edit.e2e.ts`, *a quote is added from the toolbar by pasting its words* (found as `t2`, undone, **Done**, an
  empty line) and *pasted text keeps its bold and lists* (HTML with a heading, a link, a script and `onerror`, and a drop on
  a new theme's name).
- `a11y.e2e.ts` checks the summary with the line open.
- The new e2e tests passed 4 times in a row in Chromium. Not tried in Edge or the desktop app.

For the next tasks:
- **Task 7:** nothing announces that the line for a quote is open, or that it became a quote. The field announcement can
  name it ("Quote"). **Add quote** is in the toolbar named *Formatting*: rename it if that reads wrong.
- **Task 8:** `domain/summaryEdit.ts`'s `addQuote`, `removeQuote`, `quotesAt` and `QuotePlace` are now used only by
  `useSummaryEditing.ts`.
- **Task 9:** the user guide's *Correct a summary* should say where **Add quote** is.

### Task 7, accessibility (2026-12-18)

`summaryCaret.ts` holds `SummaryCaret`: the field the caret is in is tinted, and its name is said when the caret enters
another, through a visually hidden `aria-live` in `SummaryEditor.vue`. `caretPlace` works out the field and its name.
The toolbar's part of decision 23 was done in Task 5. `describe.html` is 2,137,390 bytes, 390,123 (381 KB) more than
before Tiptap.

The names are the ones the blocks had before this editor: *Synopsis*, *Overview*, *Respondent*, *Detail of Anna*, *Age of
Anna*, *Finding: How do people charge their hearing…* (six words), *Name of theme 2*, *Description of Charging*, *New quote*.
An emptied respondent's or theme's name gives its place in the list (*respondent 2*, *theme 2*).

Decided while building it:
- **A quote the arrow keys stop on is named too:** *Quote:* and its first six words. Nothing else says that Backspace
  now removes it.
- **A quote taking its line's place is said:** *Quote added*, or *Quote added. Not found in the transcript*, which is what
  its card shows. It comes before the name of the field the caret went to, in one message.
- **A field is named only while the document has focus,** and only when it isn't the last one named. Going to the
  toolbar and back, or to another window, doesn't name it again. Focus coming in from the title names the field it lands in.
- **Where a quote taking its line's place puts the caret isn't named.** When the document loses focus with the line open
  (Escape, **Done**), ProseMirror moves the caret on to the next field, which the user didn't choose.
- **A selection across fields is named by its head,** where the caret is. Ctrl+A names nothing.
- **The tint** is the one D60's blocks had: `--color-button-hover` with the caret, `--color-surface` pointed at (only where
  the pointer can hover). Each field's text has the class `field` (`summaryView.ts`), and the field with the caret gets
  `has-caret` from a decoration. The overview's is on its section, whose text is the field. It shows only while the
  document has focus, since ProseMirror keeps a caret in it when focus goes. A selected quote keeps its outline.
- **The title is tinted the same way** (`SessionSummary.vue`). It had lost its tint in Task 4 and showed the page's
  focus ring.
- **The toolbar is named *Editing*,** not *Formatting*: it also has Undo, Redo and **Add quote**.

Checked: `summaryCaret.spec.ts` (each field's name, a selected quote, a selection across fields, Ctrl+A, a field named once
and while focused, text added above, *Quote added* with and without the transcript's words, the tint), a test in
`SessionSummary.spec.ts`, and *the field the caret enters is named and tinted* in `summary-edit.e2e.ts` (the
name from the title and with ↓, both tints by their colours, none after Escape, a quote stopped on, a line for one, and
*Quote added* both ways). Not tried with NVDA or Narrator: TESTING.md's row by hand stays.

Also: `npm install` was needed, as `node_modules` didn't have Tiptap, and Playwright's Chromium was installed again
for the Playwright that came with it. `package.json`'s version was 2.5.0 in the working tree before, and the
lockfile's now matches it.

For the next tasks:
- **Task 8:** the `[data-block]` CSS in `SessionSummary.vue` is unused now; the title's tint has its own rules.
- **Task 9:** the user guide can say that a screen reader names each part of the summary as the caret enters it.

### Task 8, the old editor removed (2026-12-18)

Deleted: `useSummaryEditing.ts` (with `vBlockText`) and `useBlockNavigation.ts`, the `[data-block]`, `.entry-action` and
`.add-theme` CSS in `SessionSummary.vue`, and what only they used:
- in `domain/summaryEdit.ts`, `QuotePlace`, `quotesAt`, `addQuote`, `removeQuote`, `addTheme`, `removeTheme`,
  `addAttribute`, `removeAttribute`, `splitParagraph`, `joinParagraphs` and `splitPastedParagraphs`, with their specs.
  `isEmptyTheme` and `isEmptyAttribute` stay, unexported, for `tidySummary`;
- in `domain/richText.ts`, `continueList` and its spec. `startsWithItem` is no longer exported.

Kept: `setBlockText`, `blockText`, `leaveBlock`, `keepsLines`, `cleanBlockText`, `overviewParagraphs`,
`setOverviewParagraphs` and `tidySummary`, which find and replace, the title (`useTitleField.ts`), the editor and **Done**
use. **`RichTextBlock.vue` stays,** although Task 4's Handoff listed it: the reading view (`FormattedText.vue`) and the
chat's answers (`AnswerBlocks.vue`) draw text with it.

`stores/summaryEdit.spec.ts` made its empty theme with the domain's `addTheme`; it now writes it out. `describe.html` is
2,136,456 bytes, 934 smaller.

Checked: typecheck, lint, all 3,571 unit tests, the build and `verify:single-file`. In the full e2e run (Chromium),
206 of 210 passed. The 4 that didn't have nothing to do with these tasks, and pass or fail by timing on this machine:
- two `a11y.e2e.ts` tests (Output at `:142`, and Add to project with a summary at `:378`) ran past the 30 s limit. Alone,
  with more time, they pass in 59 s and 47 s. `:142` never opens a summary;
- `playback.e2e.ts`'s two tests that wait for the audio to reach the next turn. They passed alone once and failed once.
These came after `npm install` brought the lockfile's Playwright 1.64.1 and its Chromium, where the runs before had an
older one. Worth a look on the maintainer's machine. `npm run desktop:test` couldn't link here (`dbghelp.lib`, from the
Windows SDK, not found); nothing in `src-tauri/` changed.

For the next task:
- **Task 9:** D60's text still describes the blocks; its pointer to D76 should say they are gone.

### Task 9, the docs (2026-12-18)

- **DECISIONS.md:** D76 is no longer "being built", and its size is the measured one (about 380 KB). Two consequences
  added from the building: **Add quote** is in the toolbar, and dragging across fields is off. D60 and D75 each end with
  a *Changed by D76* line, in the file's own way of pointing on.
- **AGENTS.md** already had both lines (Task 2).
- **PROJECTS.md §5.6:** **Edit** names the editor and its toolbar.
- **USER_GUIDE, *Correct a summary*,** rewritten for the document: Enter and Shift+Enter, the buttons and their keys, lists,
  undo, the questions and respondents that stay, **Add quote** in the toolbar, paste, and the screen reader's names.
- **TESTING.md:** *Editing a summary* has rows for `richText` and the editor's specs, and its component and e2e rows
  describe the new tests; the `summary-edit` and `a11y` rows mention Phase 46. Manual rows 25 to 29 are the checks by
  hand: Edge and the desktop app (25), Word (26), NVDA or Narrator (27), the emoji panel and a Japanese IME (28), and 30
  minutes of real editing (29).
- **CHANGELOG:** one entry under *Changed*, saying what older versions show.
- **future.md F6:** undo struck through as done, and its hooks point to `src/ui/editor/`.
- **ROADMAP:** the v1 scope line and the status row.

`describe.html` is 2,136,456 bytes, 389,189 (380 KB) more than before Tiptap: the docs change nothing in it.

Checked: typecheck, lint, 3,571 unit tests, the build, `verify:single-file` and `notices -- --check` pass. In the full e2e
run, 205 passed and 5 failed, none in `summary-edit`: three long `a11y` tests went over Playwright's 30 s, and two
`playback` tests failed, while `cargo test` was compiling beside them. Run again on their own with `--timeout=120000`, all
ten tests in `playback` and the three `a11y` passed, the `a11y` ones in 34 to 51 s. So they are slow on this machine, not
broken; raise their time limit (`test.slow()`) if it goes on. `cargo test` passes (281 and 9 more), but only with
`CARGO_TARGET_DIR` outside the project: in OneDrive, `src-tauri\target`'s files are OneDrive's own placeholders, and
`autocfg` found its build folder not writable.

Still open: manual rows 25 to 29, which need a person (the e2e tests ran once in Edge in Task 4, never in the
desktop app), and the commit, which is the maintainer's.

### After the audit: a selected quote (2026-12-18)

The arrow keys stop on quotes, but typing and Return on a selected quote were left to Tiptap and ProseMirror. The schema
allows a line for a quote after any quote, so they opened one by themselves:
- **Typing** on a theme's or question's last quote removed it, and the letter started a line, which became a quote
  "Not found in the transcript" when the caret left.
- **Return** on the last quote opened an empty line even at 3 quotes, where **Add quote** is disabled.

Fixed:
- `summaryKeys.ts`: `enterOnQuote` moves Return, Shift+Return and Ctrl+Return from a selected quote to the start of the
  next text, as in a one-line field (decision 7). Typing on a selected quote does nothing, as pasting already didn't.
- `quoteDrafts.ts`: a last check, `opensNoLine` (`filterTransaction`), refuses any change that opens a line for a quote,
  unless it comes from **Add quote** (`addQuoteDraft` marks it) or is an undo or a redo. It catches what the keys don't, such
  as an input method. ProseMirror draws the page again when it refuses a change the browser had already made.

Checked: new specs in `summaryKeys.spec.ts` and `quoteDrafts.spec.ts`, which fail without the fix. Typecheck, lint and all
3,574 unit tests pass. `main.spec.ts`'s desktop tests timed out once in the full run and passed alone. The 16
`summary-edit` e2e tests pass. An input method over a selected quote wasn't tried by hand (TESTING.md's row 28).

### After the audit: the fields said once (2026-12-18)

The guard (`acrossFields.ts`) and the keys (`summaryKeys.ts`) each had their own `fieldAt` and `textRange`, and paste, the
caret and the formatting took the keys' one. They are now in `src/ui/editor/fields.ts`, with `isField` and `FIELD_GROUP`,
which the schema's two kinds of field and the hints use too. Nothing else changed.

Checked: typecheck, lint, the editor's and `SessionSummary`'s 299 specs, and the 16 `summary-edit` e2e tests. In the full unit
run only `main.spec.ts`'s two desktop tests failed, by timing out as before. Four long `a11y` tests went over Playwright's
30 s, as in Task 9, and all 13 pass with `--timeout=120000`.

### After the audit: what each node is for, in the schema (2026-12-18)

Which nodes the guard keeps or removes whole, which hold quotes, and which are the summary's own rather than text were
lists of node names in five places: `REMOVABLE` and `keepsEntries` in `acrossFields.ts`, `emptyEntry` in `summaryKeys.ts`,
`ENTRIES` in `quoteDrafts.ts` and `TEXT_NODES` in `summaryPaste.ts`. They are now schema groups, said once in
`src/ui/editor/nodeKinds.ts` (`GROUP`, with `isField`, `isOwn`, `isFixed`, `isRemovable` and `holdsQuotes`) and given to
each node in `summarySchema.ts`. A new node is put in its groups there, and the code asks the node.
- `field` moved here from `fields.ts`, which keeps `fieldAt` and `textRange`.
- `keepsEntries` now compares the `fixed` entries (the respondents, then the questions) in the document's order.
- Paste now treats as text any node that isn't in `summaryNode`. Before, it treated as the summary's own any node that
  wasn't in its list of text nodes. The two are the same for every node the schema has.
- The hints, the elements each node is drawn with (`summaryView.ts`) and the names said for each field (`summaryCaret.ts`)
  stay tables by node name: they are what each node looks and sounds like, not what it is for.

Checked: `nodeKinds.spec.ts` (each group's nodes, and that no group has a node's name but `field`), typecheck, lint, the build,
`verify:single-file`, and the 29 `summary-edit` and `a11y` e2e tests (`a11y` with `--timeout=120000`). Of the 3,577 unit tests,
only `main.spec.ts`'s two desktop tests failed, by timing out under load as before.
