# Messages dossier

**Readiness tier: Not ready.** You can't yet prove a single message reaches another person: channels are private to whoever made them, typing and mentions only reach the sender, and the DM flow hides people behind raw ids. To reach **Developing**: one message system on the social DMs, shared channels with members, a two-account walk that shows delivery, read state, edit/delete and block working both ways.

Walked 2026-12-17 on concord-os.org as the Conclaude account, desktop 1440 px and phone width (500 px, the narrowest the test browser allows; the checklist asks for 390 px, so re-check there). Messages is the merge of `message` (home) and `mail` (merge map batch 3, 2→1); mail's player mail (in-game mail with Concord Coin escrow) moves to Concordia, the Gmail client stays. The walk used /lenses/message end to end, plus /lenses/mail. Plan tested against: `docs/lens-specs/message-product-sheet.md` on PR 3288.

People walked:
1. **Ana, texting a friend and a group of five**: start a DM, find the person, send, see it land, make a group.
2. **Theo, small team lead**: post in #general, @mention someone, reply in a thread, pin the decision, check activity, start a huddle.
3. **Lou, sharing a file or a DTU in a conversation**: upload a file to the channel, find it later.

Limits of this walk: there is one test account, and nothing may be sent to a real person, so **delivery to a second person, read receipts, edit/delete on the other side, block, message requests and push were not verifiable**. A self-DM is refused by design. The site chrome (footer, music bar, install banner) covering the "New message" button is fixed in unmerged PR 3286; it is mentioned where it hits but not counted.

## 1. Identity

Messages is where you talk to people: DMs, group chats and team channels that really reach everyone in them, with your Gmail in the same place. It does not claim end-to-end encryption and does not send SMS; it says so once, in one plain line.

Recommended identity (plan pitch A, "The Pneumatic Tube"): frosted-glass grey surfaces, capsule cream bubbles, graphite ink, and tube violet as the only action colour. The signature moment is a small capsule that slides into the tube when you send and pops out on the other side when the server confirms delivery, so "sent" is never shown before it's true. Owner still picks between A Pneumatic Tube, B Post Office, C Walkie-Talkie.

## 2. What "full product" means (build stages)

From the plan's jobs and parity Musts, in the order a user meets them:

1. **One app, one door.** /lenses/message is "Messages"; /lenses/mail and /messages redirect into it (Gmail becomes a tab inside it). Player mail moves to Concordia.
2. **First open asks "Who do you want to talk to?"** A people search by display name with avatars (people you follow and talked to first), plus "New group" and "Connect Gmail", plus the one privacy line.
3. **One message system.** Every conversation (DM, group, channel) rides the social DM base (`/api/social/dm/*`) so both sides see the same thread. No per-user copies.
4. **Channels with members.** Create a channel with a name, topic, public/private, and members; everyone in it sees posts, threads, pins, files and huddles.
5. **Mentions and activity by user id**, delivered to the person mentioned, clickable to the message.
6. **Real-time to others.** Typing, new messages, edits and deletes go to the other members, not back to the sender.
7. **Safety.** Block, mute, report on any message or person; group adds respect blocks; message requests for strangers.
8. **Saved, search, files, voice notes, scheduled send, snooze, status/DND** as one set each, in plain words.
9. **Huddles** with real audio (WebRTC) to the other members (Expected).
10. **Gmail** read, search, reply, label, with honest wording about storage.
11. **Phone first** at 390 px: list → conversation → back, composer pinned above the keyboard.

## 3. Walk findings

### Top 3 blockers

1. **Channels and mentions don't reach anyone else.** #general and #random are seeded per user (`server/domains/message.js:367-369`) and stored in that user's own `s.messages`, so a channel is private to whoever made it even when marked public. @mentions are stored under the typed handle text (`message.js:~483-489`), not a user id, and Activity showed my own mention back to me with the pre-edit text. Typing events go only to the typer's own room (`message.js:~1309-1336`): after sending I saw "Conclaude is typing…".
   - Acceptance: with two accounts A and B in one channel, B sees A's post, thread reply, pin and file within 2 s; @B lands in B's Activity linked to the message with current text; B sees "A is typing", A does not.
2. **Starting a conversation exposes ids and test accounts, and errors pile up.** The composer asks "Recipient — search by username or paste a userId". Typing "da" listed internal bot and QA accounts (`usb6_…`, `qa_chat_20260927_…`, `fork-agent-fork_…`) with raw UUIDs and no names or avatars; picking one put a raw UUID in the box. Old results stay while a new query loads (~1 s). Searching "conclaude" offers yourself; sending to yourself is refused three times at once: raw lowercase inline text, a toast hidden behind the New message button, and a red site-wide debug banner ("cannot message yourself", with "hybrid" and "Debug" buttons and a "1 issue" panel).
   - Acceptance: search matches display names and handles only, hides system/test accounts and yourself, shows avatar + name + @handle, shows a loading state instead of stale rows; picking makes a name chip; any refusal shows once, in plain words, next to the composer; no debug banner for ordinary users.
3. **The team features are buried and the screens don't say what they are.** The first screen is an empty Gmail-style folder list (Inbox/Starred/Snoozed/Sent/Archive/Trash, all 0) with a blank middle column and "Select a thread to read." Channels, huddles, files and activity live behind the 4th tab "Connect", in an icon rail with 13 unlabelled icons (two bells and two bookmarks that look the same), above a long "Real-world messaging tooling" list of GitHub repos (Kafka, MQTT, RabbitMQ…) with "cached GitHub results… rate-limited". Status says "CONNECTING" then "Offline" while the top bar says Online and posting works.
   - Acceptance: first screen is the conversation list with "Who do you want to talk to?" when empty; channels and DMs share one list; the rail has text labels (or tooltips plus a labelled phone menu); the GitHub repo list is removed from Messages; the status dot matches what the server is doing.

### Every issue

Where / what / acceptance check. Numbered for tickets (suggested FIX-messages-001 onward, in this order).

**Start and navigation**
1. *Inbox view*: empty folder list, blank middle column with no empty-state text, no privacy line. Accept: guided empty state with "Who do you want to talk to?", New group, Connect Gmail, one privacy line.
2. *Header*: "Data tier: Live. Real, polled live from an external source." badge and notice strip on a messaging app. Accept: no data-tier strip, or a plain one-liner that's true.
3. *Status*: LiveIndicator shows CONNECTING → Offline while posts succeed. Accept: status reflects the socket; hidden when fine.
4. *View tabs*: switching Inbox/Workbench/Labels/Connect highlights the tab at once but the old panel stays 1–2 s; on the phone, Inbox stayed on the Connect panel until reload. Accept: panel changes with the tab within 100 ms; test switching all four.
5. *Four top tabs*: Workbench/Labels/Connect are builder words. Accept: nav is Chats, Channels, Gmail, Saved (or the plan's places).
6. *"New message" button*: covered by the music bar at 1440 and by the bottom nav on the phone (chrome, PR 3286; also FIX-message-002). Not counted.

**Composing and DMs**
7. *Composer placeholder* "paste a userId". Accept: "Name or @handle".
8. *Recipient search* lists bots/test accounts with UUIDs, matches inside ids, no avatars. Accept: as blocker 2.
9. *Stale results* while a new query loads. Accept: loading row; results always match the current query.
10. *Self in results* and triple error on self-send. Accept: self hidden; one plain error.
11. *Global debug banner and "1 issue" panel* visible to users on a normal refusal. Accept: debug surfaces only for admins.
12. *Picked recipient* shows as raw UUID. Accept: name chip with remove X.
13. *Delivery, read state, edit/delete for both sides, block, message requests, push*: **not verified** (one account). Accept: two-account test script in CI plus a manual walk (plan step 6).

**Channels and teamwork (Connect tab)**
14. *Channels private to creator* (blocker 1).
15. *New channel form*: name, type (Channel / Direct message / Group DM), Private, Create; no members, no topic, no way to add people to a Group DM. Accept: members picker (name search as in 8), topic, public/private explained.
16. *Archive icon* sits right beside each channel name, one mis-click away. Accept: archive lives in the channel's menu with a confirm and undo.
17. *Typing echo to self* (blocker 1).
18. *Messages top-anchored*; newest message not at the bottom near the composer. Accept: list bottom-anchored, scrolls to newest on send.
19. *Channel pane taller than the viewport*; composer below the fold at 1440; page jumps on actions. Accept: pane fits the viewport, composer always visible, no scroll jump.
20. *Smart reply chips on your own message*. Accept: suggestions only on others' messages, and optional.
21. *Thread reply count* ("1 reply") appears only after a re-render. Accept: count updates when the reply posts.
22. *Edit* works and shows "(edited)" (good); *Activity* keeps the pre-edit text, has no channel or sender, and isn't clickable. Accept: Activity row shows who, where, current text, opens the message.
23. *Pins* work ("1 pinned"). Keep.
24. *Huddles*: "Start a huddle" with topic and Audio/Video; plan says camera/mic are local only. Not started (would ask for camera/mic). Accept: WebRTC to other members, join/leave, mute, clear "you're the only one here".
25. *Files*: upload works, but the file is renamed `upload-f189cff085d69f36.txt` (original name lost) and lives only in the Files list, not in the conversation. Accept: keeps the original name, posts into the conversation as a file card, preview for images/PDF, "Share a DTU" picker next to it.
26. *Scheduled*: "Scheduled sends 0" with a yellow "Flush due now" builder button. Accept: no Flush button; schedule from the composer's send menu.
27. *Icon rail*: 13 icons, no labels, duplicates (bell ×2, bookmark ×2, a 💬 emoji button). Accept: labelled, de-duplicated, max 7 places.
28. *GitHub repo list* ("Real-world messaging tooling", Save as DTU, cached/rate-limited note) inside Messages. Accept: removed.
29. *"SlackSection"* is internal channels dressed as Slack while `server/domains/slack.js` (a real connector) is unused. Accept: rename to Channels; Slack connector either wired or removed.

**Workbench**
30. *Saved tab* copy "Star any message via /api/lens/run domain=message action=save-message". Accept: plain "Star a message to keep it here."
31. *Dead X Close button* inside the Workbench tab. Accept: removed or works.
32. *Voice tab*: no record button; copy "Audio files persisted separately via DM substrate". Accept: hold-to-record in the composer, voice note plays inline.
33. *Workbench search* "0 messages indexed in your local search corpus" (FIX-message-008). Accept: search just works over your conversations.

**Gmail and Mail**
34. *Gmail row* says "— real inbox (connect to load)" at the top of Connect. Accept: Gmail is its own tab with the connect wall from /lenses/mail (which is good).
35. *Gmail screen claims* "tokens are encrypted at rest" (`components/message/GmailSection.tsx:199`) but that's only true when the server secret key is set (`lib/connector-tokens.js:112`). Accept: wording matches the setting, or the key is required in production.
36. *`server/domains/mail.js:30`* `actorId` reads `input.userId` before `ctx.actor.userId`, so a request can act as another user. Accept: actor comes only from the session; test that a forged userId is ignored. (Security; ship first.)
37. */lenses/mail* at phone width is clean: Inbox/Starred/Important/Sent/Drafts/Player mail chips, "Bring your inbox here" connect wall. Use it as the layout reference. Its data-tier strip is long and talks about Concord Coin; trims when player mail moves to Concordia.

**Safety and privacy**
38. No *report* action anywhere; group DMs have no block check (plan). Accept: Report on message and person; group adds skip people who blocked you.
39. No privacy line saying messages aren't end-to-end encrypted. Accept: one line on first screen and in settings.

**Export**
40. *.dtu export* button calls `DTUExportButton domain="message" data={{}}` (empty) (FIX-message-003). Accept: exports your conversations, or the button is removed.

**Phone (500 px)**
41. *Inbox* keeps the desktop 3-pane: folder list takes half the width, sideways scroll bar, no list→thread flow. Accept: one pane at a time under 768 px.
42. *Connect workspace* squeezes rail + sidebar + main into 500 px; main pane ~80 px, text breaks per word ("Sched / sends"). Accept: rail becomes a bottom sheet or top menu; one pane at a time.
43. *Tab strip* scrolls sideways with "Connec" cut off. Accept: fits or uses a proper segmented control.

## 4. Visual direction

Layout: one list on the left (conversations, channels and DMs together, unread first), the conversation in the middle, details drawer on the right only when asked. Under 768 px, one pane at a time with a back arrow. Composer pinned to the bottom of the conversation; message list bottom-anchored.

Type: Bricolage Grotesque for names and headings (600, 15–17 px in lists, 22 px conversation title), Albert Sans for messages and controls (400/500, 15 px, 1.45 line height), Overpass Mono for times and counts (12 px, 60% ink).

Colour: surfaces frosted grey (#1B1D22 dark / #EEF0F3 light) with a 12 px backdrop blur on the list and drawer; your bubbles tube violet (#6E56CF) with white text; others' bubbles capsule cream (#F4EBDD light / #2A2620 dark) with graphite ink (#1E1F24 / #ECE8E1); violet is the only action colour (send, primary buttons, unread dot). Errors in plain red text next to the composer, never a banner. AA contrast on every pair.

Motion: on send, the bubble shrinks into a 24 px capsule that slides right into a thin tube line (180 ms, ease-out) and the bubble settles as "sending"; on server confirm the tick fills (120 ms). Incoming messages rise 8 px and fade in (140 ms). Typing is three soft dots in the other person's colour. All motion off under prefers-reduced-motion.

Phone (390 px): list rows 64 px tall with 40 px avatars; conversation header 56 px; composer 52 px with attach, text, voice/send; tap targets 44 px minimum; no horizontal scroll anywhere.

Concrete specs: bubble radius 18 px (4 px on the tail corner), max width 72% desktop / 82% phone, 4 px gap within a run from one sender, 12 px between senders, timestamps only on the last bubble of a run or on hover/long-press.

Visual help: **struqapp/struq-design** for tokens and the list/drawer layout; **MengTo/Skills** for the send capsule micro-animation and motion timing; **sickn33/agentic-awesome-skills** for chat component patterns (composer, chips, read ticks). The 3D skill repos (Moh4696/open-3d-skills, cloudai-x/threejs-skills) aren't needed; the tube is 2D/CSS.

## 5. Code map

Frontend (`concord-frontend/`):
- `app/lenses/message/page.tsx` (145 lines): view switcher inbox|workbench|labels|connect (keys 1–4) inside `AnimatePresence mode="wait"` (likely the slow switch, issue 4); "New message" FAB (`fixed … right-[4.75rem] z-30`); `LiveIndicator`; `DTUExportButton domain="message" data={{}}` (issue 40).
- `app/lenses/mail/page.tsx` (Gmail client + player mail; layout reference), `app/messages/page.tsx` (848 lines, a second messages page to fold in).
- `components/message/`: `InboxShell.tsx` / `InboxPanel.tsx` (Gmail-style 3-pane), `MessageStream.tsx` (bubbles, smart replies, thread counts), `RichComposer.tsx`, `RecipientSearchInput.tsx` (136 lines; issues 7–12), `ConnectPanel.tsx` (Gmail row + SlackSection + MessagingRepos), `SlackSection.tsx`, `SlackShell.tsx` (icon rail), `ChannelList.tsx` (new channel form, archive icon), `ThreadPane.tsx`, `ChannelExtrasBar.tsx` (pins), `HuddlePanel.tsx`, `FilesPanel.tsx`, `DirectoryPanel.tsx`, `IntegrationsPanel.tsx`, `NotificationPrefsPanel.tsx`, `GmailSection.tsx` (line 199 wording), `LabelManagerPanel.tsx`, `MessageWorkbench.tsx` / `WorkbenchPanel.tsx` (saved/search/voice/reactions), `MessagingRepos.tsx` (GitHub list, remove), `StatusControl.tsx`, `MessageAskBar.tsx`, `SidePanels.tsx`.
- `components/mail/`: `ComposeMailPanel`, `MailFolderPanel`, `MailKeepMenu`, `playerMail.ts` (moves to Concordia), `client/` (Gmail).

Server (`server/`):
- `domains/message.js` (1650 lines): state in `globalThis._concordSTATE.messageLens`, per-user Maps; `msgActor(ctx)`; `usesShared(ch)` only for `dm`/`group_dm` → `sharedMessages`; channel seed lines 367–369; `isChannelMember`; mentions ~483–489; activity feed ~594–606; typing-start/stop ~1309–1336 (`emitToUserRoom(userId)` = self); directory ~1639.
- `domains/mail.js` (line 30 actorId order), `domains/gmail.js`, `domains/slack.js` (unused connector), `lib/player-mail.js`, `lib/connector-tokens.js:112`, `lib/email-service.js`, `routes/social-*.js` and `lib/social-persist.js` (the DM base to build on).

Tests today: server `message-shared-dm`, `dm-privacy-matrix`, `dm-realtime-participants`, `message-domain-parity`, `message-index-backfill`, `scheduling-message-sweep`, `mail-*`, `player-mail*`, `connector-gmail-client`, `depth/message-behavior`; frontend `message-005-compose-draft-error`, `message-composer-escape-007`, `message-index-note-008`, `mail-*`. Specs: `docs/lens-specs/message.md`, `message-capability-map.md`, `message-wave3-audit.md`, `mail-capability-map.md`; `audit/sec/DM-SURFACES.md`; northstar `docs/lens-northstar/82-message-northstar-concept.jpg`.

## 6. Open fix tickets (audit/fix-list/fix_tickets.jsonl) and which this dossier closes

Message (all OPEN):
- FIX-message-001 (New message doesn't open a composer): **opens now** via keyboard; mouse click blocked by chrome (PR 3286). Verify after 3286 and close.
- FIX-message-002 (390 px bottom nav covers New message): chrome, PR 3286; re-check.
- FIX-message-003 (export "Nothing to export"): step 9.
- FIX-message-004 (a11y 92, contrast, touch targets, font-preload warnings): step 12.
- FIX-message-005 (Mail compose autosave "no token"): step 10.
- FIX-message-006 (labels can't be deleted): step 11 (labels fold into Gmail tab; delete control).
- FIX-message-007 (Esc doesn't close Mail composer; silent disabled Add): step 10.
- FIX-message-008 (search "0 messages indexed"): step 8.

Mail: FIX-mail-001…019 are almost all player mail (COD, CC gifts, escrow, drafts, threading). They move with player mail to Concordia (step 10) and should be re-filed there. FIX-mail-003 (400s and "no token" toast when Gmail not connected) and FIX-mail-009 (mobile compose overflow) stay with Messages' Gmail tab. Fixed pending verify: FIX-mail-008, -011, -012.

New from this walk: issues 1–43 above, suggested ids FIX-messages-001 to -043 in that order.

## 7. Build order for Sonnet (smallest first, each with tests)

**How to ship this (the owner's rule, Dec 17):** one PR for the whole lens, with one commit per fix or step, each commit naming the finding it closes. Not a separate PR per step.

1. **Actor from session only in mail.js.** `actorId` ignores `input.userId`. Test: forged userId in input acts as the session user.
2. **Copy and cruft.** Composer placeholder "Name or @handle"; Saved-tab and Voice-tab copy in plain words; remove dead X, "Flush due now", the GitHub repo list (`MessagingRepos`), the data-tier strip; Gmail wording matches the key setting. Test: no "/api/", "userId", "substrate", "corpus" strings in Messages UI.
3. **One error, no debug banner.** Self-send and other refusals render once beside the composer; debug banner/panel only for admins. Test: self-send shows exactly one message; no `role=alert` banner for a normal user.
4. **Recipient search.** Match display name/handle, exclude self and system/test accounts, avatar + name + @handle rows, loading state, name chip on pick. Test: "da" returns no bot ids; stale query never shown; chip renders.
5. **View switch speed.** Drop or shorten the `AnimatePresence mode="wait"` exit so panels swap immediately; keep panels mounted. Test: switching tabs renders the new panel within one frame in RTL.
6. **Typing to others.** Emit typing to the conversation's other members, not self. Test: A's typing event reaches B's room, not A's.
7. **Shared channels with members.** Channels move to a shared store (like `sharedMessages`) with members, topic, public/private; seed #general per workspace, not per user; migrate existing per-user channel posts to the creator's channel. New-channel form gets a members picker and topic. Tests: B sees A's post/thread/pin/file; non-member can't read a private channel; migration idempotent.
8. **Mentions and Activity by user id.** Resolve `@handle` to user id at post time, deliver to that user's Activity with channel, sender, current text, link. Search over your conversations without an "index" step. Test: @B appears in B's Activity, updates on edit, opens the message.
9. **One message system + export.** DMs, groups and channels all ride `/api/social/dm/*`; fold `/messages` page in; `.dtu` export exports real conversations. Test: two-account DM round trip; export contains your messages only.
10. **Gmail as a tab; player mail out.** Move the /lenses/mail layout in as the Gmail tab; redirect /lenses/mail; hand player mail and its tickets to Concordia; fix compose autosave and Esc. Test: redirect; Gmail connect wall; Esc closes composer.
11. **Safety.** Report on message and person, block check on group adds, message requests for non-followers, privacy line. Labels get delete. Test: blocked user can't add you to a group; report creates a record.
12. **Layout and identity (The Pneumatic Tube).** One list + conversation + drawer; labelled nav; bottom-anchored list; composer always visible; archive into a menu; phone one-pane flow; tokens and motion from section 4; reduced motion; AA contrast. Test: visual snapshots at 390/1280/1440/1920; no horizontal scroll at 390.
13. **Files and DTUs in conversations.** Keep original names, post as file cards with previews, "Share a DTU" picker. Test: uploaded file appears in the conversation with its name.
14. **Voice notes, scheduled send, snooze** from the composer. Test: schedule then cancel; voice note plays.
15. **Huddles with WebRTC** (Expected). Test: two-browser join with a fake media stream.
16. **Two-account walk** (plan step 6) on a fresh pair of accounts, phone first; close tickets.

## 8. Finished-product checklist (from LENS_ASSEMBLY_LINE.md)

**Users**
- [ ] 2–4 roles, each with 3–6 jobs that end outside the app, approved by the owner (plan has 6 jobs; owner approval pending)
- [ ] Every job done end to end by an outside tester on a fresh account (this walk: one account, no delivery check possible)
- [ ] Real-device checks done by the owner, or named and scheduled (push, mic/camera for huddles)

**Depth**
- [ ] Every Must in the parity sheet built to its depth spec, with a test (shared channels, mentions, typing, huddles, report missing)
- [ ] No feature graded only as "exists" (huddles, voice, scheduled exist as shells)
- [ ] What the app won't do is said in the app, with the reason (no E2EE / no SMS line yet)

**First run**
- [ ] A new account opens on a starter or a guided empty state (opens on empty Gmail-style folders)
- [ ] Stock content ships for every shelf a new user can open (#general/#random seeded, but private)
- [ ] Every "new" action has a sensible name, type and place (New channel lacks members; New message asks for a userId)
- [ ] Every empty state says why it's empty and what to do next (Files and Scheduled yes; Inbox middle column blank)

**In and out**
- [ ] Every import the jobs need works (Gmail connect not walked: it signs in to a real Google account)
- [ ] Every way out round-trips (.dtu export sends empty data)
- [ ] Saved work from the old version still loads (needs channel migration, step 7)

**Holds up**
- [ ] Autosave survives a busy server without error noise or data loss (Mail draft "no token")
- [ ] Edge list per job has tests
- [ ] Two accounts can't see or change each other's work (mail.js actorId; check after step 7)

**Feels right**
- [ ] Main work surface useful at 1280 px; nothing overlaps at 1440 and 1920 px; fits 390 px (composer below fold; phone squeezes 3 panes)
- [ ] Shortcuts work whatever has focus (1–4 view keys exist; switching lags)
- [ ] What the user just made stays on screen after create, play, stop and undo (thread count late; top-anchored list)
- [ ] The playbook's identity, honesty, kit and rubric gates pass ("Offline" while working; Gmail "encrypted at rest"; builder copy)

**Record**
- [ ] Parity claim cites the role walk
- [ ] Leftover polish in one approved follow-up issue
- [ ] Lessons added to this doc or the template

## 9. Test data left in the Conclaude account

All in Conclaude's own workspace, which nobody else can see today (that is blocker 1), labelled TEST, dated 2026-12-17:
- #general: post "TEST walk (edited): kickoff notes for the launch, @Conclaude can you own the checklist?" (pinned, edited), with thread reply "TEST walk: thread reply, checklist draft by Friday".
- Activity: one mention entry from that post.
- #general → Files: one 61-byte text file saying "TEST walk file for the Messages lens dossier. Not real data." (shown as `upload-f189cff085d69f36.txt`). It has a Delete button.
- No DM, group, channel or huddle created; the self-DM was refused and stored nothing. Gmail not connected. Nothing sent to any other person, published, shared or bought.
