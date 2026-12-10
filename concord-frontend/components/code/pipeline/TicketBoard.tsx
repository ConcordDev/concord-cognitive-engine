'use client';

/** CC-UI-03: the ticket board. Status columns, grouped by root cause, with a tier badge. */

import { useState } from 'react';
import { columns, STATUS_LABEL, verificationLabel, type BoardTicket, type LaneFix, type Status } from './board';
import { PinControl } from './PinControl';
import type { PinOutcome, RedOutcome } from './pipelineApi';
import { VerifiedActions, type ShipHandlers } from './VerifiedActions';
import { BatchSuiteBar, laneBatches, type RunSuite } from './BatchSuiteBar';

/** Statuses the server accepts a pin run for (routes/concord-code.js PINNABLE). */
const PINNABLE: readonly Status[] = ['OPEN', 'REOPENED', 'FIXED_PENDING_VERIFY'];

export type TakeLaneFix = (ticketId: string) => Promise<{ ok: true; taken: string[] } | { ok: false; error: string }>;

export function TicketBoard({ tickets, onOpen, paths = [], onPin, onRed, ship, onTakeLaneFix, onReopen, onRunSuite }: {
  tickets: BoardTicket[];
  onOpen?: (id: string) => void;
  /** The open project's paths, for picking the fixed file and its pin test. */
  paths?: string[];
  /** Present only when device runs are on; without it no pin control is shown. */
  onPin?: (a: { ticketId: string; path: string; pinPath: string }) => Promise<PinOutcome>;
  onRed?: (a: { ticketId: string; path: string; pinPath: string }) => Promise<RedOutcome>;
  /** Present only for a Concord project; without it a verified ticket shows no ship controls. */
  ship?: ShipHandlers;
  /** Present only for a Concord project; puts a lane's proposed fix into it. */
  onTakeLaneFix?: TakeLaneFix;
  /** Sends a ticket that waits for a person back to the lanes. */
  onReopen?: (ticketId: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** Present only when device runs are on for a Concord project: runs a lane batch's project tests. */
  onRunSuite?: RunSuite;
}) {
  if (!tickets.length) return <p className="p-2 text-[12px] pf-faint" data-testid="pf-board-empty">No tickets yet.</p>;
  return (
    <div className="flex flex-col gap-2 p-2" data-testid="pf-board">
      {onRunSuite && laneBatches(tickets).map((b) => <BatchSuiteBar key={b.batchId} batch={b} onRun={onRunSuite} />)}
      {columns(tickets).map((col) => (
        <section key={col.status} aria-label={STATUS_LABEL[col.status]} data-testid={`pf-col-${col.status}`}>
          <p className="pf-label">{STATUS_LABEL[col.status]} <span className="pf-faint">{col.groups.reduce((n, g) => n + g.tickets.length, 0)}</span></p>
          {col.groups.map((g) => (
            <div key={g.group ?? '—'} className="pt-1">
              {g.group && <p className="text-[11px] pf-faint">{g.group}</p>}
              <ul>
                {g.tickets.map((t) => (
                  <li key={t.id}>
                    <button type="button" className="flex w-full items-center gap-2 py-0.5 text-left text-[12px]" onClick={() => onOpen?.(t.id)} data-testid={`pf-ticket-${t.id}`}>
                      <span className="truncate">{t.title}</span>
                      {t.tier && <span className="ml-auto rounded border pf-rule px-1 text-[10px] pf-faint" title="Model tier">{t.tier}</span>}
                      {t.held && <span className="text-[10px] pf-faint">held</span>}
                    </button>
                    <TicketProof t={t} />
                    {t.laneFix && t.status === 'FIXED_PENDING_VERIFY' && <LaneFixCard ticketId={t.id} fix={t.laneFix} onTake={onTakeLaneFix} />}
                    {t.status === 'NEEDS_HUMAN' && <NeedsPerson t={t} onReopen={onReopen} />}
                    {t.laneNoPatch && !t.laneFix && !t.noPatch && <p className="pl-2 text-[11px] pf-faint" data-testid={`pf-lane-nopatch-${t.id}`}>Lane gave no patch: {t.laneNoPatch}</p>}
                    {onPin && PINNABLE.includes(t.status) && <PinControl ticketId={t.id} paths={paths} onPin={onPin} onRed={onRed} />}
                    {ship && t.status === 'VERIFIED' && t.receiptId && <VerifiedActions ticketId={t.id} {...ship} />}
                    {t.kickback && <p className="pl-2 text-[11px] pf-faint">Handed back{t.kickback.by ? ` by ${t.kickback.by}` : ''}{t.kickback.reason ? `: ${t.kickback.reason}` : ''}</p>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

/** What the server recorded about this ticket's proof: the last pin run and the receipt. */
function TicketProof({ t }: { t: BoardTicket }) {
  const shipped = t.push?.state === 'pushed' ? ` · pushed to ${t.push.branch ?? 'a branch'}`
    : t.push?.state === 'failed' ? ` · push failed${t.push.error ? ` (${t.push.error})` : ''}`
    : t.push?.state === 'proposed' ? ` · push proposed to ${t.push.branch ?? 'a branch'}`
    : t.applied ? ' · committed to the project' : '';
  if (t.receiptId) {
    const v = verificationLabel({ verification: t.verification, receiptId: t.receiptId });
    return <p className="pl-2 text-[11px] pf-faint" data-testid={`pf-proof-${t.id}`}>{v.label === 'DEVICE_EXECUTED' ? 'Pin held, ran on your device' : v.text} · receipt <code>{t.receiptId.slice(0, 16)}</code>{shipped}</p>;
  }
  if (t.red && !t.pin) {
    return <p className="pl-2 text-[11px] pf-faint" data-testid={`pf-proof-${t.id}`}>{t.red.fails ? `Pin fails on the old code (${t.red.failed} of ${t.red.total}), ran on your device. No fix verified yet.` : 'Pin did not fail on the old code.'}</p>;
  }
  if (t.pin) {
    return <p className="pl-2 text-[11px] pf-faint" data-testid={`pf-proof-${t.id}`}>Last pin run did not hold{t.pin.refused ? ` (${t.pin.refused})` : ''}.</p>;
  }
  return null;
}

const TAKE_ERROR: Record<string, string> = {
  changed_since_lane_read: 'The file changed after the lane read it. Your work was kept; nothing was written.',
  already_taken: 'The fix is already in your project.',
  no_lane_fix_pending: 'This ticket has no lane fix waiting.',
  wrong_project: 'This ticket belongs to a different project.',
  code_lens_unavailable: 'The code lens is not running, so nothing was written.',
  unreachable: 'Could not reach the server.',
};

/** A lane's proposed fix, held on the ticket. Nothing is written until the member takes it. */
function LaneFixCard({ ticketId, fix, onTake }: { ticketId: string; fix: LaneFix; onTake?: TakeLaneFix }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [taken, setTaken] = useState(fix.taken);
  const take = async () => {
    if (!onTake) return;
    setBusy(true); setMsg(null);
    const r = await onTake(ticketId);
    setBusy(false);
    if (r.ok) { setTaken(true); setMsg(`Written to ${r.taken.join(', ')}. Run the pin on the fix to verify it.`); }
    else setMsg(TAKE_ERROR[r.error] ?? `Nothing was written: ${r.error}.`);
  };
  return (
    <div className="pl-2 text-[11px]" data-testid={`pf-lane-fix-${ticketId}`}>
      {fix.files.map((f) => (
        <details key={f.path}>
          <summary className="pf-faint">A lane proposed a fix to <code>{f.path}</code>{f.reason ? `: ${f.reason}` : ''}</summary>
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap border pf-rule p-1">{f.content}</pre>
        </details>
      ))}
      {taken
        ? <p className="pf-faint">In your project. Not verified until the pin holds on your device.</p>
        : onTake && <button type="button" className="pf-btn mt-0.5" disabled={busy} onClick={() => void take()}>{busy ? 'Writing…' : "Put the lane's fix in my project"}</button>}
      {msg && <p role="status" className="pf-faint">{msg}</p>}
    </div>
  );
}

/** Why the escalation rule handed a ticket to a person (lib/concord-code/escalate.js). */
const HANDED_OVER: Record<string, string> = {
  second_strong_failure: 'The strongest lane failed on this twice.',
  kickback_at_strong: 'A fix from the strongest lane was handed back.',
};
/** What a refused "send back" means. */
const REOPEN_ERROR: Record<string, string> = {
  not_waiting_for_a_person: 'It is no longer waiting for you. Refresh the board to see where it is.',
  no_ticket: 'This ticket is gone from your board. Refresh the board.',
  unreachable: 'The server could not be reached. Try again.',
  pipeline_off: 'The Fix pipeline is turned off for your account.',
};

/** Why the lanes stopped, in the server's own words where it recorded them. */
export function needsPersonReason(t: BoardTicket): string {
  if (t.noPatch) return `No patch${t.noPatch.tries ? ` after ${t.noPatch.tries} tr${t.noPatch.tries === 1 ? 'y' : 'ies'}` : ''}: ${t.noPatch.reason}`;
  const why = t.handedOver?.why ? (HANDED_OVER[t.handedOver.why] ?? `The lanes stopped: ${t.handedOver.why}.`) : null;
  const last = t.handedOver?.lastFailure ?? t.lastFailure ?? null;
  if (why) return last ? `${why} Last failure: ${last}` : why;
  if (last) return `The lanes stopped after this failure: ${last}`;
  return 'The lanes stopped without recording why.';
}

/** A ticket the lanes handed to a person: why, and the one thing to do next. */
function NeedsPerson({ t, onReopen }: { t: BoardTicket; onReopen?: (ticketId: string) => Promise<{ ok: true } | { ok: false; error: string }> }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const reopen = async () => {
    if (!onReopen) return;
    setBusy(true); setMsg(null);
    const r = await onReopen(t.id);
    setBusy(false);
    setMsg(r.ok ? 'Sent back to the lanes.' : `Not sent back. ${REOPEN_ERROR[r.error] ?? `The server said: ${r.error}.`}`);
  };
  return (
    <div className="pl-2 text-[11px]" data-testid={`pf-needs-person-${t.id}`}>
      <p className="pf-faint">{needsPersonReason(t)}</p>
      {onReopen
        ? <button type="button" className="pf-btn mt-0.5" disabled={busy} onClick={() => void reopen()}>{busy ? 'Sending…' : 'Send back to the lanes'}</button>
        : <p className="pf-faint">Next: fix it in the editor, then run its pin.</p>}
      {msg && <p role="status" className="pf-faint">{msg}</p>}
    </div>
  );
}
