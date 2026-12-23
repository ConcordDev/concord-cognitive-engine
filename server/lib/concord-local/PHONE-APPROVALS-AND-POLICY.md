# Concord Local — phone approvals + schools policy: daemon (Lane B) contract

Server half landed Lane A. This file is the coordination surface: what
the daemon must implement to complete phone approvals and honour
institution policy. Token format itself is defined in
`approval-token.js` (copy verbatim to `tools/concord-local/lib/approval-token.mjs`,
adjusting the attest import to the daemon's `receipts.mjs` canonical/sha
helpers — byte-identical sorted-json-v1, pinned by test).

## Phone approvals

When a write/exec needs approval, the daemon may queue it for the
phone/web in addition to the local CLI prompt:

1. `POST /api/local/device/approvals` (device auth headers as usual)
   `{ kind: "file_write"|"code_execute", workspaceId, workspaceName,
      summary, detail, argsHash, ttlMs? }`
   - `argsHash` MUST be `approvalArgsHash(kind, workspaceId, args)`
     with the exact args shapes approvals.mjs already hashes
     (write: `{op:"write",path,beforeHash,afterHash}`;
      exec: `{command,cwd,timeoutMs}`).
   - `detail` is display-only for the phone card (diff/command),
     ≤64 KB; never executed from.
   - Errors: `403 policy_forbidden` (institution caps forbid the kind —
     do not fall back to local approval to evade policy; refuse),
     `429 too_many_pending` (8/device).
2. `GET /api/local/device/approvals/:id?wait=20000` long-poll →
   `{ status: "pending"|"approved"|"rejected"|"expired"|"consumed",
      token?, tokenExpiresAt?, tokenNote? }`.
   The token is delivered **exactly once**. `tokenNote:
   "token_already_delivered"` or `"token_lost_server_restart_re_request"`
   means: do not proceed on this approval; re-request a fresh one.
3. On `approved` + token: verify before acting —
   `verifyApprovalToken(token, { publicKeys: pinnedServerPublicKeys,
   expect: { deviceId: ownId, kind, workspaceId, argsHash:
   approvalArgsHash(kind, workspaceId, exactArgsAboutToRun) } })`.
   Then claim the approvalId single-use locally (existing claim marker)
   and keep every local gate (grant mode, never-list, containment,
   exec allowlist, pause). A phone approval widens nothing.
4. After acting (or refusing): `POST /api/local/device/approvals/:id/consume`.
5. `503 approval_signing_unavailable` on the user decide call means the
   server has no signing key: approval stays pending, local CLI is the
   path. Daemon needs no special handling beyond surfacing status.

Server public keys: pair/claim and heartbeat responses now carry
`serverPublicKeys: { keyId: rawPublicB64 }`, the singular
`approvalPublicKeyB64` (pin this as the daemon's approver key), and
`policy`. Refresh on heartbeat; never fetch-and-trust at approval time.
Token format converged with Lane B's `approval-token.mjs` (payload
`{v:1,typ,jti,deviceId,approvalId,kind,workspaceId,argsHash,
decision:"approved",iat,exp}` unix seconds, domain-separated signing
bytes) — pinned by a cross-import mint↔daemon-verify test.

## Schools / institution policy

Heartbeat and claim responses carry `policy`:
`{ maxGrantMode, execAllowed, pairingAllowed,
   workspaceRoots: { mode: "any"|"allowlist"|"denylist", roots: [] } }`
and heartbeat returns `policyViolations: [{grantId,name,code,...}]`
for every grant the server capped/dropped (`mode_capped`,
`exec_stripped`, `root_unproven`, `root_not_allowed`, `root_denied`).

Daemon duties:
- Apply caps locally too: never offer/apply a mode above
  `maxGrantMode`, never exec when `execAllowed:false`, surface
  violations in status/activity (plain words, not silent).
- Root allowlist: to prove compliance, heartbeat grants may include
  `root` (absolute workspace path). Without it, an allowlisted
  instance drops the grant server-side (`root_unproven`) — fail
  closed. Only send `root` when policy asks (allowlist/denylist set);
  personal instances keep paths off the wire.
- `pairingAllowed:false` → pair/start and claim refuse
  (`pairing_disabled_by_policy`); surface that, don't retry-loop.

Server enforcement already live regardless of daemon version: capped
grant set is what the registry stores (executor selection, catalog
honesty, chat/agents all inherit it), Tier 1 announce modes capped,
approval creation gated, pairing gated at start and claim.

## Chat Tier 2 fallback (no daemon change)

`local_file` in chat now routes Tier 1 grant → paired device
(`file_read`/`file_write` propose shapes unchanged), honest
`not_connected` when neither. Daemon results `content/entries/
matches/diff` are shaped server-side.
