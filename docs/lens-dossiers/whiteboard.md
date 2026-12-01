# Lens dossier — Whiteboard

Drafted by B2 at the disposition of the lens's CB-1451 tickets
(2026-11-29, against main 9ff75eadd2). Evidence levels are marked
honestly: the three claimed tickets are security properties read in
code per their own terms; the rest of the surface is code-mapped from
the same read, not live-walked by this seat.

## 1. Purpose
A collaborative drawing/thinking canvas. Private boards are a
per-user workspace; shared boards are real-time multiplayer (scene +
cursors + votes) for invited participants; a platform-ACL layer adds
named view/edit grants on individual boards. A second, DTU-backed
canvas path (server.js `whiteboard.create/update/get`) stores a
board as a DTU with lineage to linked DTUs.

## 2. Layout map
- Domain surface (server/domains/whiteboard.js): templates (6
  starters: SWOT, retro, journey, mind map, …) · private boards
  (list/save/load/delete/restore/trash/duplicate) · sharing
  (share-board, shared-list, join/leave-shared, board-grant/revoke/
  access/shared-with-me) · realtime (broadcast-scene,
  broadcast-cursor) · meeting timer · votes (private + shared) ·
  comments · AI assists (vision, shapeDetect, layoutOptimize,
  clusterGroup, ai-cluster-stickies, ai-summarize-board,
  ai-generate-board) · export (board-export-json, exportPrep).
- Realtime rooms: `whiteboard:<boardId>` on socket.io for shared
  boards; `user:<id>` for owner-scoped notices.
- The lens's front end loads boards through the domain actions; the
  historical ErrorState failure (any of four queries erroring
  replaced the whole lens) was fixed in the walk-3 item-1 build and
  deployed live (PR #2402).

## 3. Data
- STATE.whiteboardLens.boards: Map<userId, Map<boardId, board>> —
  private boards.
- STATE.whiteboardLens.sharedBoards: Map<boardId, { id, title,
  scene, ownerId, participants: Set<userId>, createdAt, updatedAt }>.
  Participants normalize from array/object shapes on read
  (wbParticipants) because a save/restore round-trip loses the Set.
- Platform ACL (lib artifact-acl): per-board view/edit grants,
  owner-administered (board-grant/board-revoke), read by
  findBoardForUser / wbWriteRefusal (a view-only grantee is refused
  at mutating call sites with the reason stated).
- DTU path: STATE.dtus entries with machine.kind "whiteboard",
  visibility private, ownerId stamped at creation; shadows mirrored
  for search (_wbSyncShadows / _wbAttachMirror).

## 4. Core actions — status with evidence
- Socket room membership (FIX-whiteboard-001): WORKING (code +
  test) — joins to `whiteboard:<id>` are gated by
  whiteboardRoomAllowed (owner/participant; owner-only for private
  boards; "knowing the id is not membership"); the repo's
  whiteboard-room-membership.test.js passes against main-now.
- join-shared admission (FIX-whiteboard-002): WORKING (code) —
  non-members are refused "not_a_member" before any mutation;
  participants are seeded only by the owner (share-board invite
  list, board-grant via the platform ACL).
- Autosave notice scoping (FIX-whiteboard-003): WORKING (code) —
  whiteboard.update emits `whiteboard:updated` to the owner's
  `user:<id>` room only; the payload is metadata (id + element
  count), no scene content.
- broadcast-scene / broadcast-cursor: participant-gated in code
  ("not a participant" refusals) and room-scoped.
- Everything else on the surface (templates, votes, timer, comments,
  AI assists, exports): code-mapped, not dispositioned by this
  claim; no CB-1451 tickets stand against them.

## 5. Check specs
~/workspace/b2-audit/cb1451/check-specs-whiteboard.md (the three
properties with their code + test evidence), to be rendered in
docs/WALK_CHECKS.md format with the wave paperwork.

## 6. Known gaps
- Room helper vs ACL: whiteboardRoomAllowed does not consult
  platform-ACL grants — a view/edit grantee who is not a participant
  gets no live room (fail-closed).
- Room helper vs restored state: it reads participants with
  `.has?.()` without the domain's shape normalization — after a
  restore, a legitimate participant can be refused until the domain
  next touches the board (fail-closed).
- whiteboard:updated edge paths: an ownerless legacy DTU still takes
  realtimeEmit's global tier (userId ""), and the native-WebSocket
  fallback calls realtimeEmitNative without the scoping opts.
- lookup parity: none of these gaps expose content; all err toward
  refusal or metadata-only exposure.

## 7. Redesign notes
None offered — look and feel are the founder's call. Structural
observations only: the lens carries two storage paths (STATE boards
for the collab surface, DTU boards for the canvas path) whose
membership stories differ (participants/ACL vs owner visibility);
any future redesign brief should name which path a surface belongs
to before layout work starts.
