# Music lens walk: listening and artist side

Dec 17, 2026 · Dutch

## Summary

Music is close on the artist side and weakest in the player. An artist can start a private EP, upload songs that get tempo, key and loudness measured, and add a cover, credits and a liner note. A listener can find a song by name and start it. What keeps it from top tier: the player never reaches its playing state, so there is no Pause, plays are not counted and Recently played stays empty, and at phone width the player is hidden.

Walked live on concord-os.org at 1440 px and 500 px wide, signed in as Conclaude, as two people:

- **Independent artist:** artist page, new EP, cover, two songs (a WAV and an MP3 I generated), check everything before publishing. Stopped before Publish.
- **Listener:** Listen Now, search, play, save, queue, then find the song again in Library.

Not tested: selling, prices and supporter passes (money is off), publishing, and sound on a real device. My browser has no speakers, so “plays” below means the player’s clock ran.

## Blockers

These stop a listener or an artist from doing the job, ranked by how many people hit them.

| # | What happens | Who it stops | Where to look |
| --- | --- | --- | --- |
| 1 | A song plays (clock ran 0:07 to 2:05) but the bar keeps showing Play, the song row says Paused, and pressing Play does not pause. Plays stayed at 9 after two minutes and Recently played said “Nothing played yet”. | Every listener; artists lose play counts | `NowPlayingBar.tsx` shows Pause only when the state is `playing`, and the play counter waits for the same state. It never arrives after a click from Search or a release. |
| 2 | At phone width the player bar sits under the bottom nav. A tap on its Play button lands on whatever covers it. | Every phone listener | Player bar and mobile nav both fixed to the bottom |
| 3 | An artist cannot hear a draft before publishing, and cannot rename a song. The title is the file name, with no field to change it and no explicit-lyrics switch. | Every artist | `ForArtists.tsx`: title from file name, song rows only move up, down or remove |
| 4 | The old music app still renders under the new one on every view: a second Playlists bar, Liked Songs, a second search box, AI DJ, Radio, Sleep timer, Blend, Browse by genre and Audio settings. Queue and Play next exist only in that old panel. | Everyone; it reads as two products | Old `components/music/*` panels still mounted under Liner Notes |
| 5 | The heart in the player fails with “Like toggled failed: track not found”, while the heart on the song row saves fine. Show queue flips to Hide queue but no queue appears. | Listeners | Player heart uses the old like system, which doesn’t know release songs |

## Slows a pro

- **For Artists opens on money:** Releases out, Sales and “Your 95% creator pool” cards fill the top, and on a phone the whole first screen, while selling is off. Lead with drafts and the new-release form.
- **Release details are thin:** no per-song credits, lyrics, explicit flag, ISRC or UPC, and one genre from a fixed list of 22. Credits are release-level only.
- **Artist page is bare:** the name is the account handle, with no stage name, photo, banner or edit link from the page itself.
- **Search depends on genre tags:** “hip-hop” found nothing because catalog search matches a release’s genre and neither live release has one. “demons” flashed “Nothing for” for about 5 seconds before results came in.
- **Open-web import is blind:** the Audius, iTunes and Jamendo chips say they bring songs into your library, with no preview of what gets added.
- **Seeking is mouse-only:** the progress line takes mouse down and up only, so no keyboard or touch drag. The expanded player says “No waveform data”.
- **Library opens on Purchased** while money is off. Saved songs is the useful first tab.
- **Draft checks mislabel:** “A single holds up to 3 songs” shows on an EP. Save stays greyed after instant saves, so it’s unclear whether changes stuck.
- **Measuring works:** my 96 BPM WAV read 95.9 BPM, C major, -18.8 LUFS. The MP3 read 120.1 BPM (true 120), key unknown, -19 LUFS.

## Polish

- Listeners see “Release DTU dtu\_59cc…” in the release details.
- The same song reads 2:18 in the list and 2:17 in the player.
- Toasts (“Saved to your library”) land under the footer and install banner.
- Browse by genre shows “unknown, 1 tracks, 0 plays”.
- The banner “Data tier: Real. Real but static / open-access dataset” is wrong for music people uploaded.
- The top bar is the Studio workspace nav (Studio, Art, Visuals, Game, Simulation, AR, Podcast) with no Music link; Export, Publish and Lens tools are generic.
- Audio settings offer “lossless” while the note under it says Concord doesn’t apply it.
- “DutchGod has not written a note for this single” could simply hide the empty liner note.

## Visual needs

The biggest visual gap is cover art: every live release shows a blank beige square with one tiny letter, so the whole catalog looks unfinished.

1. **Covers:** make a generated cover from the title and a colour when the artist adds none, with a large initial. My uploaded gradient cover showed well, so the frame works.
2. **One theme:** the cream app sits inside the dark site and dark player bar, which reads like an embedded page. Pick one, most likely dark to match the site.
3. **Now playing:** cover art in the bar, a visible Pause, a moving bars icon on the playing row, and a real waveform or wide scrubber in the expanded player.
4. **Phone:** a mini-player above the bottom nav that opens a full-screen now-playing view.
5. **Release page:** a blurred cover behind the header and numbered songs.
6. **Listen Now:** one featured release and shelves (New, by genre, recently played) so two releases don’t look like an empty store.
7. **Artist page:** banner and photo slots.

## Catalog, tickets, repos and test content

- **Catalog test data:** New on Concord holds two releases, and one is “B4 walk probe release” by Tester. A first-time listener sees half the store as a test. I left it alone; hiding test accounts from discovery would fix it.
- **Existing tickets:** the repo’s Music tickets are mostly studio-side. Still open and touching this side: FIX-014 (no content entries), FIX-music-007 (“no active session” errors and Feed unavailable) and FIX-music-008 (home counts disagree with Listen). None of the five blockers above is ticketed yet.
- **Site chrome:** confirmed the known issue here too. The footer, install banner and player bar crowd the bottom of every Music view.
- **Skill repos:** MengTo’s design-review skills fit the visual pass above, and Moh4696’s site-check fits multi-width testing (it would have caught the hidden phone player). cloudai-x/threejs-skills only matters if you want an audio visualizer later. struq-design and sickn33 are landing-page kits, not useful here.
- **Test content left in Conclaude:** a private draft “Walk Test EP (private draft)” with two test songs and a cover (Delete this draft removes it), and your song saved to Conclaude’s library. A few plays on your single came from this walk. Nothing was published, priced or bought.
