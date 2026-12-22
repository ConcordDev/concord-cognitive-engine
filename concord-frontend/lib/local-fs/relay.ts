// Concord Local Tier 1 — client relay executor (chat/agent → granted folder).
//
// This is the browser half of ctx.concordLocalTier1. The server cannot
// touch a user's disk; a tool call travels server → this browser over
// the existing Socket.IO connection ("concord-local:tool-call" with an
// ack), executes here under the folder grant the user made in
// Settings → Local files, and the result + unsigned client receipt
// travel back on the ack. Protocol seam documented in
// server/lib/concord-local/tier1-relay.js (the server half).
//
// Safety contract, enforced here regardless of what the caller sends:
// - file_write NEVER writes. It proposes: the diff lands in the
//   proposal queue the panel renders, and only the user's Approve
//   click (read+write mode) applies it through the core gate.
// - Approval-shaped fields in tool input (approval, actor, approvedBy,
//   approval_token) are stripped unread — STRIP_APPROVAL, client side.
//   A model cannot approve its own write by writing the word.
// - No grant → not_connected with the grant instruction. Nothing is
//   invented, and no other folder is ever substituted.
// - code_execute is refused: Tier 1 has no exec.
// - data_analyze profiles a CSV/TSV/JSON/JSONL file in place and
//   returns aggregates only (data-profile.ts): raw rows never leave
//   the device. The read goes through the workspace core, so the
//   never-list, binary guard and 1 MiB read cap all apply and are
//   labelled in the result.
// - Binary/chunked file_write is refused with binary_requires_tier2:
//   the browser proposal queue is a text diff, and pretending a chunk
//   manifest is one would fake the approval. Chunked binary arrives
//   with the Tier 2 companion.

import { analyzeDataText, detectDataFormat, summarizeDataProfile, DATA_EGRESS_LABEL } from "./data-profile";
import { PatchError, resolvePatch } from "./patch";
import { latestReceipt, type Tier1Receipt } from "./receipts";
import type { ActivityEntry, GrantMode, Proposal, Result } from "./workspace";

/**
 * Workspace shape the executor drives: a Tier 1 live grant
 * (LocalWorkspace) or a Tier 0.5 imported copy (ImportedWorkspace).
 * Both enforce never-list/containment in the core; the copy is
 * labelled via source="imported-copy" and can never write the
 * user's real folder — approval lands on the copy, export saves it.
 */
export interface RelayWorkspace {
  id: string;
  name: string;
  mode: GrantMode;
  revoked: boolean;
  source?: string;
  activity(): readonly ActivityEntry[];
  list(path?: string, opts?: { recursive?: boolean }): Promise<Result<{ path: string; entries: { name: string; path: string; kind: "file" | "directory"; size: number | null }[]; truncated: boolean; hidden: number }>>;
  read(path: string): Promise<Result<{ path: string; content: string; size: number; fingerprint: string; lastModified: number | null }>>;
  search(query: string, opts?: { caseInsensitive?: boolean; maxMatches?: number }): Promise<Result<{ matches: { path: string; line: number; column: number; text: string }[]; scannedFiles: number; skippedFiles: number; truncated: boolean }>>;
  propose(path: string, newContent: string): Promise<Result<{ proposal: Proposal }>>;
}

export type Tier1Op = "list" | "read" | "search" | "propose" | "propose-patch" | "analyze";

/** Workspace core read cap (DEFAULT_LIMITS.maxReadBytes), labelled in results. */
export const TIER1_READ_CAP_BYTES = 1024 * 1024;

export interface Tier1ToolInput {
  op?: string;
  path?: string;
  query?: string;
  /** Proposed new file content (propose only). */
  content?: string;
  summary?: string;
  workspaceId?: string;
  workspaceName?: string;
  recursive?: boolean;
  // Approval-shaped fields may arrive from a model; they are stripped.
  [key: string]: unknown;
}

export interface Tier1Result {
  ok: boolean;
  tool: string;
  op?: Tier1Op;
  code?: string;
  error?: string;
  /** Plain text for the chat/agent model to read back. */
  text?: string;
  workspace?: { id: string; name: string; mode: string; source: string };
  receipt?: Tier1Receipt | null;
  [key: string]: unknown;
}

/** One queued diff awaiting the user's decision in the panel. */
export interface QueuedProposal {
  id: string;
  workspaceId: string;
  path: string;
  before: string;
  after: string;
  summary: string;
  createdAt: number;
  /** Core proposal id + unified diff, for traceability. */
  proposalId: string;
  diff: string;
  addedLines: number;
  removedLines: number;
}

export interface ProposalQueue {
  list(): QueuedProposal[];
  add(item: QueuedProposal): void;
  remove(id: string): void;
  clearWorkspace(workspaceId: string): void;
  subscribe(fn: (items: QueuedProposal[]) => void): () => void;
}

export function createProposalQueue(): ProposalQueue {
  let items: QueuedProposal[] = [];
  const subs = new Set<(items: QueuedProposal[]) => void>();
  const emit = () => subs.forEach((fn) => fn([...items]));
  return {
    list: () => [...items],
    add(item) {
      items = [...items.filter((i) => i.id !== item.id), item];
      emit();
    },
    remove(id) {
      items = items.filter((i) => i.id !== id);
      emit();
    },
    clearWorkspace(workspaceId) {
      items = items.filter((i) => i.workspaceId !== workspaceId);
      emit();
    },
    subscribe(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
}

/** The one queue the panel renders; the relay feeds it. */
export const tier1ProposalQueue = createProposalQueue();

const NOT_CONNECTED =
  "No folder is granted or imported in this browser session. Open Settings → Local files and grant a folder (Chrome/Edge desktop) or import a folder copy (any browser). No file was read or written.";

const APPROVAL_FIELDS = ["approval", "actor", "approvedBy", "approval_token", "approvalToken"];

function stripApproval(input: Tier1ToolInput): Tier1ToolInput {
  const clean = { ...input };
  for (const f of APPROVAL_FIELDS) delete clean[f];
  return clean;
}

/**
 * Normalize the two input shapes callers actually send: structured
 * params (chat local_file tool, agents toolInput) or a bare goal
 * string (agents executeRun step input). A bare string that looks like
 * a path reads that path; "list …" lists; anything else searches.
 * A bare string can never propose — a write needs explicit content.
 */
export function normalizeTier1Input(
  tool: string,
  input: unknown,
): { op: Tier1Op; input: Tier1ToolInput } | { error: string } {
  if (typeof input === "string") {
    const s = input.trim();
    if (tool === "file_write") {
      return {
        error:
          "file_write needs structured input { path, content } so the exact diff can be shown for approval; a goal string alone proposes nothing.",
      };
    }
    const pathToken = s.match(/(?:^|\s)([\w@./-]+\.[\w]{1,10})(?:\s|$)/)?.[1];
    if (tool === "data_analyze") {
      return pathToken
        ? { op: "analyze", input: { path: pathToken } }
        : { error: "data_analyze needs structured input { path } naming a CSV/TSV/JSON/JSONL file in the granted folder." };
    }
    if (/^list\b/i.test(s)) return { op: "list", input: { path: "" } };
    if (pathToken && !s.includes("?")) return { op: "read", input: { path: pathToken } };
    return { op: "search", input: { query: s.replace(/^search( for)?\s+/i, "") } };
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { error: "Tool input must be an object { op, path?, query?, content? }." };
  }
  const clean = stripApproval(input as Tier1ToolInput);
  const rawOp = String(
    clean.op ||
      (tool === "file_write" ? "propose" : tool === "data_analyze" ? "analyze" : clean.query ? "search" : clean.path ? "read" : "list"),
  );
  const op = (rawOp === "write" ? "propose" : rawOp === "profile" ? "analyze" : rawOp) as Tier1Op;
  if (!["list", "read", "search", "propose", "propose-patch", "analyze"].includes(op)) {
    return { error: `Unknown local file op "${rawOp}". Ops: list, read, search, propose, propose-patch, analyze. There is no exec in Tier 1.` };
  }
  if (tool === "file_read" && (op === "propose" || op === "propose-patch")) {
    return { error: "file_read cannot propose changes; use file_write (which proposes a diff for approval, never writes directly)." };
  }
  if (tool === "file_write" && op === "analyze") {
    return { error: "file_write cannot analyze data; use data_analyze { path } (aggregates only, raw rows stay on the device)." };
  }
  return { op, input: clean };
}

/**
 * Binary/chunked write shapes the browser tier must refuse by name.
 * The proposal queue shows a text diff for approval; a base64 chunk
 * manifest cannot be diffed, so accepting it here would fake the
 * approval the user thinks they gave. Tier 2 (paired companion) owns
 * chunked binary with hash-verified manifests.
 */
export function isBinaryChunkWrite(input: unknown): boolean {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const o = input as Record<string, unknown>;
  if (o.binary === true || o.encoding === "base64" || o.contentEncoding === "base64") return true;
  if (["chunk", "chunks", "chunkIndex", "totalChunks", "dataBase64", "contentBase64", "bytes"].some((k) => k in o)) return true;
  if (typeof o.content === "string" && o.content.includes("\u0000")) return true;
  return false;
}

export const BINARY_REQUIRES_TIER2 =
  "Binary/chunked writes need the Tier 2 companion app: the browser proposal queue is a text diff only, " +
  "and a chunk manifest cannot be shown as a diff for approval. Nothing was queued or written. " +
  "Text files can still be proposed here; pair a device for binary.";

export interface Tier1Executor {
  execute(tool: string, input: unknown, context?: string): Promise<Tier1Result>;
  grants(): { id: string; name: string; mode: string; source: string }[];
}

export function createTier1Executor(deps: {
  listWorkspaces: () => RelayWorkspace[];
  onProposal?: (item: QueuedProposal) => void;
  now?: () => number;
}): Tier1Executor {
  const now = deps.now ?? (() => Date.now());
  const live = () => deps.listWorkspaces().filter((ws) => !ws.revoked);

  function resolve(input: Tier1ToolInput): RelayWorkspace | { error: string; code: string } {
    const all = live();
    if (all.length === 0) return { error: NOT_CONNECTED, code: "not_connected" };
    if (input.workspaceId) {
      const ws = all.find((w) => w.id === input.workspaceId);
      return ws ?? { error: `Workspace ${input.workspaceId} is not granted in this session.`, code: "not_connected" };
    }
    if (input.workspaceName) {
      const ws = all.find((w) => w.name === input.workspaceName);
      return ws ?? { error: `Folder "${input.workspaceName}" is not granted in this session. Granted: ${all.map((w) => w.name).join(", ")}.`, code: "not_connected" };
    }
    if (all.length === 1) return all[0];
    return {
      error: `Several folders are granted (${all.map((w) => w.name).join(", ")}); name one with workspaceName.`,
      code: "ambiguous_workspace",
    };
  }

  return {
    grants: () =>
      live().map((ws) => ({
        id: ws.id,
        name: ws.name,
        mode: ws.mode,
        source: ws.source === "imported-copy" ? "imported-copy" : "folder-grant",
      })),

    async execute(tool, rawInput, _context) {
      if (tool === "code_execute") {
        return {
          ok: false,
          tool,
          code: "not_live",
          error: "code_execute is not live in Tier 1: browser folder grants cannot run commands. That arrives with the Concord Local companion.",
        };
      }
      if (tool === "file_write" && isBinaryChunkWrite(rawInput)) {
        return { ok: false, tool, op: "propose", code: "binary_requires_tier2", error: BINARY_REQUIRES_TIER2, text: BINARY_REQUIRES_TIER2 };
      }
      if (tool !== "file_read" && tool !== "file_write" && tool !== "local_file" && tool !== "data_analyze") {
        return { ok: false, tool, code: "unknown_tool", error: `Unknown Tier 1 tool "${tool}".` };
      }
      const norm = normalizeTier1Input(tool === "local_file" ? "file_read" : tool, rawInput);
      if ("error" in norm) return { ok: false, tool, code: "invalid_input", error: norm.error };
      const { op, input } = norm;
      const ws = resolve(input);
      if (!(ws instanceof Object) || "error" in ws) {
        const e = ws as { error: string; code: string };
        return { ok: false, tool, op, code: e.code, error: e.error };
      }
      const imported = ws.source === "imported-copy";
      const workspace = {
        id: ws.id,
        name: ws.name,
        mode: ws.mode,
        source: imported ? "imported-copy" : "folder-grant",
      };
      const fail = async (code: string, error: string): Promise<Tier1Result> => ({
        ok: false, tool, op, code, error, workspace,
        receipt: await latestReceipt(ws, tool),
      });

      if (op === "list") {
        const r = await ws.list(input.path ?? "", { recursive: input.recursive === true });
        if (!r.ok) return fail(r.code, r.error);
        const text = r.entries.map((e) => `${e.kind === "directory" ? "dir " : "file"} ${e.path}`).join("\n");
        return {
          ok: true, tool, op, workspace, path: r.path, entries: r.entries,
          truncated: r.truncated, hidden: r.hidden,
          text: (text || "(empty folder)") + (imported ? "\n(imported copy — not the live folder)" : ""),
          receipt: await latestReceipt(ws, tool),
        };
      }
      if (op === "read") {
        if (!input.path) return fail("invalid_input", "read needs a path inside the granted folder.");
        const r = await ws.read(input.path);
        if (!r.ok) return fail(r.code, r.error);
        return {
          ok: true, tool, op, workspace, path: r.path, content: r.content,
          size: r.size, fingerprint: r.fingerprint, text: r.content,
          receipt: await latestReceipt(ws, tool),
        };
      }
      if (op === "search") {
        if (!input.query) return fail("invalid_input", "search needs a query.");
        const r = await ws.search(input.query);
        if (!r.ok) return fail(r.code, r.error);
        return {
          ok: true, tool, op, workspace, matches: r.matches,
          scannedFiles: r.scannedFiles, skippedFiles: r.skippedFiles, truncated: r.truncated,
          text: r.matches.map((m) => `${m.path}:${m.line}: ${m.text}`).join("\n") || "No matches in the granted folder.",
          receipt: await latestReceipt(ws, tool),
        };
      }
      if (op === "analyze") {
        if (!input.path) return fail("invalid_input", "data_analyze needs { path } naming a CSV/TSV/JSON/JSONL file in the granted folder.");
        // Core read: never-list, containment, binary and the 1 MiB cap
        // are enforced there; refusals pass through with their codes.
        const r = await ws.read(input.path);
        if (!r.ok) {
          // SQLite/Parquet in the browser tier: honest NOT_COMPUTED
          // with the daemon shape — no fake parse, no values read.
          const binaryFormat = /\.(sqlite3?|db)$/i.test(input.path) ? "sqlite"
            : /\.parquet$/i.test(input.path) ? "parquet" : null;
          if (binaryFormat && (r.code === "binary" || r.code === "too_large")) {
            return {
              ok: true, tool, op, workspace, path: input.path,
              format: binaryFormat, status: "NOT_COMPUTED",
              reason: `${binaryFormat}_needs_tier2 (browser tier has no ${binaryFormat} engine; the paired companion profiles it on device, aggregates only)`,
              profile: null, rowCount: null, columnCount: 0, columns: [], tables: [],
              egress: DATA_EGRESS_LABEL, rawRowsReturned: false,
              text: `${input.path}: ${binaryFormat} profile NOT_COMPUTED in the browser tier — pair the Concord Local companion (Tier 2) to profile it on device. No values were read or returned.`,
              receipt: await latestReceipt(ws, tool),
            };
          }
          const hint =
            r.code === "too_large"
              ? ` Browser-tier analysis reads at most ${TIER1_READ_CAP_BYTES} bytes (1 MiB); larger files need the Tier 2 companion, which profiles on device without the browser cap.`
              : r.code === "binary"
                ? " Binary data formats (Parquet, SQLite, …) need the Tier 2 companion; the browser tier profiles CSV/TSV/JSON/JSONL text."
                : "";
          return fail(r.code, r.error + hint);
        }
        const format = detectDataFormat(r.path, r.content);
        if (!format) {
          return fail(
            "unsupported_format",
            `"${r.path}" does not look like CSV, TSV, JSON or JSONL. data_analyze profiles those formats in place; nothing left the device.`,
          );
        }
        const analyzed = analyzeDataText(r.content, format);
        if (!analyzed.ok) return fail(analyzed.code, analyzed.error);
        return {
          ok: true, tool, op, workspace, path: r.path,
          size: r.size, fingerprint: r.fingerprint,
          profile: analyzed.profile,
          egress: DATA_EGRESS_LABEL,
          rawRowsReturned: false,
          readCapBytes: TIER1_READ_CAP_BYTES,
          text:
            summarizeDataProfile(analyzed.profile) +
            (imported ? "\n(imported copy — not the live folder)" : "") +
            `\nEgress: aggregates only; raw rows never left this device. Browser read cap ${TIER1_READ_CAP_BYTES} bytes (1 MiB) applied.`,
          receipt: await latestReceipt(ws, tool),
        };
      }
      if (op === "propose-patch") {
        if (!input.path) return fail("invalid_input", "propose-patch needs { path, baseHash, patch|patchText }.");
        const beforeRead = await ws.read(input.path);
        if (!beforeRead.ok) return fail(beforeRead.code, beforeRead.error);
        // baseHash in the browser tier is the read fingerprint
        // (fnv:…); a sha256 baseHash from a Tier 2 read cannot be
        // verified here, so it conflict-stops rather than guessing.
        if (typeof input.baseHash === "string" && input.baseHash
          && input.baseHash !== beforeRead.fingerprint) {
          return fail("conflict", `${input.path} changed since it was read (baseHash mismatch); re-read and re-propose the patch. Nothing was queued.`);
        }
        let resolved;
        try {
          resolved = resolvePatch(beforeRead.content, {
            patch: (input as Record<string, unknown>).patch,
            patchText: (input as Record<string, unknown>).patchText,
          }, beforeRead.path);
        } catch (e) {
          if (e instanceof PatchError) return fail(e.code, e.message);
          throw e;
        }
        if (resolved.after === beforeRead.content) {
          return fail("bad_patch", "patch produces no change; nothing was queued.");
        }
        const r = await ws.propose(input.path, resolved.after);
        if (!r.ok) return fail(r.code, r.error);
        const item: QueuedProposal = {
          id: r.proposal.id,
          workspaceId: ws.id,
          path: r.proposal.path,
          before: beforeRead.content,
          after: resolved.after,
          summary: input.summary || `Proposed patch to ${r.proposal.path} (${resolved.patch.hunks.length} hunk(s), +${r.proposal.addedLines} −${r.proposal.removedLines})`,
          createdAt: now(),
          proposalId: r.proposal.id,
          diff: r.proposal.diff,
          addedLines: r.proposal.addedLines,
          removedLines: r.proposal.removedLines,
        };
        deps.onProposal?.(item);
        return {
          ok: true, tool, op, workspace,
          status: "proposed_not_applied",
          proposalId: r.proposal.id, path: r.proposal.path,
          patchHash: resolved.patchHash, hunkCount: resolved.patch.hunks.length,
          diff: r.proposal.diff, addedLines: r.proposal.addedLines, removedLines: r.proposal.removedLines,
          text:
            `Proposed (NOT applied) a patch to ${r.proposal.path} in "${ws.name}" (${resolved.patch.hunks.length} hunk(s)). ` +
            (imported
              ? "This is an imported COPY, not the live folder: approval lands on the copy, export saves it."
              : ws.mode === "read+write"
                ? "It applies only if the user approves the diff in Settings → Local files."
                : `This folder is ${ws.mode}, so Concord cannot write it; the user applies the diff themselves or upgrades the grant.`),
          receipt: await latestReceipt(ws, tool),
        };
      }
      // propose — the only write-shaped op, and it does not write.
      if (!input.path || typeof input.content !== "string") {
        return fail("invalid_input", "propose needs { path, content } — the full proposed file text, so the diff is exact.");
      }
      const before = await ws.read(input.path).catch(() => null);
      const r = await ws.propose(input.path, input.content);
      if (!r.ok) return fail(r.code, r.error);
      const item: QueuedProposal = {
        id: r.proposal.id,
        workspaceId: ws.id,
        path: r.proposal.path,
        before: before?.ok ? before.content : "",
        after: input.content,
        summary: input.summary || `Proposed change to ${r.proposal.path} (+${r.proposal.addedLines} −${r.proposal.removedLines})`,
        createdAt: now(),
        proposalId: r.proposal.id,
        diff: r.proposal.diff,
        addedLines: r.proposal.addedLines,
        removedLines: r.proposal.removedLines,
      };
      deps.onProposal?.(item);
      return {
        ok: true, tool, op, workspace,
        status: "proposed_not_applied",
        proposalId: r.proposal.id, path: r.proposal.path,
        diff: r.proposal.diff, addedLines: r.proposal.addedLines, removedLines: r.proposal.removedLines,
        text:
          `Proposed (NOT applied) a change to ${r.proposal.path} in "${ws.name}" (+${r.proposal.addedLines} −${r.proposal.removedLines}). ` +
          (imported
            ? "This is an imported COPY, not the live folder: if the user approves, the change lands on the copy and they export changed files as downloads. The original on their device is untouched."
            : ws.mode === "read+write"
              ? "It applies only if the user approves the diff in Settings → Local files."
              : `This folder is ${ws.mode}, so Concord cannot write it; the user applies the diff themselves or upgrades the grant.`),
        receipt: await latestReceipt(ws, tool),
      };
    },
  };
}

// ── Socket binding ────────────────────────────────────────────────────

export interface Tier1SocketLike {
  on(event: string, fn: (...args: never[]) => void): void;
  off?(event: string, fn: (...args: never[]) => void): void;
  emit(event: string, payload: unknown): void;
  connected?: boolean;
}

export const TIER1_EVENTS = {
  grants: "concord-local:grants",
  toolCall: "concord-local:tool-call",
} as const;

/**
 * Attach the executor to the app socket: announce grants now and on
 * every reconnect, answer tool calls on their ack. Returns detach +
 * re-announce (call after grant/revoke/mode change).
 */
export function attachTier1Relay(socket: Tier1SocketLike, executor: Tier1Executor) {
  const announce = () => socket.emit(TIER1_EVENTS.grants, { grants: executor.grants() });
  const onCall = async (
    payload: { id?: string; tool?: string; input?: unknown; context?: string },
    ack?: (result: Tier1Result) => void,
  ) => {
    let result: Tier1Result;
    try {
      result = await executor.execute(String(payload?.tool || ""), payload?.input, payload?.context);
    } catch (e) {
      result = {
        ok: false,
        tool: String(payload?.tool || ""),
        code: "io_error",
        error: e instanceof Error ? e.message : "Tier 1 relay failed in the browser.",
      };
    }
    ack?.(result);
  };
  const onConnect = () => announce();
  socket.on(TIER1_EVENTS.toolCall, onCall as never);
  socket.on("connect", onConnect as never);
  announce();
  return {
    announce,
    detach() {
      socket.off?.(TIER1_EVENTS.toolCall, onCall as never);
      socket.off?.("connect", onConnect as never);
      socket.emit(TIER1_EVENTS.grants, { grants: [] });
    },
  };
}
