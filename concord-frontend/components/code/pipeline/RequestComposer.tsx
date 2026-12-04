'use client';

/**
 * CC-UI-02: request composer → planner preview.
 *
 * The person writes a request; the planner (server lib planner.js, CC-PL-03) returns
 * kept tickets and dropped ones with a reason. Every dropped ticket shows why. The
 * person can retitle or drop kept tickets before starting; Start stays disabled until
 * at least one ticket is left. This component only renders what `onPlan` returns.
 */

import { useState } from 'react';

export interface PlannedTicket { id: string; key: string; title: string; tier?: string; suspected_area: string[] }
export interface DroppedTicket { key: string | null; reason: string; paths?: string[] }
export type PlanResult = { ok: true; tickets: PlannedTicket[]; dropped: DroppedTicket[] } | { ok: false; reason: string; dropped?: DroppedTicket[] };

export const DROP_REASON: Record<string, string> = {
  unknown_area: 'names files that are not in the repo',
  missing_key_or_title: 'has no title',
  over_ticket_cap: 'over the ticket limit for one request',
};
export const PLAN_FAILURE: Record<string, string> = {
  planner_disabled: 'The planner is turned off on this server.',
  empty_repo: 'The repo has no files to plan against.',
  no_model: 'No model is available for planning.',
  model_error: 'The model failed while planning.',
  unparseable_plan: 'The model’s plan could not be read.',
  no_valid_tickets: 'No ticket passed the premise check.',
  cycle: 'The plan’s tickets depend on each other in a loop.',
  invalid_dependencies: 'The plan has invalid dependencies.',
  no_source: 'Pick where to plan first.',
};
export const dropText = (d: DroppedTicket) => `${d.key ?? 'A ticket'} was dropped: ${DROP_REASON[d.reason] ?? d.reason}${d.paths?.length ? ` (${d.paths.join(', ')})` : ''}.`;

export function RequestComposer({ onPlan, onStart, initialRequest = '', disabledReason }: {
  onPlan: (request: string) => Promise<PlanResult>;
  onStart: (tickets: PlannedTicket[]) => void;
  /** Starting text (an issue the person picked). Remount with a new key to change it. */
  initialRequest?: string;
  /** When set, planning is not possible yet and this says why. */
  disabledReason?: string;
}) {
  const [request, setRequest] = useState(initialRequest);
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<PlanResult | null>(null);
  const [tickets, setTickets] = useState<PlannedTicket[]>([]);

  const runPlan = async () => {
    setBusy(true);
    try {
      const r = await onPlan(request.trim());
      setPlan(r);
      setTickets(r.ok ? r.tickets : []);
    } catch {
      setPlan({ ok: false, reason: 'unreachable' });
      setTickets([]);
    } finally { setBusy(false); }
  };

  const dropped = plan?.dropped ?? [];
  return (
    <div className="flex flex-col gap-2 p-2 text-[12px]" data-testid="pf-composer">
      <label className="pf-label" htmlFor="pf-request">What should change?</label>
      <textarea id="pf-request" className="pf-input min-h-20 w-full" value={request} onChange={(e) => setRequest(e.target.value)} maxLength={4000} />
      <button type="button" className="pf-btn self-start" disabled={busy || !request.trim() || !!disabledReason} onClick={() => void runPlan()}>{busy ? 'Planning…' : 'Plan tickets'}</button>
      {disabledReason && <p className="pf-faint" data-testid="pf-composer-disabled">{disabledReason}</p>}

      {plan && !plan.ok && <p role="alert" data-testid="pf-plan-failed">{PLAN_FAILURE[plan.reason] ?? (plan.reason === 'unreachable' ? 'Could not reach the planner.' : `Planning failed: ${plan.reason}.`)}</p>}

      {tickets.length > 0 && (
        <ul data-testid="pf-plan-tickets">
          {tickets.map((t) => (
            <li key={t.id} className="flex items-center gap-2 py-0.5">
              <input aria-label={`Title for ${t.key}`} className="pf-input flex-1" value={t.title} maxLength={200}
                onChange={(e) => setTickets((ts) => ts.map((x) => (x.id === t.id ? { ...x, title: e.target.value } : x)))} />
              {t.tier && <span className="rounded border pf-rule px-1 text-[10px] pf-faint">{t.tier}</span>}
              <button type="button" className="pf-btn text-[11px]" aria-label={`Drop ${t.key}`} onClick={() => setTickets((ts) => ts.filter((x) => x.id !== t.id))}>Drop</button>
            </li>
          ))}
        </ul>
      )}

      {dropped.length > 0 && (
        <ul className="pf-faint" data-testid="pf-plan-dropped">
          {dropped.map((d, i) => <li key={`${d.key}-${i}`}>{dropText(d)}</li>)}
        </ul>
      )}

      {plan?.ok && (
        <button type="button" className="pf-btn self-start" data-testid="pf-start" disabled={!tickets.length || tickets.some((t) => !t.title.trim())}
          onClick={() => onStart(tickets.map((t) => ({ ...t, title: t.title.trim() })))}>
          Start {tickets.length} ticket{tickets.length === 1 ? '' : 's'}
        </button>
      )}
    </div>
  );
}
