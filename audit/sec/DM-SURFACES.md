# DM-SURFACES — direct-message surface inventory

Inventory of the direct-message (DM) read/write surfaces in the codebase,
kept complete by `scripts/sec/assert-dm-surfaces.mjs`: every DM symbol the
script derives from the sources below must be named here, so adding a DM
route, layer function, or message action fails the gate until this
inventory is updated.

**ctx.userId is client-reachable: NO**

Actor identity for these surfaces is resolved server-side from the
authenticated request. Lens actions are also reachable through the MCP
lens-action tool `run_lens_action`, which requires real authentication;
the anonymous MCP identity `mcp-anonymous` does not satisfy that check.

## server/emergent/social-layer.js

- `sendMessage`
- `getConversations`
- `getMessages`
- `markMessagesRead`
- `recallMessage`
- `getConversationId`
- `isDmParticipant`
- `dmDenied`

## server/lib/social-loop.js

- `acceptMessageRequest`
- `declineMessageRequest`
- `hideMessageForUser`
- `listMessageRequests`

## server/routes/social-core.js

- `/dm`
- `/dm/:conversationId`
- `/dm/requests`
- `/dm/requests/accept`
- `/dm/requests/decline`
- `/dm/hide`
- `/dm/recall`

## server/server.js

- `/api/social/dm`
- `/api/social/dm/conversations`
- `/api/social/dm/:conversationId`
- `/api/social/dm/:messageId`
- `/api/social/dm/read`
- `/api/social/dm/:conversationId/read`
- `makeCtx`
- `getActorFromReq`

## server/domains/social.js

- `sendMessage`
- `inbox`
- `conversation`

## server/domains/message.js

- `saved-list`
- `save-message`
- `unsave-message`
- `index-message`
- `index-backfill`
- `search-messages`
- `react`
- `unreact`
- `reactions-for`
- `voice-register`
- `voice-list`
- `channels-list`
- `channels-create`
- `channels-browse`
- `channels-join`
- `channels-members`
- `channels-leave`
- `channels-members-add`
- `message-report`
- `channels-members-remove`
- `channels-archive`
- `messages-list`
- `messages-send`
- `messages-edit`
- `messages-delete`
- `messages-mark-read`
- `thread-reply`
- `thread-list`
- `activity-feed`
- `labels-list`
- `labels-create`
- `labels-delete`
- `labels-apply`
- `labels-remove`
- `labels-for-message`
- `snooze`
- `snooze-list`
- `unsnooze`
- `schedule-send`
- `schedule-list`
- `schedule-cancel`
- `schedule-flush-due`
- `ai-summarize-channel`
- `ai-smart-reply`
- `ai-action-items`
- `ai-search-messages`
- `inbox-summary`
- `pin-message`
- `unpin-message`
- `pins-list`
- `bookmark-add`
- `bookmark-list`
- `bookmark-remove`
- `status-set`
- `status-get`
- `status-clear`
- `huddle-start`
- `huddle-join`
- `huddle-leave`
- `huddle-end`
- `huddle-list`
- `file-upload`
- `file-list`
- `file-get`
- `file-delete`
- `typing-start`
- `typing-stop`
- `channel-live-state`
- `command-list`
- `command-register`
- `command-remove`
- `command-run`
- `app-messages-list`
- `notif-prefs-get`
- `notif-prefs-set`
- `notif-channel-set`
- `notif-check`
- `profile-set`
- `profile-get`
- `directory-list`
- `msgActor`
- `usesShared`
- `isChannelMember`

## server/lib/social-persist.js

- `social_dm_threads`
- `social_dm_messages`
