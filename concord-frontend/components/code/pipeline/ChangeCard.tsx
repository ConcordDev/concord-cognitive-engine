'use client';

/** CC-UI-05: one change, its verification label (server field only) and its receipt. */

import { useState } from 'react';
import { verificationLabel } from './board';

export interface Change { ticketId: string; summary: string; files: string[]; verification?: string; receiptId?: string; receipt?: Record<string, unknown> }

export function ChangeCard({ change }: { change: Change }) {
  const v = verificationLabel(change);
  const [open, setOpen] = useState(false);
  return (
    <article className="border-b pf-rule p-2 text-[12px]" data-testid={`pf-change-${change.ticketId}`}>
      <p>{change.summary}</p>
      <p className="pf-faint">{change.files.join(', ')}</p>
      <p className="pt-1" data-testid="pf-verification" data-label={v.label}>
        {v.text}{v.note ? <span className="pf-faint"> · {v.note}</span> : null}
      </p>
      {v.receiptId && (
        <>
          <button type="button" className="pf-btn mt-1 text-[11px]" aria-expanded={open} onClick={() => setOpen((o) => !o)}>Receipt {v.receiptId.slice(0, 12)}</button>
          {open && <pre className="pf-scroll mt-1 max-h-48 overflow-auto text-[11px]" data-testid="pf-receipt">{JSON.stringify(change.receipt ?? { id: v.receiptId }, null, 2)}</pre>}
        </>
      )}
    </article>
  );
}
