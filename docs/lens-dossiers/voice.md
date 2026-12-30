# Voice — The Sound Spectrograph dossier

## 1. Identity and approved look

Picked A — The Sound Spectrograph, maintainer 2026-12-22 17:34 ET;
final line in `~/workspace/lens-redesign/voice/APPROVED-LOOK.md`:
**"Spectrograph approved look 2026-12-22 17:35 ET."** Concept:
`concept-spectrograph.webp` (held outside repo; include in the
later PR). Putty enamel instrument panel, black header band, pale
paper strip, grey-black peaks/bands, time ruler, speaker bands,
chartreuse sole action (Record/Summarize/Comment/Enroll), one
primary per room. No tickets/terrazzo/aqua (Box Office), no
waveform-as-decoration, no masthead. Rooms once: Strips · Record ·
Shared with me · Speakers.

## 2. Product job and standalone use

Record a meeting or voice note with consent, see it as a paper
strip, read the timed transcript, highlight lines, get a labelled
summary with cue-matched action quotes, check talk time and who
agreed to what, share with a collaborator account, and enroll
speaker voiceprints only with recorded agreement. Someone who
never heard of Concord can run their meeting notes from it;
untimed transcripts are kept honestly strip-less.

## 3. Data model, provenance, and legacy preservation

Existing `server/domains/voice.js` substrate kept whole:
recordings/segments/highlights, deterministic + LLM summaries,
transcript search, live sessions, meetings, voiceprints,
shares/comments, MyMemory translation, analyze/diarize/sentiment/
keyword compute macros. Spectrograph adds `strip-board/create/
attach-audio/consent/voiceprint-enroll/shared-detail/export/
import/calendar` in the same domain file: timing provenance
(timed/untimed/live/unstated), consent records, stored-audio
reference {mediaId, peaks decoded from the actual file, duration},
talk-time/word-share derivation, transfer receipts. Legacy
recordings have timing "unstated" — board returns startSec null,
no strip claimed, because old pseudo-timecodes (8s spacing) cannot
be distinguished from real ones. Live/meeting finalize now stamps
timing "live" (real elapsed seconds). App-own files only: voice
domain, Spectrograph component, tests (lens-states contract
rewritten to the spectrograph four states), this dossier. No
shared menu/top/Home/manifest/hooks; no new font. Old panels
(booth takes/effects, transcripts, meetings, repos, analyze,
chat, mesh, recorder, studio, live-transcribe, voiceprint-enroll)
remain in tree unmounted do-not-rewire; booth take artifacts and
all voice records preserved. Export carries provenance + consent;
voiceprint vectors and audio files never travel in JSON; import
dedupes by title, names rejected rows, demotes invalid timing to
untimed, drops media references.

## 4. Honesty, privacy, and consent boundaries

- Strip drawn only from stored audio peaks or stated timecodes
  (speaker bands). No frequency spectrogram burn — no stored
  spectrum exists. Untimed = "Untimed — no audio / No strip";
  legacy = timing not stated, no strip. Peak decode failure draws
  nothing (no flat placeholder curve).
- Consent: "Everyone here knows we're recording" tick required
  before mic/upload/live/strip save, recorded with date on the
  strip; legacy strips show consent-not-recorded with a record-now
  path. Voiceprint enrollment requires the speaker's recorded
  agreement; legacy prints labelled enrolled-before-consent-record.
- Live captions disclosure before starting: browser speech
  service, Chrome may send speech to Google; typed lines stay in
  Concord. Stored audio goes to the Concord server as private
  media, stated in-room. Translation sends ≤60 lines to MyMemory,
  disclosed, partial labelled, original kept.
- Talk time only from timed segment spans, shares sum to 100 on
  that basis, overlap not measured; untimed shows word share
  labelled not talk time. Summary deterministic extractive
  (highlights/central sentences) labelled not AI; AI summary is
  opt-in and labelled, transcript sent to configured model.
  Action items are cue-matched quotes with who said them; owner
  is not assigned by Concord, no due dates invented.
- Voiceprint matching: nearest enrolled print within distance
  0.35, match score distance-derived not probability/identity
  proof; not enrolled = never matched; auto-label reports
  relabelled/unmatched and leaves unmatched labels untouched.
  Board/export never return vectors.
- Sharing adds an account id, notifies nobody, collaborator sees
  counts not the owner's id list; shared detail owner/collaborator
  only; comments notify nobody. Meeting "bot" does not join any
  external meeting — UI opens a live session in this room and
  says so. Calendar reminder records nothing by itself.
- Records owner-scoped; isolation pinned server-side.

## 5. Ecosystem connections

Counted: Calendar recording reminder via existing
`calendar.events-create` dispatch — confirmed + deduped by title +
date/time, receipt stored; absent/failed dispatch record-only.
Files via strips export download, content-verified in the walk;
import dedupe walked. Link-only, labelled, not counted: Docs
(copy notes there), Messages (nothing sent). Copy quote/notes is
clipboard only and says nothing was sent.

## 6. Unsurfaced and unbuilt, named

Booth takes/effects/transport, voice chat/mesh, repos library,
analyze sentiment/keyword/diarize panels (compute macros remain,
panels unmounted); frequency spectrogram burn; external meeting
bot joining; sending notes/share invitations; diarization from
audio alone; TTS/voice-chat domains (separate lenses/surfaces);
manifest label held for the Home pass; concept binary held for
the PR.

## 7. Verification

Pins: `server/tests/voice-spectrograph-honesty.test.js`
(consent required, increasing timecodes, talk-time 58/42=100,
untimed no strip/word share, waveform validation, legacy
unstated, voiceprint agreement + vector-free board/export,
sharing collaborator-only/isolation, export/import dedupe/
demotion/audio-not-carried, Calendar confirm/dedupe/impossible
date) plus checkpoint-10 standing pins (strict non-string/
over-long/boolean refusal atomic on strip-create segments/
consent/voiceprint, import cap/non-string rows reconciling to
total, Calendar stale-receipt heal exactly-one, generic export
provider own strips/meetings/voiceprint names once with vectors
and collaborator identities excluded, raw state leg excluded).
Frontend pins in `voice-spectrograph.test.tsx` incl. every call
an inlineError spec, rewritten `voice-lens-states.test.tsx`
four-state contract (incl. main's one-record-button intent in
Spectrograph form: Record room owns recording, no floating
Start recording), voice-full-build green unmounted.
Figma-refine pass (10/50): archetype NEW "Capture Transcript &
Consent"; Figma section 10 gated on Starter MCP limit (refused
2026-12-28 checkpoint-10, no retry) — saved one-shot
`~/workspace/lens-figma-refine/voice/figma-call1-voice.js`.
Archive dd621c52e applied 3-way; main deltas (responsive header,
booth floating-record hide) were in the replaced shell, intent
preserved. Proof exact final: server voice suites 71/71,
frontend related 17/17, live TEST walk 20/20 with second
collaborator account (consent gate, timed 58/42, untimed
no-strip word share, stored-audio peaks + click-seek, live
finalize 84/16, meeting + Calendar events-search 1/1, export/
import verified, generic export strips once no vectors,
fresh-load true-390 every room overflow 0, zero page errors),
screenshots + walk log in `~/workspace/lens-figma-refine/voice/`.
Mic/voiceprint-sample/captions not walked headless (no mic;
gates pinned, upload/typed paths walked). Full tsc CI-owed.

## 8. Product Standard classification

**Not ready.** Local held build only. Readiness requires a later
push choice after the Home/stack clears, maintainer merge + deploy,
and an independent live second walk on desktop plus fresh-load
390px. Until then: built and proven locally, nothing more claimed.

## Pass 2 — audit 7–10 send-back fixes (2026-12-28)

- Legacy consent/vector P1s closed: `recording-create` and legacy
  `voiceprint-enroll` now require recorded consent confirmation (note
  kept on the record); vectors are number-only strict and never
  returned by create/detail/rename/segment-edit/live/meeting/board/
  export — only `hasVector`. No invented segment timecodes or
  duration: untimed/unstated segments carry `startSec: null`,
  duration is stated or null, live finalize uses last stated second.
- `recording-delete` withdraws the share in the same act; ghost
  shares are pruned and refused on detail/comment paths; comments
  must name a real segment.
- Audio attach verifies stored-media ownership server-side
  (arbitrary/other-owned ids refused), waveform/duration are
  number-only strict, and the claim is honest: peaks decoded in the
  browser, ownership verified, peaks not re-decoded server-side.
- Collaborators resolve to real accounts by id or username
  (ghosts/objects/>50 refuse the whole share atomically).
- Import is nested-strict; summary/consent are whitelisted so a
  vector can never ride board/export.
- `live-start`/`meeting-bot-join` require server-side consent;
  meeting `autoRecord` defaults false and opting in needs consent;
  strip mode, timed startSec and calendar time are strict;
  unverifiable Calendar receipt is not confirmed, no duplicate.
