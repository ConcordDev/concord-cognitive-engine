# Social — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** share what you make and follow the people you care about: posts, a feed you can steer, communities for longer talk, and threads you can publish to Bluesky and Mastodon.

## 0. Intake

Lenses merged in: `social` (home), `feed`, `forum`, `thread`, plus the profile feed from `timeline` (see the Calendar sheet).

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| social | 28 + REST (`server/emergent/social-layer.js`, `server/routes/social-*.js`, inline `/api/social/*` in server.js) | Keep as the base: one post store with audiences, follow graph from real follower sets, DMs (shared with Messages), notifications with push, reports into platform moderation |
| feed | 39 | Keep the timeline's steering tools (lists, bookmarks folders, saved searches, content controls, "why am I seeing this"). Polls, lists and blocks fold into social's versions |
| forum | 41 | Keep as **Communities**: categories, topics, votes (no self-votes), awards, subscriptions. Connect it to platform moderation, rate limits and blocks |
| thread | 35 | Keep the thread writer and scheduler (Typefully-like) with real Bluesky and Mastodon publishing |
| timeline (feed part) | ~30 | Profile timeline and albums fold into social profiles; "memories" become one "On this day" |

**Main findings:**
- **Three For-You rankers.** Keep `lib/social-feeds.js` (it honours "not interested" and "show less"); the inline `/feed/foryou` in server.js skips the hide, show-less and mute filters and must go.
- **Stacked `/api/social` route layers** (groups, identity, core, engagement, inline server.js) serve overlapping paths. One layer.
- **Built more than once:** polls, lists, mute/block (feed's block list is enforced nowhere else), audio rooms vs feed spaces, two sets of reactions and replies, likes and comments again on `/api/media`, separate social and forum notifications.
- **Not what it says:** thread's "AI" hook and rewrite are templates; `engagement-sync` stores numbers the user types; `docs/lens-specs/thread.md` claims X and LinkedIn publishing, which are copy-and-paste only; forum mod teams store a name but grant no power; live streams capture the camera but viewers never receive video.
- **Money-gated:** the feed's buy button posts a browser-supplied price and seller to `/api/economy/transfer` (it needs a server-side price check before money work turns back on); `TipForm` is unused; no creator payouts.
- **Good news:** no seeded posts or fake follower counts were found.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Creator | Instagram | Share new work | Finished a song or a drawing | People see it and respond | Post with media, the right audience, real likes and replies |
| Reader | X, Bluesky | Keep up with people they follow | Opens the app | Caught up in five minutes | Following feed in order; For You with "why"; mute and "show less" work |
| Community member | Reddit, Discourse | Ask and answer in a community | A question | A useful answer | Topic with replies and votes; answer marked |
| Community moderator | Discourse | Keep a community healthy | A spam wave | Spam gone, members safe | Flags reach a queue; mod actions logged; rate limits slow new accounts |
| Writer | Typefully | Publish a thread to other networks | A draft | Thread live on Bluesky and Mastodon | Posted with real links back; X and LinkedIn say "copy to post" |
| Anyone | Every network | Stay safe | A harasser | Harasser can't reach them | One block works in posts, replies, DMs, communities |

Real devices: phone at 390 px first; laptop for long posts and moderation.

Won't do yet: sell or tip (money work); live video until viewers can actually receive it; post to X or LinkedIn automatically.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Share · post | Post with media and audience | Must | public, followers, private; alt text; content warning | none | social post store, `/api/artifact/upload` | private post hidden from a stranger |
| Share · DTU | Post a DTU or cite one | Must | preview card | none | `/cite`, DTU share | card opens the DTU |
| Follow · graph | Follow, followers, requests | Must | private account option | none | social-layer | counts from real sets |
| Read · feeds | Following and For You | Must | why, not interested, show less, mute words | none | `lib/social-feeds.js` only | muted word never shows |
| Read · lists | Lists and bookmarks | Expected | one lists feature | none | merge feed and social lists | list feed shows only its members |
| Talk · reply | Replies and quotes | Must | one replies system | none | merge `lensReplies` and REST comments | reply count matches the replies |
| Community · topics | Communities with topics and votes | Must | categories, tags, solved | none | forum actions | self-vote refused |
| Community · moderate | Mod queue, rate limits, screening | Must | one queue with the platform, real mod roles | none | `routes/moderation.js` + forum flags | forum flag shows in the platform queue |
| Publish · thread | Thread writer and scheduler | Must | split, preview per network, schedule | none | thread queue, `lib/social-publish.js` | Bluesky post goes live at the set time |
| Notify | One notification centre | Must | per type, push | none | merge social and forum notices | reply in a community notifies once |
| Safety · block | One block and mute list | Must | everywhere | none | social block | blocked user disappears from feeds, replies, DMs, communities |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry: not The Situation Room (news), not The Cork Wall (board), not The Notebook (chat).

**A. The Commons (recommended).** A village green with a notice post, benches and lamp-posts at dusk: dusk blue-grey, chalk white, one marigold.
- **Signature: the notice post.** A new post pins to the notice post with a small tack only when the server accepts it (screening passed, saved). Replies hang underneath as smaller notes. A post that is held for review shows "waiting for review" in words, never a tack.
- **Palette family:** dusk blue-grey, chalk white, lamp-post black, marigold as the only action colour.
- **Type:** Gloock for display names, Onest for controls, Geist Mono for counts and times.

**B. The Porch.** Neighbours on front porches; a porch light comes on when someone you follow posts. Warm, but quieter for communities.

**C. The Pub Noticeboard.** Wood panelling and pinned flyers for communities. Wood and pins sit near The Cork Wall.

## 4. First ten minutes and defaults

First open: pick a few people or communities to follow (real accounts, by topic), then the Following feed. Privacy choices are asked up front in two plain questions: "Who can see your posts?" and "Who can message you?" (default: people you follow).

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New post | none | audience = the last one used | composer | the composer |
| New topic | title typed | in the open community | Communities | the topic |
| New thread draft | first line typed | Bluesky + Mastodon if connected | Threads | the draft |

Empty states: Following feed empty says "Follow a few people and their posts show up here." Communities empty says "Join a community or start one."

## 5. Data, in and out, edges

| In / out path | Round-trip test |
|---|---|
| Profile and posts export | every post with media |
| ActivityPub federation (opt-in) | a Mastodon user follows and sees posts |
| Bluesky and Mastodon publish | post appears with the same text |

| Job | Edge case | Test or reason |
|---|---|---|
| Post | upload fails halfway | post not published, draft kept |
| Feed | everything muted | says so, not an empty error |
| Community | moderator removes a topic with replies | replies go with it, logged |
| New account | posting 20 times in a minute | rate limit in words |

## Build plan

1. One ranker, one route layer, one block list, one notifications centre.
2. Forum into platform moderation, rate limits and screening.
3. Honesty fixes: thread "AI" called templates, typed-in engagement labelled, X and LinkedIn as copy-to-post, hide live video until viewers can receive it.
4. Owner picks the identity; rooms: Home, Communities, Threads, You.
5. Redirect feed, forum and thread routes; no domain deleted.
6. Builder walk with two accounts, then a role walk as a creator and as a moderator.

Reuse: social-layer, `lib/social-feeds.js`, forum's voting and awards, `lib/social-publish.js`, the moderation queue.

## Folded lenses

### answers (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Ask, answer, edit, delete and restore (`question-ask`, `question-list`, `question-detail`, `question-edit`, `question-delete`, `question-restore`, `answer-post`, `answer-edit`, `answer-delete`, `answer-restore`, `comment-add`) | Communities, as a Question topic type in any community |
| Votes, accepted answer, reputation bounties, privilege tiers (`vote`, `answer-accept`, `bounty-start`, `user-reputation`, `privileges`, `dashboard`) | Communities topic view; accepted answer is the forum's "solved" mark; reputation and badge tier on the You profile |
| Tags, tag watch, subscriptions, notices (`tag-list`, `tag-watch`, `question-subscribe`, `notifications`, `notifications-mark`) | Communities tags and follow; notices go to the one notification centre |
| Search, related questions, duplicate check and linking (`search`, `related`, `find-duplicates`, `link-duplicate`) | Communities search, and the "similar questions" check while asking |
| Edit history with diffs (`revisions`) | Communities topic, History |
| Flag, close-vote, reopen, mod queue (`flag`, `close-vote`, `reopen`, `mod-queue`, `mod-resolve`) | The one platform moderation queue (Communities, Moderate) |
| Q&A items in the feed (`feed`) | Home feed, as community activity |
| Stack Overflow search (outside source) | Communities ask flow: "Search Stack Overflow first" |

Dropped: the Oracle tab (30 STSVK hard-problem pairs) is Concord-internal and goes to Mind of Concord; the "view-event" artifact written on page load exists only so the wiring scanner counts the page.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
