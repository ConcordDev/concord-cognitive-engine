// Concord Local Tier 1 — client activity receipts.
//
// Shape-compatible with the server receipt seam (server/lib/receipts/
// attest.js): a JSON body + issuedAt + signature block
// { alg, canon, digest, keyId, signature, reason }, where digest is
// SHA-256 of sorted-key canonical JSON of the body (signature block
// excluded). The difference is stated, never hidden: a browser folder
// grant has NO device key, so signature is always null with reason
// "client_unsigned_no_device_key", and execution is labelled
// DEVICE_EXECUTED / attestedBy:"client" (the concord-code receipts
// honesty rule) — this is the client's claim about what ran in the
// user's browser, not Concord's proof. The server relay re-derives the
// digest and countersigns only "received exactly this claim"
// (server/lib/concord-local/tier1-relay.js). Turn-ledger compatibility:
// tool + argsHash + before/after fingerprints, no file content, no
// prompt text — a ledger entry can carry receiptDigest + tool trace
// without carrying the file.

import type { ActivityEntry, GrantMode } from "./workspace";

/** Anything with workspace-shaped activity: Tier 1 grant or Tier 0.5 copy. */
export interface ReceiptWorkspace {
  id: string;
  name: string;
  mode: GrantMode;
  /** "imported-copy" for Tier 0.5; absent = live folder grant. */
  source?: string;
  activity(): readonly ActivityEntry[];
}

export const TIER1_RECEIPT_SCHEMA = "concord-local-tier1-receipt/1" as const;
export const TIER1_RECEIPT_CANON = "sorted-json-v1" as const;
export const TIER1_UNSIGNED_REASON = "client_unsigned_no_device_key";

export interface Tier1ReceiptSignature {
  alg: "Ed25519";
  canon: typeof TIER1_RECEIPT_CANON;
  /** SHA-256 hex of canonical body, or null when WebCrypto is absent. */
  digest: string | null;
  keyId: null;
  signature: null;
  reason: string;
}

export interface Tier1Receipt {
  receiptSchema: typeof TIER1_RECEIPT_SCHEMA;
  /** 1 = live folder grant; "0.5" = imported copies (never live). */
  tier: 1 | "0.5";
  /** "folder-grant" | "imported-copy" — copies are labelled, not hidden. */
  source: string;
  tool: string;
  op: string;
  workspaceId: string;
  workspaceName: string;
  mode: string;
  path: string | null;
  ok: boolean;
  code: string | null;
  bytes: number | null;
  /** FNV fingerprints from the core (change detectors, not crypto). */
  beforeFingerprint: string | null;
  afterFingerprint: string | null;
  proposalId: string | null;
  /** SHA-256 of canonical {tool,op,workspaceId,path} — args, no content. */
  argsHash: string | null;
  execution: "DEVICE_EXECUTED";
  device: { attestedBy: "client"; runner: "browser"; label: "ran on your device" };
  issuedAt: string;
  signature: Tier1ReceiptSignature;
}

/** Sorted-key canonical JSON — mirrors attest.js canonicalJson exactly. */
export function canonicalJson(value: unknown): string {
  const canon = (v: unknown): string => {
    if (v === null || typeof v !== "object") return JSON.stringify(v) as string;
    if (Array.isArray(v)) return `[${v.map(canon).join(",")}]`;
    const keys = Object.keys(v as Record<string, unknown>).sort();
    return `{${keys
      .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  };
  return canon(JSON.parse(JSON.stringify(value)));
}

export async function sha256Hex(text: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const buf = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Build the unsigned client receipt for one core activity entry.
 * `tool` is the agent/chat tool name (file_read/file_write/local_file)
 * or "panel" for direct UI actions.
 */
export async function receiptFromActivity(
  ws: ReceiptWorkspace,
  entry: ActivityEntry,
  tool: string,
): Promise<Tier1Receipt> {
  const imported = ws.source === "imported-copy";
  const body = {
    receiptSchema: TIER1_RECEIPT_SCHEMA,
    tier: (imported ? "0.5" : 1) as 1 | "0.5",
    source: imported ? "imported-copy" : "folder-grant",
    tool,
    op: entry.op,
    workspaceId: ws.id,
    workspaceName: ws.name,
    mode: ws.mode,
    path: entry.path,
    ok: entry.ok,
    code: entry.code,
    bytes: entry.bytes,
    beforeFingerprint: entry.beforeFingerprint,
    afterFingerprint: entry.afterFingerprint,
    proposalId: entry.proposalId,
    argsHash: await sha256Hex(
      canonicalJson({ tool, op: entry.op, workspaceId: ws.id, path: entry.path }),
    ),
    execution: "DEVICE_EXECUTED" as const,
    device: {
      attestedBy: "client" as const,
      runner: "browser" as const,
      label: "ran on your device" as const,
    },
    issuedAt: new Date(entry.ts).toISOString(),
  };
  const digest = await sha256Hex(canonicalJson(body));
  return {
    ...body,
    signature: {
      alg: "Ed25519",
      canon: TIER1_RECEIPT_CANON,
      digest,
      keyId: null,
      signature: null,
      reason: digest ? TIER1_UNSIGNED_REASON : "client_unsigned_no_webcrypto",
    },
  };
}

/** Receipt for the most recent activity entry of a workspace, if any. */
export async function latestReceipt(
  ws: ReceiptWorkspace,
  tool: string,
): Promise<Tier1Receipt | null> {
  const entries = ws.activity();
  const last = entries[entries.length - 1];
  return last ? receiptFromActivity(ws, last, tool) : null;
}
