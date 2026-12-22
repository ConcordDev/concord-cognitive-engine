# Messages — product sheet

Status: stages 0–5 drafted, identity pitched (owner picks) · last updated 2026-12-17 · builder: open · tester: open

**One line:** talk to people: direct messages, group chats and team channels that really reach everyone in them, with your Gmail in the same place.

## 0. Intake

Lenses merged in: `message` (home), `mail`.

| Domain | Actions | Keep / merge / drop |
|---|---|---|
| message | ~72 | Keep channels, threads, reactions, pins, saved, scheduled send, snooze, labels, status, slash commands, search, notification prefs. The Inbox tab already runs on the **social DM system** (`/api/social/dm/*`) |
| gmail (mail's client) | ~23 | Keep the real Gmail client: threads, drafts, send, reply-all, forward, attachments |
| mail (player mail) | 14 | **Move to Concordia.** It is in-game mail with Concord Coin escrow and cash on delivery, so it waits on money work too |

**One message system.** There are two DM systems (message.js dm/group_dm and social DMs). Keep the social DM system as the base (it has block checks, message requests and real delivery with push) and build group chats and channels on it.

**What's broken today (fix before ship):**
- Channels like #general and #random are private to the person who made them. Only DMs are shared.
- Huddles: the camera is local only, so nobody else can join or see them.
- Typing indicators go only to the person typing.
- Edit and delete don't work in shared DMs (they only look in the sender's own store).
- @mentions are stored as the typed handle, not a user id.
- Group DMs have no block check; anyone can add any user id (up to 50).
- No report action anywhere in the message lens.
- The Gmail screen says tokens are "encrypted at rest", but they are only encrypted when a secret key is set; otherwise plain text with a warning (`lib/connector-tokens.js:112`). The screen must say what is true for this server.
- `mail.js` reads `input.userId` before the signed-in user (`actorId`, line 30). The lens-run actor check in `server/lib/actor-identity.js` should refuse a spoofed id, but the order in mail.js should still be flipped.
- `server/domains/slack.js` is a real Slack connector that nothing calls; "SlackSection" is internal channels dressed like Slack. Rename it.

Overlaps: Chat (The Notebook) is talking to Claude; Messages is talking to people. Message AI (summaries, smart reply) calls Chat's model rather than copying it.

## 1. Users and jobs

| Role | Reference | Job | Start state | Result outside the app | How we know it worked |
|---|---|---|---|---|---|
| Anyone | iMessage, WhatsApp | Message a friend | Wants to make plans | Plans made | DM delivered with push; read state from the other side |
| Group | WhatsApp groups | Plan with five people | Weekend trip | Everyone knows the plan | Group chat where all five see every message |
| Small team | Slack | Talk in channels | Project starts | Work agreed in writing | #channel visible to every member; threads, mentions notify the right person |
| Team | Slack huddles | Talk live for 10 minutes | Quick question | Decision made | Two people hear each other (needs a real WebRTC connection) |
| Person with Gmail | Gmail, Superhuman | Clear email without switching apps | 30 unread | Replies sent | Reply from Concord arrives in the other person's Gmail |
| Person being bothered | Any messenger | Stop someone messaging them | Unwanted messages | Messages stop | Block works in DMs, groups and channels; report reaches moderation |

Real devices: phone at 390 px first (most messages); laptop for channels and Gmail.

Won't do: claim end-to-end encryption (there is none; the privacy page says who can read messages); send SMS.

## 2. Parity sheet (Musts)

| Job · step | Feature | Tier | Depth (controls) | Content | Backend | Test |
|---|---|---|---|---|---|---|
| Talk · DM | Direct messages | Must | requests from strangers, read state, edit, delete, recall | none | social DMs | edit shows for both people |
| Talk · group | Group chats | Must | add/remove, leave, name, block check | none | build on social DMs | blocked user can't be added |
| Talk · channel | Team channels | Must | public/private, members, topic | none | **fix** channel sharing | a member sees #general |
| Talk · thread | Threads and mentions | Must | reply in thread, @person notifies | none | threads, **fix** mentions to user ids | @Sam notifies Sam only |
| Talk · react | Reactions, pins, saved | Must | one "saved" (merge pins, bookmarks, saved) | none | message actions | pin shows to everyone in the channel |
| Talk · media | Files, images, voice notes | Must | preview, size limit | none | files, voice | voice note plays on the other phone |
| Talk · live | Huddles | Expected | audio first, then video | none | **new** WebRTC between people | two browsers hear each other |
| Time · later | Scheduled send, snooze | Must | time, time zone | none | scheduled send heartbeat | sends at the set time |
| Find · search | Search messages | Must | person, channel, date | none | search index | finds a word from last month |
| Mail · Gmail | Gmail client | Must | threads, drafts, labels, attachments | none | gmail domain | reply lands in the other person's Gmail |
| Safety · block | Block, mute, report | Must | one block list for DMs, groups, channels; report to the moderation queue | none | social block, **new** report | blocked user's messages stop everywhere |
| Status | Status and notification settings | Must | do not disturb, per channel | none | status, notification prefs | DND stops push |

## 3. Identity (pitch: three directions, owner picks)

Checked against the registry: not The Notebook (chat with Claude), not The Situation Room (news).

**A. The Pneumatic Tube (recommended).** An old office's message tubes: frosted glass, cream capsules, graphite, one tube violet.
- **Signature: the capsule.** A sent message drops into the tube as a capsule and arrives on the other side only when the server delivers it. Until then it shows "sending"; if delivery fails it comes back to you with the reason. A read message's capsule opens.
- **Palette family:** frosted glass grey, capsule cream, graphite ink, tube violet as the only action colour.
- **Type:** Bricolage Grotesque for names, Albert Sans for controls, Overpass Mono for times.

**B. The Post Office.** Pigeonholes, stamps and a postmark. Signature: a letter gets its postmark when delivered. Strong for Gmail, slow-feeling for chat.

**C. The Walkie-Talkie.** Push-to-talk radio for a crew. Signature: the channel's light blinks when a live message comes in. Good for huddles, thin for email.

## 4. First ten minutes and defaults

First open: "Who do you want to talk to?" with a search of people you follow, plus **New group** and **Connect Gmail**. No sample conversations.

| "New" action | Name | Type/role | Lands where | Selected after |
|---|---|---|---|---|
| New message | the person's name | DM | Inbox | the conversation, cursor in the box |
| New group | names of the members | group | Inbox | the group |
| New channel | "#" + name typed | public to the team | Channels | the channel |

Empty states: Inbox empty says "Start a conversation with someone you follow." Privacy line under the composer the first time: "Messages aren't end-to-end encrypted. People in the conversation and Concord's servers can read them."

## 5. Data, in and out, edges

| In / out path | Round-trip test |
|---|---|
| Conversation export as text or JSON | all messages, with times and names |
| Slack export in (channels) | channels and messages imported (Expected) |
| Gmail attachments in and out | attachment opens on both sides |

| Job | Edge case | Test or reason |
|---|---|---|
| DM | recipient blocks mid-conversation | sender sees it can't be delivered |
| Group | member leaves | can't read new messages |
| Edit | edit after the other person read it | shows "edited" |
| Offline | send without signal | queued, marked "sending", sent later |

## Build plan

1. One message system on social DMs; fix channel sharing, edit/delete, mentions, typing, group block checks.
2. Report action and one block list everywhere.
3. Honest Gmail token wording; flip `mail.js` actorId order; move player mail to Concordia.
4. Owner picks the identity; build Inbox, Channels, Mail rooms.
5. Huddles with real WebRTC (Expected).
6. Builder walk with two accounts on two phones.

Reuse: social DM system, message.js channel features, the Gmail client, push delivery.

## Folded lenses

### anon (from STANDALONE_APPS_SORT)

| Capability | Where it lives |
|---|---|
| Pseudonymous alias, rotate it, alias directory (`identity`, `rotateIdentity`, `directory`) | Inbox, New message, "Message as an alias"; alias settings under your status menu |
| Alias conversations with sealed sender (`startConversation`, `listConversations`, `readConversation`, `sendMessage`, `deleteConversation`) | Inbox, beside normal DMs and marked as alias chats; rebuilt on the one social DM system |
| Safety numbers and peer verification (`safetyNumber`, `verifyPeer`) | Inbox, conversation details, Verify |
| Disappearing messages (`setDisappearing`, `sweepEphemeral`) | Inbox, conversation details, Disappearing messages (offered on every DM, not only alias chats) |

Moves out: the privacy lab (`anonymize`, `privacyRisk`, `differentialPrivacy`, `privacyBudgetStatus`, `privacyBudgetReset`) and the Tor relay status card go to Legal compliance, as the sort says. Note: Concord holds the alias keys, so the alias screens keep this sheet's "not end-to-end encrypted" line.

## 8. Role walk
Not yet.

## 9. Re-walk
Not yet.

## Finished-product checklist
Copy from `docs/LENS_ASSEMBLY_LINE.md` and tick at stage 10.
