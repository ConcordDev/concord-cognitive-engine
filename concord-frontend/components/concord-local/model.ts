/**
 * Concord Local Tier 1 (browser folder grant) — UI model.
 *
 * Pure types + decision logic for the grant / mode / diff-approval /
 * activity-log surface. No DOM, no File System Access calls here: the
 * core lib (Lane A) owns handles, containment and the never-list; this
 * module owns what the user is told and what a mode permits, so both
 * can be unit-tested without a browser.
 *
 * Design source: workspace/concord-local/DESIGN.md §3, §5, §6, §7.
 * Tier 1 truth, stated everywhere in the UI: Chrome/Edge only, the
 * permission is re-asked per browser session, there is no exec, and
 * nothing outside a granted folder is visible.
 */

export type GrantMode = 'read' | 'read+propose' | 'read+write';

/** DESIGN §3/§11: read+propose is the default grant. */
export const DEFAULT_GRANT_MODE: GrantMode = 'read+propose';

export interface ModeOption {
  mode: GrantMode;
  /** Plain-words label (DESIGN §6 grant flow). */
  label: string;
  detail: string;
}

export const MODE_OPTIONS: ModeOption[] = [
  {
    mode: 'read',
    label: 'Read only',
    detail: 'Concord can read files in this folder. It cannot suggest or apply changes.',
  },
  {
    mode: 'read+propose',
    label: 'Read and suggest changes',
    detail:
      'Concord can read files and show you diffs. Nothing is written — you apply changes yourself, in your own editor.',
  },
  {
    mode: 'read+write',
    label: 'Read and apply changes I approve',
    detail:
      'Concord can read files and, only after you approve each diff here, write that change into the folder.',
  },
];

export function modeLabel(mode: GrantMode): string {
  return MODE_OPTIONS.find((o) => o.mode === mode)?.label ?? mode;
}

/** Only read+write may ever apply a write, and only after approval. */
export function canApplyWrites(mode: GrantMode): boolean {
  return mode === 'read+write';
}

/** read+propose and read+write may surface diffs; read may not. */
export function canPropose(mode: GrantMode): boolean {
  return mode !== 'read';
}

export interface WorkspaceGrant {
  id: string;
  /** Folder name as the browser reports it — never a full path (the API does not expose one). */
  name: string;
  mode: GrantMode;
  grantedAt: number;
  source: 'folder-grant' | 'imported-copy';
}

/** Tier 0.5 imported copy, as the panel lists it. Copies, never live. */
export interface ImportedWorkspaceInfo {
  id: string;
  name: string;
  fileCount: number;
  changedFiles: string[];
  importedAt: number;
  /** 'opfs' = copies persist in browser storage; else this session only. */
  persistence: 'opfs' | 'session-only';
  skippedTotal: number;
  truncated: boolean;
}

/** A stored Tier 1 grant whose permission needs the user's click. */
export interface StoredGrantInfo {
  id: string;
  name: string;
  mode: GrantMode;
}

export type ActivityKind =
  | 'grant'
  | 'revoke'
  | 'mode-change'
  | 'upload'
  | 'diff-approved'
  | 'diff-rejected'
  | 'diff-proposed'
  | 'import'
  | 'export'
  | 'reconnect'
  | 'forget';

export interface ActivityEntry {
  id: string;
  ts: number;
  kind: ActivityKind;
  detail: string;
}

export interface PendingDiff {
  id: string;
  workspaceId: string;
  /** Path relative to the granted folder. */
  path: string;
  /** Current file contents ('' for a new file). */
  before: string;
  /** Proposed contents. */
  after: string;
  /** Plain-language summary shown above the diff. */
  summary: string;
  createdAt: number;
}

export type DiffDecision = 'approved' | 'rejected';

export interface DiffDecisionResult {
  /** True only when the write may actually be applied to disk. */
  apply: boolean;
  /** Why, in words the UI can show verbatim. */
  reason: string;
}

/**
 * The approval gate, in one place (DESIGN §5.1–5.2):
 * - reject never applies;
 * - read+propose approval never applies (the user applies it themselves);
 * - read never applies and should not have received a diff at all;
 * - read+write approval is the only path that writes.
 */
export function decideDiff(mode: GrantMode, decision: DiffDecision): DiffDecisionResult {
  if (decision === 'rejected') {
    return { apply: false, reason: 'Rejected — nothing was written.' };
  }
  if (mode === 'read+write') {
    return { apply: true, reason: 'Approved — applying this change to the folder.' };
  }
  if (mode === 'read+propose') {
    return {
      apply: false,
      reason:
        'This folder is read + propose, so Concord cannot write it. Apply the change in your editor, or change the folder mode to apply approved changes.',
    };
  }
  return {
    apply: false,
    reason: 'This folder is read-only, so no change can be applied to it.',
  };
}

// ── Capability / honest labelling ─────────────────────────────────────

export interface CapabilityInput {
  hasShowDirectoryPicker: boolean;
  isSecureContext: boolean;
  /** matchMedia('(pointer: coarse)') — a phone/tablet-style pointer. */
  coarsePointer: boolean;
  viewportWidth: number;
}

export type CapabilityReason = 'ok' | 'unsupported-browser' | 'insecure-context';

export interface Tier1Capability {
  /** Folder grants can be offered at all. */
  supported: boolean;
  reason: CapabilityReason;
  /** Phone-like device: folder grants are not a real option here. */
  phoneLike: boolean;
  /** One honest sentence for the top of the panel. */
  headline: string;
}

export function detectCapability(input: CapabilityInput): Tier1Capability {
  const phoneLike = input.coarsePointer && input.viewportWidth < 820;
  if (!input.isSecureContext) {
    return {
      supported: false,
      reason: 'insecure-context',
      phoneLike,
      headline:
        'Folder access needs a secure (HTTPS) page, so live grants are unavailable here. You can still import a folder copy below — Concord works on the copies, never the originals.',
    };
  }
  if (!input.hasShowDirectoryPicker) {
    return {
      supported: false,
      reason: 'unsupported-browser',
      phoneLike,
      headline: phoneLike
        ? 'On a phone, browsers do not offer live folder access. Import a folder copy below — Concord reads and suggests changes on the copies, your originals stay untouched, and saving means downloading changed files. Live folder grants are desktop Chrome or Edge.'
        : 'This browser does not offer live folder access (that is a Chrome/Edge feature). Import a folder copy below to read and propose changes on copies, or open Concord in Chrome or Edge on desktop to grant the real folder.',
    };
  }
  return {
    supported: true,
    reason: 'ok',
    phoneLike,
    headline:
      'Grant a folder and Concord can work on the real files in it. The grant is remembered on this device, but the browser re-asks permission each visit — reconnecting is one click. Nothing outside the folder is visible, and a browser page cannot run commands or reach your files silently.',
  };
}

// ── Honest browser limits (stated where the user grants/imports) ─────

/**
 * The plain truth about a pure-browser tier, shown verbatim in the
 * panel. A web page cannot exec, cannot silently access the
 * filesystem, and in browsers without File System Access cannot
 * write originals back — Tier 0.5 copies are labelled copies.
 */
export const BROWSER_LIMITS: string[] = [
  'A browser page cannot run commands and cannot silently access your filesystem — Concord only sees folders you grant here, or copies you import here.',
  'Live folder grants (Chrome/Edge desktop) work on the real files. The grant is remembered on this device; the browser still re-asks permission each visit.',
  'Imported folders (any browser, including phones) are copies, not the live folder: edits land on the copy, originals are never touched, and saving means downloading the changed files.',
  'Secret-shaped files (.env, keys, credentials, .git) are never listed, read, or imported, at any mode.',
];

export function summarizeImport(info: {
  name: string;
  fileCount: number;
  skippedTotal: number;
  truncated: boolean;
  persistence: 'opfs' | 'session-only';
}): string {
  const skipped =
    info.skippedTotal > 0
      ? ` ${info.skippedTotal} file${info.skippedTotal === 1 ? '' : 's'} skipped (secrets, binary, oversized, or build folders — counted, never read).`
      : '';
  const truncated = info.truncated ? ' Import hit a size/file cap, so later files were left out.' : '';
  const where =
    info.persistence === 'opfs'
      ? ' Copies are saved in this browser’s storage and restore next visit.'
      : ' Copies live in this session only (this browser offers no persistent storage for them).';
  return `Imported “${info.name}” as copies: ${info.fileCount} file${info.fileCount === 1 ? '' : 's'} readable.${skipped}${truncated}${where} Originals untouched.`;
}

// ── Upload fallback (Tier 0, honest about copies) ─────────────────────

export interface UploadedCopy {
  name: string;
  size: number;
}

export function summarizeUploads(files: UploadedCopy[]): string {
  if (files.length === 0) return 'No files uploaded.';
  const totalKb = Math.max(1, Math.round(files.reduce((n, f) => n + f.size, 0) / 1024));
  const noun = files.length === 1 ? 'file copy' : 'file copies';
  return `${files.length} ${noun} uploaded (${totalKb} KB). These are copies — edits never touch your originals, and saving means downloading the result.`;
}

// ── Line diff (for the approval card) ─────────────────────────────────

export type DiffLineKind = 'context' | 'add' | 'remove';
export interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

/**
 * Small LCS line diff. Capped: past MAX_DIFF_LINES on either side we
 * fall back to a whole-file replace view rather than an O(n·m) table
 * on a huge file in the approval card.
 */
export const MAX_DIFF_LINES = 400;

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  if (a.length > MAX_DIFF_LINES || b.length > MAX_DIFF_LINES) {
    return [
      ...a.map((text) => ({ kind: 'remove' as const, text })),
      ...b.map((text) => ({ kind: 'add' as const, text })),
    ];
  }
  // LCS lengths table.
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ kind: 'context', text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: 'remove', text: a[i] });
      i++;
    } else {
      out.push({ kind: 'add', text: b[j] });
      j++;
    }
  }
  while (i < a.length) out.push({ kind: 'remove', text: a[i++] });
  while (j < b.length) out.push({ kind: 'add', text: b[j++] });
  return out;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  return {
    added: lines.filter((l) => l.kind === 'add').length,
    removed: lines.filter((l) => l.kind === 'remove').length,
  };
}

// ── Agent tool catalog mirror (Tier 1 scope, stated honestly) ─────────

export interface Tier1Tool {
  name: string;
  kind: 'read' | 'write' | 'io';
  live: boolean;
  /** Exact scope a user/agent may rely on — no wider. */
  scope: string;
}

/**
 * Mirror of the server TOOL_CATALOG entries this tier changes
 * (server/domains/agents.js). file_read/file_write are live ONLY
 * inside a browser session holding a folder grant; the server alone
 * cannot touch a user's disk and says so. code_execute stays not
 * live: Tier 1 has no exec (DESIGN §7).
 */
export const TIER1_TOOLS: Tier1Tool[] = [
  {
    name: 'file_read',
    kind: 'read',
    live: true,
    scope:
      'Live in a browser session with a granted folder (Settings → Local files). Reads only inside granted folders; without a grant it reports not connected.',
  },
  {
    name: 'file_write',
    kind: 'write',
    live: true,
    scope:
      'Live in a browser session with a granted folder. read+propose folders get diffs only; a write applies only in read+write mode after you approve the diff.',
  },
  {
    name: 'code_execute',
    kind: 'io',
    // Deliberately not live in Tier 1 (labelled, not a stub): commands
    // exist only on a paired Tier 2 device with an exec grant.
    live: false,
    scope: 'Not live in Tier 1 — browser folder grants cannot run commands. Commands need a paired Concord Local device (Devices below) whose workspace grant allows them.',
  },
];

// ── Tier 2 — paired devices (Concord Local companion) ─────────────────
//
// Server API (pinned with the server lane):
//   POST   /api/local/pair/start     -> { code, expiresAt }
//   GET    /api/local/devices        -> { devices: LocalDevice[] }
//   DELETE /api/local/devices/:id
// Timestamps may arrive as epoch ms or ISO strings; both are accepted.
// Everything here is pure/injectable so it tests without a browser.

export interface DeviceGrant {
  id: string;
  name: string;
  /** GrantMode when the server uses the Tier 1 vocabulary; raw otherwise. */
  mode: string;
  /** Whether this workspace grant allows running commands (still approval-gated). */
  exec: boolean;
}

export interface LocalDevice {
  id: string;
  name: string;
  platform: string;
  /** Daemon version from its last heartbeat; null until it reports one. */
  version: string | null;
  /** Epoch ms of last heartbeat, or null if the device never checked in. */
  lastSeen: number | null;
  paused: boolean;
  grants: DeviceGrant[];
  revoked: boolean;
  /** Server-computed presence when provided; null = derive from lastSeen. */
  online: boolean | null;
  /** A root spot-check found a workspace root changed since pinning. */
  rootChanged: boolean;
  /** A spot-check found the signed root violates institution root policy. */
  rootPolicyDenied: boolean;
  rootChecks: RootCheck[];
}

/**
 * One workspace root spot-check (server local.challenge). The daemon
 * signs a statement of its workspace root; the server pins the first
 * hash and flags a later different one. rootPath/pendingRootPath are
 * device-reported: only a signed statement makes pathVerified true,
 * otherwise the honest label is "unverified-path".
 */
export interface RootCheck {
  workspaceId: string;
  rootChanged: boolean;
  /** Device-reported new root path awaiting re-confirmation, if any. */
  pendingRootPath: string | null;
  /** Device-reported pinned root path, if any. */
  rootPath: string | null;
  pathVerified: boolean;
  policyViolation: string | null;
  lastStatus: string;
  changedAt: number | null;
  lastCheckedAt: number | null;
}

export function normalizeRootCheck(raw: unknown): RootCheck | null {
  const c = asRecord(raw);
  const workspaceId = asString(c.workspaceId, '');
  if (!workspaceId) return null;
  return {
    workspaceId,
    rootChanged: c.rootChanged === true,
    pendingRootPath: asString(c.pendingRootPath, '') || null,
    rootPath: asString(c.rootPath, '') || null,
    pathVerified: c.pathVerified === true,
    policyViolation: asString(c.policyViolation, '') || null,
    lastStatus: asString(c.lastStatus, 'pending'),
    changedAt: parseTimestamp(c.changedAt),
    lastCheckedAt: parseTimestamp(c.lastCheckedAt),
  };
}

/** Checks needing the owner's eyes: changed root or policy denial. */
export function flaggedRootChecks(device: LocalDevice): RootCheck[] {
  return device.rootChecks.filter((c) => c.rootChanged || c.policyViolation);
}

/**
 * Honest path label: a device-reported path is only as proven as the
 * signed statement behind it. Unverified paths say so, verbatim.
 */
export function rootPathLabel(check: RootCheck, which: 'pending' | 'pinned'): string {
  const path = which === 'pending' ? check.pendingRootPath : check.rootPath;
  if (!path) return 'unverified-path (device did not report a path)';
  return check.pathVerified && which === 'pinned'
    ? path
    : `${path} (unverified-path — reported by the device, not proven)`;
}

export interface PairingCode {
  code: string;
  /** Epoch ms when the code stops working, or null if unparseable. */
  expiresAt: number | null;
}

/** A device counts as online if it checked in within this window. */
/** Fallback only — matches the server registry's ONLINE_WINDOW_MS. */
export const DEVICE_ONLINE_WINDOW_MS = 60_000;

export function parseTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber) && asNumber > 0) return asNumber;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

export function normalizeDevice(raw: unknown): LocalDevice | null {
  const d = asRecord(raw);
  const id = asString(d.id, '');
  if (!id) return null;
  const grants = Array.isArray(d.grants)
    ? d.grants.map((g, i) => {
        const grant = asRecord(g);
        return {
          id: asString(grant.id, `${id}-grant-${i}`),
          name: asString(grant.name, 'Unnamed workspace'),
          mode: asString(grant.mode, 'read+propose'),
          exec: grant.exec === true,
        };
      })
    : [];
  return {
    id,
    name: asString(d.name, 'Unnamed device'),
    platform: asString(d.platform, 'unknown'),
    version: asString(d.version, '') || null,
    lastSeen: parseTimestamp(d.lastSeen),
    paused: d.paused === true,
    grants,
    revoked: d.revoked === true,
    online: typeof d.online === 'boolean' ? d.online : null,
    rootChanged: d.rootChanged === true,
    rootPolicyDenied: d.rootPolicyDenied === true,
    rootChecks: (Array.isArray(d.rootChecks)
      ? d.rootChecks
      : d.rootChecks && typeof d.rootChecks === 'object'
        ? Object.values(d.rootChecks as Record<string, unknown>)
        : []
    )
      .map(normalizeRootCheck)
      .filter((c): c is RootCheck => c !== null),
  };
}

export function normalizeDevicesResponse(raw: unknown): LocalDevice[] {
  const list = asRecord(raw).devices;
  if (!Array.isArray(list)) return [];
  return list
    .map(normalizeDevice)
    .filter((d): d is LocalDevice => d !== null);
}

export function normalizePairingResponse(raw: unknown): PairingCode {
  const body = asRecord(raw);
  return { code: asString(body.code, ''), expiresAt: parseTimestamp(body.expiresAt) };
}

export type DeviceStatus = 'online' | 'paused' | 'offline' | 'never-seen' | 'revoked';

/**
 * Status precedence is deliberate: revoked beats everything (access is
 * gone), paused beats online (the user stopped it on the device, even
 * if a heartbeat just landed), then freshness of lastSeen decides.
 */
export function deviceStatus(device: LocalDevice, now: number): DeviceStatus {
  if (device.revoked) return 'revoked';
  if (device.paused) return 'paused';
  if (device.lastSeen === null) return 'never-seen';
  if (device.online !== null) return device.online ? 'online' : 'offline';
  return now - device.lastSeen <= DEVICE_ONLINE_WINDOW_MS ? 'online' : 'offline';
}

export function deviceStatusLabel(status: DeviceStatus): string {
  switch (status) {
    case 'online': return 'Online';
    case 'paused': return 'Paused on device';
    case 'offline': return 'Offline';
    case 'never-seen': return 'Never checked in';
    case 'revoked': return 'Revoked';
  }
}

export function platformLabel(platform: string): string {
  switch (platform.toLowerCase()) {
    case 'darwin': case 'macos': case 'mac': return 'macOS';
    case 'win32': case 'windows': return 'Windows';
    case 'linux': return 'Linux';
    case 'unknown': return 'Unknown platform';
    default: return platform;
  }
}

/** "just now" / "5 min ago" / "3 h ago" / "2 d ago"; honest about unknowns. */
export function formatLastSeen(lastSeen: number | null, now: number): string {
  if (lastSeen === null) return 'never';
  const diff = now - lastSeen;
  if (diff < 60_000) return 'just now';
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

export interface PairingExpiry {
  expired: boolean;
  remainingMs: number;
  /** "4:32" style countdown, or "expired" / "unknown expiry". */
  label: string;
}

export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function pairingExpiry(expiresAt: number | null, now: number): PairingExpiry {
  if (expiresAt === null) return { expired: false, remainingMs: 0, label: 'unknown expiry' };
  const remainingMs = expiresAt - now;
  if (remainingMs <= 0) return { expired: true, remainingMs: 0, label: 'expired' };
  return { expired: false, remainingMs, label: formatCountdown(remainingMs) };
}

/**
 * The exact command the user runs on the computer being paired.
 * The code is server-issued; anything outside a conservative charset is
 * replaced rather than echoed into a copy-paste shell command.
 */
export function pairCommand(code: string, origin: string): string {
  const safeCode = /^[A-Za-z0-9-]+$/.test(code.trim()) ? code.trim() : 'CODE';
  const safeOrigin = origin.trim().replace(/\/+$/, '') || 'ORIGIN';
  return `node tools/concord-local/bin/concord-local.mjs pair ${safeCode} --server ${safeOrigin}`;
}

/** Plain-words badge for a device workspace grant's mode. */
export function deviceGrantModeLabel(mode: string): string {
  const known = MODE_OPTIONS.find((o) => o.mode === mode);
  return known ? known.label : mode;
}

// ── Device API client (fetch injectable for tests) ────────────────────

export type FetchFn = typeof fetch;

async function deviceApi<T>(
  fetchFn: FetchFn,
  path: string,
  init: RequestInit,
  parse: (raw: unknown) => T,
): Promise<T> {
  let response: Response;
  try {
    response = await fetchFn(path, { credentials: 'include', ...init });
  } catch {
    throw new Error('Could not reach Concord to load devices. Check your connection and try again.');
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* empty/non-JSON body: status alone decides */
  }
  if (!response.ok) {
    const record = asRecord(body);
    const message = asString(record.error, '') || asString(record.message, '');
    throw new Error(message || `Device request failed (${response.status}).`);
  }
  return parse(body);
}

export function fetchDevices(fetchFn: FetchFn): Promise<LocalDevice[]> {
  return deviceApi(fetchFn, '/api/local/devices', { method: 'GET' }, normalizeDevicesResponse);
}

export function startPairing(fetchFn: FetchFn): Promise<PairingCode> {
  return deviceApi(
    fetchFn,
    '/api/local/pair/start',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    (raw) => {
      const pairing = normalizePairingResponse(raw);
      if (!pairing.code) throw new Error('Concord did not return a pairing code. Try again.');
      return pairing;
    },
  );
}

export function revokeDevice(fetchFn: FetchFn, deviceId: string): Promise<void> {
  return deviceApi(
    fetchFn,
    `/api/local/devices/${encodeURIComponent(deviceId)}`,
    { method: 'DELETE' },
    () => undefined,
  );
}

/**
 * Accept a changed workspace root as the new pin. The server requires
 * { confirm: true } — the UI's inline confirm step is what earns it.
 * Clears rootChanged only; a policy denial is never cleared here.
 */
export function reconfirmDeviceRoot(
  fetchFn: FetchFn,
  deviceId: string,
  workspaceId?: string,
): Promise<LocalDevice | null> {
  return deviceApi(
    fetchFn,
    `/api/local/devices/${encodeURIComponent(deviceId)}/root-reconfirm`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: true, ...(workspaceId ? { workspaceId } : {}) }),
    },
    (raw) => normalizeDevice(asRecord(raw).device),
  );
}

/** Ask the device for a fresh signed root statement, right now. */
export function challengeDeviceRoot(
  fetchFn: FetchFn,
  deviceId: string,
  workspaceId?: string,
): Promise<LocalDevice | null> {
  return deviceApi(
    fetchFn,
    `/api/local/devices/${encodeURIComponent(deviceId)}/challenge`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(workspaceId ? { workspaceId } : {}),
    },
    (raw) => normalizeDevice(asRecord(raw).device),
  );
}

// ── Phone/web approvals for paired devices (DESIGN §5.2, §6, Phase 3) ─
//
// Server routes landed in this branch (server/routes/concord-local.js,
// server/lib/concord-local/approvals.js); shape below is theirs, derived
// from the daemon's approval record (tools/concord-local/lib/
// approvals.mjs + tools.mjs detail payloads). Older servers without the
// routes 404 the GET — the UI labels that instead of faking an empty
// queue (ApprovalsUnavailableError).
//
//   GET  /api/local/approvals
//        -> { approvals: [{ id, deviceId, deviceName, workspaceId,
//             workspaceName, kind, summary, detail, status,
//             createdAt, expiresAt }] }
//           kind: 'file_write' | 'code_execute' | <future kinds>
//           detail (file_write):  { path, created, diff }
//           detail (code_execute): { command: string[], cwd, timeoutMs }
//   POST /api/local/approvals/:id/decide   { decision, via: 'web' }
//        -> { approval: {...} }  (404 unknown, 409 already decided)
//
// Approval rules that must survive the seam (DESIGN §5.2): signed,
// expiring, bound to the exact args on the device, single-use; the
// model can never approve its own action — only the signed-in person,
// here or at the device, decides.

export type ApprovalDecision = 'approved' | 'rejected';

export interface PendingApproval {
  id: string;
  deviceId: string | null;
  deviceName: string;
  workspaceId: string | null;
  workspaceName: string;
  /** Daemon kind: 'file_write' | 'code_execute' | anything future. */
  kind: string;
  /** Plain-language summary from the device, shown verbatim. */
  summary: string;
  /** file_write: path relative to the workspace. */
  path: string | null;
  created: boolean;
  /** file_write: unified diff text from the device (may be long). */
  diff: string | null;
  /** code_execute: exact argv, shown verbatim (DESIGN §5.2). */
  command: string[] | null;
  cwd: string | null;
  timeoutMs: number | null;
  /** Server dropped an oversized detail: approve only with device-side sight. */
  detailNote: string | null;
  /** Device warning (e.g. NOT sandboxed, hardlinked) — must reach approver. */
  warning: string | null;
  /** Sandbox label from device detail, e.g. 'prlimit (applied)' / 'none'. */
  sandboxLabel: string | null;
  createdAt: number | null;
  expiresAt: number | null;
}

/** Thrown when the approvals routes are not on this server yet (404). */
export class ApprovalsUnavailableError extends Error {
  constructor() {
    super('Phone/web approvals are not available on this Concord server yet.');
    this.name = 'ApprovalsUnavailableError';
  }
}

export function normalizeApproval(raw: unknown): PendingApproval | null {
  const a = asRecord(raw);
  const id = asString(a.id, '');
  if (!id) return null;
  // Only pending rows belong in the queue; decided/expired history is
  // the activity log's job, and a decided row must never be decidable.
  const status = asString(a.status, 'pending');
  if (status !== 'pending') return null;
  const detail = asRecord(a.detail);
  const command = Array.isArray(detail.command)
    ? detail.command.filter((c): c is string => typeof c === 'string')
    : null;
  return {
    id,
    deviceId: asString(a.deviceId, '') || null,
    deviceName: asString(a.deviceName, 'Paired device'),
    workspaceId: asString(a.workspaceId, '') || null,
    workspaceName: asString(a.workspaceName, 'a granted workspace'),
    kind: asString(a.kind, 'unknown'),
    summary: asString(a.summary, 'Approval requested'),
    path: asString(detail.path, '') || null,
    created: detail.created === true,
    diff: typeof detail.diff === 'string' && detail.diff !== '' ? detail.diff : null,
    command: command && command.length > 0 ? command : null,
    cwd: asString(detail.cwd, '') || null,
    timeoutMs:
      typeof detail.timeoutMs === 'number' && Number.isFinite(detail.timeoutMs)
        ? detail.timeoutMs
        : null,
    detailNote: detail.truncated === true ? asString(detail.note, 'Detail was too large to show here.') : null,
    warning: asString(detail.warning, '') || null,
    sandboxLabel: (() => { const sb = asRecord(detail.sandbox); const kind = asString(sb.kind, ''); return kind ? `${kind}${sb.applied === true ? ' (applied)' : ' (not applied)'}${asString(sb.reason,'') ? ` — ${asString(sb.reason,'')}` : ''}` : null; })(),
    createdAt: parseTimestamp(a.createdAt),
    expiresAt: parseTimestamp(a.expiresAt),
  };
}

/** Pending queue, soonest expiry first (unknown expiry last). */
export function normalizeApprovalsResponse(raw: unknown): PendingApproval[] {
  const list = asRecord(raw).approvals;
  if (!Array.isArray(list)) return [];
  return list
    .map(normalizeApproval)
    .filter((a): a is PendingApproval => a !== null)
    .sort((x, y) => (x.expiresAt ?? Infinity) - (y.expiresAt ?? Infinity));
}

export function approvalActionLabel(kind: string): string {
  switch (kind) {
    case 'file_write': return 'Write a file';
    case 'code_execute': return 'Run a command';
    case 'printer_print': return 'Start the 3D printer';
    default: return kind.replace(/_/g, ' ');
  }
}

/**
 * One-line diff/args summary for the card header: exact command argv
 * for exec (verbatim, DESIGN §5.2), path + line counts for writes.
 */
export function approvalArgsSummary(approval: PendingApproval): string {
  if (approval.command) {
    const where = approval.cwd ? ` (in ${approval.cwd || '.'})` : '';
    return `${approval.command.join(' ')}${where}`;
  }
  if (approval.path) {
    const verb = approval.created ? 'Create' : 'Write';
    if (approval.diff) {
      const added = approval.diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).length;
      const removed = approval.diff.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).length;
      return `${verb} ${approval.path} (+${added} −${removed} lines)`;
    }
    return `${verb} ${approval.path}`;
  }
  return approval.summary;
}

export interface ApprovalExpiry {
  expired: boolean;
  /** "expires in 1:47" / "expired" / "expiry unknown". */
  label: string;
  /** Under 30s: the UI warns and the decide buttons are about to die. */
  urgent: boolean;
}

export function approvalExpiry(expiresAt: number | null, now: number): ApprovalExpiry {
  if (expiresAt === null) return { expired: false, label: 'expiry unknown', urgent: false };
  const remainingMs = expiresAt - now;
  if (remainingMs <= 0) return { expired: true, label: 'expired', urgent: false };
  return {
    expired: false,
    label: `expires in ${formatCountdown(remainingMs)}`,
    urgent: remainingMs < 30_000,
  };
}

/** Cap rendered diff lines; the full diff stays on the device. */
export const MAX_APPROVAL_DIFF_LINES = 120;

export function approvalDiffPreview(diff: string): { lines: string[]; truncated: number } {
  const all = diff.split('\n');
  if (all.length <= MAX_APPROVAL_DIFF_LINES) return { lines: all, truncated: 0 };
  return {
    lines: all.slice(0, MAX_APPROVAL_DIFF_LINES),
    truncated: all.length - MAX_APPROVAL_DIFF_LINES,
  };
}

export function fetchApprovals(fetchFn: FetchFn): Promise<PendingApproval[]> {
  return deviceApi(fetchFn, '/api/local/approvals', { method: 'GET' }, normalizeApprovalsResponse)
    .catch((e: unknown) => {
      if (e instanceof Error && /\(404\)/.test(e.message)) throw new ApprovalsUnavailableError();
      throw e;
    });
}

export function decideApproval(
  fetchFn: FetchFn,
  approvalId: string,
  decision: ApprovalDecision,
): Promise<void> {
  return deviceApi(
    fetchFn,
    `/api/local/approvals/${encodeURIComponent(approvalId)}/decide`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, via: 'web' }),
    },
    () => undefined,
  );
}

// ── Schools / institution policy display (DESIGN §7, Phase 4) ─────────
//
// Server shape (server/lib/concord-local/policy.js effectivePolicy):
//   GET /api/local/policy
//     -> { ok, policy: { maxGrantMode, execAllowed, pairingAllowed,
//          workspaceRoots: { mode: 'any'|'allowlist'|'denylist', roots },
//          envCapped } }
// Defaults are uncapped (read+write / exec / pairing all allowed), so
// a personal instance returns a policy that caps nothing: no banner.
// maxGrantMode caps grant modes; execAllowed=false turns commands off
// institution-wide; pairingAllowed=false pins devices to this
// instance. The banner DISPLAYS caps; enforcement is server + device.

export interface InstitutionPolicy {
  institutionName: string;
  /** Highest grant mode allowed, or null for no mode cap. */
  maxMode: GrantMode | null;
  execAllowed: boolean;
  pairingAllowed: boolean;
  note: string | null;
  /** Workspace root restriction, when the institution set one. */
  workspaceRootsMode: 'any' | 'allowlist' | 'denylist';
}

const MODE_RANK: Record<GrantMode, number> = { read: 0, 'read+propose': 1, 'read+write': 2 };

export function normalizePolicy(raw: unknown): InstitutionPolicy | null {
  const body = asRecord(raw);
  const p = asRecord(body.policy ?? raw);
  const hasPolicy =
    'maxGrantMode' in p || 'maxMode' in p || 'execAllowed' in p || 'pairingAllowed' in p;
  if (!hasPolicy) return null;
  const maxModeRaw = asString(p.maxGrantMode, '') || asString(p.maxMode, '');
  const rootsMode = asString(asRecord(p.workspaceRoots).mode, 'any');
  return {
    institutionName: asString(p.institutionName, 'your institution'),
    maxMode: (Object.keys(MODE_RANK) as GrantMode[]).includes(maxModeRaw as GrantMode)
      ? (maxModeRaw as GrantMode)
      : null,
    execAllowed: p.execAllowed !== false,
    pairingAllowed: p.pairingAllowed !== false,
    note: asString(p.note, '') || null,
    workspaceRootsMode:
      rootsMode === 'allowlist' || rootsMode === 'denylist' ? rootsMode : 'any',
  };
}

/** True when the policy actually limits something (banner condition). */
export function policyCaps(policy: InstitutionPolicy | null): boolean {
  if (!policy) return false;
  return (
    (policy.maxMode !== null && policy.maxMode !== 'read+write') ||
    !policy.execAllowed ||
    !policy.pairingAllowed ||
    policy.workspaceRootsMode !== 'any'
  );
}

/** Plain-words cap lines for the banner, one per limit in force. */
export function policyCapLines(policy: InstitutionPolicy): string[] {
  const lines: string[] = [];
  if (policy.maxMode !== null && policy.maxMode !== 'read+write') {
    lines.push(
      `Folder grants are capped at “${modeLabel(policy.maxMode)}” — higher modes are disabled by ${policy.institutionName}.`,
    );
  }
  if (!policy.execAllowed) {
    lines.push(`Running commands on paired devices is turned off by ${policy.institutionName}.`);
  }
  if (!policy.pairingAllowed) {
    lines.push(
      `Pairing new devices is turned off — devices stay pinned to ${policy.institutionName}'s Concord.`,
    );
  }
  if (policy.workspaceRootsMode === 'allowlist') {
    lines.push(`Workspaces may only be granted inside folders ${policy.institutionName} allows.`);
  } else if (policy.workspaceRootsMode === 'denylist') {
    lines.push(`Some folders are off-limits for workspace grants, set by ${policy.institutionName}.`);
  }
  if (policy.note) lines.push(policy.note);
  return lines;
}

/** Is this grant mode within the policy cap? (No policy = yes.) */
export function modeAllowedByPolicy(mode: GrantMode, policy: InstitutionPolicy | null): boolean {
  if (!policy || policy.maxMode === null) return true;
  return MODE_RANK[mode] <= MODE_RANK[policy.maxMode];
}

/** Clamp a chosen mode down to the cap (never up). */
export function clampModeToPolicy(mode: GrantMode, policy: InstitutionPolicy | null): GrantMode {
  if (modeAllowedByPolicy(mode, policy) || !policy?.maxMode) return mode;
  return policy.maxMode;
}

/** Policy fetch never throws: absent route = personal instance. */
export async function fetchInstitutionPolicy(fetchFn: FetchFn): Promise<InstitutionPolicy | null> {
  try {
    return await deviceApi(fetchFn, '/api/local/policy', { method: 'GET' }, normalizePolicy);
  } catch {
    return null;
  }
}
