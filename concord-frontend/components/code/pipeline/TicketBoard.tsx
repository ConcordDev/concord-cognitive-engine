'use client';

/** CC-UI-03: the ticket board. Status columns, grouped by root cause, with a tier badge. */

import { columns, STATUS_LABEL, type BoardTicket } from './board';

export function TicketBoard({ tickets, onOpen }: { tickets: BoardTicket[]; onOpen?: (id: string) => void }) {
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
