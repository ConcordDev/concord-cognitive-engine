'use client';

/** CC-UI-06: hold / release a batch. Release stays disabled until every ticket is fixed or verified. */

import { releaseState, STATUS_LABEL, type BoardTicket } from './board';

export function BatchBar({ batchId, tickets, held, busy, onHold, onRelease }: {
  batchId: string; tickets: BoardTicket[]; held: boolean; busy?: boolean; onHold: () => void; onRelease: () => void;
}) {
  const { canRelease, blocking } = releaseState(tickets);
  return (
    <div className="flex items-center gap-2 border-t pf-rule p-2 text-[12px]" data-testid="pf-batch-bar">
      <span className="pf-label">Batch {batchId}</span>
      <span className="pf-faint">{tickets.length} ticket{tickets.length === 1 ? '' : 's'}{held ? ' · held' : ''}</span>
      <span className="ml-auto" />
      {!held && <button type="button" className="pf-btn" disabled={busy} onClick={onHold}>Hold</button>}
      <button type="button" className="pf-btn" disabled={busy || !canRelease} onClick={onRelease} data-testid="pf-release"
        title={canRelease ? 'Release this batch' : blocking.length ? `Waiting on ${blocking.length}: ${blocking.map((t) => `${t.id} (${STATUS_LABEL[t.status]})`).join(', ')}` : 'Nothing to release'}>
        Release
      </button>
    </div>
  );
}
