# Changelog

All notable changes to DeScribe are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). How to make a release: [docs/RELEASING.md](docs/RELEASING.md).

## [Unreleased]

### Added

- **A glossary for the whole project:** everyone in a project now uses the same list of terms, saved in the project folder, so names
  are spelled the same in every session. Anyone can change it. If two people do so at once, both changes are kept, or the later one
  for the same term.
  - **Choose the project on Setup,** before the glossary. For a recording without one, choose **No project**: its glossary starts
    empty and isn't saved.
  - **Before you update, copy your own list:** DeScribe no longer uses the glossary saved on your computer. Click **Copy list** in the
    version you have now, and paste it into the project's glossary afterwards. With the HTML file you can still open the old version to
    do so, until you choose **Clear saved data**. **The Windows app can't go back** once it has updated.
  - Everyone who can open the project folder can read its glossary.
- **A dark theme:** in Settings, under **Appearance**, choose **Dark**, or **System** to follow Windows. DeScribe stays light until you
  do. Text you copy with **Ctrl+C**, printed pages and Word files are dark on white as before.
- **Name a session in the chat:** in Analyse, type `@` in a question and choose a session from the list, so the model knows
  exactly which one you mean. Type on to find it by title, recording file name or respondent. In the question you sent, the
  name is a button that shows the session's summary.
- **One transcript from several recordings:** if an interview was recorded in several files, choose or drop them together on Setup,
  up to 20. Put them in order and give the session a name. DeScribe transcribes them one after another and joins the results.
  - **Match speakers across files** opens afterwards, to say which speakers of the later files are the same people as before. **Match
    speakers…** under **Speakers** opens it again, and **Undo matching** takes it back.
  - If a file fails, the finished ones are kept, and **Try again** goes on from the one that failed.
  - Playback runs on from one file to the next. Output shows where each file starts, and the Word file lists the files.
  - An older version of DeScribe opens such a transcript, but doesn't show the files, and plays only one of them. Versions 1.0.0 and
    1.1.0 also drop the files' names when they save it.
- **Give a turn to another speaker:** on Output, click the speaker's name beside a turn and choose from the list. Only that
  turn changes.
- **Go to a speaker's first turn:** on Output, click the coloured circle beside their name under **Speakers**.
- **Merge speakers:** if one person was reported as several speakers, give them the same name under **Speakers** on
  Output and click the merge icon beside it. All their turns then belong to one speaker. You can undo it until you leave
  the page.
- **Delete part of a transcript:** on Output, click the bin, tick the turns to delete, and confirm. Hold **Shift** to tick a
  whole section. The turns are gone for good, from the English and the project's file too. **Select Fillers** ticks the turns that
  only say "Yeah.", "Okay." or "Mm-hmm." for you to check.
- **Dismiss an out-of-date notice:** in Analyse, a summary's "Out of date" notice has a **Dismiss** button. The notice
  comes back when the transcript or the brief is edited again.
- **Find and replace in a summary:** in Analyse, the search button beside **Edit** replaces a name or word throughout a
  session's summary, as on Output. Quotes and research questions keep their wording.
- **Go straight between Transcribe and Analyse:** the path at the top is now the same in both, from **Home** through
  **Setup**, **Glossary** and **Output** to **Analyse**. In a project it says **Analyse** instead of the project's name,
  which is on Home and in the **Brief**.
- **HTML file: Microsoft Foundry.** Like the desktop app, the HTML file can use your organisation's Microsoft Foundry
  resource. Set it up under **Microsoft Foundry** in Settings. You can then choose **Microsoft Foundry** under
  **Transcribe with**, which Setup now always shows, **Claude in Foundry** in the Translate dialog, and **Sonnet 5.5 in
  Foundry** or **Opus 5.5 in Foundry** as a project's model.
  - **Recordings are sent as they are:** WAV, MP3, FLAC or Ogg Opus, up to 2 hours and 237.5 MB. Convert an M4A or a video
    to MP3 first, or use ElevenLabs or the desktop app.
  - **Setup shows the resource's name** while Microsoft Foundry is chosen. Another web page opened from a file on your
    computer could change it, so check that it's yours.

### Changed

- **Summaries tab:** in Analyse, the **Sessions** tab beside **Chats** is now called **Summaries**. It lists the same sessions.
- **What's left to summarise comes first:** in Analyse, the Summaries tab starts with **Summarise all** and the sessions that need
  a summary, then lists the others under **Summarised**. A session says if its summary is out of date or failed.
- **Editing a summary works like a word processor:** in Analyse, **Edit** opens the whole summary as one document.
  - **Enter** starts a new paragraph and **Shift+Enter** a new line, where it used to move on.
  - Select from one part into another and delete, cut or type over it. The research questions and respondents always stay.
  - Buttons beside **Done** make text bold or italic, start a bulleted or numbered list, undo and redo, and add a quote.
    **Undo** covers every change, including a removed theme or quote.
  - Pasted text keeps its bold, italic and lists.
  - Summaries are saved as before. An older version of DeScribe shows a line break as a space, and bold italic text with a
    stray asterisk.
- **Settings is easier to find:** on Home it's a button under **Transcribe** and **Analyse**, and on the other pages a button
  at the bottom, where it was a link.
- **Home's buttons slide into place** one after another when it opens, unless animations are turned off in Windows.
- The steps at the top of Output no longer move up slightly when you start to scroll.
- The progress panel on Output keeps the same height while a recording is transcribed.
- **The recording's name and buttons stay in reach:** on Output, they stay at the top while you scroll. The details under
  the name (duration, language and so on) are there when you scroll back up.
- **A summary's buttons stay in reach:** in Analyse, **Open transcript**, **Edit** and **Find and replace** stay at the top
  while you scroll.
- **Remember keys on this computer** and **Forget all keys** now have their own section, **Key storage**, near the top
  of Settings, followed by **Clear saved data**. The other sections now open and close, and start closed.
- **Desktop app:** the **Gemma on this computer** section in Settings is now called **Analyse on this computer**.
- **Desktop app: Remember keys on this computer is now ticked from the start,** so you enter a key once. This also applies
  after updating, if you had no saved keys. Untick it on a shared computer. If your organisation blocks Windows Credential
  Manager, it starts unticked.
- **Desktop app: API keys are saved in Windows Credential Manager,** encrypted under your Windows sign-in, when **Remember
  keys on this computer** is ticked. They used to be plain text in DeScribe's own storage. Keys you have already saved
  move over by themselves when DeScribe first starts.
  - **Consider replacing your keys:** traces of the old, unencrypted copies can stay on the disk for a while. Create new
    keys with each provider, enter them in Settings, and delete the old ones there.
  - **Before you uninstall DeScribe,** choose **Forget all keys**: uninstalling no longer deletes saved keys.
  - If your organisation blocks Credential Manager, keys stay where they were, unencrypted, and Settings says so.
  - The encryption helps if someone copies your files or takes the disk. Other programs that you run can still read the
    keys.
  - If you go back to version 2.0.0, enter the keys again.
- **Desktop app:** a key that isn't remembered is now kept only in memory. A copy used to stay on the disk until
  DeScribe's next start.

The HTML file still keeps remembered keys in the browser.

### Security

- **HTML file:** another web page opened from a file on your computer could make DeScribe use a different API key, or save keys
  that you had chosen not to remember. A tab in which you have entered keys without remembering them now uses only those, and
  keeps them only when you reload it. Keys that another page passes on when it opens DeScribe are deleted.
- **HTML file: use the desktop app for sensitive interviews.** Other web pages opened from files on your computer can still read
  what DeScribe keeps in the browser, and the project folder while it is open. Settings, the user guide and the
  [privacy statement](docs/PRIVACY.md) now say so.

### Fixed

- **Desktop app:** the glossary wasn't used when you translated a recording transcribed on **This computer**, although DeScribe said
  it was. Its terms are now saved with the transcript and used. Transcripts you already have don't have them: transcribe the
  recording again if you need the terms.
- **Lists in summaries and chat answers** could run together on one line, as in "We need: - more time - more help". Each item
  now has its own line, and numbered lists keep their numbers. Editing a summary, or replacing a word in it, keeps its
  lists. Summaries you already have are shown this way too.
- A summary or chat answer with a very long run of spaces, or very many unclosed asterisks, could freeze or crash DeScribe. Anyone
  who can write to a shared project folder could have made such a summary. Summarising a transcript with such a run of
  spaces could make it stop for a while too.
- **Translate to English** was missing when a recording in two languages, such as an interview through an interpreter, was
  reported as English. The language you choose on Setup now counts, whatever the transcription service reports, and
  **Translate to English** is always offered, also for transcripts you already have. If you translate one that is listed as
  English, search, summaries and quotes use the translation.
- **Desktop app:** transcribing with Microsoft Foundry failed if you had set **Number of speakers**. Microsoft's model doesn't
  accept a number yet, so Setup no longer asks for one with Microsoft Foundry. It still finds the speakers by itself.
- **Regenerate** could replace a colleague's edit to a summary that DeScribe hadn't loaded yet. It now stops and loads their
  version first.
- If the same session was in two projects, summarising it in one could use the other project's transcript, when that was open
  on Output. **Open transcript** could show the other project's transcript too.
- A change made to a transcript less than half a second before the page was reloaded or closed was lost. It is now saved.
- An edit made to a transcript while **Keep mine** was saving could be missing from the project's file. It is now saved
  too.
- If the first save of a new project or transcript failed, for example because the disk was full, trying again said that
  someone else had changed the file. It now saves.
- A project folder that was moved or renamed while it was open looked like an empty project. DeScribe now says that it
  can't find it, and saves your changes once it is back and you click **Try again**.
- **Clear saved data** while a project was loading could leave one session's text on the computer.
- When two people changed a project's brief before OneDrive had synced, one version was set aside without a word. Analyse now
  says that there are two versions: **Compare…** shows what differs, and you choose which one the project uses.
- A summary, session or chat saved just as you opened another project could be written into that project's folder.
- If you opened another project, or used **Clear saved data**, while a chat was still saving, its latest answer could be lost or
  saved in the wrong project. It is now saved in its own.
- If you used one of your chats on two computers at once, DeScribe could save more than one copy of it. It now saves one.
- A session saved just as you opened another project could show in that project until its next refresh.
- The text of projects that are no longer in the recent list stayed on the computer until **Clear saved data**. It is now
  deleted.
- An update could keep using a session's text as an older version had read it. DeScribe now reads each session again once
  after such an update.
- **Update English…** could undo corrections made to the English of turns that hadn't changed, and so bring back a name you
  had replaced. So could **Summarise**, **Regenerate** and **Add to project**. Only the changed turns are now translated again.
- DeScribe asks for a summary a second time when many of its quotes can't be found. If that second request failed, for
  example because of a rate limit, the first summary was lost although it was usable. It is now kept.
- **Reload** on a transcript whose newer version was in a conflict copy kept showing the old text. It now shows the newer
  version, and saves to that file.
- A summary file that DeScribe couldn't read, for example because it was offline, counted as missing, so **Summarise
  all** could replace it. DeScribe now says that it couldn't be read, and never replaces a summary it hasn't read.
- Changes to a summary that couldn't be saved were lost without a message when you left the summary. They are now kept,
  and a notice on every page offers **Open summary** and **Discard changes**.
- After a summary failed, **Try again** and **Resume** repeated the same steps even if the transcript had been edited since,
  and could fail every time. They now do what the session needs, and keep English you have corrected.
- A session whose summary failed on your computer stayed marked as failed after a colleague had summarised it, and
  **Summarise all** made it again. It now shows the colleague's summary as usual.
- **Desktop app:** if a recording had a gap in its sound, every time after the gap was too early by the gap's length when you
  transcribed on this computer or with Microsoft Foundry. The times are now right.
- **Desktop app:** if a graphics driver hung while you transcribed on this computer, a finished transcript could be held back,
  and after **Cancel** you couldn't transcribe again until you restarted DeScribe. Neither waits for the driver now, and
  errors appear sooner.
- **Desktop app:** two open DeScribe windows could ruin each other's download of the speech models or Gemma, or remove models the
  other was using. The second window now says that another one is using them.
- **Desktop app:** cancelling a download of the speech models or Gemma could, very rarely, crash DeScribe.
- **Quotes in chats:**
  - A quote was checked against the transcript as it was when the chat was started or opened. It is now checked against the
    current one, and quotes already on screen are checked again when a transcript changes. The chat also says when
    transcripts were changed or removed since it started.
  - If a session was missing when you went on with a saved chat, a quote from it could later be shown as another
    session's.
  - A quote that the model marked up in an unusual way, or that was cut off, could be shown as ordinary text, without being
    checked. It could also hide the rest of the answer while it was being written.
- **Quotes in chats and summaries** were marked "Left-out words may change the meaning", or left out of a summary, when the
  transcript itself has an ellipsis, as in "Well... I don't use them". They are now accepted.
- **Out-of-date summaries in chats:** the model wasn't told when a transcript had changed since its summary was made, so it
  could repeat old findings. It is now told to check them in the transcript.
- **Chats with Gemini:** an answer that broke off part-way could be shown and saved as if it were finished. DeScribe now says
  that Gemini stopped before it was finished, and you can try again.
- **Desktop app:** when a chat was too long for Gemma, DeScribe suggested `/compact`, which then failed for the same reason.
  `/compact` now summarises such a chat in parts. The message also no longer suggests choosing another model for the same
  chat, which can't change its model: start a new one for that.
- **Searches in chats:**
  - An answer could say that nobody mentioned something when some sessions hadn't been searched, because they weren't
    translated yet. The model is now told which ones, and how to search them.
  - The model could see only the first five matches in a session. It can now go through all of them.
  - A search could cover no sessions at all and report no matches.
- A search result left open kept its height when a new search found it again, with empty lines under its text. A message
  that it couldn't be copied or opened stayed too.
- **HTML file:** ticking **Remember keys** when the browser's storage was full lost the key at the next reload.

## [2.0.0] - 2026-12-15

### Added

- **Desktop app: Microsoft Foundry.** If your organisation has a Microsoft Foundry resource, enter its endpoint and key
  under **Microsoft Foundry** in Settings, and tick the Claude models deployed in it: Sonnet 5.5, Opus 5.5 or both.
  **Verify** checks them all. DeScribe can then:
  - **transcribe with Microsoft's MAI-Transcribe-2.5:** choose **Microsoft Foundry** under **Transcribe with** on Setup. It
    finds the speakers, detects the language and uses your glossary. DeScribe prepares the recording on your computer
    first, and sends one longer than an hour in parts;
  - **translate, summarise and answer questions with Claude in Foundry:** choose **Sonnet 5.5 in Foundry** or **Opus 5.5 in
    Foundry** in the Translate dialog, or as a project's model.

  No ElevenLabs, Claude or Gemini key is needed, and Azure bills what you use. Transcripts and summaries made with it
  open in the HTML file too. The [privacy statement](docs/PRIVACY.md) says where your data goes.

### Changed

- **Desktop app:** Setup always shows **Transcribe with**. It used to appear only once the speech models were downloaded.

### Fixed

- **A lost connection during a chat answer with Claude** now says so at once. DeScribe used to ask the question up to three
  times, which could cost more, and then said that it couldn't read the reply.
- **A question typed in the project chat** is kept when you open another page, such as Settings, before sending it.
  It stays with the project you typed it in.
- **A refused API key** no longer makes DeScribe ask for another provider's key after you switch the project's model.
- **The chat's cost with Sonnet 5.5** was shown too high: text that Claude reads from its cache costs half of what DeScribe
  counted.
- **Times in a video whose sound starts late** are now right when you transcribe on this computer. They were too early by
  as long as the sound waits, so playing a turn started in the wrong place.

## [1.5.1] - 2026-12-05

### Changed

- **Gemini 4 Hydrogen and Gemini 4 Carbon** replace Gemini 3.8 Flash and Gemini 4 Argon. Hydrogen is now the
  Translate dialog's only Gemini model (Gemini 3.6 Flash and 3.5 Flash-Lite are gone), and the project model offers
  Hydrogen and Carbon. If you had chosen one of the old models, DeScribe switches you to its replacement. Summaries
  made with the old models still name them.

## [1.5.0] - 2026-11-30

### Added

- **Desktop app: Gemma on this computer.** After **Download Gemma** in Settings (14.4 GB from Hugging Face, for a
  computer with a graphics card), Google's Gemma 4 can translate, summarise sessions and answer questions about a
  project on the computer: choose **This computer** in the Translate dialog, or **Gemma 4 (this computer)** as the
  project's model. Nothing is sent anywhere, and no Claude or Gemini key is needed. It is slower than Claude or Gemini,
  especially on a laptop's built-in graphics. A transcript translated or summarised with Gemma opens in the HTML file
  too, and names Gemma.
- **Add to project without a summary:** untick **Summarise** in the **Add to project** dialog to save the transcript
  to the project without a key, and without sending it to Claude or Gemini. The box is ticked when the key is saved.
  **Summarise** on Output, or in Analyse mode, makes the summary later.
- **Correct a summary:** **Edit** in Analyse mode lets you type in a session's summary where it stands, as in a Word
  document: its title, synopsis, overview, respondents' details, findings and themes. Enter adds a paragraph, a theme
  or a detail; themes and quotes can be added and removed, and a quote's words are found in the transcript. Changes
  are saved to the project folder as you type, and a colleague's change to the same summary asks you to **Reload** or
  **Keep mine**. **Regenerate** replaces your changes.
- **Find and replace names:** **Find and replace…** on Output replaces a name in the transcript, for example *Anna*
  with *Participant 1*, before it is translated or added to a project. It finds whole words in any case and with or
  without accents, lists each match with its speaker, time and the words around it, and steps through them with
  **Next** and **Replace**, or changes them all with **Replace all**. It changes the version on screen, the Original
  or the English.
- **Choose the project in Add to project:** DeScribe remembers the last ten project folders on each computer. The
  dialog offers them in a **Project** list, with **Open another project…** and **New project…** beside it, and
  **Change** in Analyse lists them too.
- **Desktop app: transcribe on this computer.** After **Download speech models** in Settings (about 0.8 GB from
  Hugging Face), Setup asks whether to transcribe with **ElevenLabs** or **This computer**. On this computer the
  recording isn't sent anywhere, no ElevenLabs key is needed, and you choose the recording's language (25 European
  languages). Output shows how much of the recording is done, and
  Settings shows how long the last one took.
- **A transcript made on this computer names its models** in its details and its Word file, in the HTML file too.
- **Desktop app launch:** the DeScribe mark appears at once, and the app then opens already maximised and drawn, with
  no blank window first.

### Changed

- **Desktop app:** closing the window while DeScribe is transcribing, translating or adding to a project asks first.
- **Desktop app:** **Choose file…** opens Windows' own Open dialog.

## [1.2.0] - 2026-11-08

### Added

- **Chat settings:** the button beside the model in Analyse sets the chat's effort, how many tool calls a question may
  use, and how much it may read: Low, Medium (as before) or High. Higher settings can find more and cost more.
- **English that is out of date:** after a turn is edited, the English view marks it "Changed since translation",
  **Translate** becomes **Update English…**, which translates only the changed turns, and the export dialog says how
  many turns of the English are out of date. Summaries, the project chat and search use only English that is up to
  date, so **Summarise**, **Regenerate** and **Add to project** translate the changed turns first.
- **Technical details** under an error from ElevenLabs, Claude or Gemini: the version, the HTTP status and the
  service's own reason or request id, to paste into a problem report.

### Changed

- **Quotes with words left out** are verified only when each part has at least three words and no negation such as
  "not" is left out. Otherwise the card says **Left-out words may change the meaning** and has no **Copy**. Quotes
  are checked whenever they're shown, so some in older summaries and saved chats are now marked: **Regenerate** a
  summary to replace its quotes.
- **Project chat:** each question reads at most about 30 session summaries, besides about 20 hours of transcript.
- **Project chat:** after each step, the agent sees how many tool calls and how much reading it has left, so it can
  save its last steps for the evidence it needs.
- **Project chat:** a follow-up question costs about the same as the first. It goes on from the earlier questions and
  answers, as a reopened chat does, so the agent reads passages again when it needs them instead of sending back
  everything it read for earlier questions.
- **Run** and **Clear saved data** warn when the last transcript's latest changes aren't saved in its project yet,
  for example before **Reconnect**.
- Saving a project's brief, a transcript or a chat keeps what a newer version of DeScribe added to the file.

### Fixed

- A summary made while the brief changed is shown as out of date, with **Regenerate**. It counted as up to date.
- A translation that ran while a colleague changed the transcript was saved onto their version. The step now stops,
  and **Resume** translates the turns that changed.
- A translation no longer stops for good when the model returns nothing for a turn. That turn keeps its original
  text.
- **Try again** and **Start again** after a transcription fails or is cancelled use the ElevenLabs key now in
  Settings. They sent the key the run started with.
- When a summary is sent again because many of its quotes weren't found, the reply with the smaller share of them is
  kept. It kept the one with fewer, even when that reply had far fewer quotes.
- **Stop** in the project chat, while Claude or Gemini was being asked again after a reply it couldn't use, saved the
  start of the answer twice. The cost now also counts Claude's first attempt.
- Selecting the open chat in the **Chats** tab again shows what a colleague added to it since. It did nothing.
- A fault in DeScribe or Google's library while talking to Gemini says "Something went wrong while talking to
  Gemini". It said "Couldn't reach Gemini" and blamed the internet connection.
- A transcript that ElevenLabs returns without a language takes the one chosen on Setup. With Auto-detect, the
  language is left out: the Word file is named `… - transcript.docx` and has no Language line, and Output says
  **Original** rather than **Original ()**. The file was named `… - transcript ().docx`.

## [1.1.0] - 2026-11-01

### Added

- **More languages:** Setup's **Language** list has the 36 languages ElevenLabs transcribes most accurately, from
  Belarusian to Vietnamese. Other languages still work with Auto-detect. Every language is named in full (Spanish,
  not SPA) in the transcript, the Word file's name, the session list and the translation, and Chinese, Japanese and
  Thai originals can be searched word by word.
- **Licences:** the source is under the MIT License ([LICENSE](LICENSE)). **Settings → About → Licences** shows
  it, and the licences of the open-source software DeScribe includes.
- **Windows desktop app:** DeScribe also builds as a Windows app, the same app in its own window, packed as MSIX for
  the Microsoft Store. It calls the same three APIs, opens links in the default browser, and skips the folder-access
  prompts that Edge and Chrome show for a project folder (**Reconnect** is still needed after a restart). Its saved
  data (keys, glossary, settings, the last transcript) is its own, not shared with the HTML file, and uninstalling
  removes it. The HTML file is unchanged.
- **Compact a chat:** type `/compact` in the chat to have the model summarise it and carry on from the summary,
  optionally with what to keep (`/compact keep the quotes about charging`). The long-chat notice suggests it.
- **Chat history:** chats in Analyse mode are saved in the project folder (`chats/`) after each answer. A **Chats**
  tab next to **Sessions** lists them, yours and colleagues', the last one added to first; select one to read it and
  ask more. Asking in a colleague's chat saves a copy as yours. **Settings → Chats → Your name** sets the name on your
  chats (a made-up one until then).
- **Gemini for projects:** Analyse mode's **Model**, also shown in the **Add to project** dialog, offers Gemini 3.8
  Flash and Gemini 4 Argon as well as Claude. With a Gemini
  model, **Add to project**, **Summarise**, **Regenerate** and **Summarise all** translate and summarise with Gemini
  and ask for the Gemini key; summary files and translations record the provider. The chat works with Gemini too:
  the same searches, checked quotes and cost line.
- **Project chat:** in Analyse mode, ask Claude or Gemini about the whole project. It searches and reads the transcripts and
  summaries, then answers in English; what it searched and read, and the approximate cost, are under each answer.
  Quotes are checked against the transcript and copied with their citation (**Copy**); a quote
  that isn't found is marked and can't be copied. **Stop** ends an answer, and **New chat** starts afresh. **Chat |
  Search**, under the question box, switches the pane to the keyword search and back.
- **Add to project and session summaries:** **Add to project…** on the Output step saves the transcript in the
  project folder, translates it to English with Claude if it's German or French, and writes its summary, with the
  progress, **Cancel** and **Resume** in the actions row, then **Open summary** to read it in Analyse mode. A
  transcript in a project saves its changes back to the
  folder, and stops with **Reload** / **Keep mine** if a colleague changed it meanwhile; after a browser restart it
  asks for **Reconnect** first; if its files are deleted from the folder, **Add to project…** is offered again. In
  Analyse mode, each session shows its summary status, and selecting one shows its
  summary: synopsis, overview, respondents, research questions and themes. Each finding and theme has up to two
  supporting quotes, checked against the transcript and copied with their citation (**Copy**). **Regenerate** renews an
  out-of-date summary, **Summarise all** makes every missing one, and **Open transcript** opens the session on Output.
- **Projects:** **Analyse** on Home opens a team's shared project folder (for example in OneDrive): **New
  project…**, **Open project…**, and one **Reconnect** click per browser session. A **Brief** (name, research
  questions, context, respondent details), the **Model** for project work (Sonnet 5.5 or Opus 5.5), every session in
  the folder (newest first, picked up from colleagues when the window gets focus), and **Search transcripts** (in the
  chat pane) with **Copy** with citation; click a hit to read its whole turn, and **Show all** for every hit in a
  session. Each computer reads a transcript once and keeps its text for the next visit.
- **Home page:** DeScribe opens on Home, with **Transcribe** (Setup → Glossary → Output, as before) and **Analyse**. **Home**, at the start of the top row, returns to it. A transcription or
  translation keeps running meanwhile, and Home shows it.
- **Edit text** on the Output step: correct each turn's text in place (misheard words and names). Edits are saved
  as you type and used by the Word export. Speakers, timestamps and turns don't change, and an existing English
  translation is not updated.

### Changed

- **The name is now DeScribe**, in the app, the Word file's properties and the release file
  (`DeScribe-v<version>.html`). Saved data and project folders from earlier versions still work.
- The top row, Home, Settings and Analyse use the window's full width; in Analyse the sessions sit at the left, with
  the chat or summary centred beside them. The Transcribe steps keep their centred 80rem column (it was 60rem).
- On Output, the actions run **Edit text**, **Download .docx**, then **Add to project…**, which is now the main
  (blue) button.
- **Clear saved data** also forgets the project folder and its text cache. The folder's files are never touched.
- Gemini requests stream, as Claude's do, with an explicit thinking level. This includes translation on Output. A
  used-up Gemini quota or prepaid credit says so, and stops **Summarise all**, as a Gemini rate limit does.

## [1.0.0] - 2026-10-14

The first release: one HTML file that colleagues open in Edge or Chrome.

### Added

- **Transcription** of audio and video files with ElevenLabs Speech-to-Text (`scribe_v2`), with speaker labels and
  timestamps. Language: auto-detect, English, German or French. Optional number of speakers (1–32), and zero
  retention for ElevenLabs Enterprise plans. Recordings up to 3 GB and 10 hours.
- **Glossary** of project terms, sent to ElevenLabs as key terms. It is saved in the browser and can be copied to
  share it.
- **Output:** the transcript by speaker turn with timestamps, speakers that can be renamed, and an autosave of the
  latest transcript that Setup offers to reopen.
- **Word export** (`.docx`) of the original or the English translation.
- **Translation to English** with Claude or Gemini, on demand, with progress, Cancel and Resume.
- **Playback:** click a turn to listen from there, Follow playback, Space to play or pause, and attach the
  recording again after a reload.
- **About** (footer): where data goes, where API keys are kept, **Forget all keys**, **Clear saved data**, and the
  providers' privacy and terms pages.
- A Content Security Policy that lets the page talk only to the three API hosts.

### Known limitations

- A recording of 60 minutes or more hasn't been run against the live API yet (check V4). The request has no
  client time-out.
- Translation quality and cost haven't been measured on a real 30-minute transcript yet (check L3).
- Chrome plays some MP4 videos (AC-3 audio) with no sound and no error. Edge plays them. Converting to MP3 helps.
- WMA, WMV, AVI and AIFF recordings can be transcribed but not played in the browser.
- Only the latest transcript is kept. Two open tabs share it, and the last one to save wins.
- On a slow laptop, renaming a speaker in a 3-hour transcript takes about 0.1–0.2 s per keystroke.
- Firefox is not supported.

[Unreleased]: https://github.com/DanielBird/Describe/compare/v2.0.0...HEAD
[2.0.0]: https://github.com/DanielBird/Describe/compare/v1.5.1...v2.0.0
[1.5.1]: https://github.com/DanielBird/Describe/compare/v1.5.0...v1.5.1
[1.5.0]: https://github.com/DanielBird/Describe/compare/v1.2.0...v1.5.0
[1.2.0]: https://github.com/DanielBird/Describe/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/DanielBird/Describe/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/DanielBird/Describe/releases/tag/v1.0.0
