/**
 * Concord Local — Workspace Packs + Classroom model (pure, no DOM).
 *
 * A pack is a price-0 file tree + manifest (lens bindings, solver
 * chains, lineage) that installs into a granted workspace as a
 * *proposal*: install never writes, it queues files for the user's
 * approval (applied:false from the server, echoed honestly in the UI).
 * Money is off, so price is pinned to 0 on both sides — this module
 * refuses to even send a non-zero price, with the reason in plain
 * words, rather than letting the server bounce it.
 *
 * Classroom assignments ride the same rails: a teacher's assignment
 * installs propose-only into the student's lens workspace, and submit
 * sends a hash manifest (proof of work), not the student's files.
 *
 * Server interface (coded to as specified):
 *   GET  /api/local/packs                  -> { ok, packs: [Pack] }
 *   POST /api/local/packs                  -> { ok, pack }
 *   POST /api/local/packs/:id/fork         -> { ok, pack }
 *   POST /api/local/packs/:id/install      { lensId } -> propose result
 *   GET  /api/local/classroom/assignments  -> { ok, assignments: [...] }
 *   POST /api/local/classroom/assignments  -> { ok, assignment }
 *   POST /api/local/classroom/assignments/:id/install { lensId }
 *   POST /api/local/classroom/assignments/:id/submit  { filesManifest }
 * Pack: { id, name, version, description, price: 0, ownerId,
 *         visibility, lineage: { parentId, generation },
 *         manifest: { fileCount, totalBytes, manifestHash },
 *         lensBindings, solverChains }
 * Install result is propose-only: { applied: false, ... }.
 */

import type { FetchFn } from './model';

export type { FetchFn };

/** Lenses a pack/assignment may install into (client-side allowlist). */
export const INSTALL_LENSES = [
  { lensId: 'code', label: 'Code' },
  { lensId: 'conkay_design', label: 'ConKay Design' },
  { lensId: 'creative-writing', label: 'Creative Writing' },
  { lensId: 'analytics', label: 'Analytics' },
  { lensId: 'classroom', label: 'Classroom' },
] as const;

export type InstallLensId = (typeof INSTALL_LENSES)[number]['lensId'];

export function isInstallLens(value: unknown): value is InstallLensId {
  return INSTALL_LENSES.some((l) => l.lensId === value);
}

export function installLensLabel(lensId: string): string {
  return INSTALL_LENSES.find((l) => l.lensId === lensId)?.label ?? lensId;
}

export const PRICE_ZERO_MESSAGE =
  'Packs are free (price 0) while money is off. Paid packs wait for the fee decision and the money-on trigger — nothing was sent.';

export const PROPOSE_ONLY_COPY =
  'Install proposes the files into your bound workspace for approval — nothing is written until you approve.';

// ── Records (server payloads are data, never trusted shapes) ─────────

export interface PackRecord {
  id: string;
  name: string;
  version: string;
  description: string;
  /** Always 0 while money is off; anything else is surfaced, not hidden. */
  price: number;
  ownerId: string | null;
  visibility: string;
  lineage: { parentId: string | null; generation: number };
  manifest: { fileCount: number; totalBytes: number; manifestHash: string | null };
  lensBindings: string[];
  solverChains: unknown[];
}

export interface AssignmentRecord {
  id: string;
  title: string;
  description: string;
  packId: string | null;
  ownerId: string | null;
  visibility: string;
  dueAt: string | null;
  manifest: { fileCount: number; totalBytes: number; manifestHash: string | null } | null;
}

export interface InstallResult {
  /** Propose-only: the server must say false; true is reported, not trusted silently. */
  applied: boolean;
  status: string;
  lensId: string | null;
  proposalCount: number | null;
  message: string | null;
  raw: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  const s = asString(value);
  return s === '' ? null : s;
}

function asCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function normalizeManifest(raw: unknown): PackRecord['manifest'] {
  const m = asRecord(raw);
  return {
    fileCount: asCount(m.fileCount),
    totalBytes: asCount(m.totalBytes),
    manifestHash: asNullableString(m.manifestHash),
  };
}

export function normalizePack(raw: unknown): PackRecord | null {
  const p = asRecord(raw);
  const id = asString(p.id);
  if (!id) return null;
  const lineage = asRecord(p.lineage);
  return {
    id,
    name: asString(p.name, 'Untitled pack'),
    version: asString(p.version, '0.1.0'),
    description: asString(p.description),
    price: typeof p.price === 'number' && Number.isFinite(p.price) ? p.price : 0,
    ownerId: asNullableString(p.ownerId),
    visibility: asString(p.visibility, 'private'),
    lineage: {
      parentId: asNullableString(lineage.parentId),
      generation: asCount(lineage.generation),
    },
    manifest: normalizeManifest(p.manifest),
    lensBindings: Array.isArray(p.lensBindings)
      ? p.lensBindings.filter((x): x is string => typeof x === 'string')
      : [],
    solverChains: Array.isArray(p.solverChains) ? p.solverChains : [],
  };
}

export function normalizeAssignment(raw: unknown): AssignmentRecord | null {
  const a = asRecord(raw);
  const id = asString(a.id);
  if (!id) return null;
  return {
    id,
    title: asString(a.title) || asString(a.name, 'Untitled assignment'),
    description: asString(a.description),
    packId: asNullableString(a.packId),
    ownerId: asNullableString(a.ownerId) ?? asNullableString(a.teacherId),
    visibility: asString(a.visibility, 'private'),
    dueAt: asNullableString(a.dueAt),
    manifest: a.manifest ? normalizeManifest(a.manifest) : null,
  };
}

export function normalizeInstallResult(raw: unknown): InstallResult {
  const r = asRecord(raw);
  const inner = asRecord(r.result ?? r.install ?? r);
  return {
    applied: inner.applied === true,
    status: asString(inner.status, inner.applied === true ? 'applied' : 'proposed_not_applied'),
    lensId: asNullableString(inner.lensId),
    proposalCount:
      typeof inner.proposalCount === 'number'
        ? inner.proposalCount
        : Array.isArray(inner.proposals)
          ? inner.proposals.length
          : null,
    message: asNullableString(inner.message) ?? asNullableString(r.message),
    raw: r,
  };
}

// ── Labels / formatting (pure) ────────────────────────────────────────

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.floor(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = units[0];
  for (let i = 1; i < units.length && value >= 1024; i++) {
    value /= 1024;
    unit = units[i];
  }
  return `${value >= 100 ? Math.round(value) : Math.round(value * 10) / 10} ${unit}`;
}

/** "12 files · 34 KB · manifest a1b2c3d4…" — hash shortened, never faked. */
export function manifestSummary(manifest: PackRecord['manifest']): string {
  const parts = [
    `${manifest.fileCount} ${manifest.fileCount === 1 ? 'file' : 'files'}`,
    formatBytes(manifest.totalBytes),
  ];
  if (manifest.manifestHash) parts.push(`manifest ${manifest.manifestHash.slice(0, 8)}…`);
  return parts.join(' · ');
}

/** "Original pack" or "Fork · generation 2 of pack_ab12…" */
export function lineageLabel(pack: Pick<PackRecord, 'lineage'>): string {
  const { parentId, generation } = pack.lineage;
  if (!parentId) return generation > 0 ? `Generation ${generation}` : 'Original pack';
  const parent = parentId.length > 12 ? `${parentId.slice(0, 12)}…` : parentId;
  return `Fork · generation ${Math.max(generation, 1)} of ${parent}`;
}

export function priceLabel(pack: Pick<PackRecord, 'price'>): string {
  return pack.price === 0 ? 'Free · price 0 (money off)' : `Price ${pack.price} — not purchasable while money is off`;
}

/** Honest one-liner for an install outcome; applied:true is called out. */
export function installResultLabel(result: InstallResult, lensId: string): string {
  if (result.applied) {
    return `Server reports the install was applied into ${installLensLabel(lensId)} — that is not the propose-only contract; check the workspace before trusting it.`;
  }
  const count = result.proposalCount !== null ? ` ${result.proposalCount} file proposal(s) queued.` : '';
  return `Proposed into ${installLensLabel(lensId)} — not applied.${count} Approve the files in your workspace to write them.`;
}

// ── Validation (nothing invalid leaves the browser) ───────────────────

export interface PackFileInput {
  path: string;
  content: string;
}

const MAX_PACK_FILES = 200;
const MAX_FILE_CHARS = 1024 * 1024;
/** A pack must never plant credentials or hooks into a workspace. */
const PACK_NEVER_LIST = /(^|\/)(\.env[^/]*|\.npmrc|\.git-credentials|.*\.(pem|key|p12|pfx))$/i;

export function validatePackPath(path: string): string | null {
  if (!path) return 'A pack file has an empty path.';
  if (path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')) {
    return `Refusing pack path outside the workspace: ${path}`;
  }
  if (PACK_NEVER_LIST.test(path)) {
    return `Refusing pack path ${path}: packs cannot plant credential files.`;
  }
  return null;
}

export type PackFilesValidation =
  | { ok: true; files: PackFileInput[] }
  | { ok: false; error: string };

export function validatePackFiles(raw: unknown): PackFilesValidation {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: 'Add at least one file: a JSON array of { "path": "…", "content": "…" }.' };
  }
  if (raw.length > MAX_PACK_FILES) {
    return { ok: false, error: `Packs are capped at ${MAX_PACK_FILES} files.` };
  }
  const seen = new Set<string>();
  const files: PackFileInput[] = [];
  for (const item of raw) {
    const f = asRecord(item);
    const path = asString(f.path);
    const pathError = validatePackPath(path);
    if (pathError) return { ok: false, error: pathError };
    if (seen.has(path.toLowerCase())) return { ok: false, error: `Duplicate pack path: ${path}` };
    seen.add(path.toLowerCase());
    if (typeof f.content !== 'string') {
      return { ok: false, error: `Pack file ${path} has no text content. Binary files need the Tier 2 companion.` };
    }
    if (f.content.includes('\u0000')) {
      return { ok: false, error: `Pack file ${path} looks binary. Binary files need the Tier 2 companion.` };
    }
    if (f.content.length > MAX_FILE_CHARS) {
      return { ok: false, error: `Pack file ${path} is over the 1 MiB text cap.` };
    }
    files.push({ path, content: f.content });
  }
  return { ok: true, files };
}

/** Parse the publish form's files JSON textarea. */
export function parsePackFilesJson(text: string): PackFilesValidation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Files must be valid JSON: an array of { "path": "…", "content": "…" }.' };
  }
  return validatePackFiles(parsed);
}

export interface PublishPackPayload {
  name: string;
  version: string;
  description: string;
  price: 0;
  visibility: string;
  files: PackFileInput[];
  lensBindings: string[];
  solverChains: unknown[];
}

export type PublishValidation =
  | { ok: true; payload: PublishPackPayload }
  | { ok: false; error: string };

/**
 * Build the exact POST body from untrusted input. Price is pinned to
 * 0 — a non-zero price is refused here with the money-off reason, not
 * silently rewritten, so the user learns why.
 */
export function validatePublishPack(input: unknown): PublishValidation {
  const raw = asRecord(input);
  if (raw.price !== undefined && raw.price !== 0) {
    return { ok: false, error: PRICE_ZERO_MESSAGE };
  }
  const name = asString(raw.name);
  if (!name) return { ok: false, error: 'Name the pack before publishing.' };
  if (name.length > 120) return { ok: false, error: 'Pack name is capped at 120 characters.' };
  const version = asString(raw.version, '0.1.0');
  if (!/^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(version)) {
    return { ok: false, error: `Version "${version}" is not semver (expected e.g. 0.1.0).` };
  }
  const description = asString(raw.description);
  if (description.length > 2000) return { ok: false, error: 'Description is capped at 2000 characters.' };
  const files = validatePackFiles(raw.files);
  if (!files.ok) return files;
  const lensBindings = Array.isArray(raw.lensBindings)
    ? raw.lensBindings.filter((x): x is string => typeof x === 'string').slice(0, 20)
    : [];
  const solverChains = Array.isArray(raw.solverChains) ? raw.solverChains.slice(0, 50) : [];
  return {
    ok: true,
    payload: {
      name,
      version,
      description,
      price: 0,
      visibility: asString(raw.visibility, 'private'),
      files: files.files,
      lensBindings,
      solverChains,
    },
  };
}

export function validateInstallLens(lensId: unknown): { ok: true; lensId: InstallLensId } | { ok: false; error: string } {
  if (!isInstallLens(lensId)) {
    return {
      ok: false,
      error: `Choose a lens to install into (${INSTALL_LENSES.map((l) => l.label).join(', ')}).`,
    };
  }
  return { ok: true, lensId };
}

export interface ManifestEntry {
  path: string;
  sha256: string | null;
  size: number | null;
}

export type SubmitValidation =
  | { ok: true; payload: { filesManifest: ManifestEntry[] } }
  | { ok: false; error: string };

/**
 * Submit sends a hash manifest — proof of work — not the files
 * themselves. Accepts a bare array or { files: [...] } / { filesManifest }.
 */
export function validateSubmitManifest(input: unknown): SubmitValidation {
  const raw = asRecord(input);
  const list = Array.isArray(input)
    ? input
    : Array.isArray(raw.filesManifest)
      ? raw.filesManifest
      : Array.isArray(raw.files)
        ? raw.files
        : null;
  if (!list || list.length === 0) {
    return { ok: false, error: 'Submit needs a files manifest: a JSON array of { "path": "…", "sha256": "…", "size": 123 }.' };
  }
  if (list.length > MAX_PACK_FILES) {
    return { ok: false, error: `Manifests are capped at ${MAX_PACK_FILES} files.` };
  }
  const entries: ManifestEntry[] = [];
  for (const item of list) {
    const e = asRecord(item);
    const path = asString(e.path);
    const pathError = validatePackPath(path);
    if (pathError) return { ok: false, error: pathError };
    const sha256 = asNullableString(e.sha256) ?? asNullableString(e.hash);
    if (sha256 !== null && !/^[0-9a-f]{8,128}$/i.test(sha256)) {
      return { ok: false, error: `Manifest hash for ${path} is not hex.` };
    }
    entries.push({
      path,
      sha256,
      size: typeof e.size === 'number' ? asCount(e.size) : typeof e.bytes === 'number' ? asCount(e.bytes) : null,
    });
  }
  return { ok: true, payload: { filesManifest: entries } };
}

export function parseSubmitManifestJson(text: string): SubmitValidation {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Manifest must be valid JSON: an array of { "path": "…", "sha256": "…", "size": 123 }.' };
  }
  return validateSubmitManifest(parsed);
}

// ── API client (fetch injectable for tests) ───────────────────────────

export class PacksApiError extends Error {
  code: string | null;
  constructor(message: string, code: string | null = null) {
    super(message);
    this.name = 'PacksApiError';
    this.code = code;
  }
}

/** 404 on a list route: older server, honest unavailable state. */
export class PacksUnavailableError extends PacksApiError {
  constructor(message = 'Packs are not available on this server yet.') {
    super(message, 'unavailable');
    this.name = 'PacksUnavailableError';
  }
}

async function packsApi<T>(
  fetchFn: FetchFn,
  path: string,
  init: RequestInit,
  parse: (raw: unknown) => T,
  opts: { unavailableOn404?: boolean } = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetchFn(path, { credentials: 'include', ...init });
  } catch {
    throw new PacksApiError('Could not reach Concord to load packs. Check your connection and try again.');
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* empty/non-JSON body: status alone decides */
  }
  const record = asRecord(body);
  if (!response.ok || record.ok === false) {
    if (response.status === 404 && opts.unavailableOn404) throw new PacksUnavailableError();
    throw new PacksApiError(
      asString(record.error) || asString(record.message) || `Pack request failed (${response.status}).`,
      asNullableString(record.code),
    );
  }
  return parse(body);
}

const postJson = (payload: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});

export function fetchPacks(fetchFn: FetchFn): Promise<PackRecord[]> {
  return packsApi(fetchFn, '/api/local/packs', { method: 'GET' }, (raw) => {
    const list = asRecord(raw).packs;
    return Array.isArray(list)
      ? list.map(normalizePack).filter((p): p is PackRecord => p !== null)
      : [];
  }, { unavailableOn404: true });
}

/** Validates (price pinned to 0, paths vetted) before anything is sent. */
export function publishPack(fetchFn: FetchFn, input: unknown): Promise<PackRecord | null> {
  const validation = validatePublishPack(input);
  if (!validation.ok) return Promise.reject(new PacksApiError(validation.error));
  return packsApi(fetchFn, '/api/local/packs', postJson(validation.payload), (raw) =>
    normalizePack(asRecord(raw).pack ?? raw),
  );
}

export function forkPack(fetchFn: FetchFn, packId: string): Promise<PackRecord | null> {
  return packsApi(
    fetchFn,
    `/api/local/packs/${encodeURIComponent(packId)}/fork`,
    postJson({}),
    (raw) => normalizePack(asRecord(raw).pack ?? raw),
  );
}

/** Propose-only install into a lens workspace. applied:false expected. */
export function installPack(fetchFn: FetchFn, packId: string, lensId: unknown): Promise<InstallResult> {
  const lens = validateInstallLens(lensId);
  if (!lens.ok) return Promise.reject(new PacksApiError(lens.error));
  return packsApi(
    fetchFn,
    `/api/local/packs/${encodeURIComponent(packId)}/install`,
    postJson({ lensId: lens.lensId }),
    normalizeInstallResult,
  );
}

export function fetchAssignments(fetchFn: FetchFn): Promise<AssignmentRecord[]> {
  return packsApi(fetchFn, '/api/local/classroom/assignments', { method: 'GET' }, (raw) => {
    const list = asRecord(raw).assignments;
    return Array.isArray(list)
      ? list.map(normalizeAssignment).filter((a): a is AssignmentRecord => a !== null)
      : [];
  }, { unavailableOn404: true });
}

export function createAssignment(
  fetchFn: FetchFn,
  input: { title: string; description?: string; packId?: string | null },
): Promise<AssignmentRecord | null> {
  const title = asString(input.title);
  if (!title) return Promise.reject(new PacksApiError('Title the assignment before publishing it.'));
  return packsApi(
    fetchFn,
    '/api/local/classroom/assignments',
    postJson({ title, description: asString(input.description), packId: input.packId ?? null }),
    (raw) => normalizeAssignment(asRecord(raw).assignment ?? raw),
  );
}

export function installAssignment(
  fetchFn: FetchFn,
  assignmentId: string,
  lensId: unknown,
): Promise<InstallResult> {
  const lens = validateInstallLens(lensId);
  if (!lens.ok) return Promise.reject(new PacksApiError(lens.error));
  return packsApi(
    fetchFn,
    `/api/local/classroom/assignments/${encodeURIComponent(assignmentId)}/install`,
    postJson({ lensId: lens.lensId }),
    normalizeInstallResult,
  );
}

/** Submit a hash manifest (proof of work), never the files themselves. */
export function submitAssignment(
  fetchFn: FetchFn,
  assignmentId: string,
  manifestInput: unknown,
): Promise<Record<string, unknown>> {
  const validation = validateSubmitManifest(manifestInput);
  if (!validation.ok) return Promise.reject(new PacksApiError(validation.error));
  return packsApi(
    fetchFn,
    `/api/local/classroom/assignments/${encodeURIComponent(assignmentId)}/submit`,
    postJson(validation.payload),
    (raw) => asRecord(raw),
  );
}
