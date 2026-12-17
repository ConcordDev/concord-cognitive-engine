# Owner checks: what was fixed and what is left

The rule: the acting user comes from the session (`ctx.actor`, `req.user`), never from the request body, and every read and write checks ownership or group membership. Helpers live in `server/lib/lens-authz.js` (`actorId`, `requireOwner`, `requireRecordOwner`, `requireMember`, `isAdmin`).

Tests: `server/tests/owner-checks.test.js` (two accounts: B never reads or changes A's data).

## Fixed in this PR
| Where | Problem | Fix |
|---|---|---|
| `server/domains/mail.js` `actorId` | a `userId` in the request body beat the session, so a caller could send, read, star or delete as anyone | session only |
| `hypothesis.*` macros (`confirm`, `reject`, `refine`, `archive`, `delete`, `add_test`, `update_test`, `add_evidence`, `add_prediction`, `verify_prediction`) in `server.js` and the `/api/run` dispatch in `routes/user-dispatch.js` | any signed-in user could confirm, reject or delete another user's hypothesis | owner (or admin) only; ownerless system hypotheses are admin-only; `hypothesis-create` via dispatch now records the owner |
| `council.proposal-vote` and every proposal response | `voters`/`votes` listed who voted what; the audit row carried the voter's name and choice | caller gets only their own choice (`myVote`) plus counts; audit says "A ballot was cast" |
| `council.audit-update` / `audit-delete` | an author could rewrite or erase audit rows | append-only: both refuse; the Edit and Delete buttons are removed from CouncilChamber |
| `council.audit-append` and every audit actor | `authorName`/`actorName` in the body set who the row was "by" | name comes from the signed-in account |
| `GET/POST /api/council/sessions`, `/sessions/:id`, `/debate`, `/deliberate`, `/proposals` | no sign-in; one member could read every member's sessions and debates | sign-in required; a session or debate records its owner and is returned only to them (or an admin); ownerless older rows are admin-only |
| Mind of Concord reasoning traces | already gated (`reasoningTraceAccess`, `projectReasoningTraces`) | no change needed |

## Still open (listed, not fixed here)
Counts come from the commands shown. Triage each as: read of another user's private data, write as another user, or a legitimate public/admin lookup.

1. **`server/routes/api-billing.js`**: `GET /keys/:userId`, `/usage/:userId*`, `/free/:userId/:category`, `/monthly/:userId`, `/alerts/:userId`, `/fees/:userId` have no sign-in or owner check (reads skip `authForWrites`), and `POST /keys`, `DELETE /keys/:keyId`, `POST /alerts`, `DELETE /alerts/:alertId` take `userId` from the body. Left alone on purpose: it sits next to billing, which is off limits for now. Needs its own reviewed PR.
2. **`server/routes/legal-liability.js`**: `GET /:userId/...` disclaimer and agreement reads by path id, no owner check.
3. **`server/routes/world.js`** (29 hits): many `/:userId/...` reads (job, mastery, notifications, friends, voice history, achievements). Some compare viewer to `:userId` (lines near 288, 1487, 1713, 1812); the rest don't. Several are meant to be public profile data, so each needs a decision.
4. **`server/routes/federation.js`**, `social-core.js`, `helpers-extended.js`, `social-extended.js`, `creative-marketplace.js`, `world-orgs-extended.js`, `studio.js`, `storage.js`: body, query or path `userId` used as the subject.
5. **`server/server.js`**: 51 body/query/params `userId` reads (counts below).
6. **17 domain files** still fall back to `input.userId` when the session has no user (`actor.userId || input.userId`): secrets, reason, metacog, player-corpse, religion, workspace-rooms, culture, training-room, combat-polish, achievements, contrib, beats, decomp, lfg, conkay, housing, robolab. The session wins when present, so this only matters for callers with no session; the anonymous-write gate (`guardAnonWrites`) covers writes. Replace with `actorId(ctx)` from `lens-authz.js` and refuse when null.
7. **Council groups**: the council is still one shared store for every account (`cShared`). Real groups with membership checks are the Council dossier's steps 5-6.
8. **Council private rows**: the client still writes audit rows through `audit-append`, so a private item's title can land in the shared audit if the client puts it in `details`. The server-written audit (dossier step 2) closes this.
9. **`hypothesis.list` / `hypothesis.get`** still return everyone's hypotheses.

## Reproduce
```
grep -nE "req\.(body|query|params)\??\.(userId|user_id|actorId|fromUserId)" server/server.js server/routes/*.js | wc -l      # 155 (server.js 51, routes/world.js 29)
grep -rlE "actor\??\.userId *\|\| *(input|params)\??\.(userId|actorId)" server/domains | wc -l                              # 17 files, 41 lines
grep -lE "\|\| *['\"]anon['\"]" server/domains/*.js | wc -l                                                              # 235 domains with an "anon" fallback
```
