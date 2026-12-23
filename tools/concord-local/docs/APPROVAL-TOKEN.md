# Phone approval tokens — daemon verification contract

Status: converged with the server lane (`server/lib/concord-local/
approval-token.js` + `PHONE-APPROVALS-AND-POLICY.md`); same `clat1` format,
domain-separated signing bytes, and argsHash shapes on both sides. The
daemon fails closed on anything it cannot verify.

## Flow

1. A write/exec call needs approval. The daemon creates its local approval
   record and queues it to the server (`POST /api/local/device/approvals`
   with kind/workspace/summary/detail/argsHash), racing the local CLI wait.
2. The person approves on their phone in an authenticated Concord session,
   seeing the exact action (diff / argv). The daemon long-polls
   `GET /api/local/device/approvals/:id`; the minted token is delivered
   exactly once. (A token attached as `call.context.approvalToken` is also
   verified the same way — never in `call.input`, where approval-shaped
   fields are stripped unread, so the model can never present one.)
3. The daemon verifies the token against the exact action (binding the
   server approval id in the queue flow), claims `jti` + approval id
   single-use locally, reports `POST .../approvals/:id/consume`, and
   proceeds. The receipt records `approvalVia: "phone-approval-token"`.
4. Phone rejection rejects. Institution `policy_forbidden` refuses outright
   (local approval cannot override policy). On any token verification
   failure the reason is recorded (`remoteApprovalRejected`) and the daemon
   keeps waiting for a **local CLI approval**, which otherwise always still
   works. Nothing about a bad token widens anything.

## What a token can and cannot do

- It only satisfies the approval gate for the one action it names. Grant
  mode (`read` / `read+propose` cannot apply writes), the never-list,
  realpath containment, the exec flag and the exec allowlist are all checked
  on-device **before** the approval gate, so a token cannot widen grants,
  the never-list, or the allowlist.
- It is bound to device + workspace + kind + exact args hash, expires in at
  most 10 minutes, and is single-use (replay of the same `jti` is refused
  even for the identical action).

## Wire format

```
clat1.<base64url(canonical-json payload)>.<base64url(ed25519 signature)>
```

- Canonical JSON = `sorted-json-v1` (recursive sorted keys, see
  `lib/receipts.mjs`).
- Signature input (UTF-8): `concord-local-approval-token/1\n` + canonical
  payload.
- Payload:

```json
{
  "v": 1,
  "typ": "concord-local-approval",
  "jti": "<unique id, 8-128 chars>",
  "deviceId": "<paired device id>",
  "approvalId": "<server approval id; bound in the queue flow>",
  "userId": "<approving user>",
  "keyId": "<sha256(raw approver pubkey).slice(0,16)>",
  "kind": "file_write | code_execute",
  "workspaceId": "<grant id>",
  "argsHash": "<hex sha256, see below>",
  "decision": "approved",
  "iat": 1767225600,
  "exp": 1767225900
}
```

`iat`/`exp` are unix seconds; `exp - iat` must be ≤ 600; 60s clock skew is
allowed on `iat` only.

## argsHash

`argsHash = sha256hex(canonical({ kind, workspaceId, args }))`
(`approvalArgsHash` in `lib/approvals.mjs`), with the exact `args` shapes the
daemon binds:

- `file_write` apply: `{ op: "write", path: "<relPath>", beforeHash, afterHash }`
  where hashes are hex SHA-256 of file content (`beforeHash: null` for a new
  file). The server can compute these from the propose result.
- `code_execute`: `{ command: ["<argv>", ...], cwd: "<relPath or .>", timeoutMs }`
  with `timeoutMs` after daemon clamping (100–120000, default 30000).

## Trust anchor (approver key)

The daemon verifies against **locally pinned** Ed25519 public keys (raw 32
bytes, base64) in `~/.concord-local/device.json`: `serverPublicKeys`
(keyId → key, selected by the token's `keyId`) and the singular
`approvalPublicKeyB64`, learned at pairing and refreshed on heartbeat —
never fetched at approval time. The singular key can also be pinned by the
local person:

```sh
concord-local approvals trust-key <base64-pubkey>
```

`CONCORD_LOCAL_APPROVAL_PUBKEY` in the daemon's own environment overrides.
No pinned key = remote approval refused (`no_approval_key_pinned`), local
approval unaffected. The daemon never holds an approver private key and
contains no mint function. Key rotation = re-pin locally or re-pair; old
tokens die with their ≤10-minute expiry.
