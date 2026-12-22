# DeScribe — code audit of the search and research agent, 21 December 2026

A read-only review of the project agent and its keyword search at `86ddbe4` (main). It looks for bugs, design flaws and
serious violations of the SOLID principles. Minor issues were left out on purpose. Nothing in the code was changed while
auditing. Every finding below is written down, not fixed. Line numbers are those of that commit.

**Verified the same day.** Every finding was checked again against the code, and all twelve stand, with their severities.
BUG-1 to BUG-7, DES-1 and DES-2 were reproduced again with a new throwaway spec, since deleted. The check corrected
details in BUG-1, BUG-3, BUG-5, BUG-7, DES-1, DES-3 and DES-5. The uncommitted changes in the working tree fix none of
the findings. Of the files cited here they touch only `stores/project.ts`, where line 280 is now 284 and line 1134 is
now 1173.

**Fixed on 22 December 2026:** BUG-1 to BUG-5 and DES-1 to DES-5, with regression tests. Their entries describe the code
before the fix. The other findings are open.

The desktop runtime was audited separately the same day: [AUDIT-2026-12-21.md](AUDIT-2026-12-21.md). Both files number
their findings from BUG-1, so name the file when referring to one.

## 1. Scope and method

- **Read:**
  - `src/domain/corpus/` and `src/features/agent/`, without most of their specs;
  - what they depend on or feed: `stores/chat.ts`, the shared agent loop and the Claude, Gemini and Gemma agents,
    `domain/chat.ts`, `domain/richText.ts`, `features/summary/check.ts` and `themes.ts`, `storage/corpusCache.ts`,
    `AnswerBlocks.vue`, `useQuoteCards.ts` and the script and template of `SessionSearch.vue`;
  - the scanning, search and citation parts of `stores/project.ts`;
  - [AGENTIC_SEARCH.md](AGENTIC_SEARCH.md), PROJECTS.md §5.4–5.5 and the decisions behind them. Where a finding is about
    behaviour they describe, it says so.
- **Reproduced:** BUG-1 to BUG-7, DES-1 and DES-2, with throwaway specs that called the real modules with test data and a
  fake agent. The specs were deleted. DES-3 to DES-5 come from reading the code.
- **Ran:** the existing specs of `features/agent`, `domain/corpus` and `stores/chat.spec.ts`: 15 files, 328 tests, all
  pass. So none of them covers these findings. (The working tree has 329: an uncommitted change adds one.)
- **Not done:** the other quality gates, the e2e specs, the app itself, and any real model. How often a model makes the
  calls in BUG-4 and BUG-7, or writes the tags in BUG-5, wasn't measured.

Severity is on the same scale as the audit of 20 November (`AUDIT-2026-11-20.md`, deleted in the working tree but still
in git at `86ddbe4`):

| Severity | Meaning |
|---|---|
| **High** | Breaks a quality gate, or loses user data in a likely situation. |
| **Medium** | Wrong results or silent data loss in a realistic but narrower situation, or a design flaw that will cause one. |
| **Low** | A minor correctness, robustness, UX or maintainability issue. |
| **Nit** | Cosmetic. |

## 2. Summary

| ID | Severity | Area | Finding |
|---|---|---|---|
| BUG-1 | Medium · **Fixed** | Saved chats | A session key can be given to another session, so an old quote can be verified against the wrong interview |
| BUG-2 | Medium · **Fixed** | Quote check | An exact quote is rejected when the transcript itself has an ellipsis |
| BUG-3 | Medium · **Fixed** | Chat | An open chat verifies quotes against the transcript as it was, and doesn't say that it changed |
| BUG-4 | Medium · **Fixed** | Search tool | `sessions: []` searches nothing and reports "No hits" |
| BUG-5 | Medium · **Fixed** | Answers | A quote in an unfinished or unusual tag is shown unchecked and unmarked |
| BUG-6 | Low | Search | `-word` doesn't leave out a turn whose other language version lacks the word |
| BUG-7 | Low | Read tool | `before` and `after` are ignored without `around`, so a short read can become a whole session |
| DES-1 | Medium · **Fixed** | Search tool | "No hits" doesn't say that text without English wasn't searched |
| DES-2 | Medium · **Fixed** | Search tool | The agent can't page past a session's first five hits |
| DES-3 | Medium · **Fixed** | Summaries | The agent isn't told that a summary is out of date |
| DES-4 | Low · **Fixed** | Architecture | The chat store has too many responsibilities |
| DES-5 | Low · **Fixed** | Architecture | Finding and checking a quote is written three times |

BUG-1 to BUG-3 matter most, although none is High on this scale: they weaken the promise that a verified quote is
genuine (T13).

## 3. Findings

### 3.1 Bugs

#### BUG-1 — A saved chat can attribute a quote to the wrong interview (Medium)

- **Fixed (22 December 2026):** the chat's snapshot keeps every key the chat has had, and each save writes them all, also for a copy
  of a colleague's chat. A key that an earlier version already dropped isn't recovered.
- **Where:** [chat.ts:416](../src/stores/chat.ts#L416) (`persist`) and
  [sessionKeys.ts:12](../src/domain/corpus/sessionKeys.ts#L12) (`assignSessionKeys`).
- **What:**
  - A save writes the keys of the sessions in the chat's corpus. When a session is missing as the chat is opened, because
    its file can't be read or was removed, the next save drops its key.
  - `assignSessionKeys` numbers new sessions after the highest key it is given. Once the highest key is dropped, it can
    be given out again. The comment there, and AGENTIC_SEARCH.md, promise that a key never comes to mean another session.
- **Reproduced:** a chat quoted P01 as `s7`. It was opened while P01 was missing, and a question was asked. It was then
  opened again with more sessions added. `s7` was now P05, and the old quote showed as verified, with a citation naming
  P05. This happens whenever P01 is still missing. If P01 is back, it needs P05's recording to be the older one, because
  sessions without a key are numbered oldest first.
- **Impact:**
  - A wrong attribution needs the same words in the same turn of both sessions, so short, common phrases are the risk.
    Other quotes are marked "Not found in the transcript", although they are genuine.
  - The model gets the old refs back as text, so it can read the wrong session too.
- **Suggestion:** keep every key the chat has ever used: start from the keys it was opened with, and add the new ones. Keep
  them with the snapshot, not only in `target.opened`, which is `null` for a copy of a colleague's chat.

#### BUG-2 — An exact quote is rejected when the transcript has an ellipsis (Medium)

- **Fixed (22 December 2026):** `checkQuote` first looks for the whole quote as one run of words, and D44's rules apply only where
  words are skipped. One case is still rejected, never wrongly verified: a quote that both starts with a short part before
  the transcript's own ellipsis and leaves words out later, when that short part was also said earlier in the turn.
- **Where:** [quoteCheck.ts:82](../src/domain/corpus/quoteCheck.ts#L82) (`checkQuote`), used by answers, quote cards and
  [check.ts:90](../src/features/summary/check.ts#L90).
- **What:** every ellipsis in a quote is read as words left out. D44's rule of three words in each part then applies even
  when nothing was left out.
- **Reproduced,** each turn quoted word for word:

  | Turn | Result |
  |---|---|
  | "Well... I don't use them at night." | `unsafe_omission` |
  | "I... I think they are fine." | `unsafe_omission` |
  | "No… never at night, honestly." | `unsafe_omission` |
  | "I thought about it... I really did." | verified, but shown as "I thought about it... … I really did." |

- **Impact:** hesitations are ordinary speech. The card says "Left-out words may change the meaning" and has no **Copy**.
  A summary drops the quote, and the drops can cause a retry. How often transcripts have an ellipsis wasn't measured.
- **Suggestion:** first look for the whole quote as one run of words. Apply D44's rules only where words are really
  skipped, and don't add ` … ` between parts that follow each other.

#### BUG-3 — An open chat verifies quotes against an outdated transcript (Medium)

- **Fixed (22 December 2026):** quotes are checked against the sessions as they are now, under the chat's keys (`quoteCorpus`), and
  those on screen are checked again when a transcript changes. The notice also counts changed transcripts and removed
  sessions. The agent still searches and reads the snapshot.
- **Where:** [chat.ts:254](../src/stores/chat.ts#L254) (`newSessionCount`) and
  [chat.ts:319](../src/stores/chat.ts#L319) (`takeSnapshot`).
- **What:**
  - The frozen snapshot is deliberate: it keeps the prompt cache valid. But quotes are checked against it too.
  - The notice "sessions added or changed since this chat started" compares only summaries. An edited, translated or
    removed transcript doesn't count. AGENTIC_SEARCH.md documents this for removed sessions only.
- **Reproduced:** a chat was open while turn `t2` was changed to "I never put them on the charger." The next answer
  quoted "I put them on the charger by the bed." It was verified, with a citation, and the notice's count stayed at 0.
- **Impact:** a researcher can copy words that have been corrected or deleted. **Open** then goes to a turn that says
  something else. Opening the saved chat again does check its quotes afresh.
- **Suggestion:** keep the snapshot for the context, but check quotes against the current texts, using the chat's keys.
  Compare `transcriptHash` in `newSessionCount`, and count removed sessions.

#### BUG-4 — An empty session list searches nothing (Medium)

- **Fixed (22 December 2026; DECISIONS.md D81):** the tool takes an empty list as no filter.
- **Where:** [tools.ts:111](../src/features/agent/tools.ts#L111) (`searchTool`) and
  [search.ts:232](../src/domain/corpus/search.ts#L232).
- **What:** `sessions` is optional, and leaving it out searches everything. An empty list becomes an empty set, which
  matches no session.
- **Reproduced:** `charger` gave 2 hits in 2 sessions without `sessions`, and `No hits for "charger".` with
  `sessions: []`.
- **Impact:** a model that fills in an optional list with `[]` gets a false negative that looks like a finding.
- **Suggestion:** treat an empty list in the tool as no filter.

#### BUG-5 — Some quotes are shown without a check or a mark (Medium)

- **Fixed (22 December 2026):** every `<quote` tag becomes a checked quote, whatever its attributes and whether or not it is
  closed. In a stopped or cut-off answer, a tag still open at the end is held back, also when the chat is opened again.
- **Where:** [answer.ts:26](../src/features/agent/answer.ts#L26) (`QUOTE`), [ask.ts:55](../src/features/agent/ask.ts#L55)
  and [chat.ts:772](../src/stores/chat.ts#L772) (`open`).
- **What:** only a closed tag whose one attribute is `ref` becomes a quote. Anything else stays ordinary text:
  - an answer cut off at a limit inside a quote;
  - a stopped answer, when its chat is opened again. Live, the unfinished tag is held back; `open` doesn't do that;
  - a tag with another attribute, such as `<quote ref="s1/t2" speaker="Mary">…</quote>`. While the answer streams, such a
    tag never counts as closed, so it and everything after it stay hidden until the answer ends. If the answer is
    stopped, they stay hidden until the chat is opened again.
- **Reproduced:** all three parses show the raw tag and the model's words in a paragraph. With `streaming`, the text after
  a tag with another attribute is missing.
- **Impact:** words that aren't in the transcript can be shown with no "Not found" mark.
- **Suggestion:** accept other attributes, and turn any closed `<quote` that can't be read into a quote marked as not found.
  Then parse `stopped` and `limit` answers as unfinished. In the other order, an unusual tag would hide the rest of a
  saved answer.

#### BUG-6 — `-word` can miss in a search of both languages (Low)

- **Where:** [search.ts:96](../src/domain/corpus/search.ts#L96) (`matchTurn`). The researchers' search box always searches
  both ([project.ts:1134](../src/stores/project.ts#L1134)).
- **What:** the whole query, exclusions included, is tried on the English and then on the original. A turn whose English
  is excluded can still match in the original.
- **Reproduced:** `Anna -phone` finds "Anna hat das Telefon", whose English is "Anna has the phone". A search of the
  English alone leaves it out.
- **Suggestion:** with `both`, leave out a turn if either text matches an exclusion.

#### BUG-7 — `before` and `after` are ignored without `around` (Low)

- **Where:** [tools.ts:254](../src/features/agent/tools.ts#L254) (`turnRange`).
- **What:** the tool's description ties them to `around`, but other combinations are accepted and the two are dropped.
- **Reproduced,** in a session of 40 turns: `from: "t5", after: 3` read t5–t40, `to: "t20", before: 3` read t1–t20, and
  `after: 3` alone read all 40.
- **Impact:** a short read becomes a long one. An hour of transcript is about 12,500 tokens: 5% of the default reading
  budget and 10% of the Low one, but about two thirds of Gemma's default (about 18,500 tokens).
- **Suggestion:** return an error that says to use `around`, or apply them to `from` and `to`.

### 3.2 Design

#### DES-1 — "No hits" doesn't say what wasn't searched (Medium)

- **Fixed (22 December 2026; DECISIONS.md D81):** an English search ends with the sessions, and the number of turns in
  translated ones, that have no current English.
- **Where:** [tools.ts:111](../src/features/agent/tools.ts#L111) (`searchTool`).
- **What:** the default search is of English text and skips turns that have none. That is documented, the cards mark
  untranslated sessions, and the instructions say to search the original too. But the result doesn't mention it, even when
  the call names only such a session. In a translated session, turns changed since the translation (D39) are skipped too,
  and the cards don't show that.
- **Reproduced:** `nuit` with `sessions: ["s3"]` gave `No hits for "nuit".` The session is in French, isn't translated,
  and contains the word.
- **Impact:** the model can report that nobody mentioned something when some sessions weren't searched.
- **Suggestion:** add a line to the result, for example "Not searched, no English yet: s3. Use in: original." It belongs in
  the result, so the cached prefix doesn't change.

#### DES-2 — The agent can't page past a session's first five hits (Medium)

- **Fixed (22 December 2026; DECISIONS.md D81):** up to 12 named sessions share the call's 60 hits, and `page` goes through
  their hits.
- **Where:** [tools.ts:125](../src/features/agent/tools.ts#L125) and `hitsPerSession` in
  [limits.ts:75](../src/features/agent/limits.ts#L75).
- **What:** five hits per session is a documented cap. But `page` pages through sessions, not hits, and naming one session
  doesn't raise the cap. AGENTIC_SEARCH.md suggests passing `sessions` to see more, which doesn't help.
- **Reproduced:** 40 hits in one named session: page 1 showed the first 5, and page 2 none ("No more sessions after
  page 1.").
- **Impact:** the hits shown are the earliest in the session, so later evidence is missed unless the model rewords the
  query or reads the transcript. Researchers have **Show all** for this.
- **Suggestion:** when a call names few sessions, share the 60 hits of a call among them, or page through hits.

#### DES-3 — The agent isn't told that a summary is out of date (Medium)

- **Fixed (22 December 2026; DECISIONS.md D82):** the card and `get_summaries` say when the transcript has changed since the
  summary was made, and the tool's description says when its quotes were checked.
- **Where:** [corpus.ts:14](../src/features/agent/corpus.ts#L14) (`CorpusSession`) and
  [tools.ts:201](../src/features/agent/tools.ts#L201).
- **What:** the project store works out that a summary is `stale`
  ([project.ts:280](../src/stores/project.ts#L280)), and the app shows it. `CorpusSession` leaves the status out, so
  neither the cards nor `get_summaries` mention it. The tool still says the quotes were "already checked". `stale` has
  two causes: the transcript changed, or only the brief did. Only the first puts the findings in doubt.
- **Impact:** the agent can plan from, or repeat, findings that the transcript no longer supports. Quotes in its answer
  are checked again, but its own sentences aren't.
- **Suggestion:** pass the corpus reader whether the transcript changed (compare `transcriptHash`; the status alone doesn't
  say which cause it is), and mark such summaries in the card and in the tool's result.

#### DES-4 — The chat store has too many responsibilities (Low)

- **Fixed (22 December 2026):** `stores/chat.ts` puts together the parts in [stores/chat/](../src/stores/chat/): the messages,
  the snapshot with its keys, the saving, the run that `ask` and `compact` share, and the streamed answer. Two bugs in the
  saving came to light and are fixed too. When a chat's file had changed elsewhere, a save that was waiting behind the one
  that made the copy made a second copy. So did **Try again** after the copy itself had failed to save, and that copy named
  one that was never written as its origin.
- **Where:** [chat.ts](../src/stores/chat.ts), 836 lines.
- **What:**
  - It runs questions and compactions, takes snapshots, publishes the stream, saves and copies chat files, and opens
    them. This is a single-responsibility problem, and CQ-1 of the 3 November audit in part; the store has
    grown since (747 lines then).
  - [`ask`](../src/stores/chat.ts#L447) and [`compact`](../src/stores/chat.ts#L602) repeat the same steps for starting,
    cancelling, failing and cleaning up a run.
- **Impact:** BUG-1 and BUG-3 are both where these jobs meet: saving, session keys and the snapshot.
- **Suggestion:** move the saving, and the snapshot with its keys, out first, along with the fixes for those two. Then
  share one run lifecycle.

#### DES-5 — Finding and checking a quote is written three times (Low)

- **Fixed (22 December 2026):** `quoteInTurn` in [quoteCheck.ts](../src/domain/corpus/quoteCheck.ts) finds the turn and checks
  the words, for all three. It gives the turn's speaker, time and original language (`turnSource` in
  [citation.ts](../src/domain/corpus/citation.ts), which `citationFor` uses too) rather than a finished citation: a
  `SessionText` doesn't have the session's title, so the callers add it. Nothing changes for the user.
- **Where:** [answer.ts:48](../src/features/agent/answer.ts#L48) (`quoteBlock`),
  [useQuoteCards.ts:34](../src/ui/composables/useQuoteCards.ts#L34) (`cardOf`) and
  [check.ts:90](../src/features/summary/check.ts#L90) (`checkQuotes`).
- **What:** each finds the turn, takes its English, calls `checkQuote` and handles a missing turn or translation. The first
  two also build the citation, as does `citationFor` in the project store, for a whole turn and without a check. The rules
  agree today, but nothing keeps them so.
- **Suggestion:** one function in `domain/corpus` that takes a session, a turn id and the words, and gives the check with
  its citation.

No other serious SOLID violation was found. The layering rules hold, and the shared agent loop keeps the providers apart.

## 4. Suggested order

1. BUG-1, BUG-2 and BUG-3: what "verified" promises.
2. BUG-4, DES-1 and DES-2: evidence the agent misses without knowing it.
3. BUG-5 and DES-3.
4. BUG-6 and BUG-7. DES-4 and DES-5 fit best with the fixes that touch the same code.

A fix that changes a tool's description or the instructions changes the cached prefix, and the hash pinned in
`ask.spec.ts`. Fixes to behaviour that AGENTIC_SEARCH.md describes need that page updated too.
