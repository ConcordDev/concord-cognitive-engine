# LENS REDESIGN — IDENTITY REGISTRY

Enforces hard rule 2 of the redesign playbook (`LENS-REDESIGN-PLAYBOOK.md`):
**no two lenses share a theme or look.** A new set of colours on another lens's
concept does not count as a new identity.

How to use it:
- **Before designing** (playbook step 2): check the new concept, reference
  product, colour family, fonts, and signature interactions against every row
  here. A collision means a different concept, not a recolour.
- **When a redesign ships** (playbook step 7): add its row.

| # | Lens | Concept | Reference product | Colour family | Fonts | Signature interactions | Token file |
|---|------|---------|-------------------|---------------|-------|------------------------|------------|
| 1 | Retail | "The Stall" — Market Stall energy mixed with Corner Shop warmth | Shopify POS + admin | Warm corner-shop palette (tokens in `stall.css`) | Own font set, incl. a marker display font (numbers set in a legible face — step-6 readability catch) | Bell on the server's goal stamp · lines ink in on confirmation · cha-ching on a completed sale | `stall.css` |
| 2 | Studio | "The Booth" — one song, three rooms (Write · Produce · Mix) | Recording-studio session / DAW | Per repo playbook (branch `claude/modest-allen-u4breb`) | Per repo playbook | Every job native in a room; the song is one `daw` snapshot the engine actually plays | Per repo playbook |
| 3 | Music | "Liner Notes" — indie music platform: releases priced in Concord Coin, artist pages as storefronts | Indie release + artist-storefront platforms | Per repo playbook (branch `claude/modest-allen-u4breb`) | Per repo playbook | Release pages + artist storefronts; stream, buy and own | Per repo playbook |
| 4 | Code | "Proof" — one keyboard-first editor where every change carries its evidence | Keyboard-first editor + CI-style proof gate | Per repo playbook (branch `claude/modest-allen-u4breb`) | Per repo playbook | Types, lint, tests, a real run and a read diff on every change; GitHub opens only when the proof is green; an edit after green makes proof stale | Per repo playbook |
| 5 | ConKay | "Workshop" | Per PR #2396 | Per PR #2396 | Per PR #2396 | Per PR #2396 | Per PR #2396 |
| 6 | News | "Situation Room" | Per PR #2396 | Per PR #2396 | Per PR #2396 | Per PR #2396 | Per PR #2396 |
| 7 | Market | "Auction House" | Per PR #2396 | Per PR #2396 | Per PR #2396 | Per PR #2396 | Per PR #2396 |
| 8 | Art | "Atelier" | Per PR #2396 | Per PR #2396 | Per PR #2396 | Per PR #2396 | Per PR #2396 |
| 9 | Darkroom (Photos) | "Darkroom" — a film darkroom: safelight red on dark charcoal, five rooms (Library · Develop · Presets · Albums · Releases), the print on an easel | A film darkroom (safelight, easel, film strip, contact sheets) | Deep red safelight `#E0472F` on dark charcoal (`darkroom.css` single source of truth) | Per the approved look (2026-12-12) | Explicit Save edit (the print "develops" only on server-confirmed save) · safelight switch (plain UI toggle, red on/off) · film-strip + snapshots in Develop · rolls badged as albums | `darkroom.css` |

_Rows 2–4 added 2026-11-19 from GitHub issues #2393 (Studio), #2394 (Music) and #2395 (Code); row 1's follow-ups are issue #2392. These are Ramaj's Claude-side redesigns on branch `claude/modest-allen-u4breb`; the registry of record for their full detail is `docs/LENS_REDESIGN_PLAYBOOK.md` on that branch._

_Rows 5–8 added 2026-11-19: settled by content in PR #2396's merge onto the Gate 2 freeze batch (B3's merge census, office-entered, fleet log 28,358) — the redesign count in #2396 is eight, not four; GB-1565's header count stands. Full detail per PR #2396 and B3's bundle MANIFEST at `~/.zuko/quality/pr2396-freeze/`._

_Rows 10–14 added 2026-12-22 after Ramaj asked to verify new pitches against already-picked identities; registry was stale._

| 10 | Legal | "Chambers" — approved look 2026-12-10, 6 rooms | Barristers' chambers | Silk-black rail, white paper, pink ribbon-knot | Per dossier | E-sign single source of truth | Per dossier |
| 11 | HR | "Punch Clock" — approved look 2026-12-10, 6 rooms | Time clock / card rack | Manila cards, steel rack, carbon-blue stamp | Per dossier | Worker phone punching | Per dossier |
| 12 | Calendar | "The Almanac" — Ramaj pick 2026-12-18, PR #3333 | Printed almanac | Buff paper, iron-gall brown, sky blue | Literata/Manrope/Red Hat Mono | Pencil-in, ink on server confirmation | Per PR |
| 13 | Wallet | "The Ledger" — Ramaj pick 2026-12-20, PR #3334 | Account ledger | Ink-green/brass | Per PR | Ruled entries, running balance, hold release | Per PR |
| 14 | ConKay | "The Proving Ground" — Ramaj pick 2026-12-20, PR #3337; supersedes row 5 "Workshop" | Engineering test ground | Per approved concept | Per PR | Pinned spec strip, PASS/MISMATCH stamp, run history | Per PR |
