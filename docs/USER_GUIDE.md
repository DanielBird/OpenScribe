# DeScribe: User Guide

DeScribe turns a recorded interview or meeting, in English or one of many other languages, into a transcript with
speaker names and timestamps. You can listen from any point, correct the text, translate the transcript to English, and download
it as a Word file.

DeScribe is one HTML file. It runs in your browser, with nothing to install. It uses your own API keys to send the
recording to ElevenLabs, which does the transcription. If your organisation uses Microsoft Foundry, its models can
transcribe, translate, summarise and answer questions instead: see [Microsoft Foundry](#microsoft-foundry).

DeScribe is also a Windows app from the Microsoft Store, which can transcribe on your computer: see
[Transcribe on this computer](#transcribe-on-this-computer-windows-app). It can also translate, summarise and answer
questions there, with Google's Gemma: see [Gemma on this computer](#gemma-on-this-computer-windows-app).

## 1. Get the file

1. Download `DeScribe-v<version>.html` from the team's SharePoint folder.
2. Open it:
   - **Windows:** double-click it. If it opens in another program, right-click it and choose **Open with → Microsoft Edge**
     (or Google Chrome).
   - **Mac:** right-click it (or Control-click) and choose **Open With → Google Chrome**. A double-click usually opens Safari.

Use Edge or Chrome on Windows, and Chrome on a Mac. Safari and Firefox aren't supported.

**Dark colours:** on **Settings**, under **Appearance**, choose **Dark**, or **System** to use the same as your computer. DeScribe starts
in **Light**. Text you copy with Ctrl+C and pages you print are always dark on white. Other open DeScribe tabs or windows change when
you reload or restart them.

## 2. Get your API keys

### ElevenLabs (unless you transcribe another way)

Your keys are on **Settings**: the button on Home, or at the bottom of every other page.

1. Sign in at [elevenlabs.io](https://elevenlabs.io) and open **API keys**. The link is on Settings.
2. Create a key and **restrict it to Speech-to-Text**. A restricted key can't be used for anything else if it leaks.
3. Consider setting a credit limit on the key, so a mistake can't use up your account's credits.
4. Paste the key into **ElevenLabs API key** on Settings. **Verify key** checks it without transcribing
   anything. Until it's there, Setup shows **Open Settings**.

ElevenLabs bills per hour of audio. A glossary adds about 20% to the cost. With more than 100 terms, each file is billed
as at least 20 seconds.

### Claude or Gemini (optional, for translation and projects)

You need one of these only if you want English translations, or work with projects, and don't use
[Microsoft Foundry](#microsoft-foundry) or, in the Windows app, [Gemma](#gemma-on-this-computer-windows-app).
Add the key on Settings, or when you first translate. A project uses the key of the model chosen in Analyse mode, and
asks for it when it's missing.

- **Claude:** create a key in the Claude Console ([console.anthropic.com](https://console.anthropic.com)). Spending
  limits are set in the Console.
- **Gemini:** create a key in Google AI Studio ([aistudio.google.com](https://aistudio.google.com)).

### Microsoft Foundry

Microsoft Foundry is where an organisation runs AI models in its own Azure subscription. With a Foundry resource,
DeScribe can transcribe with Microsoft's MAI-Transcribe-2.5, and translate, summarise and answer questions with
Claude, without an ElevenLabs, Claude or Gemini key. You can also use it only to transcribe, or only for the rest.

**The resource.** Whoever manages Azure in your organisation may have to set it up:
- **One resource for both.** Claude must be deployed in the same resource that transcribes.
- **The region** needs both models. In Europe, only **Sweden Central** has both. In the United States, East US, Central US
  and West US do. Microsoft's pages disagree on where Sonnet 5.5 is offered, so check that the model you want is there.
- **Claude:** deploy **Sonnet 5.5**, **Opus 5.5** or both from the model catalog at [ai.azure.com](https://ai.azure.com). Keep
  **Hosted on Azure**, the default: see [Privacy](#9-privacy). It needs a paid subscription, not a free trial.
- **MAI-Transcribe-2.5** needs no deployment. Microsoft lists it as a preview.

**In DeScribe,** on **Settings → Microsoft Foundry**:
1. In the [Azure portal](https://portal.azure.com), open the resource and its **Keys and Endpoint** page. Copy the endpoint
   into **Endpoint** (DeScribe keeps only the resource's name) and one of the keys into **API key**.
2. Under **Claude deployments**, tick each model you deployed. DeScribe can't check which model a deployment runs, and uses
   your answer for the costs it shows and to name the model in your work. One is needed even if you only transcribe: tick
   either, and ignore what **Verify** says of it.
3. If a deployment has a name of its own, type it beside its model. Leave the box empty if it's named after the model.
4. Click **Verify**. It checks **Transcription** and each model separately, and costs next to nothing.

You can then choose **Microsoft Foundry** on Setup, **Claude in Foundry** in the Translate dialog, and **Sonnet 5.5 in
Foundry** or **Opus 5.5 in Foundry** as a project's model. A model you haven't ticked is greyed out. With **Remember keys on this computer** unticked, enter the key again each time you open DeScribe: your choice stays, and
DeScribe never sends your work to another provider instead.

Everything is billed to the Azure subscription.

### Remember keys on this computer

This checkbox is under **Key storage** on Settings, and applies to all your keys.

- **Ticked:** the keys are saved on this computer until you forget them.
- **Unticked:** the keys are kept only until you close the tab, or the Windows app.

It starts ticked in the Windows app, and unticked in the HTML file.

**Keep it unticked on shared computers.** To remove one key, clear its box. To remove all keys, choose **Forget all
keys** on Settings.

**In the HTML file,** the keys are saved in this browser. Any web page you open from a file on this computer can read or
replace them.
- **If a key appears that you didn't save,** or the checkbox is ticked and you didn't tick it, choose **Forget all keys** and
  enter your own again.
- **A tab with unticked keys uses only those.** To use your remembered keys too, tick the checkbox, or open DeScribe in a new
  tab. If you enter a key with the checkbox unticked, the remembered key for that provider is deleted.
- **Unticked keys survive a reload,** but not opening DeScribe again from a link, a bookmark or the Back button.
- **The name of your Foundry resource can be replaced too.** Setup shows it: see
  [Transcribe with Microsoft Foundry](#transcribe-with-microsoft-foundry).

**In the Windows app,** the keys are saved in Windows Credential Manager, which encrypts them under your Windows sign-in.
- **Before you uninstall DeScribe,** choose **Forget all keys**. Uninstalling doesn't delete them.
- **To see them in Windows,** open **Credential Manager** from the Start menu, then **Windows Credentials**. Their names
  start with `Dtype.DeScribe/`.
- **Keys saved by version 2.0.0 or earlier** weren't encrypted. DeScribe moves them when it first starts, but traces can
  stay on the disk for a while. To be safe, create new keys with each provider, enter them, and delete the old ones there.
- **"Your organisation blocks Windows Credential Manager…"** under the checkbox means that remembered keys are saved
  unencrypted in the app's own storage instead. The checkbox then starts unticked. If you'd rather not save them that way,
  keep it unticked and enter the keys each time. If the message says that Windows can't open keys you saved before, enter
  them again.

## 3. Transcribe a recording

DeScribe opens on **Home**. Click **Transcribe**. (**Analyse** is for a team's shared folder of sessions: see
[Projects](#8-projects).) **Home**, at the start of the row at the top, takes you back. A running transcription or
translation carries on, and **Transcribe** returns you to where you were. The browser's Back and Forward buttons also
move between pages.

**Setup**
1. Choose who transcribes under **Transcribe with**: ElevenLabs, [Microsoft Foundry](#transcribe-with-microsoft-foundry)
   or, in the Windows app once its models are downloaded, [this computer](#transcribe-on-this-computer-windows-app). For
   ElevenLabs, add your key on Settings if you haven't yet.
2. Choose the recording, or drop it on the page. If a session was recorded in several files, choose them together: see
   [A session in several files](#a-session-in-several-files). Audio and video files work, up to 3 GB and 10 hours each. With Microsoft
   Foundry, the HTML file takes [fewer formats, and shorter recordings](#transcribe-with-microsoft-foundry).
3. Choose the **Project** the recording is for, so its [shared glossary](#5-glossary-tips) is used. **Open project…** and
   **New project…** are for one that isn't in the list ([Projects](#8-projects)). If it's for none, choose **No project**.
4. Options:
   - **Language:** pick it if you know it. Auto-detect works for most recordings. With an interpreter, pick the language
     that isn't English: **Add to project** then translates the transcript before summarising it. The list has the 36 languages
     ElevenLabs transcribes most accurately. Recordings in other languages work with Auto-detect, but expect more
     mistakes in the text.
   - **Number of speakers:** set it if you know it (for example 2 for an interview). It improves speaker separation.
     Not offered with several files.
   - **Zero retention:** see [Privacy](#9-privacy).
5. Click **Next**. If the browser asks for access to the project's folder, allow it.

**Glossary:** the project's terms are there already. Add what is missing (optional; see [Glossary tips](#5-glossary-tips)), then click
**Run**.

**Output**
- The page shows the upload, then the transcription time. Long recordings take several minutes. **Keep the tab
  open** until the transcript appears.
- Rename speakers under **Speakers**, for example "Speaker 1" → "Interviewer". The names are used everywhere,
  including the Word file. Click the circle beside a name to go to that speaker's first turn.
- If a turn has the wrong speaker, click the name beside it and choose another. Only that turn changes.
- If one person appears as several speakers, give them the same name under **Speakers** and click the merge icon that
  appears beside it. **Undo merge** takes its place until you leave the page.
- **Download .docx** saves a Word file. If there is a translation, you choose Original or English.

DeScribe keeps your **latest** transcript in the browser. After a reload, Setup offers it under **Last transcript**:
click **Open**. A new run replaces it, and DeScribe asks first.

### A session in several files

If an interview was recorded in several files, choose or drop them together, up to 20. DeScribe makes one transcript of them.

1. **Order the recordings** opens, with the files sorted by name. Drag them into order, or use the arrows. **Name** becomes the
   transcript's title. Click **Done**. To change it later, click **Edit order…** on Setup.
2. Click **Next**, then **Run**. The files are sent one after another, with the same options. The limits on size and length
   apply to each file, not to the whole session.
3. **Match speakers across files** opens. Each file's speakers are recognised separately, and DeScribe doesn't guess who is the same person. For each
   speaker in a later file, choose who they are, or leave **Someone new**. The play button lets you hear a line, while that recording
   is attached. Click **Done**, or **Skip** to keep the speakers apart.

**Match speakers…** under **Speakers** asks again, while there is someone left to match. **Undo matching** is there until you
merge or match again, delete turns or leave the page.

The times run on from one file to the next. Output shows where each file starts. The Word file doesn't, but lists the files.

**If a file fails,** the finished ones are kept, and **Try again** goes on from the one that failed. After **Cancel**,
**Continue** does the same. If a file can't be transcribed at all, click **Back to setup**, remove it under **Edit order…**, and run
again. Only the missing files are sent, also if you change the order.

If the language, the glossary or another option has changed, **Run** transcribes all of them again, and ElevenLabs or Microsoft
bills them again. A colleague can change a project's glossary too. Glossary says so beside **Run**. **Try again** and **Continue** on
Output still use the options and terms that the run started with. On this computer, a change to the glossary doesn't count.

**Keep DeScribe open until the transcript appears:** the finished files are lost if you close or reload it.

### Transcribe with Microsoft Foundry

Once [Microsoft Foundry is set up](#microsoft-foundry), choose **Microsoft Foundry** under **Transcribe with** on
Setup. Until then it's greyed out, and pointing at it shows **Set up in Settings**. DeScribe remembers your choice.

In the HTML file, **Resource** under the choice names the resource that your recording goes to. If it isn't yours, don't
click **Run**: enter your own endpoint again in Settings.

What's different from ElevenLabs:
- **65 languages,** with Auto-detect. Belarusian isn't one of them.
- **No Number of speakers.** Microsoft's model doesn't accept one: it works out by itself how many people speak.
- **No Zero retention.** See [Privacy](#9-privacy).
- **100 hours of audio a day** for each resource, shared by everyone who uses it. The count starts again at midnight UTC.
  Whoever manages the resource can ask Microsoft for more.

**In the HTML file,** the recording is sent as it is, in one piece:
- **Only WAV, MP3, FLAC and Ogg Opus.** Setup refuses other formats, such as an M4A or a video. Convert it to MP3 first,
  choose ElevenLabs, or use the Windows app, which converts it for you. If Setup doesn't know the ending of a file's name,
  it only warns, and DeScribe checks the file before sending it.
- **Up to 2 hours and 237.5 MB.** A WAV in CD quality reaches that in under half an hour. An MP3 is much smaller.
- **A long recording can still fail,** after the whole upload. Split it into shorter files, and
  [choose them together](#a-session-in-several-files).
- **To convert to MP3,** you can use VLC media player:
  1. Choose **Media → Convert / Save…**, add the file, and click **Convert / Save**.
  2. Choose the profile **Audio - MP3**.
  3. Under **Destination file**, choose a folder and a name that ends in `.mp3`. Then click **Start**.

  Don't use a website that converts files: it would get your recording.

**In the Windows app:**
- **DeScribe prepares the recording first.** It converts the audio on your computer, which takes a few seconds for each
  hour, and then uploads it. It needs about 115 MB of free space for each hour while it works.
- **Recordings over 1 hour go in parts,** one after the other: "Transcribing part 2 of 4…". Each part repeats a few minutes
  of the one before, so that DeScribe can recognise the speakers, and those minutes are billed too. If it isn't sure who
  someone is, they become a new speaker. Give both the same name under **Speakers**.
- **Up to 10 hours,** and no limit on the file's size.
- **Ogg Opus files** are sent whole, so a long one may fail. Convert it to MP3 or M4A.

### Transcribe on this computer (Windows app)

The Windows app can transcribe without sending the recording anywhere, using NVIDIA's speech models on your computer. You don't need a key.

1. **Download the models once:** on **Settings → Transcribe on this computer**, click **Download speech models**
   (about 0.8 GB from Hugging Face). You can leave Settings while it downloads. If it's interrupted, click it again:
   it carries on where it stopped.
2. **Choose it on Setup:** under **Transcribe with**, choose **This computer**, which is there once the models are
   downloaded. DeScribe remembers your choice. The others are still there whenever you want them.
3. Click **Next**, then **Run**. Output shows how much of the recording is done. Keep DeScribe open; you can use
   other apps meanwhile.

What's different on this computer:
- **It's slower.** Settings shows how long your last recording took (**Last recording**), so you know what to expect
  on your computer.
- **Choose the language.** There's no Auto-detect: pick the recording's language under **Options**. The list has
  the 25 European languages the models know.
- **No glossary for transcribing.** The terms are saved with the transcript and used when you translate it.
- **Up to 8 speakers.** Number of speakers and Zero retention aren't offered.
- **Ogg Opus files can't be read.** Convert them to MP3, or transcribe them with ElevenLabs or Microsoft Foundry.

**On the graphics card:** if your computer has a graphics card, Settings → **Transcribe on this computer** shows
**Run on**, with **Processor** and each card by name. **Processor** is the default. A card may be faster or slower than
the processor, depending on the computer: try one recording on each and compare **Last recording**. Under
**Timings**, **Ran on** says which one the last recording used. The first run on a card takes a few seconds longer
to start. If a card you chose isn't there (a laptop undocked from it, say), DeScribe uses the processor: **Ran on**
names the card it didn't use, and **Why** says what went wrong. It goes back to the card when the card returns, unless
you choose **Processor** meanwhile.

To free the space, click **Remove models** on Settings. Setup then goes back to ElevenLabs. Uninstalling DeScribe removes the
models too.

## 4. Correct the text

To fix misheard words and names, click **Edit text** above the transcript. The text of each turn becomes a box.
- Type your changes. They are saved as you type.
- **Enter** finishes a turn. **Escape** undoes your changes to the turn you are in.
- Click **Done** when you have finished.

Speakers, timestamps and turns stay as they are. While you edit, clicking the text places the cursor; click the
timestamp to listen.

The Word file uses the corrected text. If there is an English translation, each turn you change is marked
**Changed since translation** in the English view, and **Translate** becomes **Update English…**, which translates
only those turns.

### Replace a name

To take a person's name out of the transcript, for example to replace *Anna* with *Participant 1*, click **Find and
replace…** above the transcript. If you select the name in a turn first, it's filled in for you.
1. Type the name in **Find**. The list shows each place it's said, with the speaker, the time and the words around
   it. Case and accents don't matter (*Muller* finds *Müller*), but only whole words are found: *Anna* finds
   *Anna's* and *Anna-Lena*, not *Annabel*.
2. Type what goes in its place in **Replace with**.
3. **Replace** changes the highlighted match and moves to the next. **Next** leaves it as it is. **Replace all**
   changes every match left, after asking. There is no undo. Replace all, and replacing the last match, also take
   the name out of the word timings saved with the transcript, where it stays after **Edit text** takes it out of
   the text.

It changes the version on screen. If there is an English translation, switch to **English** and replace the name
there too. The Word file and the project get the new text, but the speaker names, the recording's file name and the
audio keep the name: rename speakers in the speaker panel. A summary made before keeps it too: replace it there as well
(*Correct a summary*), or make the summary again.

### Delete part of a transcript

To take out a section, such as small talk or something a participant wants removed, click **Delete turns…** (the bin) above
the transcript.
1. Tick each turn to delete. For a longer section, tick its first turn, then hold **Shift** and click its last one.
2. Click **Delete … turns**, then confirm. **Cancel** deletes nothing.

**Select Fillers** ticks every turn that only says something like "Yes.", "Okay." or "Mm-hmm.", in English or German. Look through
them before you delete: a "Yes." that answers a question is ticked too. Untick the ones to keep.

**There is no undo.** The turns are deleted from the original and the English, and from the project's file if the
transcript is in a project. A speaker with no turns left is removed too. At least one turn has to stay.

Some copies aren't changed: the recording, Word files you have already made, and earlier versions of a project's file that
OneDrive keeps. A summary or chat made before may still mention what was said: choose **Regenerate** for the summary.

## 5. Glossary tips

The glossary helps ElevenLabs or Microsoft Foundry spell names and terms correctly. Add words that are spoken in the recording and are
easy to get wrong:
- product and project names (`Oticon Intent`, `MoreSound`)
- people's names and places
- acronyms and jargon (`BTE`, `RIC`, `audiogram`)

Paste one term per line, or separate them with commas.

ElevenLabs only accepts terms that are under 50 characters, have at most 5 words, and don't contain
`< > { } [ ] \`. Terms that break these rules are marked **skipped** and aren't sent. Microsoft Foundry has none of these
rules, but takes at most 10,000 words in all. On this computer, ElevenLabs' rules decide which terms are used when you translate.

**A project's glossary is shared.** It's saved in the project folder, so everyone who works on the project uses the same spelling.
- Anyone can add, change or delete terms. Changes save by themselves, and colleagues get them once OneDrive has synced.
- If two of you change the list at the same time, both changes are kept. If you both changed the same term, the later one counts.
- **Clear all** clears it for everyone. There's no history to go back to.
- To remove a term, delete it in DeScribe. Restoring an earlier version of the file isn't enough: a computer that has the list open
  puts its terms back.
- OneDrive can leave a copy after a conflict, such as `describe-glossary-LAPTOP.json`, and DeScribe adds its terms to the list by itself.
  You can delete the copy once OneDrive has synced and the project has been open for five minutes on a computer that can change the folder.
- Everyone who can open the folder can read the terms, so think before you add people's names.
- If the project isn't open, click **Open "…"**. DeScribe doesn't run with another list instead.
- If your changes can't be saved before you open another project, DeScribe keeps them until you close it, and says so on every page.
  **Try again** saves them, and so does opening the project again. **Discard changes** drops them.
- If DeScribe can't read the list's file, `describe-glossary.json`, it says whether to restore an earlier version (in OneDrive,
  **Version history**) or to update DeScribe. Until then, choose **No project** on Setup to run without the terms.

**With No project,** the list starts empty, and is gone when you close DeScribe. **Copy list** copies it, to paste in again next time.

## 6. Translate to English

Use **Translate to English** on the Output step when the recording isn't in English and you need an English version.
It is also offered when the language is shown as English, since a recording in two languages, such as an interview through
an interpreter, can be taken for an English one. What is already in English stays as it is.

1. Choose Claude or Gemini, and the model. The default is fine. **Claude in Foundry** uses the Claude models in your
   [Foundry resource](#microsoft-foundry). In the Windows app, **This computer** uses Gemma (below).
2. Click **Translate**. You can keep reading and renaming speakers while it runs.
3. When it's done, switch between **Original** and **English** above the transcript.

**What is sent:** the transcript text, the speaker names and your glossary go to the provider you pick. The audio is
never sent.

If something fails part-way, **Resume** continues where it stopped. A turn that can't be translated keeps its
original text.

### Gemma on this computer (Windows app)

The Windows app can translate, summarise sessions and answer questions about a project with Google's Gemma 4, on your
computer. Nothing is sent anywhere, no Claude or Gemini key is needed, and it costs nothing. It needs a graphics card:
a laptop's built-in graphics will do.

1. **Download it once:** on **Settings → Analyse on this computer**, click **Download Gemma** (14.4 GB from Hugging
   Face). You can leave Settings while it downloads. If it's interrupted, click it again: it carries on where it
   stopped, if your network allows it. Without a graphics card, Settings says Gemma needs one, and there's no
   download.
2. **Choose it:** in the **Translate to English** dialog, choose **This computer**. For a project, choose **Gemma 4
   (this computer)** as the **Model** in Analyse mode or in the **Add to project** dialog. Translations, summaries and
   the chat then use Gemma.

Until Gemma is downloaded, **This computer** and **Gemma 4 (download in Settings)** are greyed out. If you remove
Gemma after choosing it, the project keeps Gemma as its model: **Summarise** and the chat then say Gemma isn't
downloaded, with **Open Settings**. DeScribe never sends the text to Claude or Gemini instead unless you choose them.

What to expect:
- **It's slower than Claude or Gemini,** especially on a laptop's built-in graphics. A summary of an hour's session
  there may take 5 to 12 minutes, and translating that hour longer (an estimate: it hasn't been timed on a work laptop
  yet). Keep DeScribe open; you can use other apps meanwhile.
- **The first request takes longer.** Gemma loads first, and the status says **Loading Gemma…**. It stays loaded for
  10 minutes after the last request. One request runs at a time: the next says **Waiting for Gemma…** until it's its
  turn.
- **The chat reads less per question** than with Claude or Gemini, since Gemma holds less text at once: at most about
  2 hours of transcript at High. A chat gets long sooner, so use `/compact` (see [Ask about a project](#ask-about-a-project)).
- **Graphics card:** if your computer has two, Settings shows **Run on**, to choose one. **Timings**, under it, shows
  which card the last request used and how fast it was.

To free the space, click **Remove Gemma** on Settings. Uninstalling DeScribe removes it too.

## 7. Listen along

- Click a timestamp, or the text of a turn, to play the recording from there. The turn being played is highlighted.
- **Follow playback** scrolls the transcript with the recording.
- **Space** plays and pauses, unless you are typing.

The recording isn't saved. After a reload, attach it again in the player at the bottom of the Output step.

With [several files](#a-session-in-several-files), playback goes on from one to the next, and the menu beside the player goes to
another file. The time beside the menu is the session's; the player's own is the file's. After a reload, attach the files in any order,
one or several at a time. A file you have renamed isn't recognised.

## 8. Projects

A project is a folder with every session's transcript and summary in it. It can be a local folder, or a shared one (for
example in OneDrive) that the whole team can use. In Analyse mode you can see all the sessions, read their summaries
and search them together.

**Open or create a project.** On Home, or at the end of the path at the top of Transcribe, click **Analyse**.
- **Open project…**: choose the project folder, the one with `describe-project.json` in it.
- **New project…**: choose an empty folder. To share the project, put the folder in your OneDrive (or a SharePoint
  library you sync). DeScribe writes `describe-project.json` there and opens the **Brief**.
- **Change**, at the top once a project is open: lists the other projects you've used on this computer, so one click
  opens any of them.
- The browser doesn't let you choose Documents, Desktop or Downloads themselves. Use a folder inside them.
- On a Mac, macOS may also ask whether Chrome can use the folder: allow it.

**Reconnect.** DeScribe remembers the project, and Home shows its name. Each time you start the browser again,
click **Reconnect "…"** once and allow access when the browser asks.

**Brief** (at the top): the project's name, the context (objectives, discussion guide), the research questions
(one per line) and the respondent details to look for (one per line, for example Age or Country). Summaries will
use it. If a colleague changed the brief while you were editing it, DeScribe says so: **Reload** shows their version.

If two of you changed the brief before OneDrive had synced, Analyse says that the project has two versions of it. Click
**Compare…** to see what differs, and choose the one to use. The choice counts for everyone in the project, and the other
version's file stays in the project folder.

**Model** (at the top): the model for project work. Claude: **Sonnet 5.5** or **Opus 5.5**, which costs about twice
as much. Gemini: **Gemini 4 Hydrogen** or **Gemini 4 Carbon**, which costs about 2.7 times as much.
**Sonnet 5.5 in Foundry** and **Opus 5.5 in Foundry** are the models in your [Foundry resource](#microsoft-foundry). In the
Windows app, **Gemma 4 (this computer)** runs on your computer, with no key and nothing sent
([Gemma on this computer](#gemma-on-this-computer-windows-app)). Translations and summaries for the project, and the
chat, go to that model's provider, with its key. The choice is saved on this
computer, and the **Add to project** dialog shows and changes the same one.

The **Summaries** tab lists the sessions that need a summary first, then the summarised ones under **Summarised**, each newest
recording first. A session also says if its summary is out of date, failed, waiting or being made. Click one to see its language,
length and date.
- The first time you open a project on a computer, DeScribe reads every transcript once, which can take a minute if
  the files are only in OneDrive. After that it opens quickly.
- A colleague's new session appears when you come back to the DeScribe window, once OneDrive has synced it.
- Files that couldn't be read, and copies OneDrive made after a conflict, are listed under the sessions. If a session's
  summary couldn't be read, DeScribe won't make a new one over it. If the file is damaged, delete it from the project's
  `sessions` folder first.

**Search:** under the chat's question box, switch **Chat** to **Search**. The box then searches every session, in
English and in the original language, and the hits show where the chat was. Click a hit to read its whole turn, and
click it again to close it. A session shows its first 4 hits: **Show all** shows the rest. **Chat** switches back;
your search is kept.

| Type | To find turns with |
|---|---|
| `charger night` | both words |
| `"charger by the bed"` | the exact phrase |
| `charg*` | words that start with *charg* |
| `night OR evening` | either word |
| `charger -phone` | *charger* but not *phone* |

Each hit has a copy button, which copies the whole turn (in English, if it was translated) with the speaker, the time and
the recording's name. The open button beside it opens the transcript on the Output step at that turn. **Esc** clears
the box.

**Working offline:** in File Explorer (Finder on a Mac), right-click the project folder and choose **Always keep on this device**.

### Add a session to a project

On the Output step, click **Add to project…**. The dialog names the project, or lets you open, create or reconnect
one. Once you've used more than one project on this computer, a **Project** list offers the last ten: choose one, and
**Add** opens it and adds the transcript there. That project is then the one open in Analyse.

**Summarise** (**Translate and summarise** for a transcript that isn't in English) is ticked when the project model's
key is saved. Untick it to add the transcript without a summary: no key is needed, and nothing is sent to Claude or
Gemini. While it's ticked, the dialog shows the project's **Model** (change it there if you like), and asks for that
model's key (Claude or Gemini) if it's missing. Click **Add**. DeScribe then, in the actions row:
1. saves the transcript in the project folder (the recording itself stays on your computer);
2. if **Summarise** is ticked, translates it to English with the project's model, if it's in another language and has
   no English yet, or only the turns changed since it was translated;
3. if **Summarise** is ticked, writes its summary.

You can keep reading and renaming speakers meanwhile. If a step fails, the session stays in the project and
**Resume** does what is left, with any edits you made since; **Cancel** stops, and what was saved stays saved.

From then on the header says **In <project>**, and every change you make on the Output step is saved to the project
too. Once its summary is written, **Open summary** takes the place of **Add to project…**: it shows the summary in
Analyse mode, where the chat is. Added without a summary, the session shows **Summarise** there instead, which asks for
the key if it's missing; **Summarise** in Analyse mode does the same. If a colleague changed the same transcript meanwhile, saving stops and DeScribe asks: **Reload** shows their
version, **Keep mine** saves yours over it. After you restart the browser, a change asks you to **Reconnect** first.
If the session's files are deleted from the project folder, Output offers **Add to project…** again once you come
back to the DeScribe window.

### Read a summary

In Analyse mode, click a session (or move with the arrow keys and press Enter). The summary shows a short synopsis,
an overview, the respondents and their details, what the session says about each research question, and the themes.
Each finding and theme has up to two quotes that support it.
- Each quote shows the transcript's own words. Its copy button copies it with its citation, for example `"…" — Anna,
  00:41:12, P07 – home visit, Hamburg (translated from German)`.
- A quote that no longer matches the transcript (because the text was edited) is marked **Not found** and can't be
  copied.
- The open button beside a quote opens the transcript on the Output step at the quote's turn, in English if the quote
  is a translation. Marked quotes have it too, so you can read what was said.
- **Open transcript** opens the session on the Output step, linked to the project. Attach the recording to listen.
- Summaries are written in English. To correct one, edit it (below), or correct the transcript, the speaker names or
  the brief and make it again.

### Correct a summary

Click **Edit** under the summary's title. The summary stays as it is, and you type in it where it stands, as in a
Word document: click anywhere in the text, and use the arrow keys to move through it. You can select from one part of
the summary into another, and delete, cut or type over it. Your changes are saved to the project folder as you type.
Click **Done** (or press **Escape**) when you have finished.
- **Enter** starts a new paragraph in the synopsis, the overview, a finding or a theme's description, and
  **Shift+Enter** a new line. In a name or a detail, Enter moves on; at the end of a respondent's detail it adds one.
- The buttons beside **Done** make text **bold** or *italic* (**Ctrl+B**, **Ctrl+I**; on a Mac **⌘B**, **⌘I**) and start a bulleted or numbered
  list. You can also start a list by typing `- ` or `1. ` at the start of a line. **Enter** in an item starts the next
  one, and in an empty item ends the list. **Tab** and **Shift+Tab** move an item in and out.
- **Undo** and **Redo** (**Ctrl+Z**, **Ctrl+Y**; on a Mac **⌘Z**, **⇧⌘Z**) cover everything since you clicked **Edit**, including themes, details
  and quotes you removed. Each **Edit** starts a new history.
- The research questions are the brief's, and can only be changed there. They and the respondents stay, whatever you
  select and delete: only their text is cleared. An empty finding shows "Not discussed in this session." and is saved
  with those words.
- **Add theme** adds a theme at the end, and the button beside a theme's name removes it with its quotes. A theme or
  detail left empty is removed when you click **Done**.
- A quote's words are the transcript's, so they can't be edited. The button on a quote removes it; so does **Backspace**
  when the arrow keys have stopped on it. **Add quote**, beside **Undo** and **Redo**, opens a line for a quote under the
  finding or theme you are in: paste or type the respondent's words, then click elsewhere. DeScribe finds them in the
  transcript and shows the speaker and time; words it can't find are kept and marked **Not found**. Up to three quotes
  each.
- Pasted text keeps its bold, italic and lists, and loses the rest. Text copied from a quote is pasted as text, not as a
  quote.
- With a screen reader, the summary is one text box, and the part you move into is named, for example "Finding: How do
  people charge their hearing aids".
- **Find and replace…**, beside **Edit**, replaces a name or word throughout the summary, and works as it does for a
  transcript (see *Replace a name*). It doesn't change the quotes or the research questions. To take a name out of a
  quote, remove the quote.
- If a colleague changed the summary while you were editing it, saving stops. **Reload** shows their version, and
  **Keep mine** saves yours over it.
- If your changes can't be saved when you leave the summary, DeScribe keeps them until you close it, and says so on every
  page. **Open summary** goes back to them, and **Discard changes** drops them. You can't edit another summary until then.
- **Regenerate** makes a new summary and replaces your changes. If a colleague has just changed the summary, it stops and
  loads their version first, so you can look before you try again.
- A chat that is already open keeps the summaries it started with. It says how many sessions changed; **New chat**
  uses your corrections.

### When a summary is out of date

A summary is out of date when its transcript or the project's brief has changed since it was made. It's still
shown, with **Regenerate**. If the change doesn't matter to the summary, **Dismiss** hides the notice on this computer
until the transcript or the brief is edited again. **Regenerate** is then under **Details**. If you corrected a translated transcript, Regenerate first translates the turns you
changed, so the summary and its quotes use the corrected English. **Summarise all (N)** at the top of the list makes every missing, out-of-date or failed
summary, one session at a time; it asks first, with the number of sessions and hours. A missing or wrong key, or
an exhausted quota, stops it, and so does a rate limit with a Gemini model or Claude in Foundry; any other failure is marked on that
session and the rest carry on.

### Ask about a project

With no session selected, the right-hand side of Analyse mode is a chat. Type a question about the project and press
**Enter** (**Shift+Enter** starts a new line). The model looks for the answer the way you would: it searches the
transcripts with several words and spellings, in English and in the original language, reads the passages around
what it finds, and uses the summaries for an overview. Then it answers in English.
- **Name a session:** type `@` and choose from the list, with the mouse, or the arrow keys and **Enter**. The model then
  knows exactly which session you mean and starts there, but it can still look at the others.
  - Type on to narrow the list, by title, recording file name or respondent. **Esc** closes it.
  - In the question you sent, the session's name is a button that shows its summary.
  - A session added since the chat started isn't in the list. Start a **New chat** to name it.
- **What it did:** under each answer, a line like *6 searches · 5 reads · ≈ $0.40* opens to every search and read.
- **Quotes** are checked against the transcript. A checked quote shows the transcript's own words, the speaker, the
  time and the session. Its copy button copies it with its citation. A quote marked **Not found in the transcript** isn't in the words of the turn the model pointed to, so it
  can't be copied: treat it with care. One marked **Left-out words may change the meaning** is there, but with words
  left out that could reverse it, such as a "not": check the transcript before you use it. The open button beside a
  quote shows its turn on the Output step.
- **Costs and limits:** the line under an answer gives its approximate cost, usually well under a dollar with Sonnet
  5.5. For each question the model reads at most about 20 hours of transcript and about 30 summaries, and makes at
  most 30 searches or reads, then answers from what it has. An answer that hit a limit says so. With Claude in Foundry,
  the cost is at Anthropic's standard prices. A **US Data Zone** deployment costs 10% more.
- **Stop** ends an answer at once and keeps what was written. Your next question carries on from before it.
- **Follow-up questions** carry on the conversation. Selecting a session shows its summary; **Esc** returns.
- **Chats are saved in the project folder,** after each answer. The **Chats** tab, next to **Summaries**, lists them,
  the last one added to first, with "You" or the colleague who asked. Select one to read it and go on asking; it
  carries on from its earlier questions and answers. An open chat doesn't change while you read it: select it again
  to see what was added since. In a colleague's chat, your question saves a copy as yours, and
  theirs stays as it was. **New chat**, at the top of the Chats tab, starts afresh. Your name on your chats is set in **Settings → Chats**; until
  you set one, DeScribe uses a made-up name such as "Amber Heron".
- A chat uses the sessions, the brief and the model as they were when it started or was opened: DeScribe says when
  sessions were added since, or the model changed, and when the chat is getting long.
- **Compact a long chat:** type `/compact` and press **Enter**. The model summarises the chat so far and carries on
  from the summary, so later questions are quicker and cheaper. Add what matters after it, e.g. `/compact keep the
  quotes about charging`. The earlier messages stay on screen; the summary is under **Earlier messages summarised**.

## 9. Privacy

- Your recording and glossary go **only to the service you choose on Setup**: ElevenLabs or Microsoft Foundry. The transcript
  text and glossary go to Anthropic (Claude), Google (Gemini) or Microsoft (Claude in Foundry) only when you translate. If
  you add a session to a project, its transcript is saved in the
  project folder you chose. To translate and summarise a session, its text and the project brief are sent to the
  provider chosen for the project, one of the same three. When you ask about a project, your
  question, the brief, the summaries and the transcript passages the model reads are sent to the same provider.
  Chats and the project's glossary are saved in the project folder, where everyone who can open it can read them. Nothing is sent anywhere
  else. The About section on Settings says the same and links to each
  provider's privacy and terms pages.
- **Names:** to keep people's names from Anthropic, Google and Microsoft, [replace them](#replace-a-name) **before** you
  translate or add the session to a project, since both send the text. The speaker names and the glossary are sent
  too, so rename the speakers and leave names out of the glossary. The audio and the recording's file name still
  have the names. With several files, the Word file and the project's file list each file's name.
- **Zero retention** asks ElevenLabs not to store your audio or transcript. Only ElevenLabs Enterprise plans can use
  it. With another plan, the run stops with a message that tells you to switch it off.
- Your settings and last transcript are saved in this browser. **Settings → Clear saved data** deletes them.
  Your API keys stay until you choose **Forget all keys**, also if you uninstall the Windows app.
- If you open a project, DeScribe reads and writes only the folder you chose. This browser keeps a link to it, a
  copy of the transcripts' text (so the project opens quickly), which project file the last transcript belongs
  to, and which out-of-date notices you dismissed. **Clear saved data** removes them, never the files in the folder.
- **For sensitive interviews, use the Windows app.** The HTML file shares its storage with every web page you open from a file
  on this computer, such as an attachment. Such a page can read your last transcript, the copy of your projects' text and your
  settings. While you have a project open, it can also read the project's folder, and may be able to change
  it.
  - It can also change your settings, such as the name of your Foundry resource. Your recordings, text and Foundry key would
    then go to someone else's. **Endpoint** in Settings shows the name, and so does Setup while **Microsoft Foundry** is
    chosen.
  - Don't open HTML files that you don't trust, and never in DeScribe's own tab: there they can also read or replace keys you
    didn't remember.
  - Close DeScribe when you have finished with a project. **Clear saved data** removes the transcript, the copy of the
    projects' text and the links to their folders.
- See [Remember keys on this computer](#remember-keys-on-this-computer) before you save a key on a shared computer.
- **Microsoft Foundry:** the recording and the glossary go to Microsoft, in your own resource. The HTML file sends the file as
  it is, with anything else in it, such as an MP3's title and artist, but not its name. The Windows app sends only the sound,
  except from an Ogg Opus file, which it sends as it is.
  Microsoft says it keeps neither the audio nor the transcript once it has replied. Claude in Foundry gets what Claude would.
  Anthropic operates it, also in your resource, and its data terms apply. Deployed as **Hosted on Azure**, it processes your
  text on Azure, though not always in the resource's region. Deployed as hosted on Anthropic's infrastructure, it doesn't,
  and DeScribe can't tell which you have. While Foundry transcribes, the Windows app keeps a copy of the audio on your
  computer, and deletes it afterwards.
- **On this computer** (Windows app): the recording isn't sent anywhere. With Gemma, the transcript, glossary, brief,
  summaries, questions and chats aren't sent anywhere either. Downloading the speech models or Gemma connects to
  Hugging Face, which receives the request and your computer's address, as any website does, and none of your data.

## 10. Troubleshooting

| Problem | What to do |
|---|---|
| You want to report an error | Open **Technical details** under the message, and paste its text into your report. It never contains your keys. |
| "Couldn't reach ElevenLabs / Claude / Gemini" | Check your internet connection. On a company network, a proxy may block the APIs: ask IT to allow `api.elevenlabs.io`, `api.anthropic.com` and `generativelanguage.googleapis.com`. |
| The file is too large or too long | Export only the audio (for example, download the audio of a Teams recording), or convert it to MP3. Split recordings longer than 10 hours, and [choose the parts together](#a-session-in-several-files). With Microsoft Foundry, the HTML file takes at most 2 hours and 237.5 MB. |
| "This file format can't be played in the browser" | The transcript is fine. To listen, convert the recording to MP3 and attach the copy. WMA, WMV, AVI and AIFF files can't be played. |
| A video plays with no sound in Chrome | Some MP4 videos have audio Chrome can't play (AC-3). Open DeScribe in Edge, or convert the recording to MP3. |
| "This browser isn't saving …" | The browser blocks saved data, or the disk is full. DeScribe still works, but nothing is kept after you close the tab. Download the Word file before you close it. |
| My transcript is gone | DeScribe keeps only the latest transcript. A new run replaces it, so download the Word file of each transcript you need. |
| DeScribe is open in two tabs | Both tabs use the same saved data, and the last one to save wins. Use one tab. |
| "ElevenLabs rejected the API key" | Check the key on Setup, or create a new one. |
| "Windows couldn't save your keys" | They work until you close DeScribe. Check that each box has only the key in it, then enter the key again. |
| "Windows couldn't open your saved keys" | Restart DeScribe. If it still says so, enter the keys again: they replace the ones it couldn't open. |
| "Windows couldn't protect your saved keys" | They still work. They were saved unencrypted by an older version, and DeScribe tries to move them each time it starts. |
| "Windows couldn't delete a saved key (…), so it may come back" | Open **Credential Manager** from the Start menu, then **Windows Credentials**, and remove only the entry of the key named in the message: `Dtype.DeScribe/elevenlabs`, `/claude`, `/gemini` or `/foundry`. The others are keys you still use. The message goes when you return to DeScribe. |
| "Zero retention is only available on ElevenLabs Enterprise plans" | Switch off **Zero retention** on Setup and run again. |
| "Your ElevenLabs account has no remaining credits" | Top up your ElevenLabs account, raise the key's credit limit, or enter another key in Settings. Then click **Try again**. |
| The speech models don't download: "Your network didn't allow the download from huggingface.co" | A company network may block Hugging Face. Try another network (at home, or a phone's hotspot), or ask IT to allow `huggingface.co` and `us.aws.cdn.hf.co`. |
| "The speech models aren't on this computer any more" | Click **Open Settings** and download them again, or choose **ElevenLabs** on Setup. |
| "This computer ran out of memory while transcribing" | Close other apps and click **Try again**, or transcribe with ElevenLabs. |
| "The graphics card (…) stopped while transcribing" | Click **Try on the processor** to run this recording on the processor. If it keeps happening, choose **Processor** under **Run on** in Settings, or update the card's driver. |
| Gemma doesn't download: "Your network didn't allow the download from huggingface.co" | As for the speech models: try another network, or ask IT to allow `huggingface.co` and `us.aws.cdn.hf.co`. On a network that doesn't let a download carry on, an interruption starts the 14.4 GB again. |
| "Gemma isn't downloaded on this computer" | Click **Open Settings** and **Download Gemma**, or choose Claude or Gemini. |
| "Gemma needs a graphics card, and DeScribe didn't find one" | Choose Claude or Gemini for this. If the computer has a card, update its driver. |
| "Gemma doesn't fit in this computer's memory now" | Close other programs, or wait for a transcription to finish, then try again. |
| "This is too long for Gemma on this computer" | Choose Claude or Gemini for this session. In the chat: type `/compact`, or start a **New chat**. A chat keeps its model, so to use Claude or Gemini, choose it and then start a new chat. |
| "The graphics card (…) stopped while Gemma was working" | Try again (**Try again** in the chat, **Resume** or **Regenerate** for a summary). If it keeps happening, update the card's driver, or choose another card under **Run on**. |
| "Gemma sent a reply that DeScribe couldn't read" or "Gemma had a problem on this computer" | Try again, as above. |
| "Set up Microsoft Foundry in Settings" | The endpoint, the key or the Claude deployment is missing. With **Remember keys on this computer** unticked, the key is gone each time you open DeScribe: enter it again, or tick the box if you don't share the computer. |
| "Paste the endpoint from your resource's Keys and Endpoint page" | **Endpoint** takes an address like `https://<name>.cognitiveservices.azure.com/` or `https://<name>.services.ai.azure.com/`, or just the name. It doesn't take the key. |
| "Couldn't reach your Foundry resource" or "Microsoft Foundry didn't answer in time" | Check the endpoint in Settings and your connection. On a company network, ask IT to allow `<name>.cognitiveservices.azure.com` and `<name>.services.ai.azure.com`, with your resource's name. |
| "Microsoft Foundry didn't reply" | The connection ended before the transcript came back. Check your connection and try again. If a long recording keeps failing in the HTML file, split it into shorter files and [choose them together](#a-session-in-several-files), or use the Windows app, which sends it in parts. |
| "Microsoft Foundry doesn't accept this key" or "couldn't find this resource" | Copy the key and the endpoint again from the resource's **Keys and Endpoint** page. Both must be the same resource's. Then click **Try again**. |
| "Microsoft Foundry has no deployment named …" | Type the deployment's name in Settings as it is in Foundry. If it's right, check that Claude is deployed in this resource and not in another one. |
| "Your Foundry resource refused the request" | The resource may accept only some networks, such as your office's or its VPN. Connect to it and click **Try again**, or ask whoever manages the resource. |
| Verify says "Microsoft Foundry couldn't run MAI-Transcribe-2.5" | Open the resource in the Azure portal and check that its region has MAI-Transcribe-2.5 ([the regions](#microsoft-foundry)). |
| "Microsoft Foundry can't take this format here" | The HTML file sends only WAV, MP3, FLAC and Ogg Opus to Foundry. [Convert the recording to MP3](#transcribe-with-microsoft-foundry), choose ElevenLabs, or use the Windows app. If the file's name already ends in one of these, the file itself is something else: convert it too. |
| "Microsoft Foundry couldn't read this file" | Convert it to MP3 and transcribe the copy. |
| "Microsoft Foundry couldn't transcribe this recording in one piece" | It may be too long for one request. Split it into shorter files and [choose them together](#a-session-in-several-files), or use the Windows app, which sends it in parts. If it's short, try again later. |
| "Microsoft Foundry is busy or your resource's limit was reached" | Wait a minute and try again. Claude's limits are shared by the whole Azure subscription, and low on a pay-as-you-go one: whoever manages it can ask Microsoft for more. |
| "This resource has used today's transcription hours" | Wait until the time in the message, or choose another way to transcribe on Setup. |
| "Microsoft Foundry couldn't bill your Azure subscription for Claude" | Ask whoever manages the subscription. |
| "Microsoft Foundry couldn't transcribe the recording. Try again later." | Microsoft's service failed several times, also with shorter parts. **Try again** starts that recording from its beginning, or choose another way to transcribe on Setup. |
| "Microsoft Foundry couldn't transcribe this file in one piece" | In the Windows app: the file is Ogg Opus, which DeScribe can't cut into parts. Convert it to MP3 or M4A. |
| "This computer doesn't have enough free space to prepare the recording" | Free about 115 MB for each hour of the recording, then click **Try again**. |
| "This model has no deployment" | Tick the model under **Settings → Microsoft Foundry** if your resource has it, or choose another model. A chat keeps the model it started with: to change it, start a **New chat**. |
| "This browser can't open project folders" | Open DeScribe in Edge or Chrome. On a Mac, a double-click usually opens Safari: [open it in Chrome](#1-get-the-file). |
| "This folder isn't a DeScribe project" | Choose the folder that has `describe-project.json` in it, or use **New project…**. |
| "This file is only in OneDrive and the computer is offline" | Connect to the internet, or set the project folder to **Always keep on this device**. |
| "DeScribe no longer has access to the project folder" | Click **Reconnect**, and allow access when the browser asks. |
| "The browser didn't let DeScribe use this folder" | Try again, and allow access when the browser asks. On a company computer, a browser policy may block folder access: ask IT to check the `FileSystem…` policies in `edge://policy` (`chrome://policy` in Chrome). |
