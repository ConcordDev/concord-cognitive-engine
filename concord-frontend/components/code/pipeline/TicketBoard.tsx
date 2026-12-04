'use client';

/** CC-UI-03: the ticket board. Status columns, grouped by root cause, with a tier badge. */

import { columns, STATUS_LABEL, verificationLabel, type BoardTicket, type Status } from './board';
import { PinControl } from './PinControl';
import type { PinOutcome, RedOutcome } from './pipelineApi';
import { VerifiedActions, type ShipHandlers } from './VerifiedActions';

/** Statuses the server accepts a pin run for (routes/concord-code.js PINNABLE). */
const PINNABLE: readonly Status[] = ['OPEN', 'REOPENED', 'FIXED_PENDING_VERIFY'];

export function TicketBoard({ tickets, onOpen, paths = [], onPin, onRed, ship }: {
  tickets: BoardTicket[];
  onOpen?: (id: string) => void;
  /** The open project's paths, for picking the fixed file and its pin test. */
  paths?: string[];
  /** Present only when device runs are on; without it no pin control is shown. */
  onPin?: (a: { ticketId: string; path: string; pinPath: string }) => Promise<PinOutcome>;
  onRed?: (a: { ticketId: string; path: string; pinPath: string }) => Promise<RedOutcome>;
  /** Present only for a Concord project; without it a verified ticket shows no ship controls. */
  ship?: ShipHandlers;
}) {
  if (!tickets.length) return <p className="p-2 text-[12px] pf-faint" data-testid="pf-board-empty">No tickets yet.</p>;
  return (
    <div className="flex flex-col gap-2 p-2" data-testid="pf-board">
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
