# Phase 49 — Name a session with `@` in the chat

**Goal:** in the project chat, typing `@` offers the project's sessions. Choosing one puts its title in the question, and the
agent is told exactly which session is meant. Both builds get it, with every project model.

**Status of the plan:** planned on 2026-12-29 from the maintainer's question and their answers (below). Built the same day;
DECISIONS.md **D94**. Where D94 differs from this file, D94 counts. The maintainer's checks are open (see the Handoff).

**Depends on:** Phases 17, 21, 22 and 29. Branch `phase-49` from `main`.

**Size:** medium. Most of it is the list over the question box. The agent's tools and fixed instructions don't change.

**Read first:**
- DECISIONS.md D13, **D29**, D33, **D38**, **D47**, D81; AGENTS.md rules 4, 5 and 9;
- [AGENTIC_SEARCH.md](../AGENTIC_SEARCH.md), *What the model sees* and *Session keys and turn refs*;
- `src/domain/chat.ts`, `src/domain/corpus/normalize.ts`, `src/domain/corpus/sessionKeys.ts`;
- `src/stores/chat.ts`, `src/stores/chat/messages.ts`, `src/stores/chat/snapshot.ts`, `src/storage/chatFiles.ts`;
- `src/features/agent/ask.ts`, `compact.ts`, `context.ts`;
- `ChatInput.vue`, `ChatPane.vue`, `ChatMessage.vue`, `SessionSummary.vue` (`focusHeading`), `ProjectView.vue`;
- the `claude-api` skill, before Task 3: the note it adds is part of the agent's prompt.

## Why

- **A file name often means nothing to the agent.** Its card for a session has the summary's title, and the recording's file
  name only while there is no summary (`createCorpusReader`). Someone who types `P01 interview.m4a` leaves it to guess.
- **Titles are long and alike,** such as "P01 – kitchen interview, Leeds". Choosing from a list is quicker and leaves no doubt.
- **The tools already take session keys.** A search that names 1 to 12 sessions shares 60 hits among them, where an open one
  shows 5 per session (D81). The only thing missing is a sure way from the researcher's words to the key.

The gain is smaller than in a coding agent: a project has fewer sessions than a codebase has files, and the agent already has
a card for each. So the phase stays small.

## Decided in this file (the maintainer can change them)

### What a mention is

1. **Only sessions.** Not themes, people, chats or single turns.
2. **It shows the title,** as the Summaries list does. The list also finds a session by its recording's file name and its
   respondents' names, which come from its summary. A session made from several recordings has the name typed on Setup in place of
   a file name (D92), and isn't found by the names of its files: `SessionText` doesn't have them.
3. **It points; it doesn't restrict.** The agent starts with the sessions named, and may still look at others. A strict limit
   would hide evidence that contradicts the answer.
4. **It adds no transcript or summary to the question.** The agent reads what it needs with its tools and budgets, as now. An
   hour of transcript per mention would be costly, and too much for Gemma.
5. **The question stays plain text:** `What did @P01 – kitchen interview, Leeds say about charging?` The box stays a
   `<textarea>`, with no editor and no chips in it. The draft that is kept while Settings is open needs no change.
6. **Mentions are found in the text when it is sent:** each `@` followed by a session's label. So a label that was pasted or
   typed in full works too, and one that was half deleted is ordinary text.
   - The longest label wins, so `@P10` is never read as `@P1`, and a letter or digit can't follow the label.
   - Case is ignored. The `@` must be at the start, or after whitespace (a new line too) or an opening bracket or quotation
     mark, so an email address never matches.
7. **Labels are unique, ignoring case,** since decision 6 does. A label is the title on one line. Sessions that share a title
   get the file name after it, `P01 (kitchen.m4a)`; if that is shared too, or is the title itself (a session without a summary),
   the recording's date; and last a number.

### What the agent gets

8. **A note after the question,** in the same user message:

   ```text
   What did @P01 – kitchen interview, Leeds say about charging?

   Sessions named with @ in this question:
   - s1: P01 – kitchen interview, Leeds
   Start with these. Look at other sessions too if the question needs it.
   ```

   The wording is a draft, to be tried in SM1 to SM3. A question without a mention is sent exactly as today.
9. **The tools, `AGENT_INSTRUCTIONS` and the context stay byte for byte the same,** so the cached prefix holds and the pinned
   hash in `ask.spec.ts` doesn't change.
10. **Follow-ups get the note again.** They start from the earlier questions as text (D47), so `pastExchanges` adds it to each
    earlier question that had mentions. A live chat and a reopened one must send the same text.
11. **`/compact` gets no note of its own.** The questions it summarises have theirs, and its prompt already asks for session
    titles with their keys. In `/compact keep what @P01 … said`, the title goes as text.

### Saving

12. **A question's message gets an optional `mentions`,** a list of `{ key, label }`, left out when there are none. The key is
    enough: the chat's `sessionKeys` says which session it is, and a key never changes its meaning (D29). The label is the title
    at the time.
13. **`schemaVersion` stays 1.** Versions from 1.2.0 on keep the field (D38). 1.0.0 can't open chats, and 1.1.0 drops the field
    when it saves the chat. That is acceptable: the question then has the title without the key, as if it had been typed. The
    agent of any older version sees it that way too.
14. **Try again sends the same mentions,** also if a title changed meanwhile: they come from the message, not from the text again.

### The list

15. **It offers the sessions the agent can read.** Before the first question, that is every session in the project. In a chat that
    has started, it is those in its snapshot that are still in the project. A session added since isn't offered, and the notice
    with **New chat** already says that sessions were added. Opening a saved chat takes a new snapshot, so it is offered then.
    The titles are the current ones. The agent's card keeps the title from the snapshot, but the key is the same.
16. **It opens above the box** as soon as `@` is typed where decision 6 allows one, and narrows as the typing goes on. Each
    word typed must start a word of the title, the file name or a respondent's name, ignoring case, accents and
    punctuation (`matchString`). Title matches come first, then the Summaries list's order.
17. **It closes by itself** when nothing matches, when a space follows the `@`, when a row is chosen, or when a whole label has
    been typed and no longer one starts with it. After a choice it stays closed until another `@` is typed, also if a longer label
    starts with the chosen one: otherwise the next Enter would choose again and not send. There is no "No matches" line.
18. **Keys:** Up and Down move and wrap round. **Enter and Tab choose, and Enter then doesn't send.** Escape closes the list
    until another `@` is typed. Everything else types as usual, and nothing is taken over while an input method is composing.
    With the list closed, Enter and Tab do what they do today.
19. **Choosing replaces the `@` and what was typed with `@label` and a space.** Ctrl+Z takes it back, so it is inserted as
    `TurnItem.vue` does (`execCommand`, else `setRangeText`).
20. **A row is the title,** with the file name under it only when that is what matched, and the respondent likewise (D13). About
    8 rows show, and the rest scroll.
21. **The placeholder says it:** "Ask about the project. Use @ to reference a session." (the maintainer's wording, 2026-12-29), in
    place of "Ask about the project…". There is no button. The User guide explains the rest.

### In the conversation

22. **A sent mention is a button in the question** that shows the session's summary, as selecting it in the list does. If the
    session is gone, it is plain text. The summary takes the chat's place, so the button is hidden and focus must move to the
    summary's heading. `SessionSummary.vue` does that only when focus was in a listbox (`focusHeading`), and without it Escape
    wouldn't go back to the chat.

## Accessibility

- Focus stays in the box. The list is a `role="listbox"`, and the box points to it with `aria-controls`, `aria-autocomplete="list"`
  and `aria-activedescendant`.
- The box keeps its own role: a `<textarea>` can't be a `combobox`, and `aria-expanded` isn't allowed on it. So a polite live
  region says how many sessions match when the list opens or changes, after a short pause in the typing.
- A click on a row must not take focus from the box (`mousedown` prevented).

## Tasks

1. **Domain:** `src/domain/mentions.ts`, pure and with its spec: unique labels, finding the mentions in a text (with their
   positions, for decision 22), the `@` being typed at the caret, and filtering and ordering the list.
2. **The file:** `ChatFileQuestion.mentions` and `ChatExchange.mentions` in `domain/chat.ts`, with `historyOf` passing them on;
   the optional field in `ChatQuestionSchema`; `settledMessages` and `messagesFromFile` carry it both ways.
3. **The prompt:** `src/features/agent/question.ts` with the note, used by `askProject`'s caller and `pastExchanges`, so there is
   one place that writes it.
4. **The store:** the sessions that can be named (decision 15), exposed for the box. `ask` finds the mentions **after** the
   snapshot is taken, since a new chat has no keys before it. `retry` passes on the ones it had. A session whose key is in an
   old chat's `sessionKeys` but that isn't in the snapshot must not be offered: the tools would refuse the key.
5. **The list:** `MentionList.vue` for the rows and a composable, `useMentionList.ts`, for the state and keys, so `ChatInput.vue`
   stays about the box. `ChatInput` gets the sessions as a prop, and the new placeholder (decision 21).
6. **The question on screen:** decision 22 in `ChatMessage.vue`, and the focus in `SessionSummary.vue`.
7. **Documents:** USER_GUIDE.md (*Ask about a project*), AGENTIC_SEARCH.md, PROJECTS.md where it describes the chat's file and
   in its sketch of Analyse (the placeholder), CHANGELOG.md, TESTING.md with a manual row, and a decision in DECISIONS.md (D94
   is the next free number).

Tasks 1 to 3 have no UI, and can be done and tested first.

## Acceptance criteria

- [x] The empty box says "Ask about the project. Use @ to reference a session.", and all of it can be read in a narrow window.
- [x] Typing `@` lists the sessions, and typing on finds one by title, file name or respondent.
- [x] Enter on a row puts the title in the box and sends nothing. The next Enter sends, also if a longer title starts with that one.
- [x] The agent's request names the right key, also with two sessions of the same title.
- [x] A question without a mention sends the same bytes as before, and the pinned hash in `ask.spec.ts` is unchanged.
- [x] A follow-up sends the note of the earlier question, with the same text in a live chat and after a reload.
- [x] A chat file with mentions is read, copied and saved without losing them, and one without them is as before.
- [x] An email address, a lone `@` and a half-deleted title are ordinary text.
- [x] In a chat that has started, a session added since isn't offered until the chat is opened again.
- [x] A sent mention opens the summary by keyboard, and Escape goes back to the chat.
- [x] A title edited after the question was sent doesn't change what that question means.
- [x] Everything works by keyboard, and axe finds nothing with the list open.
- [x] The list opens within 50 ms in a project of 300 sessions.

## Tests

- `domain/mentions.spec.ts`: `@P1` and `@P10`; the same title twice, also in another case, and the same file name too; an
  email address; punctuation after a label; a longer label that starts with the chosen one; a title with a line break;
  accents and case; two mentions in one question, and one session named twice.
- `domain/chat.spec.ts`, `storage/chatFiles.spec.ts`, `stores/chat/messages.spec.ts`: the field there and back, and a file without it.
- `features/agent/question.spec.ts`: the note word for word, and none without a mention.
- `stores/chat.spec.ts`: the first question of a new chat; a follow-up, live and reopened; **Try again** after a title changed; a
  colleague's chat copied; a session missing from the snapshot.
- `ChatInput.spec.ts`: the placeholder (the spec checks the old one now); the keys of decision 18, with the list open and
  closed, and during composition. `ChatMessage.spec.ts`: the button, and plain text for a session that is gone.
- `tests/e2e/chat.e2e.ts`: name a session by keyboard and by mouse, and check the mocked request; Ctrl+Z after choosing.
  A sent mention opened with Enter, then Escape. `chat-history.e2e.ts`: reload, then a follow-up. `a11y.e2e.ts`: the list open.
- `tests/e2e/project.perf.ts` (opt-in): the time the list takes to open, with 300 sessions.

## Live checks (the maintainer's, with a real project)

- **SM1:** "What did @… say about …?" goes to that session first: the activity lines show it.
- **SM2:** "Compare @… and @… on …" reads both, and gives each one's side.
- **SM3:** a question that names one session but needs others ("Is @… unusual in this?") still looks at the others.

Each with Claude and Gemini, and SM1 with Gemma too.

## Risks

- **Enter does two things.** Someone who types `@home` and means just that chooses a session instead of sending. Escape, or going
  on typing, avoids it. This is how such lists usually work.
- **People may name sessions too often,** and get narrower answers than they need. Decision 3 and SM3 are for this.
- **`execCommand` in the web view** (decision 19) is used on Output already, in a box that grows as you type, but only
  for pasting and without `v-model`. Try it early in Task 5.

## Not in this phase

- Naming themes, respondents, chats or turns.
- The file name on the agent's cards.
- Limiting the agent, or the keyword **Search**, to chosen sessions.
- Drawing the mention differently inside the box while typing.
- Dragging a session from the list into the chat, or an "Ask about this session" button on a summary.
- `@` in summaries or in the brief, and editing the sessions named with `@` through the agent (Phase 39 left that out).

## The maintainer's answers (2026-12-29)

- **The agent's cards don't get the file name.** It would help only with a file name typed without `@`. The list finds sessions by
  file name and gives the exact key, and a title already has the participant's ID or the place if the file name gives one.
- **The placeholder names `@`** (decision 21).
- **This phase doesn't wait for Phase 18:** colleagues already have the app, and Phases 42 and 44 are complete.

## Handoff

Built on 2026-12-29 on `phase-49`. Typecheck, lint, 4,740 unit tests, the build, `verify:single-file`, 283 e2e tests and `cargo test` pass.

**For the maintainer to try** (manual row 33 in TESTING.md):
- **SM1 to SM3,** none of them run yet. The note's wording is still the draft in decision 8.
- **The desktop app.** Three things haven't been tried in its web view (WebView2): the list's place (a popover with CSS anchors),
  Ctrl+Z after a choice (`execCommand`), and an `@` typed with an input method. The first two work in Playwright's Chromium; an
  input method has been tried only in unit tests, with made-up events.

**Good to know:**
- After a choice, Ctrl+Z brings back what was typed, but not the list.
- In a narrow window the empty box is two lines high, for the placeholder, and one line once something is typed.
- A name in a sent question wraps with the text around it. It is a `<span role="button">`, since browsers lay a `<button>` out as
  a box that can't break across lines.
- Closing a summary goes to the question box. In a narrow window it goes back to where the summary was opened: the question box if
  that was the chat, else the list.
- **Only the e2e tests guard the order** in which `v-model` updates the text and the list's own input handler runs
  (`useMentionList.ts`): happy-dom doesn't show that timing. Run them after a change there.

**Known limits:**
- A session added since is offered once the chat is left and opened again. Choosing the chat that is already open in **Chats**
  changes nothing, unless its file has changed.
- A label with Japanese or other unspaced text right after it isn't recognised: a letter can't follow a label.
- In a title that itself has ` @ ` in it, typing past that closes the list.
- A session that was named and then removed from the project keeps its note, and the agent's tools answer "Unknown session".
- If one of two sessions with the same title is removed while its label is in an unsent question, the text can come to name the
  other.

**Measured:** the list opens in 17–19 ms with 300 sessions (target 50 ms).
