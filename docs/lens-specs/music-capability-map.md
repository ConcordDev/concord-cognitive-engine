# Music lens — capability map (backfill, 2026-07-11)

## Reviewed release pilot (off by default)

This is the **Music-only** implementation slice of #3342, not a platform-wide
rights guarantee. Apply migrations `546_dtu_music_products.js` and
`547_music_review_appeals.js` before starting.
`CONCORD_DTU_MUSIC_PILOT=1` is for an isolated pilot instance, not a production
cutover. The flag changes which catalogue is visible: unreviewed releases are
excluded from Music discovery and new sales; existing buyers can still open
their library. Turning it off restores the legacy publication path, **not** a
rollback of existing reviews, receipts or ledger entries. Never roll down a
database holding actual receipts. Secured member imports now start private
regardless of the pilot switch. Local/public and administrative import
exceptions are not a rights-review mechanism.

1. In **For artists**, upload tracks, add credits and save. Supply the private
   case reference from the review team, open **Preview buyer terms** to check
   the saved price, tracks, permissions and version, then sign and submit. The case must cover
   the recordings, any artwork, contributors, remix parents, public preview,
   streaming and price. The server binds the authenticated account to those
   terms; the declaration alone grants nothing. Changing terms requires a
   fresh review. A published reviewed release is immutable.
2. **Private operator procedure:** on a trusted host, from `server/` with
   `DB_PATH` pointing at the migrated database, run
   `node scripts/review-music.mjs queue` and `node scripts/review-music.mjs show ID`.
   Do not paste case details into public issues or logs. Check the human's
   identity, representative authority and evidence outside Concord. Only with
   permission for reference matching, use `node scripts/review-music.mjs compare ID REFERENCE_ID`.
   The optional comparison uses exact hashes and the first minute's loudness
   contour (FFmpeg). A correlation is not proof, an absent match is not clearance,
   and short or constant audio may return no score. There is no automatic strike.
3. `node scripts/review-music.mjs decide ID` reads JSON on stdin. Fields:
   `reviewer` (independent operator ID), `decision` (`hold`, `deny`, or `allow`),
   and private `reason`. Approval also requires `identityChecked: true`,
   `rightsChecked: true`, and `expiresAt` (future Unix milliseconds).
   This is a privileged database tool, not an identity provider. On hold,
   denial or expiry, the artist can submit one private appeal reference per
   decision in **For artists**. An appeal never restores distribution on its
   own. `queue` shows `appealed_at` for unresolved appeals and `show ID` retains
   the evidence history. Record a subsequent decision on the same case. Reload the
   editor to see the decision, then publish. A hold or expiry stops new
   distribution, not an existing customer's listening license.
4. The buyer confirms the displayed version. Publication and checkout read and
   hash the stored recordings and artwork. A missing file or digest mismatch
   blocks fulfillment. Remix reviews pin source versions and recheck upstream
   decisions and remix grants. The existing royalty calculation
   supplies the allocations; debit, credits, receipt and per-track listening
   grants commit together. Reopen from **Purchased**, even after withdrawal.
   Withdrawn releases leave public media discovery. The media delete action
   refuses recordings with listening receipts, and streaming rejects missing
   or changed recording bytes instead of serving a replacement.
   The release page saves the current purchased track position in ten-second
   increments during playback. Corpus exports carry receipt references, not
   a portable right to play, remix or resell. Re-import reports references
   awaiting issuer confirmation; it never grants access. The editor separates
   legacy gross estimates from reviewed ledger credits.
5. On a reviewed release, opt in to share listening days. Unchecking removes
   the participant mapping and observations. `node scripts/review-music.mjs retention`
   reports eligible and returned participants at D7/D30 after full UTC days.
   It counts explicit release-page plays past the paid preview, or 30 seconds
   for full streams, once per participant per day. The segment is the first
   qualifying listen's purchase status. No rows means no mature cohort.
   Client playback reports are descriptive, not proof of human engagement.

**Do not widen yet.** Require approved legal text, staffed review, retention and
appeal procedures, and clearance for reference material. Verify alternate
publishers, raw artifact delivery, personal takedowns, transferable licenses,
issuer confirmation, and non-Music bundle/receiver paths separately. The pilot
does not implement cross-instance grant verification, automatic identity checks,
or a universal action-aware picker. Run the first-time-user study and wait for
mature cohorts before expanding beyond Music.

> **Liner Notes redesign (2026-11-19, `docs/LENS_REDESIGN_PLAYBOOK.md`).**
> Baseline experience when the review pilot is disabled.
>
> - **A real indie music platform.** Artists upload songs (each measured in
>   the browser: tempo `lib/music/analyze.ts`, key, BS.1770 loudness, or left
>   blank), gather them into a single / EP / album with cover, liner note,
>   credits and a Concord Coin price, and publish
>   (`server/domains/music-releases.js`). Publishing mints a release DTU and
>   lists it through `marketplace.list`; buying runs the unchanged
>   `marketplace.purchaseWithRoyalties` (95% creator pool, 5% platform,
>   royalties up the remix lineage) and entitles the fan to every track's
>   full stream through the existing paywall. Artists can stream in full or
>   preview-until-bought.
> - **Artist pages** are public by username (or an opaque key, never a raw
>   account id): follow, top songs by real plays, discography with prices,
>   bio and links. Listen Now (new from followed artists, new on Concord, a
>   daily mix), Search (catalogue plus "from the open web" ingestion),
>   Library (purchases, saved songs, playlists, recently played, Replay,
>   Sound: EQ and karaoke) and For Artists (releases, editor, earnings,
>   profile).
> - **Playback** runs on the platform's single player (the global Now
>   Playing bar), so music continues across lenses; each start is counted
>   once per listener per 30 s (`release-play`).
> - **Money fixes found on the way (owner-approved):** the marketplace
>   purchase path now reads the ledger balance (coin-purchased CC was refused
>   as balance 0), royalties to real accounts are paid not escrowed, and the
>   wallet balance endpoint reads the ledger too. Publishing persists the
>   cover's public flip and the release DTU's licence (they were in-memory
>   only and broke after a restart).
> - **Retired:** the 2,500-line `MusicWorkspace` and its welded panels
>   (session view, arrangement sketch mount, parity wall, upload flow that
>   stamped fake BPM 128 / key "Am" / -14 LUFS and artist "You"). Still
>   mounted elsewhere: `NowPlayingBar` (shell), `MusicLibraryPanel` and
>   `MusicRadioPanel` (panel registry). Macros not surfaced in the lens are
>   listed in the follow-up issue.
> - **Grades:** `grade-ux-polish --honest` music = polished, 0
>   anti-patterns; `detect-lens-stacking` music = 0 (was heavy).

## What this lens actually is

An Apple-Music/Spotify-parity streaming app over the `music` domain
(`server/domains/music.js`, 1,987 LOC, 79 macros; plus 5 DAW-export macros
registered inline in `server.js`: analyze/render/publish/export_stems/
generate_arrangement — a separate legacy cluster). The real app lives in
`components/music/MusicStreamingSection.tsx` (a 6-tab hub — Library, New
Releases, Now Playing, Radio & DJ, Stats & Discover, Pro Suite), mounted
from `app/lenses/music/page.tsx` (2,217 LOC). `MusicParityPanel.tsx` (902
LOC) is the Pro Suite tab carrying a 17-feature Spotify-parity backlog
(jam-sync, collab-edit, share cards, stream analytics). 16 component files
total under `components/music/`, ranging from `AlbumView.tsx` (113 LOC) to
`MusicParityPanel.tsx` (902 LOC).

This lens had a "Wave 0a flagship" rebuild in an earlier wave of the
Frontend Rebuild Program (commit `82eb753b`, 2026-07-09) — before the
`docs/lens-specs/*-capability-map.md` doc convention existed generally,
though this particular rebuild *did* leave behind its own scoped checklist
doc, `docs/lens-specs/music-parity-checklist.md`, which this capability
map supersedes/complements. That checklist doc is itself honest about
scope — see the finding below.

## Finding — 7 parity gaps closed, real; 3 fake-data spots are STILL LIVE, not fixed

The Wave 0a commit closed 7 scoped Apple Music parity items, all verified
real in current code:

1. **Generic "Music Analysis" strip retired** — the dead 4-button
   `handleAction`/`actionResult` strip was deleted; `MusicActionPanel.tsx`
   (241 LOC) now covers the same 4 macros (`bpmAnalyze`/`keyDetect`/
   `chordProgress`/`setlistPlan`) as a purpose-built panel.
2. **Collaborative playlists** — `playlist-create` accepts `collaborative`
   (`server/domains/music.js:400`); `MusicLibraryPanel.tsx` threads a
   Collaborative checkbox into the create call. Cross-user resolution
   (`findAnyPlaylist`/`findTrackAnyUser`, `music.js:313-320`) is real.
3. **jam-sync** — `server/domains/music.js:1530` had zero callers before;
   `MusicParityPanel.tsx`'s SocialTab now runs a real 6s poll pushing/
   pulling host playback position, with a visible "● Synced" state.
4. **Queue play-next / clear / reorder** — real: `queue-add`'s `next`
   param, `queue-clear`, and reorder-via-clear+re-add (no new macro
   invented for reorder, an honest implementation choice).
5. **3 zero-caller macros wired** — `track-detail` → a clickable-row
   detail modal in `MusicLibraryPanel.tsx`; `liked-songs` → a collapsible
   section in the same file; `top-artists` → a section in
   `MusicStatsPanel.tsx`.
6. **Device-transfer honestly relabeled** — `device-transfer`
   (`music.js:1274`) only flips a local `active` flag with no real
   cross-session handoff; the UI copy was changed from "Cross-Device
   Handoff"/"Transfer" to "Playback Devices"/"Set active" rather than
   implying a capability that doesn't exist.
7. **New Releases surfaced** — `music.feed` (`music.js:1779`, real Apple
   marketing-RSS ingestion into DTUs) had zero callers before;
   `MusicNewReleasesPanel.tsx` now renders the ingested album DTUs with
   honest empty/error states.

**The 3 fake-data spots flagged by an older, separate audit task are
confirmed STILL LIVE — not fixed by Wave 0a.** The Wave 0a rebuild's own
checklist doc (`docs/lens-specs/music-parity-checklist.md`, "Also found
while working" table) explicitly scoped all three OUT with a
`DEFERRED-SCOPED-BUILD` disposition, and no later commit has touched them
(`git log` on the relevant files shows nothing after `82eb753b`):

1. **Revenue dashboard hardcoded figures — live defect.**
   `app/lenses/music/page.tsx:1867-1912` renders 4 stat cards as literal
   hardcoded strings (`value: '$15,840.00'`, `'$12,200.00'`, `'$2,430.00'`,
   `'$1,210.00'`), and `:1966-1995` hardcodes a fake "Recent Transactions"
   list with fabricated buyers (`'User-4821'`, `'Studio-Twelve'`) and
   tracks (`'Substrate Dreams'`, `'Lattice Pulse'`). Only the royalty-
   cascade explainer table and the "Royalty Obligations Preview"
   (`royaltyPreview` from a real `previewRoyaltyObligations()` lib call)
   are genuine on this screen.
2. **Decorative Math.random() waveforms — live defect on the meaningful
   case.** `page.tsx:524`, inside the **upload flow**:
   `waveformPeaks: Array.from({ length: 200 }, () => Math.random() * 0.8)`
   — a fake waveform generated for a real user-uploaded track instead of
   real audio analysis. This is the actionable instance. A second, lesser
   hit at `page.tsx:740-742` drives purely ornamental animated bars behind
   the Home stat cards (not labeled as track audio, so a chrome/render-
   path issue rather than data fabrication, but still `Math.random()` in a
   render path). `lib/music/store.ts:21,27` are unrelated legitimate
   randomness (id generation, Fisher-Yates shuffle).
3. **SessionView demo clips — live defect at the call site, not inside
   the component.** `SessionView.tsx` (346 LOC) is itself a clean,
   fully prop-driven presentational component. The defect is where it's
   invoked: `page.tsx:967-996` passes 100% hardcoded tracks (drums/bass/
   keys/pads/lead/fx), scenes (intro/verse/chorus/bridge/outro), and fake
   clip labels (`'kick-only'`, `'rhodes'`, `'hook A'`, `'riser'`) with
   **zero handler props wired** — every click in the session grid is a
   no-op against a static demo grid.

**This is a genuine open finding, not a stale one — flagging for a
follow-up rebuild pass**, per the checklist doc's own honest disposition
and confirmed by direct code inspection of the current tree.

## Other findings

**Wiring cross-check**: 79 domain macros + 5 inline DAW macros = 84 total.
The "3 zero-caller macros wired" and "generic-strip duplicate retired"
claims both check out (see above).

**Generic-scaffold check**: clean overall — the page is overwhelmingly
bespoke (streaming shell + Ableton-shape SessionView + artist explorer +
DAW panels). `RecentMineCard`/`AutoActionStrip` are present but wrapped in
an `sr-only aria-hidden` div (inert polish sentinels from an earlier
sprint); `<UniversalActions>` appears only as a small conditional compact
overlay during live realtime sessions, not as the page's primary surface.
Does not trigger the `GENERIC_TRIO`-as-primary-surface pattern.

**Overall verdict**: the 7-item Wave 0a parity closure is real and holds
up in current code. The 3 fake-data spots from the separate, older audit
task are **still open, unresolved defects** — exact locations: revenue
dashboard `page.tsx:1867-1995`, upload-flow fake waveform `page.tsx:524`,
decorative stat-card waveform `page.tsx:740-742`, SessionView demo data
`page.tsx:967-996`. Per this task's scope (documentation only, no fixes),
these are recorded here as a genuine open finding for a follow-up pass,
not resolved and not silently dropped.

## Verification (run directly, 2026-07-11)

- `grep -c "registerLensAction(\"music\"\|register(\"music\"" server/domains/music.js` — **79**.
- `wc -l server/domains/music.js` — 1,987.
- `docs/lens-specs/music-parity-checklist.md` exists and independently corroborates the 3-fake-data-spot finding (its own "Also found while working" table, `DEFERRED-SCOPED-BUILD` disposition).
- Backend tests found: `server/tests/music-collab-playlist.test.js`, `server/tests/music-domain-parity.test.js`, `server/tests/music-publish-as-stem.test.js`, `server/tests/music-resonance.test.js`, `server/tests/music-streaming-domain-parity.test.js`, `server/tests/studio-publish-as-adaptive-music.test.js`, `server/tests/depth/music-behavior.test.js`, `server/tests/depth/music-ingest-behavior.test.js`.
- `node --test server/tests/music-domain-parity.test.js server/tests/music-collab-playlist.test.js` — **all passing**.
- `node scripts/verify-lens-backends.mjs` — `{"WIRED":258,"NO-BACKEND-CALL":2}` total 260, unchanged (documentation-only pass, no code touched).
- `node scripts/grade-ux-polish.mjs --honest` then inspected `audit/ux-polish-honest.json` for the `music` entry — `tier:"polished"`, `isGenericScaffold:false` (the grader's mechanical check doesn't catch the specific fabricated-figures/fake-waveform defects above, which require semantic reading, not pattern matching — consistent with CLAUDE.md's note that the fake-data detector's strongest findings are pattern-based). `audit/` reverted afterward (`git checkout -- audit/`).
