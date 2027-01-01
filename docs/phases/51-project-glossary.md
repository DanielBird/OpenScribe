# Phase 51 — A shared project glossary

**Goal:** everyone in a project uses one glossary, kept in the project folder, so names are spelled the same in every session.
Anyone can change it, the latest edit is kept, and there is no history.

**Out of scope:** adding the transcript to the project by itself, a glossary's history, and any change to how terms are sent to
ElevenLabs, Microsoft or the translation.

**Depends on:** Phases 3, 14 and 15. Branch `phase-51-project-glossary` from `main`.

**Read first:** DECISIONS.md D6, D18, D38, D49, D78 and **D97**; PROJECTS.md §5.2.

## Decided with the maintainer

| Question | Answer |
|---|---|
| Terms used with a project | The project's list only |
| Recordings outside a project | A blank glossary |
| Setup's **Project** | Nothing preselected. **Next** waits for a project or **No project** |
| Two people edit before OneDrive has synced | The latest edit counts for each term, so both people's new terms survive |
| The list saved on each computer | Dropped: no longer used or shown |
| Adding the transcript to the project | Still by hand, with **Add to project** |

## Tasks

1. `domain/projectGlossary.ts`: terms with an id and an edit time, deletions, and merging two versions.
2. `storage/glossaryFile.ts`: `describe-glossary.json` and OneDrive's conflict copies of it.
3. `stores/project/glossary.ts`: reading it with the project and on every rescan, and saving by reading, merging and writing.
4. `stores/projectChoice.ts`, and `stores/glossary.ts` as the list in use. **Clear saved data** never touches the project's file.
5. Setup's **Project** (`ProjectField.vue`).
6. The Glossary step: the project's name, and its states while closed, loading or unreadable.
7. Specs, and the documents and About texts.

## Acceptance criteria

- [x] A term added in a project is in its file, and in the next request for that project.
- [x] Two versions changed apart keep both people's terms, and the later edit of the same one, whatever order they are merged in.
- [x] A deleted term doesn't come back from an older copy.
- [x] **Next** waits for a choice. **No project** starts blank, sends no terms of a project and saves nothing.
- [x] When the chosen project isn't open, **Run** waits and no other list is used.
- [x] **Clear saved data** leaves the project's glossary as it is.
- [ ] Two real computers on one OneDrive project (TESTING.md, manual row 34).

## Handoff

Built on 2027-01-01 on `phase-51-project-glossary`. Typecheck, lint, 4,895 unit tests, the build, `verify:single-file`, 291 e2e tests and the `cargo`
tests pass. Nothing was run against a real API or a real OneDrive folder.

**How it works, in short:**
- What is in memory is always merged with what is read, never replaced by it. A late or repeated read does no harm.
- Opening a project for Setup doesn't wait for its sessions (`{ wait: false }`): the glossary is read right after the project file.
- Each rescan lists the project's root folder once, to find conflict copies.
- Terms are changed by id, not by position: a colleague's term can arrive while one is being edited.

**Good to know:**
- **A glossary's unsaved changes outlive their project.** If a save fails and another project is opened, they wait in memory and are
  saved when the first is open again. Until then only the browser's "Leave site?" question, and **Clear saved data**'s, mention them.
- **Deleted terms stay in the file** as an id and a time, so the file never shrinks. At about 90 bytes each, that doesn't matter.
- **The old list** (`describe.v1.glossary`) is left alone until **Clear saved data**, so an older HTML file still shows it. Users of
  the Store app can't get theirs back after the update: tell them to use **Copy list** first. The CHANGELOG says so.

**Found, not fixed (out of scope):** with **This computer**, the Glossary step and the User Guide say that the terms are used when you
translate. They aren't: `job.ts` saves an empty `keyterms` for that engine, and translation reads only what was saved with the
transcript. So a project's glossary doesn't help a session transcribed on the computer yet.
