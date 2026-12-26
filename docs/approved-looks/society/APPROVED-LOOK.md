# Society — The Guild Hall (draft, pending Ramaj approval)

- Picked: A — The Guild Hall, Ramaj 2026-12-22 13:06 ET (over B Town Square, C Court Circular).
- Concept: `concept-guildhall.webp` (generated 2026-12-22, no code).
- Rooms: Houses · Factions · Events · Standing · News.
- Layout: banner-wall hero filling workspace except slim top bar + icon rail, no masthead/wordmark. Five house banners (oxblood/forest/indigo/ochre/slate, geometric crests) with aggregate members, standing meter, active-this-week; "5 houses shown of 18", "+ More houses — search to narrow" — aggregate by house, scalable, no per-member wall. Search + region/standing filters.
- Below: This week calendar strip (Mon–Sun, today highlighted) with event cards + going counts + RSVP states; Factions aggregate rows with Allied/Neutral/Rival stance; Your house standing (78/100, "Standing comes from recorded acts only", recent recorded acts); News with source labels.
- Next-step bar: "Next: Assembly tonight — 128 going" + sole gold primary "RSVP to Assembly". Ecosystem strip: Vote in Council · Events in Calendar · Chat in Messages · Quests on the Quest Board.

## Render nits — do not reproduce in build
- Assembly card already shows "Going ✓" while primary still says "RSVP to Assembly" — RSVP state must agree from one recorded state; primary becomes "You're going" / change-RSVP once recorded.
- Invented house/faction names, regions, member/active counts, standing values, event/news content, May/Apr dates — all illustrative; real aggregates from server records only.
- Standing meter bars vs Strong/Steady labels not proportionally consistent; bar fill must encode the same value as the label/number.
- Faction stance bars unexplained (segmented fills with no scale/legend) — define what the bar measures or drop it.
- "Your house" panel standing 78 with segmented bar — segments undefined; single fill encoding 78/100.
- News timestamps ("2 hours ago", "Yesterday") illustrative — real publish times only.
- No coin/price amounts shown — keep it that way; rewards/money stay not-open until Ramaj's fee ruling.
Guild Hall approved Ramaj 2026-12-22 13:10 ET.
