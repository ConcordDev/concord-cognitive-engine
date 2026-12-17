# Social dossier

Lens: **Social** = Social (home, `/lenses/social`) + Feed (`/lenses/feed`) + Forum (`/lenses/forum`) + Thread (`/lenses/thread`) + the feed part of Timeline (`/lenses/timeline`). Batch 3 of the merge map, 4 apps into 1.
Walked: Dec 17, 2026, 13:15–13:50 UTC, on concord-os.org as the test account Conclaude. Desktop at 1440 px wide; phone at 500 px wide (the narrowest the test browser allows, so the 390 px check is not done). Read and test only: nothing public posted, nothing shared or sent, no messages sent, money untouched.
Product plan: PR 3288, `docs/lens-specs/social-product-sheet.md`. Merge map: `docs/SUPER_APPS_MERGE_MAP.md`. Frame: `LENS_ASSEMBLY_LINE.md`.

**Readiness: Not ready.** A creator can't attach a picture, video or audio file to a post anywhere in Social (the Feed lens's attach buttons only type "[Image]" into the text), four overlapping apps still run side by side with banners that say they are merging into the wrong app, and the public feeds are mostly QA test posts. **To reach Developing:** real media upload with alt text in one composer (build step 3), the Feed, Forum and Thread banners and routes pointing at Social (step 1), and the fixture posts hidden from real feeds (step 2).

## 1. Identity

**Who it's for.** People who share what they make and keep up with people they care about: a creator posting work and building a following, someone catching up on friends' posts, a community organizer running a group, a writer drafting threads for other networks.
**What it replaces.** Instagram or Bluesky for posting and following, Reddit or Discourse for communities, Typefully or Buffer for writing and scheduling threads, and a group chat or Facebook Group for a local club.
**One-line pitch (plan's pick, "The Commons").** A village green with a notice post: your work goes up with a tack only once it is really saved, and your people and communities gather around it.
**Roles walked.** Creator (post, reply, see reach), Reader (Following, For You, profiles, notifications, inbox), Community organizer (Forum communities and Social groups), Writer (Thread composer). Plus the Feed lens, settings and phone width.

## 2. What full product means

Stages from the assembly line, with where Social stands today.

| Stage | Done means | Social today |
|---|---|---|
| 0 Intake | Every action and panel listed | Done on the PR 3288 sheet for all four apps |
| 1 Users and jobs | 2–4 roles, 3–6 jobs each, owner approved | Six roles drafted on the sheet; not owner-approved |
| 2 Parity with depth | Musts built to depth with tests | Server has most Musts, many twice; media, alt text, content warning, private account and community moderation missing in the UI |
| 3 Identity | Owner picks one pitch | Three pitches; "The Commons" recommended |
| 4 First ten minutes | Starter or guided empty state | Welcome checklist and "People to follow" exist; no privacy questions; feeds filled with test posts |
| 5 Data in and out | Every import and export round-trips | "Export my records" exists; no import from other networks |
| 6 Build | Mount, merge, restyle | Not started; Feed, Forum and Thread still separate lenses |
| 7–9 Walks | Builder walk, role walk, one re-walk | This dossier is the first role walk |
| 10 Ship | Record and follow-up issue | — |

**Full product, concretely:**
1. One Social app with four rooms: Home (Following and For You), Communities, Threads, You. Feed, Forum, Thread and Timeline's feed redirect into it.
2. One composer: text, up to 4 images or one video or audio file uploaded from the device, alt text per image, content warning, audience (Public, Followers, Only me) and reply control, DTU citation. One audience control, not two.
3. Following and For You from `server/lib/social-feeds.js` only, with "Why this is here", "Show less", "Not interested" with Undo, and mute words that apply everywhere.
4. Follow graph with private accounts and follow requests; one block and mute list; one notification centre with follows, likes, replies, mentions.
5. Communities with topics, votes, solved answers, invites, rules, a moderation queue shared with `routes/moderation.js`, and real moderator powers.
6. Thread writer: split, schedule, publish to Bluesky and Mastodon; X and LinkedIn as honest copy-to-post.
7. First ten minutes: pick people and communities, then two privacy questions ("Who can see your posts?", "Who can message you?", default people you follow).

## 3. Walk findings

### Top 3 blockers

1. **A creator can't post a picture, video or audio file.** Social's composer (`QuickPostComposer`) has text, tags, audience and reply control, and nothing to attach. The Feed lens shows "Attach image", "Attach audio" and "Attach link" buttons, but each only types "[Image]" or "[Audio]" into the post text. The vision button writes "[Alt: …]" into the body. No composer has alt text or a content warning. The server already has `/api/media/upload`; nothing in Social calls it.
   - Check: from Social Home on desktop and phone, attach a JPG and an MP3 from the device, add alt text and a content warning, post as Followers; the post shows the image with its alt text, the audio player, and the warning gate; a second account that follows sees it, one that doesn't can't.
2. **Four apps do one job, and the banners send people the wrong way.** Feed, Forum and Thread each show "deprecated, merging into Collaboration mode (whiteboard)" from `lib/lenses/lens-status.ts`, while the merge map merges them into Social. Inside Social there are two community systems (Forum "Communities" and Social "Groups"), three search boxes (Find people, Search posts/people/topics, Search social), two audience controls on one composer ("Who can see this" and "Federation visibility"), the same "Who to follow" list twice, and a "Lists and search" block twice on Explore.
   - Check: `/lenses/feed`, `/lenses/forum` and `/lenses/thread` redirect to the matching Social room; no "merging into whiteboard" text anywhere; Social has one search, one community system, one audience control.
3. **The feeds are mostly test posts, and some are false or broken.** Following's fallback and For You are full of QA fixtures: twenty "PR4 … publish test 2026-11-01" posts, "B4P7 training-room probe", events dated 2020-01-01, an event titled `<script>alert(1)</script>` shown as text, and a post claiming "The chemical symbol for gold is Gd." A new person's first screen is a test log.
   - Check: on a fresh account, Following fallback, For You and Explore show no post from a test or builder account and no fixture text; an admin can mark an account as test and its posts leave public feeds; a test covers it.

### Every issue

**Blockers**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| B1 | Every composer | No file upload, alt text or content warning (see top 1) | Upload image, video, audio with alt text and CW from Social; shows on the post |
| B2 | Feed lens composer | "Attach image/audio/link" insert "[Image]" text; vision alt goes into the body (`FeedTimelinePanel.tsx` `handleComposeHint` :786, vision :963–970) | Buttons open a file picker or are removed |
| B3 | Feed, Forum, Thread, Timeline | Banner says merging into whiteboard; merge map says Social (`lens-status.ts` :377, :384, :391, :680) | Redirects to Social rooms; no whiteboard banner |
| B4 | Following fallback, For You, Explore, Forum | QA fixture posts fill public feeds (see top 3) | Fresh account sees no fixture or test-account content |
| B5 | Social Groups | Private group made; panel shows the member as a raw UUID with a role dropdown; no invite, rules, description, moderation queue or delete (only Leave); group posts show no author, time, reply or delete | Organizer can invite, set rules, moderate, delete the group; members shown by name |
| B6 | Forum Communities | Create form has icon, name, description, rules, but no privacy choice, so a private test community wasn't possible | Public / Private / Invite-only choice; private community hidden from Explore |
| B7 | Settings | No "Who can see my posts" or private-account setting; "Who can message me" defaults to Everyone (plan: people you follow) | Private account with follow requests; DM default "People I follow" |

**Slows a pro**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| S1 | Home after posting | New post lands below the Welcome checklist and People to follow, out of view; "Posted." toast only | New post appears at the top of Home and stays in view |
| S2 | Composer | Audience resets to Public after each post; default Public | Default follows a setting; remembers last choice |
| S3 | Post detail | No "Private" badge on a private post; reply count missing; Repost and Quote offered on a private post | Badge shows; count shows; Repost/Quote hidden or disabled for private |
| S4 | Own post menu | Offers "Mute @Conclaude", "Block @Conclaude", "Report @Conclaude" on my own post | Own menu shows Edit, Delete, Pin, Who can reply |
| S5 | Post detail | Escape closes the menu and the whole post at once | Escape closes only the top layer |
| S6 | For You cards | No author, avatar, time, like or reply on cards; plain underlined links | Cards match Home cards with actions |
| S7 | For You | "Not interested" removes the card with no toast and no Undo | Toast with Undo for 6 s |
| S8 | Explore Trending | My private post ranked #1 (score 4.69) in my own Trending; list blank for ~1.5 s first | Trending counts public posts only; skeleton while loading |
| S9 | Follow on profile | Button stayed "Follow" after clicking until reload; rail kept "2 followers" after unfollow | Button and counts update at once |
| S10 | Notifications | First post gave "Achievement unlocked: First DTU (+10 sparks)"; no follow, like or reply types in notification settings; types listed as raw ids ("dm", "message_request") | Social notifications only, in words; follow/like/reply/mention toggles |
| S11 | Creator analytics | "Best Posting Hours" shows 08 for a 13:19 UTC post, labelled "Hour of day (UTC)" (`social-layer.js:1906` uses server local `getHours`) | Hours in the viewer's time zone, labelled so |
| S12 | Header | "day streak" chip with no number; status "Offline"/"Connecting" while the site says Online; a "1 issue" debug button | No empty streak chip; one presence status that matches; no debug button for users |
| S13 | Thread writer | Map view squeezes the middle column to ~110 px; platform select shows lowercase ids ("x", "linkedin"); data tier says "Real, polled live from an external source" for drafts the user writes | Readable at 1280 px; proper names; no outside-data banner on own drafts |
| S14 | Forum | Categories shown as raw ids ("lc-mvb88l3f title"); topics say "by Me" on other people's posts; orange accent unlike Social | Category names; correct authors; one accent |
| S15 | Feed lens | Post button overlaps the right rail; "Trending Now" card clipped; "Your posts: Sign in to see…" while signed in; Feed Analytics buttons disabled | Fixed or gone after merge |
| S16 | Profile page | Leaves the Social nav; "Public 0" next to "Posts 1" with no explanation; no visible Edit profile on You | Profile stays inside Social; counts explained; Edit profile button |
| S17 | Right rail | "Follow packs" asks for "Pack user ids, commas" | Pick people by name |

**Polish**

| # | Where | What happened | Acceptance check |
|---|---|---|---|
| P1 | Tags | Tags field separate from text; "#beats" in the text is not a link | Hashtags in text become tags and links |
| P2 | Inbox | Notifications and Messages are tabs in Inbox and Messages is also a header icon | One way in |
| P3 | You | "Online now (0)" while I'm online | Count includes me or says "others" |
| P4 | Lists load | Notifications and Analytics look blank for ~1.5 s, then fade in | Skeleton rows |
| P5 | Phone, 500 px | "Social" title twice (top bar and h1); Messages icon twice; composer Post row under the footer and help button (site chrome, fixed in unmerged PR 3286, not counted); first post far below the fold | One title; composer collapsed to a bar; feed first |
| P6 | Feed lens, 500 px | Toolbar overflows ("Analyze with Vis…" cut) | Fixed or gone after merge |
| P7 | Checklist | After deleting my only post, "Make your first post" turned back to undone | Fine either way; decide on purpose |

**What worked:** posting a private post with "Posted." and a Private badge in the list; 5000-character limit with counter; heart toggles on and off; reply and delete own reply; delete post with a confirm step and "Post deleted." toast; For You explains "Why this is here: Recent · You follow the author · People reacted or replied" and "Show less like this" and "Not interested" act; profile `/lenses/social/u/builder02` loads with Follow, Message, Mute, Block, Report; inline Unfollow on a followed author's post; notification bell with mark all read, filter, clear; Muted & blocked tab and mute words exist; Export my records; Thread auto-split preview (4 posts with n/4 and counts); Social places collapse to a pill row on phone.

Fix tickets this walk saw fixed: FIX-social-005 (heart toggles), 006 (audience resets; Private badge in list), 007 (action names), 012 (builder02 profile loads), 013 (inline Unfollow), 014 (Follow on profile).

## 4. Visual direction

Go with the plan's **"The Commons"**: a village green at dusk, one notice post, one warm colour for the one thing you can do.

- **Layout (desktop ≥1280):** left rail 220 px with the four rooms (Home, Communities, Threads, You); centre column 600 px for the feed; right rail 320 px with one "Who to follow" and one search, nothing else. The composer is a single bar at the top of Home that opens in place. No Welcome checklist above the feed after the first day; put it in You.
- **Type:** Gloock for display names and room titles (20 px names on posts, 28 px room titles); Onest for post text at 16 px / 1.5 and controls at 14 px; Geist Mono 12 px for counts and times only.
- **Colour:** dusk blue-grey background `#1F2630` (dark) / `#EEF1F4` (light), surface `#28313D` / `#FFFFFF`, chalk white text `#F3F1EA` / ink `#1B1F24`, lamp-post black lines `#0F1318`, muted text `#9AA6B2`. Marigold `#F2A93B` is the only action colour (Post, Follow, Join). Danger `#E5604D` only for Delete and Block. Retire the teal accent in Social and the orange accent in Forum.
- **Signature:** the notice post. When the server confirms a save, a small marigold tack drops onto the post's top edge (160 ms, 6 px travel). A post held for review shows "Waiting for review" in words, never a tack. Replies hang under a post as slightly smaller notes (15 px text, 24 px indent, a 1 px `#3A4552` thread line).
- **Motion:** quiet. New post slides into the top of Home (180 ms ease-out). "Not interested" collapses the card (150 ms) and shows Undo. Respect reduced motion.
- **Media:** images at full column width, 4:5 max for portrait, rounded 12 px; alt text badge "ALT" bottom left; content warning as a blurred cover with the warning text and "Show".
- **Phone (390 px):** one column; rooms as a bottom bar of four (Home, Communities, Threads, You) at 56 px; composer is a marigold round button bottom right above the bar, opening a full-screen sheet; one title in the top bar; right rail content moves into Explore.

**Visual-help repos:** MengTo/Skills helps most: its design-first prompting, `no-ai-design-slop` and audit skills keep the restyle from looking generic, and its feed and card layouts fit Home and profile pages. struqapp/struq-design helps a little: its single design-token block is a good shape for the dusk/chalk/marigold tokens; its blocks are landing-page sections, not feeds. sickn33/agentic-awesome-skills: general; use only for an accessibility or front-end testing skill. Moh4696/open-3d-skills and cloudai-x/threejs-skills don't fit Social.

## 5. Code map

Repo ConcordDev/concord-cognitive-engine, read at main `689ae1108` (Dec 17, 12:24 UTC), plus PR 3288 for the plan.

**Routes and pages**
- `concord-frontend/app/lenses/social/page.tsx` (801 lines): places Home/Explore/Create/Inbox/You by `?view=`, post in place by `?post=`. Mounts `SocialGroups` (:488) and `AdminModerationQueue` (:559, admins only), `PostMediaCard` (~:753, media only from a Studio track or Marketplace item). Subroutes `post/[postId]`, `u/[username]`.
- `concord-frontend/app/lenses/feed/page.tsx` (143), `forum/page.tsx` (83), `thread/page.tsx` (191), `timeline/page.tsx` (397).

**Components**
- `components/social/QuickPostComposer.tsx` (489): posts `{content, tags, mediaType, isStory…}` to `/api/social/post`; no file input, alt or content warning.
- `components/feed/FeedTimelinePanel.tsx` (2244): Feed lens; fake attach `handleComposeHint` at :786, buttons ~:911–970, vision alt into body :963–970.
- `components/social/Discovery.tsx` (979): calls `/api/social/trending` (:427, :447), `/api/social/discover/:id` (:489), `/api/media/feed` (:505), `/api/social/search` (:522).
- `components/social/` also: `SocialGroups`, `GroupCard`, `RankedFeed`, `SuggestedFollows` and `PeopleToFollow` (same list twice), `SocialLists`, `FindPeople`, `TrendingTopics`, `NotificationBell`/`NotificationCenter`, `SocialPreferencesForm`, `CreatorAnalytics` (:390 "Hour of day (UTC)" label), `UserProfile` with `ProfileEditDialog` (:547, :571), `ModerationPanel`, `AdminModerationQueue`, `StoriesBar`, `StreakIndicator`, `PresenceIndicator`, `WelcomeChecklist`, `PublicFallbackFeed`. Unused or off-plan: `TipForm`, `SocialCommerceTag`, `CrossPostExternal`, `PostScheduler`.
- Lens status: `concord-frontend/lib/lenses/lens-status.ts` forum :377, thread :384, feed :391 (`deprecated`, `mergeTarget: 'whiteboard'`), timeline :680 (`viewer`, whiteboard), social :1390 (`hybrid`). Banner rendered by `components/lens/LensShell.tsx` ~:123–162.

**Server**
- Route layers on `/api/social`: `server/routes/social-core.js` (POST `/post` override at :114, no alt/CW fields; GET `/trending` :305; `mediaUrl` :374), `social-engagement.js`, `social-extended.js`, `social-groups.js`, `social-identity.js`, plus about 50 inline `/api/social` routes in `server/server.js` (inline For You at :72382, which the plan says skips hide and mute).
- Media: `server/routes/media.js` POST `/upload` :210, `/upload/url` :441, `/feed` :773, `/:id/like` :814.
- `server/emergent/social-layer.js`: trending `getTrendingContent` ~:2246 (uses `canViewPost`, so owner sees own private post), best hours :1906 (`getHours`, server time).
- `server/lib/`: `social-feeds.js` (the ranker to keep), `social-publish.js`, `social-publish-youtube.js`, `social-safety.js`, `social-persist.js`, `social-share.js`, `social-welcome.js`, `social-gatherings.js`, `social-identity.js`, `social-loop.js`, `social-pings.js`, `forum-interactions.js`, `forum-mod-gate.js`, `thread-node-gate.js`, `project-thread.js`, `global-feed.js`, `public-feed-sources.js`.
- Domains: `server/domains/social.js`, `feed.js`, `forum.js`, `thread.js`.

**Tests today**
- Server: 35 `social-*` tests (core loop, privacy, post create/delete/visibility, feeds, safety, search, follow notification, identity, welcome, gatherings, store restart and more), `forum-*` (6), `thread-*` (3), `feed-*` (visibility, admission, domain parity, full build).
- Frontend: `social-full-build`, `social-inbox-badge-consistency`, `social-messages-header-016`, `social-overlimit-message`, `social-aura`, `components/social/__tests__/SocialPanels.coverage`, `feed-*` (composer limit, delete mirror, explore visibility, like count, profile links), `forum-*` (lens states, mobile FAB, thread timestamps), `thread-*` (composer save, manual post, map drafts, search note).
- Missing: media upload with alt/CW end to end, fixture filtering, one ranker, redirects from merged lenses, group moderation, private account.

## 6. Open fix tickets

From `audit/fix-list/fix_tickets.jsonl` (latest status per ticket).

| Ticket | Status | What | This plan |
|---|---|---|---|
| social-001 | fixed, pending verify | delete own reply | Verified live; close |
| social-002 | fixed, pending verify | export | Export my records present; not downloaded |
| social-003 | open | badge 25 vs 75 | Not seen; recheck after step 6 |
| social-004 | open | over-limit counter | Limit now 5000 with counter; close after check |
| social-005 | open | heart toggle | Verified works; close |
| social-006 | open | visibility sticks, no badge | Resets now; Private badge in list but not in detail (S3); step 5 |
| social-007 | open | action names | Verified; close |
| social-008, 009 | fixed, pending verify | focus trap, Ask | Not retested |
| social-010 | open | mobile overlap | Site chrome, PR 3286; recheck at 390 after merge |
| social-011 | open | dim contrast | Step 8 restyle |
| social-012 | open | profile not found (high) | Verified fixed for builder02; close |
| social-013 | fixed, pending verify | no unfollow (high) | Inline Unfollow works; close |
| social-014 | open | no Follow on profile | Verified fixed; close |
| social-015 | open | no "followed you" notification | No follow type in settings; step 6 |
| social-016, 017 | open | raw ids in inbox, stale preview | Raw ids still in settings (S10); step 6 |
| social-018 | fixed, pending verify | DM confirm | Not retested; no DMs sent |
| social-019 | open | search vs Find people | Still three searches; step 1 |
| social-020 | open | blank megaphone, 99+ | Generic icon still; step 6 |
| social-021 | open | stale 0 followers | Still stale (S9); step 5 |
| social-022 | open | DM input drops characters | Not tested; step 6 |
| feed-001 (high) | open | export another user's private record | Not retested; must be checked in step 2 |
| feed-004 (high) | open | Explore Media crash | Not reproduced; Feed lens goes away in step 1 |
| feed-007 | open | fixture posts in feed | Confirmed; step 2 |
| feed-002, 003, 005–011 | open | Feed lens issues | Close by redirect in step 1, re-file any that survive |
| forum-001 to 006 | open | Forum issues | forum-002 "by Me" confirmed (S14); step 7 |
| thread-001 to 006 | open | Thread issues | Step 9 |
| timeline-001 to 008 | open | Timeline issues | Timeline not walked; only its feed part merges |

## 7. Build order for Sonnet

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

Smallest first. Each ships with the tests named.

1. **Point the merged lenses at Social.** In `lens-status.ts` set feed, forum and thread `mergeTarget: 'social'` (and Timeline's feed part); redirect `/lenses/feed` → Social Home, `/lenses/forum` → Communities, `/lenses/thread` → Threads; drop the whiteboard banner. Remove the duplicate "Who to follow", the second "Lists and search" block and two of the three searches (keep one search in the top bar). Test: route redirects; no "whiteboard" in any Social page; one search input.
2. **Clean the feeds.** Add a test-account flag (or use existing builder/test markers) and filter those authors and fixture posts out of Following fallback, For You, Explore, Trending and Forum lists; trending counts public posts only. Recheck feed-001 (exporting another user's private record) and fix if live. Test: fixture author never appears for a fresh account; private posts never trend; export of another user's private record returns 403.
3. **Real media in one composer.** `QuickPostComposer` gets a file picker (up to 4 images, or 1 video or audio), uploads to `/api/media/upload`, posts `mediaUrl`; add `altText[]` and `contentWarning` to the POST `/post` schema in `social-core.js` and render them (ALT badge, blurred CW cover). Remove the fake attach buttons in `FeedTimelinePanel`. Test: server test for alt/CW fields; Playwright uploads a JPG and an MP3 and the post shows both with alt text.
4. **One ranker, one route layer.** Delete the inline `/api/social/feed/foryou` in `server.js` and route For You through `lib/social-feeds.js` so hide, mute words and "Not interested" apply; fold the inline `/api/social` routes into the route files. Add Undo to "Not interested". Test: muted word never appears in For You; a hidden post stays hidden after reload.
5. **Honest post state.** New post shows at the top of Home; Private badge in detail; reply count; no Repost/Quote on private posts; own-post menu is Edit/Delete/Pin; Escape closes one layer; Follow and counts update at once; audience default from settings. Test: component tests for each; follow count updates without reload.
6. **Notifications and privacy settings.** One notification centre with follow, like, reply, mention types in words; drop "Achievement unlocked … sparks" from Social; private account with follow requests; "Who can message me" default People I follow; empty streak chip and debug "1 issue" removed; one presence status. Test: follow creates a "followed you" notification; private account hides posts from non-followers.
7. **One community system.** Merge Social Groups into Forum Communities (or the reverse, owner's pick) with Public/Private/Invite-only, invites, rules, member names not UUIDs, mod queue shared with `routes/moderation.js`, mod roles that grant real powers, delete community. Fix category names and "by Me". Test: private community hidden from Explore; mod can remove a post; non-mod can't.
8. **The Commons restyle.** Tokens, Gloock/Onest/Geist Mono, three-column desk, notice-post tack, one action colour, For You cards with author and actions, phone bottom bar and composer sheet. Analytics hours in the viewer's time zone. Test: visual snapshots at 390/1280/1440/1920; nothing overlaps (with PR 3286 merged).
9. **Threads room.** Mount the thread writer as the Threads room; real platform names; data tier removed from own drafts; Map view usable at 1280; publish to Bluesky and Mastodon through `social-publish.js`; X and LinkedIn as copy-to-post; label templates as templates, not AI. Test: draft splits, schedules, and a Bluesky publish is mocked end to end.
10. **First ten minutes.** Pick people and communities, then the two privacy questions; Welcome checklist moves to You after day one. Test: a new account answers both questions and sees its choices in settings.

## 8. Finished-product checklist

From `LENS_ASSEMBLY_LINE.md`. Ticked only where true today.

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: creator blocked at media, reader partly, organizer blocked at moderation, writer partly)
- [ ] Real-device checks done by the owner, or named and scheduled

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test
- [ ] No feature graded only as "exists"
- [ ] What the app won't do is said in the app, with the reason (X/LinkedIn publishing not stated)

**First run**
- [ ] A new account opens on a starter or a guided empty state (checklist exists, privacy questions don't)
- [ ] Stock content ships for every shelf a new user can open (shelves filled with test posts instead)
- [ ] Every "new" action has a sensible name, type and place
- [ ] Every empty state says why it's empty and what to do next

**In and out**
- [ ] Every import the jobs need works (no import from other networks)
- [ ] Every way out round-trips
- [x] Saved work from the old version still loads (older builder posts and profiles load)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss
- [ ] Edge list per job has tests
- [ ] Two accounts can't see or change each other's work (one account walked; feed-001 open)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px
- [ ] Shortcuts work whatever has focus
- [ ] What the user just made stays on screen after create (new post lands below the checklist)
- [ ] The playbook's identity, honesty, kit and rubric gates pass

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template

## 9. Test data left in Conclaude

Cleaned up at the end of the walk:
- Private post "TEST post (Social walk Dec 17, private) …" and its TEST reply: **deleted**.
- Follow of builder02: **unfollowed**.
- Heart on the TEST post: removed before deletion.

Left (no way to delete from the UI):
- Social group **"TEST group (Social walk Dec 17, private)"**, private, Conclaude the only member, with one group post "TEST group post (walk): meetup Saturday?". The panel offers Leave but no Delete.
- One For You "Not interested" on the fixture post "B4P7 training-room probe".
- Thread composer: preview text typed, no draft created. Forum: nothing created.
