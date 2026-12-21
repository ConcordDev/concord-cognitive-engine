// Concord Local Tier 1 — workspace grant core.
//
// One granted folder, one mode, every operation through here:
//   read           list / read / search only
//   read+propose   + propose diffs (never applies — DESIGN.md §5.1)
//   read+write     + apply, but only under a user approval bound to the
//                  exact proposal (path + before/after fingerprints),
//                  single-use and expiring. There is no unapproved write
//                  path in this module: `write()` without an approval
//                  returns the proposal and a `needs_approval` refusal.
//
// Approval seam (STRIP_APPROVAL analogue, DESIGN.md §2): `approve()` and
// `setMode()` require `actor: "user"`. The UI/chat layer must pass that
// only from a real user gesture (approval-card click, mode picker) and
// must never forward it from model tool arguments — a model writing
// `actor:"user"` in a tool call is exactly what the seam exists to stop,
// so the tool layer strips it the way chat-agent strips `approval:true`.
//
// Every operation, including refusals, lands in the activity log with no
// file content in it. Revoke is instant, local, and final for the grant:
// proposals/approvals/snapshots are dropped, the log stays readable.

import { diffText, fingerprint } from "./diff";
import {
  isLocalDirHandle,
  type LocalDirHandle,
  type LocalFileHandle,
  type LocalHandle,
} from "./handles";
import { checkPath, isSafeEntryName, neverListedWhy, SKIP_DIRS } from "./paths";

export type GrantMode = "read" | "read+propose" | "read+write";

export type RefusalCode =
  | "revoked"
  | "mode_denied"
  | "never_listed"
  | "path_escape"
  | "invalid_path"
  | "not_found"
  | "not_a_file"
  | "not_a_directory"
  | "binary"
  | "too_large"
  | "needs_approval"
  | "approval_expired"
  | "approval_mismatch"
  | "proposal_expired"
  | "conflict"
  | "unsupported"
  | "invalid_query"
  | "invalid_actor"
  | "io_error";

export type Result<T> =
  | ({ ok: true } & T)
  | { ok: false; code: RefusalCode; error: string; why?: string; proposal?: Proposal };

export interface LocalLimits {
  maxReadBytes: number;
  maxWriteBytes: number;
  maxSearchFileBytes: number;
  maxListEntries: number;
  maxSearchFiles: number;
  maxSearchMatches: number;
  maxDepth: number;
  proposalTtlMs: number;
  approvalTtlMs: number;
  maxActivityEntries: number;
}

export const DEFAULT_LIMITS: LocalLimits = {
  maxReadBytes: 1024 * 1024,
  maxWriteBytes: 1024 * 1024,
  maxSearchFileBytes: 512 * 1024,
  maxListEntries: 1000,
  maxSearchFiles: 2000,
  maxSearchMatches: 200,
  maxDepth: 12,
  proposalTtlMs: 15 * 60 * 1000,
  approvalTtlMs: 5 * 60 * 1000,
  maxActivityEntries: 1000,
};

export interface ListEntry {
  name: string;
  path: string;
  kind: "file" | "directory";
  size: number | null;
}

export interface SearchMatch {
  path: string;
  line: number;
  column: number;
  text: string;
}

export interface Proposal {
  id: string;
  workspaceId: string;
  path: string;
  createsNew: boolean;
  diff: string;
  diffTruncated: boolean;
  addedLines: number;
  removedLines: number;
  beforeFingerprint: string | null;
  afterFingerprint: string;
  createdAt: number;
  expiresAt: number;
}

export interface Approval {
  proposalId: string;
  workspaceId: string;
  /** Binds path + before/after fingerprints; apply re-derives and compares. */
  argsHash: string;
  approvedBy: string;
  approvedAt: number;
  expiresAt: number;
}

export interface Snapshot {
  id: string;
  path: string;
  /** Content before the apply; null when the apply created the file. */
  beforeContent: string | null;
  beforeFingerprint: string | null;
  afterFingerprint: string;
  takenAt: number;
}

export type ActivityOp =
  | "grant"
  | "mode_change"
  | "list"
  | "read"
  | "search"
  | "propose"
  | "approve"
  | "apply"
  | "write"
  | "revoke";

export interface ActivityEntry {
  seq: number;
  ts: number;
  workspaceId: string;
  op: ActivityOp;
  path: string | null;
  ok: boolean;
  code: RefusalCode | null;
  detail: string | null;
  bytes: number | null;
  beforeFingerprint: string | null;
  afterFingerprint: string | null;
  proposalId: string | null;
}

interface InternalProposal {
  proposal: Proposal;
  newContent: string;
}

export interface WorkspaceOptions {
  root: LocalDirHandle;
  mode?: GrantMode;
  id?: string;
  name?: string;
  limits?: Partial<LocalLimits>;
  now?: () => number;
  idGen?: (prefix: string) => string;
}

const MODES: GrantMode[] = ["read", "read+propose", "read+write"];
let workspaceSeq = 0;

export class LocalWorkspace {
  readonly id: string;
  readonly name: string;
  private root: LocalDirHandle;
  private _mode: GrantMode;
  private limits: LocalLimits;
  private now: () => number;
  private idGen: (prefix: string) => string;
  private _revoked = false;
  private proposals = new Map<string, InternalProposal>();
  private consumedApprovals = new Set<string>();
  private snapshots = new Map<string, Snapshot>();
  private log: ActivityEntry[] = [];
  private logSeq = 0;
  /** Entries dropped past the activity cap — reported, never silent. */
  droppedActivityEntries = 0;

  constructor(opts: WorkspaceOptions) {
    if (!isLocalDirHandle(opts?.root)) {
      throw new Error("LocalWorkspace: root must be a directory handle (see handles.ts)");
    }
    const mode = opts.mode ?? "read+propose"; // DESIGN.md default grant
    if (!MODES.includes(mode)) throw new Error(`LocalWorkspace: unknown grant mode ${String(mode)}`);
    this.root = opts.root;
    this._mode = mode;
    this.id = opts.id ?? `ws_${++workspaceSeq}`;
    this.name = opts.name ?? opts.root.name;
    this.limits = { ...DEFAULT_LIMITS, ...(opts.limits ?? {}) };
    for (const [k, v] of Object.entries(this.limits)) {
      if (!Number.isFinite(v) || v <= 0) throw new Error(`LocalWorkspace: limit ${k} must be positive`);
    }
    this.now = opts.now ?? (() => Date.now());
    let seq = 0;
    this.idGen =
      opts.idGen ?? ((prefix) => `${prefix}_${++seq}_${Math.random().toString(36).slice(2, 10)}`);
    this.record("grant", null, true, null, `mode=${mode} name=${this.name}`);
  }

  get mode(): GrantMode {
    return this._mode;
  }
  get revoked(): boolean {
    return this._revoked;
  }

  activity(): readonly ActivityEntry[] {
    return [...this.log];
  }

  // -- grant lifecycle ------------------------------------------------------

  /**
   * Change grant mode. User-gesture only (see header). Any change drops
   * outstanding proposals/approvals: they were made under the old mode.
   * Upgrading to read+write also needs the browser's readwrite permission
   * re-granted at the pick layer (`ensurePermission`) — the core cannot
   * mint browser permission, and a write will surface `io_error` without it.
   */
  setMode(mode: GrantMode, opts: { actor: string }): Result<{ mode: GrantMode }> {
    if (this._revoked) return this.refuse("mode_change", null, "revoked", "This workspace grant was revoked.");
    if (opts?.actor !== "user") {
      return this.refuse("mode_change", null, "invalid_actor", "Grant mode can only be changed by the user.");
    }
    if (!MODES.includes(mode)) {
      return this.refuse("mode_change", null, "mode_denied", `Unknown grant mode ${String(mode)}.`);
    }
    this._mode = mode;
    this.proposals.clear();
    this.record("mode_change", null, true, null, `mode=${mode}`);
    return { ok: true, mode };
  }

  /** Instant and final. The activity log remains readable as the receipt. */
  revoke(): void {
    if (this._revoked) return;
    this._revoked = true;
    this.proposals.clear();
    this.snapshots.clear();
    this.record("revoke", null, true, null, null);
  }

  // -- read surface ---------------------------------------------------------

  async list(
    path = "",
    opts?: { recursive?: boolean },
  ): Promise<Result<{ path: string; entries: ListEntry[]; truncated: boolean; hidden: number }>> {
    const gate = this.gate("list", path);
    if (gate) return gate;
    const checked = checkPath(path);
    if (!checked.ok) return this.pathRefusal("list", path, checked);
    try {
      const dir = await this.resolveDir(checked.segments);
      if (!dir.ok) return this.refuse("list", checked.path, dir.code, dir.error);
      const entries: ListEntry[] = [];
      let hidden = 0;
      let truncated = false;
      const walk = async (d: LocalDirHandle, prefix: string, depth: number): Promise<void> => {
        const children: LocalHandle[] = [];
        for await (const child of d.values()) children.push(child);
        children.sort((a, b) =>
          a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1,
        );
        for (const child of children) {
          if (entries.length >= this.limits.maxListEntries) {
            truncated = true;
            return;
          }
          if (!isSafeEntryName(child.name)) {
            hidden++;
            continue;
          }
          const childPath = prefix ? `${prefix}/${child.name}` : child.name;
          if (neverListedWhy(childPath)) {
            hidden++; // existence not leaked
            continue;
          }
          let size: number | null = null;
          if (child.kind === "file") {
            try {
              size = (await child.getFile()).size;
            } catch {
              size = null;
            }
          }
          entries.push({ name: child.name, path: childPath, kind: child.kind, size });
          if (
            opts?.recursive &&
            child.kind === "directory" &&
            depth < this.limits.maxDepth &&
            !SKIP_DIRS.has(child.name)
          ) {
            await walk(child, childPath, depth + 1);
            if (truncated) return;
          }
        }
      };
      await walk(dir.handle, checked.path, checked.segments.length);
      this.record("list", checked.path, true, null, `entries=${entries.length} hidden=${hidden}`);
      return { ok: true, path: checked.path, entries, truncated, hidden };
    } catch (e) {
      return this.ioRefusal("list", checked.path, e);
    }
  }

  async read(
    path: string,
  ): Promise<Result<{ path: string; content: string; size: number; fingerprint: string; lastModified: number | null }>> {
    const gate = this.gate("read", path);
    if (gate) return gate;
    const checked = checkPath(path);
    if (!checked.ok) return this.pathRefusal("read", path, checked);
    if (checked.segments.length === 0) {
      return this.refuse("read", path, "not_a_file", "The workspace root is a directory, not a file.");
    }
    const r = await this.readFileAt(checked.segments, this.limits.maxReadBytes);
    if (!r.ok) return this.refuse("read", checked.path, r.code, r.error, r.why);
    this.record("read", checked.path, true, null, null, {
      bytes: r.size,
      afterFingerprint: fingerprint(r.content),
    });
    return {
      ok: true,
      path: checked.path,
      content: r.content,
      size: r.size,
      fingerprint: fingerprint(r.content),
      lastModified: r.lastModified,
    };
  }

  /**
   * Literal substring search (no regex — no ReDoS surface, and what the
   * user typed is what is searched). Never-listed, binary, oversized and
   * SKIP_DIRS content is skipped and counted; caps set `truncated`.
   */
  async search(
    query: string,
    opts?: { caseInsensitive?: boolean; maxMatches?: number },
  ): Promise<
    Result<{ matches: SearchMatch[]; scannedFiles: number; skippedFiles: number; truncated: boolean }>
  > {
    const gate = this.gate("search", null);
    if (gate) return gate;
    if (typeof query !== "string" || query.trim() === "" || query.length > 500 || query.includes("\n")) {
      return this.refuse("search", null, "invalid_query", "Search needs a single-line query of 1–500 characters.");
    }
    const maxMatches = Math.min(opts?.maxMatches ?? this.limits.maxSearchMatches, this.limits.maxSearchMatches);
    const needle = opts?.caseInsensitive ? query.toLowerCase() : query;
    const matches: SearchMatch[] = [];
    let scanned = 0;
    let skipped = 0;
    let truncated = false;
    try {
      const walk = async (d: LocalDirHandle, prefix: string, depth: number): Promise<void> => {
        const children: LocalHandle[] = [];
        for await (const child of d.values()) children.push(child);
        children.sort((a, b) => a.name.localeCompare(b.name));
        for (const child of children) {
          if (truncated) return;
          if (!isSafeEntryName(child.name)) {
            skipped++;
            continue;
          }
          const childPath = prefix ? `${prefix}/${child.name}` : child.name;
          if (neverListedWhy(childPath)) {
            skipped++;
            continue;
          }
          if (child.kind === "directory") {
            if (depth < this.limits.maxDepth && !SKIP_DIRS.has(child.name)) {
              await walk(child, childPath, depth + 1);
            } else {
              skipped++;
            }
            continue;
          }
          if (scanned >= this.limits.maxSearchFiles) {
            truncated = true;
            return;
          }
          const r = await this.readHandle(child, this.limits.maxSearchFileBytes);
          if (!r.ok) {
            skipped++; // binary / oversized / unreadable: counted, not fatal
            continue;
          }
          scanned++;
          const lines = r.content.split("\n");
          for (let ln = 0; ln < lines.length; ln++) {
            const hay = opts?.caseInsensitive ? lines[ln].toLowerCase() : lines[ln];
            const col = hay.indexOf(needle);
            if (col === -1) continue;
            matches.push({
              path: childPath,
              line: ln + 1,
              column: col + 1,
              text: lines[ln].slice(0, 300),
            });
            if (matches.length >= maxMatches) {
              truncated = true;
              return;
            }
          }
        }
      };
      await walk(this.root, "", 0);
    } catch (e) {
      return this.ioRefusal("search", null, e);
    }
    this.record("search", null, true, null, `matches=${matches.length} scanned=${scanned} skipped=${skipped}`);
    return { ok: true, matches, scannedFiles: scanned, skippedFiles: skipped, truncated };
  }

  // -- propose / approve / apply -------------------------------------------

  async propose(path: string, newContent: string): Promise<Result<{ proposal: Proposal }>> {
    const gate = this.gate("propose", path);
    if (gate) return gate;
    if (this._mode === "read") {
      return this.refuse("propose", path, "mode_denied", "This workspace is read-only; proposals need read+propose or read+write.");
    }
    const checked = checkPath(path);
    if (!checked.ok) return this.pathRefusal("propose", path, checked);
    if (checked.segments.length === 0) {
      return this.refuse("propose", path, "not_a_file", "Proposals target a file, not the workspace root.");
    }
    if (typeof newContent !== "string") {
      return this.refuse("propose", checked.path, "invalid_path", "Proposed content must be text.");
    }
    const newBytes = new TextEncoder().encode(newContent).byteLength;
    if (newBytes > this.limits.maxWriteBytes) {
      return this.refuse(
        "propose",
        checked.path,
        "too_large",
        `Proposed content is ${newBytes} bytes; the write cap is ${this.limits.maxWriteBytes}.`,
      );
    }
    if (newContent.includes("\0")) {
      return this.refuse("propose", checked.path, "binary", "Proposed content contains NUL bytes; Tier 1 writes text only.");
    }
    const existing = await this.readFileAt(checked.segments, this.limits.maxReadBytes);
    let before: string | null;
    if (existing.ok) {
      before = existing.content;
    } else if (existing.code === "not_found") {
      before = null; // creating a new file is a legitimate proposal
    } else {
      // Binary/oversized existing file: refusing beats diffing against a guess.
      return this.refuse("propose", checked.path, existing.code, existing.error, existing.why);
    }
    const d = diffText(checked.path, before, newContent);
    const ts = this.now();
    const proposal: Proposal = {
      id: this.idGen("prop"),
      workspaceId: this.id,
      path: checked.path,
      createsNew: before === null,
      diff: d.text,
      diffTruncated: d.truncated,
      addedLines: d.addedLines,
      removedLines: d.removedLines,
      beforeFingerprint: before === null ? null : fingerprint(before),
      afterFingerprint: fingerprint(newContent),
      createdAt: ts,
      expiresAt: ts + this.limits.proposalTtlMs,
    };
    this.proposals.set(proposal.id, { proposal, newContent });
    this.record("propose", checked.path, true, null, `+${d.addedLines} -${d.removedLines}`, {
      bytes: newBytes,
      beforeFingerprint: proposal.beforeFingerprint,
      afterFingerprint: proposal.afterFingerprint,
      proposalId: proposal.id,
    });
    return { ok: true, proposal };
  }

  /**
   * Mint an approval for a proposal. User-gesture only (see header):
   * the UI calls this from the approval card's Approve click and nowhere
   * else. The approval is bound to the proposal's exact fingerprints,
   * expires, and is consumed by one apply attempt.
   */
  approve(
    proposalId: string,
    opts: { actor: string; approvedBy: string },
  ): Result<{ approval: Approval }> {
    if (this._revoked) return this.refuse("approve", null, "revoked", "This workspace grant was revoked.");
    if (opts?.actor !== "user" || typeof opts?.approvedBy !== "string" || opts.approvedBy.trim() === "") {
      return this.refuse("approve", null, "invalid_actor", "Only the user can approve a change.");
    }
    if (this._mode !== "read+write") {
      return this.refuse(
        "approve",
        null,
        "mode_denied",
        `This workspace is ${this._mode}; applying needs read+write. The proposal stands as a diff to apply elsewhere.`,
      );
    }
    const internal = this.proposals.get(proposalId);
    if (!internal) {
      return this.refuse("approve", null, "not_found", "No such proposal (it may have expired or been applied).");
    }
    const ts = this.now();
    if (ts > internal.proposal.expiresAt) {
      this.proposals.delete(proposalId);
      return this.refuse("approve", internal.proposal.path, "proposal_expired", "This proposal expired; propose again against current content.");
    }
    const approval: Approval = {
      proposalId,
      workspaceId: this.id,
      argsHash: this.argsHash(internal.proposal),
      approvedBy: opts.approvedBy,
      approvedAt: ts,
      expiresAt: ts + this.limits.approvalTtlMs,
    };
    this.record("approve", internal.proposal.path, true, null, `by=${opts.approvedBy}`, {
      proposalId,
    });
    return { ok: true, approval };
  }

  async apply(
    proposalId: string,
    approval: Approval | null | undefined,
  ): Promise<Result<{ path: string; snapshotId: string; beforeFingerprint: string | null; afterFingerprint: string }>> {
    const internal = this.proposals.get(proposalId);
    const path = internal?.proposal.path ?? null;
    if (this._revoked) return this.refuse("apply", path, "revoked", "This workspace grant was revoked.");
    if (this._mode !== "read+write") {
      return this.refuse("apply", path, "mode_denied", `This workspace is ${this._mode}; applying needs read+write.`);
    }
    if (!internal) {
      return this.refuse("apply", path, "not_found", "No such proposal (it may have expired or been applied).");
    }
    if (!approval) {
      return {
        ...this.refuse("apply", path, "needs_approval", "Applying needs the user's approval of this exact diff."),
        proposal: internal.proposal,
      };
    }
    const ts = this.now();
    if (ts > internal.proposal.expiresAt) {
      this.proposals.delete(proposalId);
      return this.refuse("apply", path, "proposal_expired", "This proposal expired; propose again against current content.");
    }
    if (
      approval.proposalId !== proposalId ||
      approval.workspaceId !== this.id ||
      approval.argsHash !== this.argsHash(internal.proposal)
    ) {
      return this.refuse("apply", path, "approval_mismatch", "This approval does not match this proposal.");
    }
    if (ts > approval.expiresAt) {
      return this.refuse("apply", path, "approval_expired", "This approval expired; ask the user to approve again.");
    }
    const approvalKey = `${approval.proposalId}:${approval.argsHash}:${approval.approvedAt}`;
    if (this.consumedApprovals.has(approvalKey)) {
      return this.refuse("apply", path, "approval_mismatch", "This approval was already used.");
    }
    this.consumedApprovals.add(approvalKey); // one attempt, whatever happens next

    const checked = checkPath(internal.proposal.path);
    if (!checked.ok) return this.pathRefusal("apply", internal.proposal.path, checked);

    // Conflict stop (governed-push shape): the file must still be exactly
    // what the user saw in the diff.
    const current = await this.readFileAt(checked.segments, this.limits.maxReadBytes);
    const currentFingerprint = current.ok
      ? fingerprint(current.content)
      : current.code === "not_found"
        ? null
        : undefined;
    if (currentFingerprint === undefined) {
      return this.refuse("apply", path, current.ok ? "io_error" : current.code, current.ok ? "" : current.error);
    }
    if (currentFingerprint !== internal.proposal.beforeFingerprint) {
      this.proposals.delete(proposalId);
      return this.refuse(
        "apply",
        path,
        "conflict",
        "The file changed since this diff was proposed. Nothing was written; propose again against current content.",
      );
    }

    try {
      const parent = await this.resolveDir(checked.segments.slice(0, -1), true);
      if (!parent.ok) return this.refuse("apply", path, parent.code, parent.error);
      const fileName = checked.segments[checked.segments.length - 1];
      const file = await parent.handle.getFileHandle(fileName, { create: true });
      if (typeof file.createWritable !== "function") {
        return this.refuse("apply", path, "unsupported", "This folder handle is read-only in the browser; re-grant with write permission.");
      }
      const writable = await file.createWritable();
      try {
        await writable.write(internal.newContent);
        await writable.close();
      } catch (e) {
        try {
          await writable.abort?.();
        } catch {
          /* abort is best-effort */
        }
        throw e;
      }
    } catch (e) {
      return this.ioRefusal("apply", path, e);
    }

    // Verify-after-write: re-read and compare, never claim success on faith.
    const after = await this.readFileAt(checked.segments, this.limits.maxReadBytes);
    if (!after.ok || fingerprint(after.content) !== internal.proposal.afterFingerprint) {
      return this.refuse(
        "apply",
        path,
        "io_error",
        "Write completed but verification re-read did not match the approved content. Check the file before trusting it.",
      );
    }

    const snapshot: Snapshot = {
      id: this.idGen("snap"),
      path: internal.proposal.path,
      beforeContent: current.ok ? current.content : null,
      beforeFingerprint: internal.proposal.beforeFingerprint,
      afterFingerprint: internal.proposal.afterFingerprint,
      takenAt: this.now(),
    };
    this.snapshots.set(snapshot.id, snapshot);
    this.proposals.delete(proposalId);
    this.record("apply", path, true, null, `snapshot=${snapshot.id}`, {
      bytes: after.size,
      beforeFingerprint: snapshot.beforeFingerprint,
      afterFingerprint: snapshot.afterFingerprint,
      proposalId,
    });
    return {
      ok: true,
      path: internal.proposal.path,
      snapshotId: snapshot.id,
      beforeFingerprint: snapshot.beforeFingerprint,
      afterFingerprint: snapshot.afterFingerprint,
    };
  }

  /**
   * Convenience write. Without an approval it proposes and refuses with
   * `needs_approval` (proposal attached for the approval card) — it never
   * writes unapproved. With an approval, the content must match the
   * approved proposal exactly.
   */
  async write(
    path: string,
    content: string,
    approval?: Approval | null,
  ): Promise<Result<{ path: string; snapshotId: string; beforeFingerprint: string | null; afterFingerprint: string }>> {
    if (approval) {
      const internal = this.proposals.get(approval.proposalId);
      if (
        !internal ||
        internal.proposal.path !== checkPath(path).path ||
        internal.proposal.afterFingerprint !== fingerprint(content)
      ) {
        return this.refuse("write", path, "approval_mismatch", "This approval does not match this write.");
      }
      return this.apply(approval.proposalId, approval);
    }
    const proposed = await this.propose(path, content);
    if (!proposed.ok) return proposed;
    return {
      ...this.refuse("write", proposed.proposal.path, "needs_approval", "Writing needs the user's approval of this exact diff."),
      proposal: proposed.proposal,
    };
  }

  // -- snapshots / rollback -------------------------------------------------

  listSnapshots(): Snapshot[] {
    return [...this.snapshots.values()].map((s) => ({ ...s, beforeContent: s.beforeContent }));
  }

  /**
   * Rollback goes through the same propose→approve→apply gate as any
   * write. Restoring a file this grant created would be a delete, which
   * Tier 1 core deliberately does not offer — refused, not faked.
   */
  async proposeRestore(snapshotId: string): Promise<Result<{ proposal: Proposal }>> {
    const snap = this.snapshots.get(snapshotId);
    if (!snap) return this.refuse("propose", null, "not_found", "No such snapshot.");
    if (snap.beforeContent === null) {
      return this.refuse(
        "propose",
        snap.path,
        "unsupported",
        "This snapshot predates the file's creation; removing it is a delete, which Tier 1 does not do.",
      );
    }
    return this.propose(snap.path, snap.beforeContent);
  }

  // -- internals ------------------------------------------------------------

  private argsHash(p: Proposal): string {
    return fingerprint(`${this.id}\n${p.path}\n${p.beforeFingerprint ?? "∅"}\n${p.afterFingerprint}`);
  }

  private gate(op: ActivityOp, path: string | null): Result<never> | null {
    if (this._revoked) return this.refuse(op, path, "revoked", "This workspace grant was revoked.");
    return null;
  }

  private async resolveDir(
    segments: string[],
    create = false,
  ): Promise<{ ok: true; handle: LocalDirHandle } | { ok: false; code: RefusalCode; error: string }> {
    let cur: LocalDirHandle = this.root;
    for (const seg of segments) {
      try {
        cur = await cur.getDirectoryHandle(seg, { create });
      } catch (e) {
        const name = (e as { name?: string })?.name;
        if (name === "NotFoundError") return { ok: false, code: "not_found", error: `No such directory: ${segments.join("/")}` };
        if (name === "TypeMismatchError") return { ok: false, code: "not_a_directory", error: `${seg} is a file, not a directory.` };
        return { ok: false, code: "io_error", error: `Could not open directory: ${String((e as Error)?.message || e)}` };
      }
    }
    return { ok: true, handle: cur };
  }

  private async readFileAt(
    segments: string[],
    maxBytes: number,
  ): Promise<
    | { ok: true; content: string; size: number; lastModified: number | null }
    | { ok: false; code: RefusalCode; error: string; why?: string }
  > {
    const parent = await this.resolveDir(segments.slice(0, -1));
    if (!parent.ok) return parent;
    let file: LocalFileHandle;
    try {
      file = await parent.handle.getFileHandle(segments[segments.length - 1]);
    } catch (e) {
      const name = (e as { name?: string })?.name;
      if (name === "NotFoundError") return { ok: false, code: "not_found", error: `No such file: ${segments.join("/")}` };
      if (name === "TypeMismatchError") return { ok: false, code: "not_a_file", error: `${segments.join("/")} is a directory.` };
      return { ok: false, code: "io_error", error: `Could not open file: ${String((e as Error)?.message || e)}` };
    }
    return this.readHandle(file, maxBytes);
  }

  private async readHandle(
    file: LocalFileHandle,
    maxBytes: number,
  ): Promise<
    | { ok: true; content: string; size: number; lastModified: number | null }
    | { ok: false; code: RefusalCode; error: string; why?: string }
  > {
    let blob;
    try {
      blob = await file.getFile();
    } catch (e) {
      return { ok: false, code: "io_error", error: `Could not read file: ${String((e as Error)?.message || e)}` };
    }
    if (blob.size > maxBytes) {
      return {
        ok: false,
        code: "too_large",
        error: `File is ${blob.size} bytes; the cap here is ${maxBytes}. Refusing rather than returning a silent partial read.`,
      };
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await blob.arrayBuffer());
    } catch (e) {
      return { ok: false, code: "io_error", error: `Could not read file: ${String((e as Error)?.message || e)}` };
    }
    if (bytes.byteLength > maxBytes) {
      return { ok: false, code: "too_large", error: `File grew past the ${maxBytes}-byte cap while reading.` };
    }
    const probe = bytes.subarray(0, 8192);
    if (probe.includes(0)) {
      return { ok: false, code: "binary", error: "This looks like a binary file; Tier 1 reads text only." };
    }
    let content: string;
    try {
      content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return { ok: false, code: "binary", error: "This file is not valid UTF-8 text; Tier 1 reads text only." };
    }
    return { ok: true, content, size: blob.size, lastModified: blob.lastModified ?? null };
  }

  private pathRefusal(
    op: ActivityOp,
    rawPath: string,
    checked: ReturnType<typeof checkPath>,
  ): Result<never> {
    const code = (checked.code ?? "invalid_path") as RefusalCode;
    const error =
      code === "never_listed"
        ? "That file is on the never-list and is off limits at every grant mode."
        : code === "path_escape"
          ? "Paths must stay inside the granted folder (relative, no ..)."
          : "That path is not usable.";
    // Log the refusal without echoing a never-listed path back in detail.
    return this.refuse(op, code === "never_listed" ? null : rawPath, code, error, checked.why);
  }

  private ioRefusal(op: ActivityOp, path: string | null, e: unknown): Result<never> {
    return this.refuse(op, path, "io_error", `Filesystem error: ${String((e as Error)?.message || e)}`);
  }

  private refuse(
    op: ActivityOp,
    path: string | null,
    code: RefusalCode,
    error: string,
    why?: string,
  ): Result<never> {
    this.record(op, path, false, code, why ?? null);
    return why ? { ok: false, code, error, why } : { ok: false, code, error };
  }

  private record(
    op: ActivityOp,
    path: string | null,
    ok: boolean,
    code: RefusalCode | null,
    detail: string | null,
    extra?: {
      bytes?: number;
      beforeFingerprint?: string | null;
      afterFingerprint?: string | null;
      proposalId?: string;
    },
  ): void {
    this.log.push({
      seq: ++this.logSeq,
      ts: this.now(),
      workspaceId: this.id,
      op,
      path,
      ok,
      code,
      detail,
      bytes: extra?.bytes ?? null,
      beforeFingerprint: extra?.beforeFingerprint ?? null,
      afterFingerprint: extra?.afterFingerprint ?? null,
      proposalId: extra?.proposalId ?? null,
    });
    if (this.log.length > this.limits.maxActivityEntries) {
      const drop = this.log.length - this.limits.maxActivityEntries;
      this.log.splice(0, drop);
      this.droppedActivityEntries += drop;
    }
  }
}

export function createWorkspace(opts: WorkspaceOptions): LocalWorkspace {
  return new LocalWorkspace(opts);
}
