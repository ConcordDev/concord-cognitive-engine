# Concord News lens: user walk and fix list

Dec 17, 2026 · Dutch

## What News is for and who uses it

News is now the Situation Room: a world map of where stories come from, a Dossier of stories for the place you pick, a time scrubber, and a Desk drawer with Briefing, Watch, Library, Analyst and Delivery. Its spec (docs/lens-specs/news.md) aims at Apple News and Ground News.

Four users and their jobs, used for the walk:

- **Daily reader:** catch up on today in a few minutes, open the original, come back tomorrow.
- **Topic follower:** follow a beat or an outlet and hear when something lands, by alert or a scheduled digest.
- **Saver:** keep a story for later, privately, and send it to one person.
- **Claim checker:** see who else covers a story, how outlets differ, and whether the source holds up.

Walked live on concord-os.org as Conclaude on Dec 17, 2026, 12:11 to 12:15 UTC, at 1440 px and 500 px, plus a read of the code at commit cab41a2 (Dec 16). Read and test only: nothing was added to the shared library.

## The walk, job by job

**Daily reader: blocked.** The room said “Live feed unreachable” for the whole walk (the server’s reasons: fetch timed out, then budget exhausted, then warming). It showed 0 stories at 6 h, 24 h and 72 h, the map showed “Quiet board”, and all four Briefing sections were empty. “Today in your library” showed two items 46 and 51 days old. Refresh didn’t help. In the code, the live feed is GDELT with one request about every 100 seconds shared by every user, and the room asks for 7 categories per load. The vetted RSS pool is set not to fetch, so there is no fallback. This matches open ticket FIX-news-001.

**Topic follower: blocked.** Follow topics and Follow outlets only offer what is already in the library (top, general, gulfcoastnewsnow.com, Unknown), so you can’t follow a beat that isn’t there yet. Alerts match only library stories by exact topic, and only refresh when you open Watch. Nothing is pushed. Delivery saves a digest schedule (cadence, hour, topics only), but nothing on the server ever sends it, the page doesn’t say where a digest would go, and the hour has no time zone. At 1440 px the alert box and the Watch button are cut off the right edge of the drawer. A followed topic looks the same as a focused button.

**Saver: blocked.** There is no private save. Keep, Save, Listen, Offline and the more and less like this buttons all first add the story to the library, which every member shares and which feeds everyone’s map. “Add a story” doesn’t say it is shared. A tester’s “PR4 News Review Story” (source Unknown) is visible to everyone. A story has no share or copy-link action. I pressed none of these.

**Claim checker: slows a pro, close to blocked.** The story card has “Covered by N outlets”, “Weigh N versions”, a source profile and a bias spectrum, which is the right shape. But bias, event extraction and the source “factuality” score are keyword checks on titles only (factuality counts hedge words), and the app doesn’t say so. Analyst buttons run with 0 stories and return “No articles for event extraction” or “left 0 · center 0 · right 0”. There is no way to paste a claim or a link and check it.

**Finding your way:** News sits under Chat in the sidebar, but the Chat tab strip (Chat, Threads, Forum, Daily and so on) doesn’t list News, so once there you can’t see where you are.

**Phone (500 px):** the header, tab strip, data-tier banner and room header take about 450 px, leaving about 250 px of map before the install banner and bottom bar. The help button sits over the map card, and the “Desk d” keyboard hint shows on a phone.

**Site-wide chrome, confirmed again:** the footer, install banner and music player push the timeline and Linked places below the fold at 1440 by 900, the same as in Chat, Darkroom and Code.

## Ranked fix list

### Blockers

1. **The feed is empty.** Give the room a fallback that works: fetch the vetted RSS feeds on the server, ask GDELT once per load instead of 7 times, and show cached headlines with their age instead of “Quiet board”. (FIX-news-001)
2. **No private save or share.** Make Save, Keep, Listen, Offline and the like buttons private to each user. Keep the shared library as an opt-in “post to the room”, warn on “Add a story”, and add copy link and share with one person.
3. **Follow and alerts never reach you.** Let people follow any topic or outlet by typing it, match alerts against the live feed, and deliver them (an in-app notification at least). Either send the digest or hide Delivery until it works, and say where it goes, in the user’s time zone.

### Slows a pro

4. The Watch alert row is cut off the drawer at 1440 px.
5. Say in the app that bias, events and factuality are rough estimates from titles, and run them on the article text when there is one.
6. Turn off or explain the Analyst buttons when there are 0 stories.
7. Briefing’s “Today” shows 46-day-old items. Show only today, or label the age.
8. Library rows with no link can’t be opened. Add a reader view.
9. There’s no way to check a claim: add a box to paste a link or a claim and see who covers it.
10. BBC and NPR feeds are marked noncommercial-only in lib/news-sources.js. Check their terms before relying on them on a commercial site.
11. The spec claims about 95% parity, push alerts and digests included. Correct it to match the live room; the assembly line says a parity claim cites the role walk.

### Polish

12. A followed topic looks like a focus outline. Give it a fill or a check mark.
13. Add News to its tab strip, or give it its own group.
14. Phone: shrink the stacked headers, move the help button off the map card, and hide the “d” key hint.
15. The Delivery hour field is full width.
16. Site chrome (footer, install banner, player) crowds the room. This is already in PR 3286.

## What it needs visually

The map and dossier idea is strong and suits news. It needs to never look empty: when the feed is down, show cached headlines as dim dots with their age, and one clear status chip (fresh, 20 min old, offline) in place of the red “Data degraded” pill and a line of server words.

- **Story card:** one clear main action (Read), with the rest grouped. “Save for me” and “post to the room” get different icons and words.
- **Desk drawer:** fits its content at 1440 px and slides up as a sheet on phones.
- **Phone:** collapse the headers so the map gets most of the screen.
- **Bias spectrum:** keep it, but draw it as an estimate (dashed or labelled), not a score.

## Open tickets and the skill repos

The tickets in audit/fix-list/fix\_tickets.jsonl were written for the old News page (Live desk, My reader):

- **FIX-news-001**, empty feed while the badge says Live: still true (Blocker 1).
- **002**, sort and filter: done in the new room.
- **003**, Unknown source, no summary, date mismatch: still seen; the PR4 story shows source Unknown.
- **004**, arrow keys on tabs: roving tabs are in the code now.
- **005**, phone button covers the card: old layout. The new phone layout has its own issues (Polish 14).
- **006**, accessibility score 91: not measured again.

**Skill repos:** none of the five fixes the blockers, which are about data and privacy. Moh4696/open-3d-skills (site check at phone and tablet widths) and MengTo/Skills (design review) would help with the drawer clipping and the phone layout. cloudai-x/threejs-skills could make a 3D globe, but a flat map reads better for news, so I’d skip it here. sickn33’s 3D UI is CSS tilt and doesn’t fit, and struqapp/struq-design had no public copy.

## Test content left in the account

None. During the walk I followed the topic “top” and set a topic alert for “climate”, and I removed both at the end. I added nothing to the shared library and pressed no Save, Keep, Listen or Offline. The “PR4 News Review Story” already in the library isn’t mine.
