// Concord Local Tier 0.5 — imported-copy workspace (Safari/Firefox/phone).
//
// Browsers without File System Access cannot grant a live folder, and
// no pure-browser tier can exec or silently touch the filesystem.
// What every browser CAN do is hand the page copies the user picked:
// a `webkitdirectory` folder pick, or a drag-dropped folder walked via
// DataTransferItem.webkitGetAsEntry(). Tier 0.5 imports those copies
// into an in-memory workspace with the same read/search/propose core
// as Tier 1 — labelled copies, never live: edits land on the copy,
// and saving means exporting changed files as downloads (individual
// files or one zip). Originals are never touched; the browser gives
// the page no way to write them back, and the UI says so.
//
// The same guards as the live tier apply at import (paths.ts
// never-list + SKIP_DIRS, per-file/total size caps, binary refusal),
// because a copied .env is still a secret. Never-listed entries are
// dropped without their names being reported back (existence is not
// leaked, same rule as workspace.ts). Where OPFS is available the
// imported copies persist in browser storage and restore on load —
// labelled as browser storage, not the user's folder.

import { fingerprint } from "./diff";
import {
  createMockFs,
  type LocalDirHandle,
  type MockTree,
} from "./handles";
import { checkPath, isNonPortableSegment, neverListedWhy, SKIP_DIRS } from "./paths";
import {
  createWorkspace,
  DEFAULT_LIMITS,
  type ActivityEntry,
  type GrantMode,
  type LocalWorkspace,
  type Proposal,
  type Result,
} from "./workspace";
import { createStoredZip } from "./zip";

export interface ImportLimits {
  maxFiles: number;
  maxTotalBytes: number;
  maxFileBytes: number;
  maxDepth: number;
}

export const DEFAULT_IMPORT_LIMITS: ImportLimits = {
  maxFiles: 2000,
  maxTotalBytes: 32 * 1024 * 1024,
  maxFileBytes: DEFAULT_LIMITS.maxReadBytes,
  maxDepth: DEFAULT_LIMITS.maxDepth,
};

/** One picked/dropped file before filtering. Path uses "/" separators. */
export interface ImportCandidate {
  /** Pick-relative path, e.g. "my-project/src/app.ts" (root included). */
  path: string;
  size: number;
  readBytes(): Promise<Uint8Array>;
}

export type ImportSkipReason =
  | "never_listed"
  | "skip_dir"
  | "binary"
  | "too_large"
  | "invalid_path"
  | "duplicate"
  | "over_file_cap"
  | "over_total_cap"
  | "unreadable";

export interface ImportReport {
  workspace: ImportedWorkspace;
  acceptedFiles: number;
  acceptedBytes: number;
  /** Counts by reason. Never-listed names are never included. */
  skipped: Record<ImportSkipReason, number>;
  skippedTotal: number;
  /** True when a cap stopped the import early (named, not silent). */
  truncated: boolean;
}

function emptySkipped(): Record<ImportSkipReason, number> {
  return {
    never_listed: 0,
    skip_dir: 0,
    binary: 0,
    too_large: 0,
    invalid_path: 0,
    duplicate: 0,
    over_file_cap: 0,
    over_total_cap: 0,
    unreadable: 0,
  };
}

/**
 * Common leading segment shared by every candidate ("my-project" for a
 * folder pick) — that becomes the workspace name and is stripped from
 * paths. Loose files with no shared root keep their names as-is.
 */
export function importRootName(paths: string[]): string | null {
  let root: string | null = null;
  for (const p of paths) {
    const segs = p.split("/").filter(Boolean);
    if (segs.length < 2) return null; // a loose file: no shared root
    if (root === null) root = segs[0];
    else if (root !== segs[0]) return null;
  }
  return root;
}

function decodeText(bytes: Uint8Array): string | null {
  if (bytes.subarray(0, 8192).includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export interface ChangedFile {
  path: string;
  content: string;
  createsNew: boolean;
  beforeFingerprint: string | null;
  afterFingerprint: string;
}

/**
 * A workspace over imported copies. Delegates read/list/search/propose
 * to the Tier 1 core (mode read+propose on the outside); the one
 * difference is approval: approving a diff applies it to the COPY
 * (through the core's approve/apply gate), and the changed file then
 * waits for export. There is deliberately no read+write mode here —
 * nothing in this tier can write the user's real folder.
 */
export class ImportedWorkspace {
  readonly id: string;
  readonly name: string;
  readonly source = "imported-copy" as const;
  readonly tier = "0.5" as const;
  /** Fixed: copies support read + propose; export is the write path. */
  readonly mode: GrantMode = "read+propose";
  readonly importedAt: number;
  /** Where the copies live: OPFS browser storage or this session only. */
  persistence: "opfs" | "session-only" = "session-only";
  private inner: LocalWorkspace;
  private originals: Map<string, string>;
  private _revoked = false;

  constructor(opts: {
    id?: string;
    name: string;
    files: Map<string, string>;
    /** Pre-edit contents when restoring; defaults to `files`. */
    originals?: Map<string, string>;
    importedAt?: number;
    now?: () => number;
    idGen?: (prefix: string) => string;
  }) {
    // Defense in depth: every construction path (import, OPFS
    // restore, direct) re-vets paths, so a never-listed or escaping
    // entry can never enter a copy workspace through any door.
    for (const map of [opts.files, opts.originals ?? opts.files]) {
      for (const path of map.keys()) {
        const checked = checkPath(path);
        if (!checked.ok || checked.path !== path || checked.segments.some(isNonPortableSegment)) {
          throw new Error(`invalid imported-copy path: ${path}`);
        }
      }
    }
    this.id = opts.id ?? `imp_${Math.random().toString(36).slice(2, 10)}`;
    this.name = opts.name;
    this.importedAt = opts.importedAt ?? Date.now();
    this.originals = new Map(opts.originals ?? opts.files);
    const tree: MockTree = {};
    for (const [path, content] of opts.files) {
      const segs = path.split("/");
      let cur: MockTree = tree;
      for (const seg of segs.slice(0, -1)) {
        if (typeof cur[seg] !== "object" || cur[seg] instanceof Uint8Array) cur[seg] = {};
        cur = cur[seg] as MockTree;
      }
      cur[segs[segs.length - 1]] = content;
    }
    const fs = createMockFs(tree, { rootName: opts.name });
    // Inner mode is read+write so approve→apply can land on the copy;
    // the outer mode above is what every surface reports, and apply is
    // reachable only through approveToCopy() from a user gesture.
    this.inner = createWorkspace({
      root: fs.root,
      mode: "read+write",
      id: this.id,
      name: this.name,
      now: opts.now,
      idGen: opts.idGen,
    });
  }

  get revoked(): boolean {
    return this._revoked;
  }

  get fileCount(): number {
    return this.originals.size;
  }

  activity(): readonly ActivityEntry[] {
    return this.inner.activity();
  }

  list(path = "", opts?: { recursive?: boolean }) {
    return this.inner.list(path, opts);
  }
  read(path: string) {
    return this.inner.read(path);
  }
  search(query: string, opts?: { caseInsensitive?: boolean; maxMatches?: number }) {
    return this.inner.search(query, opts);
  }
  propose(path: string, newContent: string): Promise<Result<{ proposal: Proposal }>> {
    return this.inner.propose(path, newContent);
  }

  /**
   * User-gesture only (the panel's Approve click): re-propose the exact
   * approved text and apply it to the copy through the core gate
   * (conflict stop, single-use approval, snapshot). The original file
   * on the user's device is untouched — export is how it gets back.
   */
  async approveToCopy(path: string, after: string): Promise<void> {
    if (this._revoked) throw new Error("This imported copy was removed.");
    const proposed = await this.inner.propose(path, after);
    if (!proposed.ok) throw new Error(proposed.error);
    const approved = this.inner.approve(proposed.proposal.id, {
      actor: "user",
      approvedBy: "settings-local-files-imported-copy",
    });
    if (!approved.ok) throw new Error(approved.error);
    const applied = await this.inner.apply(proposed.proposal.id, approved.approval);
    if (!applied.ok) throw new Error(applied.error);
  }

  /** Current copy contents for every file (originals + approved edits). */
  async currentFiles(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const listed = await this.inner.list("", { recursive: true });
    if (!listed.ok) return out;
    for (const entry of listed.entries) {
      if (entry.kind !== "file") continue;
      const r = await this.inner.read(entry.path);
      if (r.ok) out.set(entry.path, r.content);
    }
    return out;
  }

  /** Files whose copy differs from the imported original — export set. */
  async changedFiles(): Promise<ChangedFile[]> {
    const current = await this.currentFiles();
    const changed: ChangedFile[] = [];
    for (const [path, content] of [...current.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      const before = this.originals.get(path);
      if (before === content) continue;
      changed.push({
        path,
        content,
        createsNew: before === undefined,
        beforeFingerprint: before === undefined ? null : fingerprint(before),
        afterFingerprint: fingerprint(content),
      });
    }
    return changed;
  }

  /** Zip of changed files only (paths preserved). Throws when none. */
  async exportChangedZip(): Promise<{ filename: string; bytes: Uint8Array; files: string[] }> {
    const changed = await this.changedFiles();
    if (changed.length === 0) {
      throw new Error("No changed files to export — approve a diff first, or the copies already match the originals.");
    }
    const safeName = this.name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "imported";
    return {
      filename: `${safeName}-changed.zip`,
      bytes: createStoredZip(changed.map((c) => ({ path: c.path, content: c.content }))),
      files: changed.map((c) => c.path),
    };
  }

  /** Snapshot for OPFS persistence: originals + current copies. */
  async snapshot(): Promise<{
    id: string;
    name: string;
    importedAt: number;
    originals: Map<string, string>;
    current: Map<string, string>;
  }> {
    return {
      id: this.id,
      name: this.name,
      importedAt: this.importedAt,
      originals: new Map(this.originals),
      current: await this.currentFiles(),
    };
  }

  revoke(): void {
    this._revoked = true;
    this.inner.revoke();
  }
}

/**
 * Filter + read candidates into an imported workspace. Every refusal
 * is counted by reason; nothing is dropped silently, and never-listed
 * names never appear in the report.
 */
export async function importCandidates(
  candidates: ImportCandidate[],
  opts?: {
    name?: string;
    limits?: Partial<ImportLimits>;
    now?: () => number;
    idGen?: (prefix: string) => string;
    id?: string;
  },
): Promise<ImportReport> {
  const limits = { ...DEFAULT_IMPORT_LIMITS, ...(opts?.limits ?? {}) };
  const skipped = emptySkipped();
  const root = importRootName(candidates.map((c) => c.path));
  const files = new Map<string, string>();
  const seenKeys = new Set<string>();
  let acceptedBytes = 0;
  let truncated = false;

  for (const candidate of candidates) {
    let rel = candidate.path.replace(/\\/g, "/").replace(/^\/+/, "");
    if (root && rel.startsWith(`${root}/`)) rel = rel.slice(root.length + 1);
    const checked = checkPath(rel);
    if (!checked.ok || checked.segments.length === 0) {
      skipped[checked.code === "never_listed" ? "never_listed" : "invalid_path"]++;
      continue;
    }
    if (checked.segments.length > limits.maxDepth) {
      skipped.invalid_path++;
      continue;
    }
    if (checked.segments.slice(0, -1).some((s) => SKIP_DIRS.has(s))) {
      skipped.skip_dir++;
      continue;
    }
    if (neverListedWhy(checked.path)) {
      skipped.never_listed++;
      continue;
    }
    // Duplicates fold case, unicode normalization, and trailing
    // dot/space: those spellings are one file on some extractors,
    // so accepting both would silently overwrite on export.
    const dupKey = checked.path.normalize("NFC").toLowerCase().replace(/[. ]+$/g, "");
    if (seenKeys.has(dupKey)) {
      skipped.duplicate++;
      continue;
    }
    if (checked.segments.some(isNonPortableSegment)) {
      skipped.invalid_path++;
      continue;
    }
    if (files.size >= limits.maxFiles) {
      skipped.over_file_cap++;
      truncated = true;
      continue;
    }
    if (!Number.isFinite(candidate.size) || candidate.size < 0 || candidate.size > limits.maxFileBytes) {
      skipped.too_large++;
      continue;
    }
    if (acceptedBytes + candidate.size > limits.maxTotalBytes) {
      skipped.over_total_cap++;
      truncated = true;
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = await candidate.readBytes();
    } catch {
      skipped.unreadable++;
      continue;
    }
    if (bytes.byteLength > limits.maxFileBytes) {
      skipped.too_large++;
      continue;
    }
    if (acceptedBytes + bytes.byteLength > limits.maxTotalBytes) {
      skipped.over_total_cap++;
      truncated = true;
      continue;
    }
    const text = decodeText(bytes);
    if (text === null) {
      skipped.binary++;
      continue;
    }
    files.set(checked.path, text);
    seenKeys.add(dupKey);
    acceptedBytes += bytes.byteLength;
  }

  const workspace = new ImportedWorkspace({
    id: opts?.id,
    name: opts?.name ?? root ?? "Imported files",
    files,
    now: opts?.now,
    idGen: opts?.idGen,
  });
  const skippedTotal = Object.values(skipped).reduce((n, v) => n + v, 0);
  return { workspace, acceptedFiles: files.size, acceptedBytes, skipped, skippedTotal, truncated };
}

// ── Browser collection adapters ───────────────────────────────────────

interface FileLike {
  name: string;
  size: number;
  webkitRelativePath?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** webkitdirectory pick (or plain multi-file pick) → candidates. */
export function candidatesFromFiles(files: ArrayLike<FileLike>): ImportCandidate[] {
  return Array.from(files as ArrayLike<FileLike>).map((f) => ({
    path: f.webkitRelativePath || f.name,
    size: f.size,
    readBytes: async () => new Uint8Array(await f.arrayBuffer()),
  }));
}

interface FsEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?(ok: (f: FileLike) => void, err?: (e: unknown) => void): void;
  createReader?(): {
    readEntries(ok: (entries: FsEntryLike[]) => void, err?: (e: unknown) => void): void;
  };
}

interface DataTransferLike {
  items?: ArrayLike<{
    kind: string;
    webkitGetAsEntry?: () => FsEntryLike | null;
    getAsFile?: () => FileLike | null;
  }>;
  files?: ArrayLike<FileLike>;
}

const MAX_WALK_DEPTH = 16;
const MAX_WALK_CANDIDATES = 20_000;

async function walkEntry(
  entry: FsEntryLike,
  prefix: string,
  out: ImportCandidate[],
  depth = 0,
): Promise<void> {
  if (depth > MAX_WALK_DEPTH || out.length >= MAX_WALK_CANDIDATES) return;
  const path = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile && entry.file) {
    const file = await new Promise<FileLike | null>((resolve) => {
      entry.file?.((f) => resolve(f), () => resolve(null));
    });
    if (file) {
      out.push({
        path,
        size: file.size,
        readBytes: async () => new Uint8Array(await file.arrayBuffer()),
      });
    }
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries returns batches; keep calling until an empty batch.
    for (;;) {
      const batch = await new Promise<FsEntryLike[]>((resolve) => {
        reader.readEntries((entries) => resolve(entries), () => resolve([]));
      });
      if (batch.length === 0) break;
      for (const child of batch) await walkEntry(child, path, out, depth + 1);
    }
  }
}

/**
 * Drag-drop → candidates. Prefers webkitGetAsEntry traversal (whole
 * folders); falls back to the flat file list where entries are absent.
 * Must be called synchronously-ish from the drop handler: DataTransfer
 * items are only live during the event, so entries are grabbed first.
 */
export async function candidatesFromDataTransfer(dt: DataTransferLike): Promise<ImportCandidate[]> {
  const entries: FsEntryLike[] = [];
  if (dt.items) {
    for (const item of Array.from(dt.items)) {
      if (item.kind !== "file") continue;
      const entry = item.webkitGetAsEntry?.();
      if (entry) entries.push(entry);
    }
  }
  if (entries.length > 0) {
    const out: ImportCandidate[] = [];
    for (const entry of entries) await walkEntry(entry, "", out);
    return out;
  }
  return dt.files ? candidatesFromFiles(dt.files) : [];
}

// ── OPFS persistence (browser storage, labelled) ──────────────────────
//
// Layout under the OPFS root:
//   concord-local-imported/<id>/meta.json   {id,name,importedAt}
//   concord-local-imported/<id>/original/<path…>
//   concord-local-imported/<id>/current/<path…>
// Text only, same caps as import; on load every path is re-vetted
// (never-list, containment) so tampered storage cannot smuggle a
// secret back in. Feature-detected: no OPFS or no createWritable →
// session-only, and the UI labels it that way.

const OPFS_DIR = "concord-local-imported";

export function opfsAvailable(): boolean {
  const nav = globalThis.navigator as
    | { storage?: { getDirectory?: unknown } }
    | undefined;
  return typeof nav?.storage?.getDirectory === "function";
}

export async function getOpfsRoot(): Promise<LocalDirHandle | null> {
  if (!opfsAvailable()) return null;
  try {
    const nav = globalThis.navigator as unknown as {
      storage: { getDirectory(): Promise<LocalDirHandle> };
    };
    return await nav.storage.getDirectory();
  } catch {
    return null;
  }
}

async function writeTextFile(dir: LocalDirHandle, path: string, content: string): Promise<void> {
  const segs = path.split("/");
  let cur = dir;
  for (const seg of segs.slice(0, -1)) cur = await cur.getDirectoryHandle(seg, { create: true });
  const file = await cur.getFileHandle(segs[segs.length - 1], { create: true });
  if (typeof file.createWritable !== "function") {
    throw new Error("OPFS createWritable unavailable in this browser");
  }
  const writable = await file.createWritable();
  try {
    await writable.write(content);
    await writable.close();
  } catch (e) {
    try {
      await writable.abort?.();
    } catch {
      /* best-effort */
    }
    throw e;
  }
}

async function readTextFile(dir: LocalDirHandle, path: string): Promise<string | null> {
  try {
    const segs = path.split("/");
    let cur = dir;
    for (const seg of segs.slice(0, -1)) cur = await cur.getDirectoryHandle(seg);
    const file = await cur.getFileHandle(segs[segs.length - 1]);
    const blob = await file.getFile();
    return new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()));
  } catch {
    return null;
  }
}

interface RestoreBudget {
  /** Bytes across original+current (shared); files capped per tree. */
  bytes: number;
}

async function readTree(
  dir: LocalDirHandle,
  prefix = "",
  budget: RestoreBudget = { bytes: 0 },
  depth = 0,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (depth > DEFAULT_IMPORT_LIMITS.maxDepth) return out;
  let children;
  try {
    children = [];
    for await (const child of dir.values()) children.push(child);
  } catch {
    return out;
  }
  const seenKeys = new Set<string>();
  for (const child of children) {
    if (out.size >= DEFAULT_IMPORT_LIMITS.maxFiles) break;
    const path = prefix ? `${prefix}/${child.name}` : child.name;
    if (child.kind === "directory") {
      if (SKIP_DIRS.has(child.name) || isNonPortableSegment(child.name)) continue;
      for (const [p, c] of await readTree(child, path, budget, depth + 1)) {
        if (out.size >= DEFAULT_IMPORT_LIMITS.maxFiles) break;
        out.set(p, c);
      }
    } else {
      const checked = checkPath(path);
      // Re-vet on load with the same rules as import: never-list,
      // skip-dirs, portability, depth, per-file/total/file-count caps.
      if (!checked.ok || neverListedWhy(checked.path)) continue;
      if (checked.segments.length > DEFAULT_IMPORT_LIMITS.maxDepth) continue;
      if (checked.segments.slice(0, -1).some((seg) => SKIP_DIRS.has(seg))) continue;
      if (checked.segments.some(isNonPortableSegment)) continue;
      const dupKey = checked.path.normalize("NFC").toLowerCase();
      if (seenKeys.has(dupKey)) continue;
      try {
        const blob = await child.getFile();
        if (blob.size > DEFAULT_IMPORT_LIMITS.maxFileBytes) continue;
        if (budget.bytes + blob.size > DEFAULT_IMPORT_LIMITS.maxTotalBytes) continue;
        const text = decodeText(new Uint8Array(await blob.arrayBuffer()));
        if (text !== null) {
          out.set(checked.path, text);
          seenKeys.add(dupKey);
          budget.bytes += blob.size;
        }
      } catch {
        /* unreadable stored file: skipped, restore continues */
      }
    }
  }
  return out;
}

export async function persistImportedToOpfs(
  root: LocalDirHandle,
  ws: ImportedWorkspace,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const snap = await ws.snapshot();
    // The id becomes a directory name and paths become OPFS entries:
    // refuse anything that could escape this workspace's slot.
    if (!/^imp_[A-Za-z0-9_-]+$/.test(snap.id)) {
      throw new Error("imported workspace id is not a safe storage name");
    }
    let totalBytes = 0;
    for (const map of [snap.originals, snap.current]) {
      if (map.size > DEFAULT_IMPORT_LIMITS.maxFiles) throw new Error("imported copy exceeds the file cap");
      for (const [path, content] of map) {
        const checked = checkPath(path);
        if (!checked.ok || checked.path !== path || checked.segments.some(isNonPortableSegment)) {
          throw new Error(`invalid imported-copy path: ${path}`);
        }
        totalBytes += new TextEncoder().encode(content).byteLength;
      }
    }
    if (totalBytes > DEFAULT_IMPORT_LIMITS.maxTotalBytes) {
      throw new Error("imported copy exceeds the total size cap");
    }
    const base = await root.getDirectoryHandle(OPFS_DIR, { create: true });
    // Replace any prior copy of this workspace wholesale.
    await base.removeEntry?.(snap.id, { recursive: true }).catch(() => undefined);
    const dir = await base.getDirectoryHandle(snap.id, { create: true });
    await writeTextFile(
      dir,
      "meta.json",
      JSON.stringify({ id: snap.id, name: snap.name, importedAt: snap.importedAt }),
    );
    for (const [path, content] of snap.originals) {
      await writeTextFile(dir, `original/${path}`, content);
    }
    for (const [path, content] of snap.current) {
      await writeTextFile(dir, `current/${path}`, content);
    }
    ws.persistence = "opfs";
    return { ok: true };
  } catch (e) {
    ws.persistence = "session-only";
    return { ok: false, error: e instanceof Error ? e.message : "OPFS persist failed" };
  }
}

export async function loadImportedFromOpfs(root: LocalDirHandle): Promise<ImportedWorkspace[]> {
  let base: LocalDirHandle;
  try {
    base = await root.getDirectoryHandle(OPFS_DIR);
  } catch {
    return [];
  }
  const out: ImportedWorkspace[] = [];
  for await (const child of base.values()) {
    if (out.length >= 16) break;
    if (child.kind !== "directory") continue;
    const metaRaw = await readTextFile(child, "meta.json");
    if (!metaRaw) continue;
    let meta: { id?: unknown; name?: unknown; importedAt?: unknown };
    try {
      meta = JSON.parse(metaRaw) as typeof meta;
    } catch {
      continue;
    }
    // Identity binding: the meta id must be the directory it lives
    // in and carry the imported-copy namespace — a tampered meta
    // must not spoof a live grant id or another copy.
    if (typeof meta.id !== "string" || meta.id !== child.name
      || !/^imp_[A-Za-z0-9_-]+$/.test(meta.id)) continue;
    if (typeof meta.name !== "string" || !meta.name || meta.name.length > 200
      || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/.test(meta.name)) continue;
    let originals = new Map<string, string>();
    let current = new Map<string, string>();
    const budget: RestoreBudget = { bytes: 0 };
    try {
      originals = await readTree(await child.getDirectoryHandle("original"), "", budget);
    } catch {
      /* missing tree = empty */
    }
    try {
      current = await readTree(await child.getDirectoryHandle("current"), "", budget);
    } catch {
      current = new Map(originals);
    }
    if (current.size === 0 && originals.size === 0) continue;
    const ws = new ImportedWorkspace({
      id: meta.id,
      name: meta.name,
      files: current,
      originals,
      importedAt: typeof meta.importedAt === "number" && Number.isFinite(meta.importedAt)
        ? Math.min(Math.max(meta.importedAt, 0), Date.now())
        : Date.now(),
    });
    ws.persistence = "opfs";
    out.push(ws);
  }
  return out;
}

export async function deleteImportedFromOpfs(root: LocalDirHandle, id: string): Promise<void> {
  if (!/^imp_[A-Za-z0-9_-]+$/.test(id)) return;
  try {
    const base = await root.getDirectoryHandle(OPFS_DIR);
    await base.removeEntry?.(id, { recursive: true });
  } catch {
    /* already gone: removal is idempotent */
  }
}
