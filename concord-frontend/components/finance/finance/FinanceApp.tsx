'use client';

/**
 * Finance — the finance lens.
 *
 * Started from the lens kit (scripts/new-lens.mjs). Rules it inherits:
 *   - every number on screen goes through <SourcedNumber> / sourced() (tests/lens-kit-number-rule.test.ts);
 *   - every request shows loading, error (the server's own words), empty (why, and what to do) or ready;
 *   - the body holds at 390px (LensBody / LensColumns / LensTabStrip);
 *   - the tokens in finance.css meet the contrast contract in every mode.
 * Replace this note with what the lens is for, once its identity is built.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LensAsync, LensBody, LensTabStrip, SourcedNumber, counted, lensCall, statusOf, type LensTab } from '@/components/lens-kit';
import './finance.css';

const DOMAIN = 'finance';
/** The backend action the first room lists. */
const LIST_ACTION: string | null = 'accounts-list';

type Row = { id?: string; title?: string; name?: string };

const ROOMS: LensTab[] = [{ id: 'home', label: 'Home' }];

export function FinanceApp() {
  const [room, setRoom] = useState('home');
  const q = useQuery({
    queryKey: [DOMAIN, LIST_ACTION],
    enabled: LIST_ACTION !== null,
    queryFn: async () => {
      const r = await lensCall<{ accounts?: Row[] }>(DOMAIN, LIST_ACTION as string);
      if (!r.ok) throw new Error(r.error || 'refused');
      return r.result?.accounts ?? [];
    },
  });
  const rows = q.data ?? [];
  return (
    <div className="lk-finance min-h-full">
      <LensBody label="Finance">
        <header className="mb-3 flex min-w-0 flex-wrap items-baseline justify-between gap-2">
          <h1 className="min-w-0 break-words text-xl font-semibold">Finance</h1>
          {LIST_ACTION && q.data ? <span className="text-sm text-[color:var(--lk-text-muted)]"><SourcedNumber n={counted(rows.length, 'records')} /> records</span> : null}
        </header>
        <LensTabStrip label="Finance rooms" tabs={ROOMS} active={room} onSelect={setRoom} />
        <main className="mt-3 min-w-0">
          {LIST_ACTION === null ? (
            <LensAsync status="empty" empty={{ title: 'Not wired yet', why: 'This room does not list anything until LIST_ACTION names a registered finance action (docs/LENS_KIT.md).' }} />
          ) : (
            <LensAsync status={statusOf(q, (d) => !Array.isArray(d) || d.length === 0)} error={q.error} onRetry={() => q.refetch()}
              empty={{ title: 'Nothing here yet', why: 'The server returned no records for you.' }}>
              <ul className="min-w-0 divide-y divide-[color:var(--lk-line)]">
                {rows.map((r, i) => <li key={r.id ?? i} className="min-w-0 break-words py-2">{r.name ?? r.title ?? r.name ?? r.id}</li>)}
              </ul>
            </LensAsync>
          )}
        </main>
      </LensBody>
    </div>
  );
}
