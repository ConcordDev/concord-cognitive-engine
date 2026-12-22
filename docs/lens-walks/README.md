# Lens walks

Each file here is one lens walked on the live site as a real user doing that
lens's actual job end to end, then written up as a ranked fix list. They are
reference material for the lens redesigns (`docs/LENS_REDESIGN_PLAYBOOK.md`),
not specs: each claim was true of the live site on the day of the walk.

| Lens | Route | Walked | File |
|---|---|---|---|
| Art (Atelier) | `/lenses/art` | 2026-12-17 | [art.md](art.md) |
| Board | `/lenses/board` | 2026-12-17 | [board.md](board.md) |
| Chat | `/lenses/chat` | 2026-12-17 | [chat.md](chat.md) |
| Code (Proof) | `/lenses/code` | 2026-12-17 | [code.md](code.md) |
| Darkroom | `/lenses/photos` | 2026-12-17 | [darkroom.md](darkroom.md) |
| Education (Reading Room) | `/lenses/education` | 2026-12-17 | [education.md](education.md) |
| Film Studios | `/lenses/film-studios` | 2026-12-17 | [film-studios.md](film-studios.md) |
| Graph (Star Chart) | `/lenses/graph` | 2026-12-17 | [graph.md](graph.md) |
| Music | `/lenses/music` | 2026-12-17 | [music.md](music.md) |
| News | `/lenses/news` | 2026-12-17 | [news.md](news.md) |

## Site chrome found by every walk

Every walk so far hit the same problem outside the lenses themselves: the legal
footer, the "Install Concord" banner and a music player bar left over from
earlier listening crowded the bottom of every lens (Chat's composer at phone
width, Code's editor, Darkroom's filmstrip and portrait photos, Education's
room left about 560px of an 813px window, the bottom of Art's portrait canvas, Board's
columns, which scroll inside a short box). The branch
that added these files also fixed that site-wide in `lib/lens-chrome.ts`:

- the legal footer and install banner no longer show inside any lens;
- the player bars (music lens `NowPlayingBar`, chat-song `MiniPlayer`) show
  inside a lens only while something is actually playing, except on the music
  lens, where the player is part of the lens.

A hidden bar is unmounted, so the shell also listens for the player's own
"play" event (a headphone or lock-screen play key goes straight to the player)
and flips the store back to playing, which brings the bar back. The Music walk
found the bar's state never reaching "playing" after a click; that is a
separate bug in `NowPlayingBar`, and while the state sits at "loading" the bar
still counts as playing and stays visible in other lenses.

The phone bottom nav is the phone's shared navigation, like the left bar on
desktop, so it stays. Lens-specific findings (the "Data tier: Live" banner, sub-nav tabs, the help
bubble over Chat's Send button at phone width) are in each file.
