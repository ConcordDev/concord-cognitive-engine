/**
 * CC-UI-03 / 05 / 06: the pure logic behind the ticket board, change card and batch bar.
 * Every label and status comes from server events or fields; nothing here invents one.
 */

export const STATUSES = ['OPEN', 'FIXED_PENDING_VERIFY', 'VERIFIED', 'REOPENED', 'NEEDS_HUMAN'] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = {
  OPEN: 'Open',
  FIXED_PENDING_VERIFY: 'Fixed, not verified',
  VERIFIED: 'Verified',
  REOPENED: 'Reopened',
  NEEDS_HUMAN: 'Needs a person',
};

/** One ledger event as the server streams it (cc_ticket_events). */
export interface TicketEvent { ticketId: string; seq: number; kind: string; data: Record<string, unknown> }
export interface BoardTicket {
  id: string; title: string; status: Status; tier: string | null; rootCauseGroup: string | null;
  batchId: string | null; held: boolean; kickback: { by?: string; reason?: string } | null;
  /** The last pin run recorded by the server ("pin" event); null until one is. */
  pin?: BoardPin | null;
  /** The last red check recorded by the server ("pin_red" event). */
  red?: BoardRed | null;
  /** From the server's "receipt" event: how the fix was verified and the signed receipt id. */
  verification?: string | null;
  receiptId?: string | null;
  /** The latest lane run's proposed fix ("lane_patch" events), held on the ticket until the member takes it. */
  laneFix?: LaneFix | null;
  /** The lane's own words when its run ended without a patch ("failure" with run_reason done_without_patch). */
  laneNoPatch?: string | null;
  /** Set when the lanes gave up and handed the ticket to a person ("status" NEEDS_HUMAN with no_patch). */
  noPatch?: { reason: string; tries: number } | null;
  /**
   * Why the lanes handed the ticket to a person when it was escalation, not "no patch":
   * the rule that fired (lib/concord-code/escalate.js history "why") and the last
   * failure the server recorded before it.
   */
  handedOver?: { why: string | null; lastFailure: string | null } | null;
  /** The last failure the server recorded ("failure" event: the lane's words, else the run's reason). */
  lastFailure?: string | null;
  /** From "applied" / "push_proposed" / "pushed" / "push_failed" events. */
  applied?: { commitId: string | null; paths: string[] } | null;
  push?: BoardPush | null;
}
export interface LaneFixFile { path: string; reason: string | null; content: string }
export interface LaneFix { runId: string; files: LaneFixFile[]; taken: boolean }
/** The last push step the server recorded for this ticket. */
export interface BoardPush { state: 'proposed' | 'pushed' | 'failed'; repo: string | null; branch: string | null; error: string | null }
export interface BoardPin {
  held: boolean; execution: string | null; refused: string | null; path: string | null; pinPath: string | null; receiptId: string | null;
  /** sha256 of the files the pin ran on (null on pins recorded before these were kept). */
  fixedSha?: string | null; pinSha?: string | null; head?: string | null;
}
/** The red check: the pin once against the committed code, on the member's device. */
export interface BoardRed { fails: boolean; total: number; failed: number; path: string | null; pinPath: string | null }

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

const asStatus = (s: unknown): Status | null => {
  const v = String(s ?? '').trim().toUpperCase();
  return (STATUSES as readonly string[]).includes(v) ? (v as Status) : null;
};

/** Fold events per ticket in seq order ("later lines override"). Unknown statuses are ignored, not guessed. */
export function foldBoard(events: TicketEvent[]): BoardTicket[] {
  const byId = new Map<string, BoardTicket>();
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (!e?.ticketId) continue;
    const t = byId.get(e.ticketId) ?? { id: e.ticketId, title: e.ticketId, status: 'OPEN' as Status, tier: null, rootCauseGroup: null, batchId: null, held: false, kickback: null };
    const d = e.data || {};
    if (typeof d.title === 'string') t.title = d.title;
    const st = asStatus(d.status);
    if (st) t.status = st;
    if (typeof d.tier === 'string') t.tier = d.tier;
    if (typeof d.root_cause_group === 'string') t.rootCauseGroup = d.root_cause_group;
    // A kickback writes batch_id: null (the ticket left its batch); a missing key changes nothing.
    if ('batch_id' in d) t.batchId = typeof d.batch_id === 'string' && d.batch_id ? d.batch_id : null;
    if (typeof d.held === 'boolean') t.held = d.held;
    if (e.kind === 'pin' && d.pin && typeof d.pin === 'object') {
      const p = d.pin as Record<string, unknown>;
      t.pin = { held: p.held === true, execution: str(p.execution), refused: str(p.refused), path: str(p.path), pinPath: str(p.pin_path), receiptId: str(p.receipt_digest), fixedSha: str(p.fixed_sha), pinSha: str(p.pin_sha), head: str(p.head) };
    }
    if (e.kind === 'pin_red' && d.pin_red && typeof d.pin_red === 'object') {
      const r = d.pin_red as Record<string, unknown>;
      t.red = { fails: r.fails === true, total: typeof r.total === 'number' ? r.total : 0, failed: typeof r.failed === 'number' ? r.failed : 0, path: str(r.path), pinPath: str(r.pin_path) };
    }
    if (e.kind === 'applied' && d.applied && typeof d.applied === 'object') {
      const a = d.applied as Record<string, unknown>;
      t.applied = { commitId: str(a.commit_id), paths: Array.isArray(a.paths) ? a.paths.filter((x): x is string => typeof x === 'string') : [] };
    }
    if (e.kind === 'push_proposed' && d.push_proposed && typeof d.push_proposed === 'object') {
      const p = d.push_proposed as Record<string, unknown>;
      t.push = { state: 'proposed', repo: str(p.repo), branch: str(p.branch), error: null };
    }
    if ((e.kind === 'pushed' || e.kind === 'push_failed') && d.push && typeof d.push === 'object') {
      const p = d.push as Record<string, unknown>;
      t.push = { state: e.kind === 'pushed' ? 'pushed' : 'failed', repo: str(p.repo), branch: str(p.branch), error: str(p.error) };
    }
    if (e.kind === 'lane_patch' && d.lane_patch && typeof d.lane_patch === 'object') {
      const lp = d.lane_patch as Record<string, unknown>;
      const runId = str(lp.run_id); const path = str(lp.path);
      if (runId && path && typeof lp.content === 'string') {
        if (!t.laneFix || t.laneFix.runId !== runId) t.laneFix = { runId, files: [], taken: false };
        t.laneFix.files = [...t.laneFix.files.filter((f) => f.path !== path), { path, reason: str(lp.reason), content: lp.content }];
        t.laneNoPatch = null;
      }
    }
    if (e.kind === 'lane_fix_taken' && t.laneFix && d.lane_fix_taken && typeof d.lane_fix_taken === 'object'
      && str((d.lane_fix_taken as Record<string, unknown>).run_id) === t.laneFix.runId) t.laneFix = { ...t.laneFix, taken: true };
    if (e.kind === 'status' && d.no_patch && typeof d.no_patch === 'object') {
      const np = d.no_patch as Record<string, unknown>;
      t.noPatch = { reason: str(np.reason) ?? 'The lane finished without proposing a fix.', tries: typeof np.tries === 'number' ? np.tries : 0 };
    }
    if (e.kind === 'failure') t.lastFailure = str(d.lane_said) ?? str(d.run_reason) ?? t.lastFailure ?? null;
    if (e.kind === 'update' && st === 'NEEDS_HUMAN') {
      const esc = d.escalation && typeof d.escalation === 'object' ? d.escalation as Record<string, unknown> : null;
      t.handedOver = { why: esc ? str(esc.why) : null, lastFailure: t.lastFailure ?? null };
    }
    if (e.kind === 'status' && d.to === 'OPEN') { t.noPatch = null; t.laneNoPatch = null; t.handedOver = null; t.lastFailure = null; }
    if (e.kind === 'failure' && d.run_reason === 'done_without_patch') t.laneNoPatch = str(d.lane_said) ?? 'The lane finished without proposing a fix.';
    if (e.kind === 'receipt') { t.verification = str(d.verification); t.receiptId = str(d.receipt_id); }
    if (e.kind === 'kickback') t.kickback = { by: typeof d.by === 'string' ? d.by : undefined, reason: typeof d.reason === 'string' ? d.reason : undefined };
    else if (st && st !== 'OPEN') t.kickback = null;
    byId.set(e.ticketId, t);
  }
  return [...byId.values()];
}

/** Columns in status order; inside a column, tickets grouped by root cause (ungrouped last). */
export function columns(tickets: BoardTicket[]): { status: Status; groups: { group: string | null; tickets: BoardTicket[] }[] }[] {
  return STATUSES.map((status) => {
    const inCol = tickets.filter((t) => t.status === status);
    const keys = [...new Set(inCol.map((t) => t.rootCauseGroup))].sort((a, b) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)));
    return { status, groups: keys.map((group) => ({ group, tickets: inCol.filter((t) => t.rootCauseGroup === group).sort((a, b) => a.id.localeCompare(b.id)) })) };
  });
}

/**
 * CC-UI-05: the verification label. It comes from the server's `verification` field only.
 * Concord's server never runs member code, so a server "EXECUTED" is not a state this UI shows:
 * it renders as not executed. "Ran on your device" needs a receipt id; without one it is not shown.
 */
export type Verification = { label: 'DEVICE_EXECUTED' | 'TYPECHECKED' | 'NOT_EXECUTED'; text: string; receiptId: string | null; note?: string };
export function verificationLabel(change: { verification?: unknown; receiptId?: unknown }): Verification {
  const v = String(change.verification ?? '').toUpperCase();
  const receiptId = typeof change.receiptId === 'string' && change.receiptId.trim() ? change.receiptId : null;
  if (v === 'DEVICE_EXECUTED') {
    if (receiptId) return { label: 'DEVICE_EXECUTED', text: 'Ran on your device', receiptId };
    return { label: 'NOT_EXECUTED', text: 'Not executed', receiptId: null, note: 'No receipt for this run.' };
  }
  if (v === 'TYPECHECKED') return { label: 'TYPECHECKED', text: 'Typechecked, not executed', receiptId };
  if (v === 'EXECUTED') return { label: 'NOT_EXECUTED', text: 'Not executed', receiptId: null, note: 'Concord does not run code on its servers.' };
  return { label: 'NOT_EXECUTED', text: 'Not executed', receiptId };
}

