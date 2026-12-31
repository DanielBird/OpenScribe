# DeScribe — audit of Phase 49 (naming a session with `@`), 29 December 2026

A read-only review of [Phase 49](../phases/49-session-mentions.md) (DECISIONS.md D94) for bugs and for problems that make it harder
to change. Nothing in the code was changed while auditing. Every finding below is written down, not fixed.

Line numbers are those of `1800312` (branch `phase-49`), with a clean working tree.

The findings are numbered from MEN-1, so they can't be confused with those of the earlier audits.

**In short:** three bugs, one of them worth fixing before the merge (MEN-1), and one maintainability point. Once a question is sent,
no way was found in which its sessions change or get lost: the weak spot is the time between choosing a session and sending.

## 1. Scope and method

- **Read closely:** the phase file and D94; `domain/mentions.ts`, `features/agent/question.ts`, `stores/chat/snapshot.ts`,
  `stores/chat.ts`, `useMentionList.ts`, `MentionList.vue`, `ChatInput.vue` and `ChatMessage.vue`; and the phase's changes to
  `domain/chat.ts`, `storage/chatFiles.ts`, `stores/chat/messages.ts`, `SessionSummary.vue`, `ProjectView.vue`, `ChatPane.vue` and
  `TurnItem.vue`.
- **Read in part:** the specs, and the phase's changes to the documents.
- **Reproduced:** MEN-1 to MEN-3, with a throwaway Vitest spec on the functions of `domain/mentions.ts`, given the titles as they are
  before and after a change. They weren't reproduced in the app. MEN-4 comes from reading the code.
- **Run:** typecheck; lint; 1,066 unit tests (`src/domain`, `src/stores/chat`, and the specs of the chat, summary and project
  components), and the e2e specs `chat` and `chat-history` (23 tests). All passed. The e2e specs ran on the `dist/describe.html` that was
  there, which wasn't rebuilt.
- **Not done:** the other unit and e2e specs, `verify:single-file`, `cargo test`, `test:perf`, the desktop app, a real input method and
  real APIs. SM1 to SM3 and manual row 33 are still open.

| Severity | Meaning |
|---|---|
| **Medium** | A bug that a user can meet in normal use, or a design that makes a likely change error-prone. |
| **Low** | A bug that needs unusual steps or does little harm, or a small upkeep problem. |

## 2. Summary

| ID | Severity | Area | Finding |
|---|---|---|---|
| MEN-1 | Medium | Question box | A title that changes before sending can drop a chosen session, or name another one |
| MEN-2 | Low | Matching | Some titles aren't recognised when pasted |
| MEN-3 | Low | The list | A short title can hide the longer ones that start with it |
| MEN-4 | Low | Focus | Where a summary was opened from is worked out twice, from a CSS class |

## 3. Bugs

### MEN-1 — A title that changes before sending can drop a chosen session, or name another one (Medium)

- **Where:** `mentionsIn` in [snapshot.ts:120](../../src/stores/chat/snapshot.ts#L120), and `choose` in
  [useMentionList.ts](../../src/ui/composables/useMentionList.ts).
- **What:** choosing a row puts only its label in the box. Which session was chosen isn't kept. When the question is sent, its text is
  compared with the labels as they are then. **Summarise all**, an edited title or a rescan of the folder can change those in the
  meantime. The draft is also kept while another page is open, which leaves more time for it.
- **Reproduced,** with the text that a choice had put in the box:

  | In the box | What changed before sending | What the agent is told |
  |---|---|---|
  | `@P01 interview.m4a` | The session got a summary, and with it a title | Nothing |
  | `@P01` | Another session is now called "P01" too, so both labels have the file name after it | Nothing |
  | `@P01 – kitchen` | The session got another title, and there is also a session called "P01" | The other session, "P01" |

- **Impact:** nothing in the box says so. In the first two cases the agent gets the title as ordinary text, without the key. In the third it is
  told to start with the wrong session. The sent question does show it, since only what was recognised is a button. The phase's
  *Known limits* have a related case (one of two sessions with the same title is removed), but not these.
- **Related:** the third case needs no change of title if the label is half deleted: `@P01 – kit` names "P01" if there is such a session.
  So the criterion that a half-deleted title is ordinary text holds only when no shorter title fits.
- **Why the tests miss it:** `chat.spec.ts` changes a title between a failed question and **Try again**, where the mentions come from
  the message. No spec changes one between a choice and the first sending.
- **Suggestion:** keep the `{ id, label }` of each chosen session with the draft in `useProjectUi`, and pass them on when it is sent. Look
  for those labels in the text first, then for the current ones, so typed and pasted names still work. The keys must still come from the
  snapshot, and a chosen session that isn't in it is left out. This doesn't change the half-deleted case, which is better added to the known
  limits.
- **Status:** Open.

### MEN-2 — Some titles aren't recognised when pasted (Low)

- **Where:** `findMentions` in [mentions.ts:112](../../src/domain/mentions.ts#L112), against `clean` in
  [mentions.ts:42](../../src/domain/mentions.ts#L42).
- **What:** `nameableSessions` makes labels uniform: accents are composed (NFC), and any run of whitespace is one ordinary space. The
  question isn't treated the same way, so a title pasted as it is stored may not match its own label.
- **Reproduced,** each with a session of exactly that title: `@Zoë` with the accent as a character of its own, `@P01 kitchen` with a
  non-breaking space, and `@P01  kitchen` with two spaces. None is recognised.
- **Impact:** small. Decision 6 says that a pasted label works too, and here the agent gets only the text. The first is the likeliest, as file
  names from a Mac can have such accents. Choosing from the list always works.
- **Suggestion:** compare the text in the same form as the labels. `splitMentions` needs positions in the original text, so either keep a
  map of offsets, or make the question uniform before it is stored. The second is simpler, but must keep line breaks, and changes
  what is sent for a question that names no session, which decision 8 rules out.
- **Status:** Open.

### MEN-3 — A short title can hide the longer ones that start with it (Low)

- **Where:** `longerLabel` in [mentions.ts:224](../../src/domain/mentions.ts#L224), used by `mentionRows`.
- **What:** once a whole label has been typed, the list stays open only if what follows continues a longer label word for word. Until then,
  the words can come in any order and some can be left out.
- **Reproduced,** by typing `@p1 leeds`:

  | Sessions | The list |
  |---|---|
  | "P1 – kitchen, Leeds" | Shows it |
  | "P1" and "P1 – kitchen, Leeds" | Closed |

- **Impact:** a session can't be found by words that would find it in another project. Titles such as "Interview" and "Interview 2 – Leeds"
  would meet this. Typing the longer title as it is written works, and so does choosing with the arrow keys.
- **By design, in part:** D94 says that the list stays open only while a longer label may follow, and `mentions.spec.ts` expects a similar
  case (`Leeds a`) to close it. That keeps the list out of the way after a name typed in full. It conflicts with decision 16, by which each
  word typed must only start some word.
- **Suggestion:** the maintainer's to decide. Either accept it and add it to the known limits, or keep the list open while every word
  matches a label that starts with the typed one. With the second, Enter would more often choose a session where the user meant to send.
- **Status:** Open.

## 4. Maintainability

### MEN-4 — Where a summary was opened from is worked out twice, from a CSS class (Low)

- **Where:** `focusHeading` in [SessionSummary.vue:183](../../src/ui/components/SessionSummary.vue#L183), and the watcher on
  `ui.selected` in [ProjectView.vue:48](../../src/ui/views/ProjectView.vue#L48).
- **What:** both look for `.chat-pane` around the focused element, one to move focus to the heading and the other to choose where it goes
  when the summary closes. The class belongs to `ChatPane.vue`, for its styling. Both must also run before the render that hides the
  chat, which only comments say.
- **Impact:** renaming the class would break where focus goes in both. The unit test in `SessionSummary.spec.ts` wouldn't notice,
  since it makes an element with that class itself.
- **Suggestion:** record in `useProjectUi` where a session was selected from, when it is selected, and let both read that.
- **Status:** Open.

## 5. What held up

- **The keys:** a new chat's mentions are found after its snapshot is taken, and a session that isn't in the snapshot is neither offered
  nor named. **Try again** sends the mentions the question had.
- **Follow-ups:** the note is written in one place (`questionForAgent`), and a live chat and a reopened one send the same text.
- **Questions without a mention** are sent and saved as before, and the tools, instructions and context are unchanged.
- **The chat file:** the optional field is read, saved and copied without loss, and left out when there is nothing in it.
- **The list's keys:** choosing doesn't send, also with Enter held down, and nothing is taken over while an input method is composing.
