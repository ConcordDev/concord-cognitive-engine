# Voice — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** record a meeting, a lecture or an interview, or drop in a file, and get a transcript you can trust: real timings, named speakers, the audio one click from every line, a summary with action items, and notes you can send to the people who were there.

## 0. Intake

Voice is a standalone app (no row in `docs/SUPER_APPS_MERGE_MAP.md`, no `voice-folds.md`, no walk dossier). Lenses merged in: `voice` only. `lens-status.ts:638` still says voice is "a Studio mode"; the sort and this sheet keep it apart: a person taking meeting notes and a producer making a song are different people with different jobs. If the owner follows lens-status instead, the shelf drops from 83 to 82.

The code has the parts of Otter.ai, but they don't connect: two recorders and a third audio path, three stores, and the one path that turns an audio file into text cannot run.

| Domain / surface | Actions | Keep / merge / move / drop |
|---|---|---|
| voice, recordings: `recording-create`/`list`/`detail`/`rename`/`delete`, `segment-edit`, `highlight-toggle`, `recording-summary`, `transcript-search`, `voice-dashboard` | 10 | **Keep as the one store** (`STATE.voiceLens.recordings`, per user); add stored audio |
| voice, live: `live-start`/`append`/`detail`/`list`/`finalize`/`end` | 6 | Keep as live captions while recording; finalize writes into the one store |
| voice, `recording-summary-llm` | 1 | Keep as an opt-in button that says the transcript goes to the model |
| voice, speakers: `voiceprint-enroll`/`list`/`delete`/`identify`, `recording-auto-label-speakers` | 5 | Keep, behind a consent step for each enrolled person |
| voice, meetings: `meeting-schedule`/`list`/`cancel`/`bot-join`/`bot-finalize` | 5 | **Merge into Calendar.** Meetings come from Calendar's events; Voice keeps "record this meeting" on an event. The word "bot" goes |
| voice, sharing: `recording-share`/`unshare`, `share-detail`, `segment-comment-add`/`list`/`delete` | 6 | Keep, and give collaborators a way to actually open the transcript |
| voice, `transcript-translate`, `transcript-translations-list` | 2 | Keep as Expected, with the outside service named |
| voice, text calculators: `transcriptAnalyze`, `speakerDiarize`, `sentimentScore`, `keywordSpot` | 4 | Merge into a recording's **Talk time** panel (who spoke how long, keywords). `speakerDiarize` only reads "Speaker 1:" tags typed in text, so it is not called diarization anywhere. Sentiment drops from the first screen |
| `server.js` `register("voice", "transcribe")` (whisper.cpp), `"tts"` (Piper), `"ingest"` | 3 | Keep transcribe, rebuilt (see Fix before ship). TTS stays a platform service, not a Voice room. Ingest is rebuilt on the same path |
| `server.js` lens actions `derive-transcript-struct`, `process`, `analyze`, `summarize`, `extract_tasks` | 5 | **Drop.** They work on generic `take` artifacts; `process` records an effect name and changes no audio |
| `VoiceBoothPanel` (multitrack takes, effects rack, presets, storage estimate) | 0 | **Drop the rack; keep one recorder.** Multitrack takes and effects are Studio's job (The Booth) |
| `VoiceRepos` (GitHub repos tagged with voice topics, the Library tab) | 0 | **Drop.** A list of developer repositories is not a user's recordings |
| `VoiceActionPanel` (mint, DM, publish, ask an agent) | 0 | Keep "Save to DTUs" (private) and "Send notes"; drop the one-click public "speech metrics report" |
| `VoiceMesh`, `VoiceChat` (`voice_chat` domain, in-world spatial voice) | 0 | Not this app; they serve Concordia and are not mounted here |

Total: 47 actions counted by the sort (39 in `server/domains/voice.js`, 5 stray lens actions and 3 macros in `server.js`). **Count:** unchanged. Voice stays one app (#45 on the shelf). The meetings list folds into Calendar, which moves no lens.

**Fix before ship:**
- **Transcribing a file cannot work, and fails silently.** The Booth posts the audio as `multipart/form-data` to `/api/voice/transcribe`; the route (`routes/domain.js:1132`) passes only `req.body` to the macro, which wants `audioPath`, a file path on the server. The Booth's `handleTranscribe` returns `''` on any failure, so a failed transcription looks like silence. `voice.ingest` (the mobile "Voice Note" shortcut) passes `audio` instead of `audioPath` and then reads `transcription.text` where the macro returns `transcript`, so it can never produce text either.
- **The transcribe macro trusts a path from the caller.** `register("voice","transcribe")` runs whisper.cpp with `spawnSync` on whatever `audioPath` the request names, which blocks the whole server for the length of the run and lets a caller point it at any file the server can read. It also returns stdout and stderr joined together as the transcript (inference: whisper's log lines would land in the text). Take an owned upload id from `/api/artifact/upload`, resolve the file on the server, run it as a background job, return timed segments, and refuse in words when `WHISPER_CPP_BIN` is unset or voice is switched off.
- **No audio is kept.** A recording is text only. Booth takes save their details to generic `take` artifacts while the sound stays in a browser `blob:` URL that is gone on reload; the studio panel's "attach audio" picks a local file each time. "Click a line to jump the audio" only works in the tab that recorded it.
- **The Booth never makes a recording.** Takes live in their own store and never call `recording-create`, so nothing recorded in the Booth appears in Transcripts, search or sharing.
- **Invented timings.** `recording-create` spaces segments without a `startSec` 8 seconds apart and sets the length to the last start plus 5; `meeting-bot-finalize` adds 8. Jumping to a line then jumps to a made-up second. Untimed text must say it is untimed.
- **The meeting bot joins nothing.** `meeting-bot-join` opens a live session fed by this browser's microphone; it cannot join Zoom, Meet or Teams, and a call's other side is not heard unless the user shares the tab's audio. Call it "Record this meeting on this device".
- **Consent and where audio goes.** There is no recording notice anywhere. Voiceprints of other people are enrolled with no consent step, and a voiceprint is biometric data (inference: some US states, such as Illinois, regulate it). Live captions use the browser's `SpeechRecognition`, which in Chrome sends audio to Google's servers (inference from Chrome's behaviour) and does not exist in Firefox; neither is said. `transcript-translate` sends the transcript to MyMemory, a free outside service, and stops at 60 segments; the result's `partial` flag must be shown.
- **Sharing goes nowhere.** Collaborators are typed as raw user ids, and `recording-detail` is owner-only, so a collaborator can read the comments (`share-detail`, fixed for IDOR on 2026-07) but has no way to open the transcript, and there is no "shared with me" list.
- **Fake controls and numbers.** The Booth's effects rack (noise gate, compressor, EQ, de-esser, reverb, presets) changes state only; no audio node uses it. "Storage est." multiplies seconds by 176 bytes. `DTUExportButton domain="voice" data={{}}` exports nothing. The Booth is labelled "Descript recorder".
- **Shared chrome in the body.** `page.tsx` mounts `DepthBadge`, `RealtimeDataPanel`, `LiveIndicator`, `SessionRail` and `CrossLensRecentsPanel` inside the lens.
- **Test signal.** The capability map found that the depth harness's `process.exit(0)` can hide failures in `server/tests/depth/voice-behavior.test.js`; confirm it is fixed or rely on `voice-domain-parity.test.js` until it is.

Duplicates: two recorders (the Booth, which wraps `VoiceRecorder`, and live captions) plus the studio panel's attach-a-file, three stores (takes, recordings, live sessions), two meeting lists (here and Calendar), two transcript analysers (`VoiceActionPanel` and the Analyze view), and voice entries in Daily (`voice-entry-create`; Daily keeps journal voice notes, Voice keeps recordings you work on).

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Meeting note-taker | Otter.ai, Fireflies | Record a meeting in the room | Six people round a table, laptop open | Everyone gets the notes and their action items | Recording with audio after reload; speakers named; summary and action items emailed to attendees |
| Meeting note-taker | Otter.ai | Record a video call | Google Meet in a Chrome tab | Notes of what both sides said | Tab audio captured with the mic; the far side's words are in the transcript |
| Student | Otter for Education, Notability | Record a lecture and study from it | 75-minute class, phone on the desk | Finds "the definition of entropy" the night before the exam | Recording survives the screen locking (or says it stopped); search jumps to the moment and plays it |
| Journalist or researcher | Trint, Descript, Rev | Transcribe an interview file | A 40-minute m4a from a phone recorder | An exact quote with its timecode in the story | Upload, timed transcript, fix words, copy quote with speaker and time, export SRT and DOCX |
| Anyone with an idea | Apple Voice Memos, Just Press Record | Catch a thought on the move | Walking, phone in hand | Finds the memo by a word next week | One tap to record; title from the first words; search finds it |
| Team lead | Otter shared notes | Go over a meeting with a colleague | Colleague missed it | Colleague comments on the decision | Colleague opens the shared transcript, plays a line, leaves a comment |

Real devices and outside services: the laptop's built-in mic and a USB mic (owner, in a real meeting room); a phone recording a full lecture with the screen locked (owner, iPhone Safari and Android Chrome); Chrome tab-audio capture on a Meet call (owner); whisper.cpp on the server (owner confirms `WHISPER_CPP_BIN` is set in production); the owner's linked Gmail for sending notes; MyMemory for translation.

Won't do, said in the app: send a bot into Zoom, Meet or Teams (no integration exists); record anyone without the notice; identify someone by voice who hasn't agreed to a voiceprint; guarantee accuracy for medical, legal or court use; record phone calls. Payments wait: nothing in Voice is sold today.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Record · capture | One recorder | Must | start, pause, resume, stop, input picker, live level, elapsed time, mic plus tab audio on desktop Chrome, keeps going or says it stopped when the phone locks | none | `recording-create` **plus to build:** audio saved through `/api/artifact/upload` and linked to the recording | a 60-minute recording plays after reload |
| Record · consent | Recording notice | Must | shown before the first recording and on every shared copy; "everyone here knows" tick stored on the recording | notice text | **to build:** `consentConfirmedAt` on the recording | a recording without the tick cannot be shared |
| Transcribe · live | Live captions | Must | words as spoken, final words saved, says where the audio goes and that Firefox has none | none | `live-*`, browser `SpeechRecognition` | words finalized during a 10-minute talk all land in the recording |
| Transcribe · file | File transcription | Must | upload mp3, m4a, wav, webm up to a stated size; language; progress; honest refusal | none | `voice.transcribe` **rebuilt** on an owned upload, async, timed segments | a 40-minute m4a returns segments whose times match the audio within 1 s |
| Edit · words | Transcript editor | Must | fix words, split and merge lines, rename a speaker everywhere, highlight, undo | none | `segment-edit`, `highlight-toggle` (**add** speaker rename, split, merge) | renaming "Speaker 2" to "Dana" changes every line |
| Play · follow | Play from any line | Must | click a line to play, speed 0.75 to 2x, skip back 10 s, the playing line marked; untimed text says "untimed" | none | stored audio and real `startSec` | click line 40 plays from its stored time |
| Speakers · name | Speaker labels | Must | manual labels; auto-label from voiceprints of people who agreed; delete a voiceprint | none | `voiceprint-*`, `recording-auto-label-speakers` (**add** consent record) | a person with no consent is never matched |
| Notes · summary | Summary and action items | Must | key points, action items with owner, highlights first; AI summary opt-in and labelled | none | `recording-summary`, `recording-summary-llm` | action item "I'll send the deck by Friday" is found |
| Find · search | Search everything | Must | across all recordings, folders, jump to hit and play | none | `transcript-search` | a word said once in a 75-minute lecture is found |
| Share · people | Share with named people | Must | pick by username, read and comment, remove, "shared with me" list | none | `recording-share`/`unshare`, comments (**add** collaborator read and list) | collaborator opens, plays, comments; a stranger is refused |
| Share · notes | Send the notes | Must | email summary, action items and a link to attendees from the user's Gmail | none | **to build**, on the Gmail path Events uses | attendees receive it; "not sent" when Gmail isn't linked |
| Out · files | Export | Must | TXT, DOCX, PDF, SRT, VTT with timecodes and speakers; download audio | none | **to build** | SRT opens in VLC in sync with the audio |
| Quote | Copy a quote | Expected | selection with speaker and timecode | none | client from stored segments | pasted quote reads "Dana, 12:41: ..." |
| Meetings | Record a Calendar meeting | Expected | from Calendar's events; reminder at start | none | Calendar events; drop `meeting-*` | a Calendar event opens Voice ready to record |
| Translate | Translate a transcript | Expected | target language, partial flag shown, service named | none | `transcript-translate*` | 70-segment transcript says "first 60 translated" |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry and every sheet in this PR: not The Booth's console, VU needles and tape-red light; not The Transcript Page's newsprint and moving orange underline; not The Notebook's graph paper; not The Punch Clock's carbon blue; not Chambers' brief ribbon.

**A. The Sound Spectrograph (recommended).** The 1950s laboratory instrument that drew speech: a cabinet in putty-grey enamel with a black crackle-finish panel, a drum wrapped in pale paper, and a stylus that marks grey-black wherever the voice had energy. Every recording is a strip: the voice's own picture along the top, who spoke as bands beneath it, and the words under that. It fits each role: the note-taker sees who spoke when, the student sees where the lecture got dense, the journalist sees the exact stretch a quote came from.
- **Signature: the stylus burns in.** When the server has stored a recording's audio and its timed segments, the strip is drawn in left to right from the stored file's real frequency content (computed once, saved with the recording), line by line as the transcript arrives. A transcript with no audio or no timings gets no strip and says "untimed". During playback the stylus sits over the strip at the playing second; words are never underlined as they play.
- **Palette family:** spectrograph paper off-white, burn marks in graded greys to black, putty enamel cabinet, black crackle panel, chrome bezel; **pilot-lamp chartreuse** (the yellow-green of the cabinet's power lamp) is the only action colour, and it lights only Record, Save and Send.
- **Type:** Zilla Slab for recording titles and room names (like an instrument's printed manual), Lato for controls, Ubuntu Mono for timecodes, durations and counts (the older Ubuntu mono, not Engineering's Ubuntu Sans Mono; if the owner reads them as one family, swap in VT323).
- **Rooms:** Strips (all recordings), the open strip (transcript, speakers, summary), Record, Shared with me, Speakers (voiceprints with consent).
- **Check at pitch:** chartreuse against Code's lime "proved" (keep it yellower and on light enamel, never on graphite) and Sports' optic yellow; the strip against The Darkroom's histogram and The Booth's meters (it is a picture of the whole recording, not a live meter, and it never moves without stored audio); the word "spectral" against The Star Chart's spectral classes (no star colours, greys only).

**B. The Reporter's Notepad.** A narrow spiral pad flipped over the top, shorthand in the margin, a pencil. Signature: an action item gets a hand-boxed tick when the server extracts it from the transcript. Risk: it sits close to The Notebook (chat) and to The Galley's proofing marks.

**C. The Microcassette.** A pocket dictation recorder, tiny labelled cassettes in a drawer, a three-digit tape counter. Signature: the cassette label is typed with title, date and speakers when the server finalizes the recording. Risk: tape and a record light sit next to The Booth, and a counter reads as a live meter.

## 4. First ten minutes and defaults

First open: one large **Record** button, a smaller **Upload a file**, and a two-line notice: "Tell everyone you're recording. Live captions in Chrome are processed by Google; files are transcribed on Concord's server." The first press of Record asks for the microphone, then shows the notice tick once. No sample recording is made up. Instead the empty list offers "Try it: say one sentence", a 15-second recording of the user's own voice that shows the strip, the words and a one-line summary before their first real meeting, and can be deleted with one tap.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| Record | "<weekday> <time> recording", renamed from the first words once transcribed | mic only (phone), mic plus tab audio offered (desktop Chrome) | Strips, top | the open strip, live captions following |
| Upload a file | the file's name without extension | file transcription job | Strips, top, "transcribing" | the strip; the user can leave and come back |
| Record a Calendar meeting | the event's title | meeting, attendees from the event | Strips, folder "Meetings" | the open strip |
| New speaker | "Speaker 1", "Speaker 2" in order of first voice | unnamed | the open strip | the label, ready to rename |
| New voiceprint | the person's name typed | needs their "I agree" recorded | Speakers | the print and its consent date |

Empty states: Strips says "Record a meeting or upload a file. Nothing is shared until you share it." Search with no hits says "No recording says '<word>'." Shared with me says "When someone shares a recording with you, it shows here." A file with no speech says "No speech found in this file" instead of an empty transcript.

Selection rules: the open strip stays open while recording continues; new captions never scroll the user away from a line they are editing; the stylus follows playback but the page scrolls only when the user hasn't scrolled in the last few seconds. The site's music bar is muted while Voice records or plays.

## 5. Data, in and out, edges

Save: a busy user has 200 recordings a year averaging 45 minutes. Transcripts and segments stay in `STATE.voiceLens` (a 75-minute lecture is roughly 1,500 segments, inference); audio never goes into STATE, only an upload id. Live captions call `live-append` per final phrase, about 10 to 20 calls a minute (inference); batch them every few seconds and keep them on the device when the server is busy, saying "captions saving". Old recordings with no audio and invented timings load as "untimed, no audio" with a button to attach the original file.

| In / out path | Round-trip test |
|---|---|
| Audio file in (mp3, m4a, wav, webm) | upload, transcribe, download the audio, compare length and checksum |
| Transcript in (paste, TXT, SRT, VTT) | an SRT keeps its timings; plain text is marked untimed |
| Export TXT, DOCX, PDF | speaker names and timecodes present; opens in Word and Google Docs |
| Export SRT, VTT | opens in VLC in sync with the downloaded audio |
| Send notes by email | arrives from the user's Gmail with summary, action items and a link |
| Share with a person | they open it signed in, play a line, comment; the owner sees the comment |
| Save to DTUs | private DTU with the summary; opens from DTUs and links back |

| Job | Edge case | Test or reason |
|---|---|---|
| Record | phone locks or the tab is hidden | keeps recording where the browser allows; otherwise stops and says when |
| Record | microphone permission denied | says how to allow it; no empty recording is saved |
| Record | 3-hour session | saves audio in chunks; no single upload over the limit |
| Live | Firefox | says live captions aren't available; recording and later transcription still work |
| File | 0-second or silent file | "No speech found", nothing invented |
| File | whisper not configured | "File transcription isn't set up on this server", never an empty transcript |
| File | non-audio file renamed .mp3 | refused by the upload's type check |
| Speakers | two people with similar voices | match below the confidence threshold stays "Speaker n" |
| Share | collaborator removed | loses access at once; their comments stay, marked |
| Privacy | a second account guesses a recording id | refused for detail, audio, comments and export |
| Translate | more than 60 segments | partial result labelled, not presented as complete |

## Build plan

1. Owner picks the identity and confirms the split with Studio (no effects rack or multitrack here) and with Calendar (meetings come from Calendar).
2. Safety first: rebuild `voice.transcribe` and `voice.ingest` on an owned upload with no caller-supplied paths and no `spawnSync`; add the recording notice, voiceprint consent and the "where audio goes" lines; honest refusals in `handleTranscribe`.
3. One store: one recorder writing audio through `/api/artifact/upload` into `recording-*`; retire `take` artifacts, the Booth's rack, the `server.js` stray lens actions, the Library tab and the meeting list; thin mount with no shared chrome.
4. Real timings: whisper segments with times; untimed text labelled; old recordings marked.
5. Sharing that works: collaborator read path, "shared with me", send notes by email, exports.
6. Rooms in the chosen identity; the strip drawn from stored audio.
7. Builder walk at 390 px recording a real lecture and at 1280 px editing a transcript; then a role walk as a meeting note-taker sending notes and as a journalist pulling a timed quote from an uploaded file.

Reuse: the 39 actions in `server/domains/voice.js` and their tests (`voice-domain-parity`, `voice-lens-macros`, `voice-full-build`, `voice-summary-keypoints`), `VoiceLiveTranscribe`'s streaming, `VoiceprintEnroll` and `lib/voice/audio-features.ts`, `VoiceRecordingStudio`'s line-click playback and comments, the IDOR-fixed share checks, Piper TTS as a platform service.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
