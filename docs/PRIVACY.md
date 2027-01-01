# DeScribe privacy statement

*Last updated: 28 December 2026*

This statement explains what personal data DeScribe handles, where it goes, and how you control it. It covers the
DeScribe desktop app from the Microsoft Store and the single-file version that runs in Edge or Chrome. DeScribe is
published by Dtype ("we", "us").

## In short

- **We don't collect your data.** There is no DeScribe server or account, and no analytics or advertising. The app
  sends nothing to us.
- **Your recordings and transcripts go to the AI providers you choose.** The app sends them straight from your
  computer to ElevenLabs, Anthropic, Google or your own Microsoft Foundry resource, using API keys that you supply.
  Their own terms and privacy policies apply to that data.
- **Or your recordings stay on your computer.** In the desktop app, you can choose to transcribe on your computer
  instead of with ElevenLabs or Microsoft. The recording is then not sent anywhere. The speech models this needs are
  downloaded from Hugging Face when you ask for them.
- **Or your transcripts stay on your computer too.** In the desktop app, you can choose Google's Gemma model, which
  runs on your computer, to translate, summarise and answer questions. Your transcripts, summaries and chats are then
  not sent anywhere. The model is downloaded from Hugging Face when you ask for it.
- **Everything else stays on your computer** or in a project folder that you pick, and you can delete it at any time.

## Personal data DeScribe handles

DeScribe works with whatever you give it. Recordings and transcripts often contain personal data: people's voices,
names, and anything said in a conversation. DeScribe handles:

| Data | Where it goes |
|---|---|
| **Audio and video recordings** you choose to transcribe | Sent to ElevenLabs for transcription, or to your Microsoft Foundry resource if you choose it. In the desktop app, you can also transcribe on your computer, and then it isn't sent anywhere. Not saved by DeScribe, apart from a temporary copy in the desktop app while Microsoft Foundry transcribes ([below](#data-stored-on-your-computer)). If a session has several recordings, each is sent by itself. |
| **Glossary terms** (for example names and product terms) | Sent to ElevenLabs or Microsoft, whichever transcribes, with each recording, and to Anthropic, Google or Microsoft when you translate (not with Gemma, which runs on your computer). A project's glossary is saved in its folder, where everyone who can open the folder can read it. Terms for a recording without a project are kept only until you close DeScribe. The terms used for a recording are also saved with its transcript, also when you transcribe on your computer. |
| **Transcripts** (the text, speaker labels, timestamps and the recording's file name; for a session of several recordings, its name and each file's name) | The last transcript is saved on your computer. While a session of several recordings is being transcribed, the finished ones are kept in memory only, until the transcript is made, you replace or remove the recordings, or you close DeScribe. Sent to Anthropic or Google only when you translate or analyse it with Claude or Gemini, and to Microsoft Foundry only when you do so with Claude in Foundry; with Gemma, in the desktop app, not sent anywhere. Of several recordings, their file names aren't sent with it, only the session's name, which starts as the first file's. Saved in your project folder if you add it to a project. |
| **Project briefs, summaries, questions and chats** | Sent to the provider chosen for the project (Anthropic, Google or Microsoft) when you analyse a project or ask about it, or, with Gemma chosen in the desktop app, not sent anywhere. Saved in your project folder. |
| **Your name** (optional, in Settings) | Saved on your computer, and shown on the chats you save in a project. If you leave it empty, DeScribe uses a random name. |
| **API keys** for ElevenLabs, Anthropic, Google and Microsoft Foundry | Sent only to the provider each key belongs to, to sign your requests. Saved on your computer only while **Remember keys on this computer** is ticked, as it is from the start in the desktop app: there, in Windows Credential Manager ([below](#data-stored-on-your-computer)). |

DeScribe doesn't collect your location, contacts, device identifiers, usage statistics or crash reports.

## How DeScribe uses personal data

DeScribe uses this data only to do what you ask it to: transcribe a recording, show and play the transcript,
translate it, summarise and search a project, answer your questions about a project, and export a Word document. It
doesn't use your data for advertising, profiling or any other purpose.

## Who receives your data

DeScribe connects only to these five services, and to the last one only from the desktop app. It connects to Microsoft
Foundry only if you set it up, and to Hugging Face only to download the speech models or Gemma, when you
ask it to. It sends Hugging Face none of your data.

| Provider | Receives | Privacy policy | Terms |
|---|---|---|---|
| ElevenLabs (speech to text) | Recordings and glossary | [elevenlabs.io/privacy-policy](https://elevenlabs.io/privacy-policy) | [elevenlabs.io/terms-of-use](https://elevenlabs.io/terms-of-use) |
| Anthropic (Claude) | Transcript text, glossary, project briefs, summaries, questions and chats | [anthropic.com/legal/privacy](https://www.anthropic.com/legal/privacy) | [anthropic.com/legal/commercial-terms](https://www.anthropic.com/legal/commercial-terms) |
| Google (Gemini) | Transcript text, glossary, project briefs, summaries, questions and chats | [policies.google.com/privacy](https://policies.google.com/privacy) | [ai.google.dev/gemini-api/terms](https://ai.google.dev/gemini-api/terms) |
| Microsoft (Microsoft Foundry) | For transcription: your recordings (from the desktop app, only their sound) and the glossary. For Claude in Foundry: transcript text, glossary, project briefs, summaries, questions and chats, which Anthropic processes too ([below](#microsoft-foundry)). | [privacy.microsoft.com](https://privacy.microsoft.com/privacystatement) | [azure.microsoft.com/support/legal](https://azure.microsoft.com/support/legal/) |
| Hugging Face (desktop app only, the speech models' and Gemma's downloads) | The download request and your computer's IP address, as any website does. None of your recordings, transcripts, keys or settings. | [huggingface.co/privacy](https://huggingface.co/privacy) | [huggingface.co/terms-of-service](https://huggingface.co/terms-of-service) |

You (or your organisation) hold the account and API key with each provider, so the data is processed under your
agreement with that provider. That includes how long the provider keeps it and whether it may use it to improve its
services. These rules differ between providers and plans. For example, on the Gemini API's free tier, Google may use
what you send to improve its products, and people may read it, so Google asks you not to send personal information
there. In the EEA, Switzerland and the UK, Google's paid-tier rules on using your data apply to free use too. Check
your provider's terms before you send recordings of other people.

**Transcribing on your computer** (desktop app only): when you click **Download speech models** in Settings, the app
downloads two NVIDIA speech models, about 0.8 GB, from Hugging Face. They are files of data, not programs, and they
make no connections. When you choose **This computer** on Setup, your recording is read and transcribed on your
computer, and nothing about it leaves your computer. DeScribe writes no copy of the recording while it does this.
NVIDIA, which made the models, receives nothing.

**Gemma on your computer** (desktop app only): when you click **Download Gemma** in Settings, the app downloads
Google's Gemma 4 model, about 14.4 GB, from Hugging Face. It is a file of data, not a program, and it makes no
connections. When you choose **This computer** in the Translate dialog, or Gemma as the project's model, the
transcript text, glossary, brief, summaries, your questions and chats are read and written on your computer, and
nothing about them leaves it. Google, which made the model, receives nothing.

**Zero retention:** on Setup you can ask ElevenLabs not to store your audio or transcript. ElevenLabs offers this
only on Enterprise plans. On other plans, ElevenLabs refuses the request and DeScribe asks you to switch Zero
retention off.

We never receive your data, so we can't sell, rent, share or disclose it.

### Microsoft Foundry

Only if you enter your own (or your organisation's) Microsoft Foundry resource in Settings.

**Transcription:** when you choose **Microsoft Foundry** on Setup, DeScribe sends the recording and the glossary to
Microsoft's MAI-Transcribe model through that resource. It doesn't send the recording's file name.
- **The desktop app** converts the audio on your computer first, and doesn't send the picture of a video. (An Ogg Opus
  file is sent as it is.)
- **The single-file version** sends the file as it is, so anything else in it goes too, such as an MP3's title, artist or
  cover picture.

Microsoft says that it doesn't store the audio or the
transcript after it has replied, and that it processes them in the resource's region or data zone. To tell speakers
apart, it extracts characteristics of their voices, and discards them when it has finished
([Microsoft's page on speech data](https://learn.microsoft.com/azure/foundry/responsible-ai/speech-service/speech-to-text/data-privacy-security)).

**Claude in Foundry:** when you choose it to translate, summarise or answer questions, the text goes to the Claude model
deployed in that resource. Anthropic, not Microsoft, operates that service. It processes your text as an independent
processor, and its [commercial terms](https://www.anthropic.com/legal/commercial-terms) and data terms apply as well as
Microsoft's
([Microsoft's page on Claude's data](https://learn.microsoft.com/azure/foundry/responsible-ai/claude-models/data-privacy)).
Where that happens depends on how Claude was deployed, which DeScribe can't see:
- **Hosted on Azure** (the default): your text is processed on Azure, and anything kept, such as content flagged for a
  safety review, is stored there. Anthropic keeps records without your text, such as usage, billing and safety scores,
  on its own systems outside Azure.
- **Hosted on Anthropic's infrastructure:** your text is processed there, which may be outside Azure.
- Either way, it isn't tied to the resource's region. A US Data Zone deployment runs in the United States, and a Global
  one can run in other countries.

Whoever manages the resource can tell you how Claude was deployed.

## Data stored on your computer

- **The desktop app** keeps its data in its own storage in your Windows user profile. Uninstalling DeScribe deletes
  it, but not your API keys (below).
- **The single-file version** keeps its data in your browser's storage for that file.

This storage holds your settings, name, last transcript, links to your recent project folders, and a copy of
your project's transcript text so it opens quickly. If you used an earlier version, it may still hold the glossary you saved
there, which DeScribe no longer uses, until you choose **Clear saved data**. **In the single-file version, other web pages that you open from files
on your computer can read all of it:** see [Security](#security).

**API keys** are saved only while **Remember keys on this computer** is ticked. It starts ticked in the desktop app, and
unticked in the single-file version. Unticked, keys are kept only until you close the app or the browser tab, or
go to another page in that tab.
- **The desktop app** saves them in Windows Credential Manager, which encrypts them under your Windows sign-in, on this
  computer only. **Uninstalling DeScribe doesn't delete them:** choose **Forget all keys** in Settings first.
- **If your organisation blocks Credential Manager,** the checkbox starts unticked. Ticked, the desktop app saves them
  unencrypted in its own storage instead, and Settings says so. Uninstalling deletes them there.
- **The single-file version** saves them unencrypted in your browser's storage.

**The speech models and Gemma**, if you downloaded them, are kept in the desktop app's own storage too, with the time
the last transcription on your computer took. **Remove** in Settings deletes them, and uninstalling DeScribe does
too.

**A copy of the recording's audio** is kept in the desktop app's own storage while Microsoft Foundry transcribes it,
about 115 MB for each hour. Of several recordings, it keeps one at a time. DeScribe deletes it when the transcription finishes, fails or is cancelled, and when you
close the app. If the app stops unexpectedly, the copy is deleted the next time it starts. The single-file version makes
no copy.

**Project folders** are ordinary folders that you choose, for example on OneDrive or SharePoint. DeScribe saves
transcripts, summaries, chats and the project's glossary there. Anyone who can open the folder can read them, so choose a folder that only
the right people can access.

**Word documents** that you export are ordinary files on your computer.

## How to see, export and delete your data

- **Settings → Forget all keys** deletes your saved API keys, also from Windows Credential Manager.
- **Settings → Clear saved data** deletes your settings (including your name and the name of your Microsoft
  Foundry resource), last transcript, the link to your project, the copy of its text and the list of out-of-date
  notices you dismissed, all from this computer, and a glossary saved by an earlier version. It doesn't touch your project folder, the speech models or Gemma.
- **Settings → Transcribe on this computer → Remove** deletes the speech models.
- **Settings → Analyse on this computer → Remove Gemma** deletes Gemma.
- **Your project folder** is yours to manage. Delete or move its files as you would any others.
- **Uninstalling** the desktop app deletes what it keeps in its own storage. It doesn't delete API keys in Windows
  Credential Manager, your project folders or the Word documents you exported.
- **Data held by a provider:** providers keep it under your agreement with them. To see or delete it, use your
  account with the provider or contact them, using the links above. If your organisation holds the account, ask your
  organisation.

## Cookies and similar technologies

DeScribe doesn't use cookies, tracking pixels or any other tracking technology. It uses local storage on your
computer only to remember the data listed above.

## Artificial intelligence

DeScribe uses AI models from ElevenLabs, Anthropic and Google to transcribe, translate, summarise and answer
questions. Through Microsoft Foundry, it can transcribe with Microsoft's MAI-Transcribe, and do the rest with Claude. In the
desktop app it can also transcribe with NVIDIA's speech models (Parakeet and Nemotron Diarization), and translate,
summarise and answer questions with Google's Gemma 4. Those run on your computer.
AI output can be wrong. Check transcripts, translations and summaries before you rely on them, especially
names, numbers and quotes. We don't train AI models, and DeScribe doesn't send your data to us for that purpose.

## Security

DeScribe sends data to the providers over encrypted HTTPS connections, and its content security policy blocks
connections to any other address. For Microsoft Foundry, the policy allows the two Microsoft domains that all Foundry
resources use; DeScribe connects only to the resource named in Settings. The desktop app downloads the speech models
and Gemma over HTTPS from fixed addresses on Hugging Face that are built into the app, and checks each file before using
it. API keys are never written to logs, web addresses or error messages.

**Remembered keys:**
- In the desktop app, Windows Credential Manager encrypts them, so someone who copies your files or takes the disk can't
  simply read them. It doesn't protect them from other programs that you run on the computer. If your organisation blocks
  Credential Manager, they aren't encrypted.
- Versions 2.0.0 and earlier of the desktop app saved keys unencrypted. The update moves them, but traces of the old
  copies can stay on the disk for a while. To be safe, replace those keys with new ones at the provider.
- In the single-file version, any other web page you open from a file on your computer can read or replace them. With a
  replaced key, your recordings or text would go to someone else's account with the provider.
- If you share a computer, untick **Remember keys on this computer**. In the single-file version it starts unticked.

**The single-file version and other files:** browsers give all web pages opened from files on your computer the same
storage. A harmful one, such as an attachment, could therefore:
- read your last transcript, the copy of your projects' transcript text and your settings, whether or not
  **Remember keys on this computer** is ticked;
- change your settings, such as the name of your Microsoft Foundry resource. Your recordings, text and Foundry key would then
  go to someone else's resource. **Endpoint** in Settings shows the name, and so does Setup while **Microsoft Foundry** is
  chosen;
- read the files in your project folder while DeScribe has it open, without asking you. We haven't ruled out that it could
  change them too;
- read or replace keys that you chose not to remember, if you open it in the same tab as DeScribe.

Don't open web pages from files that you don't trust. **For sensitive interviews, use the desktop app:** its storage is
separate from your browser's.

## Where your data is processed

The providers may process your data outside your country, including in the United States. Their privacy policies
describe where they process data and how they protect it when they move it across borders. For Microsoft Foundry, see
[above](#microsoft-foundry).

## Children

DeScribe is a work tool and isn't meant for children to use.

## Microsoft Store, Windows and browsers

Microsoft handles installing and updating the desktop app, and DeScribe runs in Microsoft Edge WebView2. Microsoft
processes data for these services under the [Microsoft privacy statement](https://privacy.microsoft.com/privacystatement),
not under this statement. Depending on your Windows diagnostic data settings, Microsoft may share install and crash
reports for the desktop app with us through the Microsoft Store.

The single-file version runs in Edge or Chrome, which handle data under their own privacy statements.

## Changes to this statement

When DeScribe's handling of data changes, we'll update this statement and the date at the top. If a change means
your data goes somewhere new, the app's Settings → About section will say so too.

## Contact us

If you have questions about this statement or about DeScribe, email daniel@dtype.app.
