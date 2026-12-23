/**
 * Concord Local — lens workspace binding model (pure, no DOM).
 *
 * A binding ties one lens to one already-granted workspace (browser
 * folder grant, paired-device grant, or imported copies) at a mode no
 * wider than BOTH the grant and what the lens declared it needs, with
 * command execution only where the lens asked for it AND the grant is
 * a paired device that allows it. The server re-checks everything;
 * this module's job is that the UI can never even *send* an escalated
 * payload: `validateBindRequest` rebuilds the request from the matched
 * available grant, caps the mode, gates exec, and strips every other
 * field a caller (or injected data) tried to add.
 *
 * Server interface (built in parallel, coded to as specified):
 *   GET    /api/local/bindings
 *     -> { ok, needs: [{lensId,label,maxMode,execAllowed,description}],
 *          bindings: [{lensId,tier,grantId,grantName,deviceId,deviceName,
 *                      mode,exec,createdAt,stale?,liveLabel}],
 *          available: [{tier,grantId,grantName,deviceId,deviceName,
 *                       mode,exec,source}] }
 *   POST   /api/local/bindings {lensId,tier,grantId,deviceId,mode,exec}
 *     -> { ok, binding } | { ok:false, code, error }
 *   DELETE /api/local/bindings/:lensId
 *   POST   /api/local/bindings/:lensId/package
 *          { name, files: [{path,content,role}] } -> propose result
 *
 * Tier spellings are normalised for display/grouping ('tier1', 'tier-1',
 * 'browser', …) but the server's own tier string is what gets sent back
 * on bind — the UI never invents a tier the server did not offer.
 */

import { DEFAULT_GRANT_MODE, modeLabel, type FetchFn, type GrantMode } from './model';

export type { FetchFn, GrantMode };

/** Canonical tiers: browser folder grant, paired device, imported copies. */
export type BindingTier = 'tier1' | 'tier2' | 'tier05' | 'unknown';

export interface LensNeed {
  lensId: string;
  label: string;
  maxMode: GrantMode;
  execAllowed: boolean;
  description: string;
}

export interface AvailableGrant {
  /** Canonical tier for grouping/labels. */
  tier: BindingTier;
  /** Tier string exactly as the server sent it; echoed back on bind. */
  tierRaw: string;
  grantId: string;
  grantName: string;
  deviceId: string | null;
  deviceName: string | null;
  mode: GrantMode;
  exec: boolean;
  source: string | null;
}

export interface WorkspaceBinding {
  lensId: string;
  tier: BindingTier;
  tierRaw: string;
  grantId: string;
  grantName: string;
  deviceId: string | null;
  deviceName: string | null;
  mode: GrantMode;
  exec: boolean;
  createdAt: number | null;
  stale: boolean;
  /** Server's own liveness wording ("online", "browser grant — reconnect…"). */
  liveLabel: string | null;
}

export interface BindingsState {
  needs: LensNeed[];
  bindings: WorkspaceBinding[];
  available: AvailableGrant[];
}

// ── Normalisation (server payloads are data, never trusted shapes) ────

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  const s = asString(value);
  return s === '' ? null : s;
}

const MODE_RANK: Record<GrantMode, number> = {
  read: 0,
  'read+propose': 1,
  'read+write': 2,
};

export function isGrantMode(value: unknown): value is GrantMode {
  return value === 'read' || value === 'read+propose' || value === 'read+write';
}

/** Unknown/absent mode reads as the narrowest mode, never the widest. */
export function normalizeMode(value: unknown): GrantMode {
  return isGrantMode(value) ? value : 'read';
}

export function normalizeTier(value: unknown): BindingTier {
  const raw = (typeof value === 'number' ? String(value) : asString(value)).toLowerCase().replace(/[\s_-]+/g, '');
  if (raw === 'tier1' || raw === '1' || raw === 'browser' || raw === 'foldergrant') return 'tier1';
  if (raw === 'tier2' || raw === '2' || raw === 'device' || raw === 'paireddevice' || raw === 'companion') return 'tier2';
  if (raw === 'tier05' || raw === 'tier0.5' || raw === '0.5' || raw === 'copies' || raw === 'imported' || raw === 'importedcopy' || raw === 'importedcopies') return 'tier05';
  return 'unknown';
}

export function normalizeNeed(raw: unknown): LensNeed | null {
  const n = asRecord(raw);
  const lensId = asString(n.lensId);
  if (!lensId) return null;
  return {
    lensId,
    label: asString(n.label, lensId),
    maxMode: normalizeMode(n.maxMode),
    execAllowed: n.execAllowed === true,
    description: asString(n.description),
  };
}

export function normalizeAvailable(raw: unknown): AvailableGrant | null {
  const g = asRecord(raw);
  const grantId = asString(g.grantId) || asString(g.workspaceId);
  if (!grantId) return null;
  return {
    tier: normalizeTier(g.tier),
    tierRaw: typeof g.tier === 'number' ? String(g.tier) : asString(g.tier),
    grantId,
    grantName: asString(g.grantName) || asString(g.name, 'Unnamed workspace'),
    deviceId: asNullableString(g.deviceId),
    deviceName: asNullableString(g.deviceName),
    mode: normalizeMode(g.mode),
    exec: g.exec === true,
    source: asNullableString(g.source),
  };
}

export function normalizeBinding(raw: unknown): WorkspaceBinding | null {
  const b = asRecord(raw);
  const lensId = asString(b.lensId);
  const grantId = asString(b.grantId) || asString(b.workspaceId);
  if (!lensId || !grantId) return null;
  const created = typeof b.createdAt === 'number' && Number.isFinite(b.createdAt)
    ? b.createdAt
    : typeof b.createdAt === 'string' && Number.isFinite(Date.parse(b.createdAt))
      ? Date.parse(b.createdAt)
      : null;
  return {
    lensId,
    tier: normalizeTier(b.tier),
    tierRaw: typeof b.tier === 'number' ? String(b.tier) : asString(b.tier),
    grantId,
    grantName: asString(b.grantName, 'Unnamed workspace'),
    deviceId: asNullableString(b.deviceId),
    deviceName: asNullableString(b.deviceName),
    mode: normalizeMode(b.mode),
    exec: b.exec === true,
    createdAt: created,
    stale: b.stale === true,
    liveLabel: asNullableString(b.liveLabel),
  };
}

export function normalizeBindingsState(raw: unknown): BindingsState {
  const body = asRecord(raw);
  const list = <T,>(value: unknown, fn: (item: unknown) => T | null): T[] =>
    Array.isArray(value) ? value.map(fn).filter((x): x is T => x !== null) : [];
  return {
    needs: list(body.needs, normalizeNeed),
    bindings: list(body.bindings, normalizeBinding),
    available: list(body.available ?? body.availableGrants, normalizeAvailable),
  };
}

// ── Caps and gates ────────────────────────────────────────────────────

/** Narrowest of the requested mode and every cap. Escalation is impossible. */
export function capMode(requested: GrantMode, ...caps: GrantMode[]): GrantMode {
  let result = requested;
  for (const cap of caps) {
    if (MODE_RANK[cap] < MODE_RANK[result]) result = cap;
  }
  return result;
}

/** Modes the picker may offer for this grant+need, narrowest first. */
export function allowedModes(grant: AvailableGrant, need: LensNeed): GrantMode[] {
  const ceiling = capMode(grant.mode, need.maxMode);
  return (Object.keys(MODE_RANK) as GrantMode[])
    .filter((m) => MODE_RANK[m] <= MODE_RANK[ceiling])
    .sort((a, b) => MODE_RANK[a] - MODE_RANK[b]);
}

/** Default selection: the product default, capped — never wider. */
export function defaultBindMode(grant: AvailableGrant, need: LensNeed): GrantMode {
  return capMode(DEFAULT_GRANT_MODE, grant.mode, need.maxMode);
}

/**
 * Commands may be offered only when the lens declared it needs them,
 * the grant allows them, and the grant lives on a paired device —
 * a browser folder grant and imported copies cannot run commands,
 * whatever a payload claims.
 */
export function canExec(need: LensNeed, grant: AvailableGrant): boolean {
  return need.execAllowed && grant.exec && grant.tier === 'tier2';
}

// ── Labels ────────────────────────────────────────────────────────────

export function tierLabel(tier: BindingTier): string {
  switch (tier) {
    case 'tier1': return 'Browser folder grant';
    case 'tier2': return 'Paired device';
    case 'tier05': return 'Imported copies (not live files)';
    default: return 'Workspace';
  }
}

export function tierDetail(tier: BindingTier): string {
  switch (tier) {
    case 'tier1':
      return 'The real folder, live in this browser. Permission is re-asked each visit; commands cannot run.';
    case 'tier2':
      return 'A folder on your paired computer. Survives browser close; approved commands can run there.';
    case 'tier05':
      return 'Copies Concord imported — not your real files. Saving means downloading changed files.';
    default:
      return 'A granted workspace.';
  }
}

/** "repo @ MacBook" — device named only when there is one. */
export function grantDisplayName(grant: Pick<AvailableGrant, 'grantName' | 'deviceName'>): string {
  return grant.deviceName ? `${grant.grantName} @ ${grant.deviceName}` : grant.grantName;
}

/** One honest line for the current binding, stale/live state included. */
export function bindingLabel(binding: WorkspaceBinding): string {
  const parts = [
    grantDisplayName(binding),
    tierLabel(binding.tier),
    modeLabel(binding.mode),
    binding.exec ? 'commands allowed with approval' : 'no commands',
  ];
  if (binding.stale) parts.push('stale — grant no longer reachable');
  else if (binding.liveLabel) parts.push(binding.liveLabel);
  return parts.join(' · ');
}

// ── Grouping ──────────────────────────────────────────────────────────

export interface AvailableGroup {
  tier: BindingTier;
  label: string;
  detail: string;
  grants: AvailableGrant[];
}

const GROUP_ORDER: BindingTier[] = ['tier1', 'tier2', 'tier05', 'unknown'];

/** Available grants grouped browser / device / copies, empty groups dropped. */
export function groupAvailable(available: AvailableGrant[]): AvailableGroup[] {
  return GROUP_ORDER
    .map((tier) => ({
      tier,
      label: tierLabel(tier),
      detail: tierDetail(tier),
      grants: available.filter((g) => g.tier === tier),
    }))
    .filter((group) => group.grants.length > 0);
}

// ── Bind request validation (the anti-escalation seam) ────────────────

export interface BindRequestPayload {
  lensId: string;
  tier: string;
  grantId: string;
  deviceId: string | null;
  mode: GrantMode;
  exec: boolean;
}

export type BindValidation =
  | { ok: true; payload: BindRequestPayload; capped: boolean; execDropped: boolean }
  | { ok: false; error: string };

/**
 * Build the exact POST body from untrusted input. Only the six named
 * fields survive; tier/deviceId come from the matched available grant
 * (not the caller), mode is capped at grant+need, exec is forced off
 * unless `canExec`. A grant the server did not offer cannot be bound.
 */
export function validateBindRequest(
  input: unknown,
  need: LensNeed,
  available: AvailableGrant[],
): BindValidation {
  const raw = asRecord(input);
  const grantId = asString(raw.grantId);
  if (!grantId) return { ok: false, error: 'Choose a workspace to bind.' };
  const grant = available.find(
    (g) => g.grantId === grantId && (raw.deviceId == null || g.deviceId === raw.deviceId),
  );
  if (!grant) {
    return { ok: false, error: 'That workspace is not available to bind. Refresh and choose again.' };
  }
  const requested = isGrantMode(raw.mode) ? raw.mode : defaultBindMode(grant, need);
  const mode = capMode(requested, grant.mode, need.maxMode);
  const execWanted = raw.exec === true;
  const exec = execWanted && canExec(need, grant);
  return {
    ok: true,
    capped: mode !== requested,
    execDropped: execWanted && !exec,
    payload: {
      lensId: need.lensId,
      tier: grant.tierRaw || grant.tier,
      grantId: grant.grantId,
      deviceId: grant.deviceId,
      mode,
      exec,
    },
  };
}

// ── Package propose validation ────────────────────────────────────────

export interface PackageFile {
  path: string;
  content: string;
  role: string;
}

export type PackageValidation =
  | { ok: true; payload: { name: string; files: PackageFile[] } }
  | { ok: false; error: string };

const MAX_PACKAGE_FILES = 200;

/**
 * A package is a *proposal* of files into the bound workspace. Paths
 * must stay inside it: no absolute paths, no `..` segments, no
 * backslash escapes. Extra fields on files are stripped.
 */
export function validatePackageRequest(input: unknown): PackageValidation {
  const raw = asRecord(input);
  const name = asString(raw.name);
  if (!name) return { ok: false, error: 'Name the package before proposing it.' };
  if (!Array.isArray(raw.files) || raw.files.length === 0) {
    return { ok: false, error: 'The package has no files to propose.' };
  }
  if (raw.files.length > MAX_PACKAGE_FILES) {
    return { ok: false, error: `Packages are capped at ${MAX_PACKAGE_FILES} files.` };
  }
  const files: PackageFile[] = [];
  for (const item of raw.files) {
    const f = asRecord(item);
    const path = asString(f.path);
    if (!path || path.startsWith('/') || path.includes('\\') || path.split('/').includes('..')) {
      return { ok: false, error: `Refusing package path outside the workspace: ${path || '(empty)'}` };
    }
    if (typeof f.content !== 'string') {
      return { ok: false, error: `Package file ${path} has no text content.` };
    }
    files.push({ path, content: f.content, role: asString(f.role, 'file') });
  }
  return { ok: true, payload: { name, files } };
}

// ── API client (fetch injectable for tests) ───────────────────────────

export class BindingApiError extends Error {
  code: string | null;
  constructor(message: string, code: string | null = null) {
    super(message);
    this.name = 'BindingApiError';
    this.code = code;
  }
}

async function bindingApi<T>(
  fetchFn: FetchFn,
  path: string,
  init: RequestInit,
  parse: (raw: unknown) => T,
): Promise<T> {
  let response: Response;
  try {
    response = await fetchFn(path, { credentials: 'include', ...init });
  } catch {
    throw new BindingApiError('Could not reach Concord to load workspace bindings. Check your connection and try again.');
  }
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* empty/non-JSON body: status alone decides */
  }
  const record = asRecord(body);
  if (!response.ok || record.ok === false) {
    throw new BindingApiError(
      asString(record.error) || asString(record.message) || `Binding request failed (${response.status}).`,
      asNullableString(record.code),
    );
  }
  return parse(body);
}

export function fetchBindings(fetchFn: FetchFn): Promise<BindingsState> {
  return bindingApi(fetchFn, '/api/local/bindings', { method: 'GET' }, normalizeBindingsState);
}

/** Validates (caps/gates/strips) before anything leaves the browser. */
export function createBinding(
  fetchFn: FetchFn,
  input: unknown,
  need: LensNeed,
  available: AvailableGrant[],
): Promise<WorkspaceBinding | null> {
  const validation = validateBindRequest(input, need, available);
  if (!validation.ok) return Promise.reject(new BindingApiError(validation.error));
  return bindingApi(
    fetchFn,
    '/api/local/bindings',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validation.payload),
    },
    (raw) => normalizeBinding(asRecord(raw).binding),
  );
}

export function deleteBinding(fetchFn: FetchFn, lensId: string): Promise<void> {
  return bindingApi(
    fetchFn,
    `/api/local/bindings/${encodeURIComponent(lensId)}`,
    { method: 'DELETE' },
    () => undefined,
  );
}

/** Propose a file package into the bound workspace. Propose ≠ applied. */
export function proposePackage(
  fetchFn: FetchFn,
  lensId: string,
  input: unknown,
): Promise<Record<string, unknown>> {
  const validation = validatePackageRequest(input);
  if (!validation.ok) return Promise.reject(new BindingApiError(validation.error));
  return bindingApi(
    fetchFn,
    `/api/local/bindings/${encodeURIComponent(lensId)}/package`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(validation.payload),
    },
    (raw) => asRecord(raw),
  );
}
