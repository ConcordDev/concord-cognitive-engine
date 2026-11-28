'use client';

/**
 * Property — the realestate lens.
 *
 * Started from the lens kit (scripts/new-lens.mjs). Rules it inherits:
 *   - every number on screen goes through <SourcedNumber> / sourced() (tests/lens-kit-number-rule.test.ts);
 *   - every request shows loading, error (the server's own words), empty (why, and what to do) or ready;
 *   - the body holds at 390px (LensBody / LensColumns / LensTabStrip);
 *   - the tokens in property.css meet the contrast contract in every mode.
 * Replace this note with what the lens is for, once its identity is built.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LensAsync, LensBody, LensTabStrip, SourcedNumber, counted, lensCall, statusOf, type LensTab } from '@/components/lens-kit';
import './property.css';

const DOMAIN = 'realestate';
/** The backend action the first room lists. */
const LIST_ACTION: string | null = 'listings-list';

type Row = { id?: string; title?: string; name?: string };

/** realestate + housing are one destination (docs/LENS_REDESIGN_TRIAGE.md wave 1, Property). */
const ROOMS: LensTab[] = [{ id: 'home', label: 'Listings' }, { id: 'homes', label: 'Your homes' }];

export function PropertyApp() {
  const [room, setRoom] = useState('home');
  const q = useQuery({
    queryKey: [DOMAIN, LIST_ACTION],
    enabled: LIST_ACTION !== null,
    queryFn: async () => {
      const r = await lensCall<{ listings?: Row[] }>(DOMAIN, LIST_ACTION as string);
      if (!r.ok) throw new Error(r.error || 'refused');
      return r.result?.listings ?? [];
    },
  });
  const rows = q.data ?? [];
  // housing.mine: the homes you hold (player_houses), returned as { houses } at the top level.
  const homes = useQuery({
    queryKey: ['housing', 'mine'],
    enabled: room === 'homes',
    queryFn: async () => {
      const r = await lensCall<{ houses?: Row[] }>('housing', 'mine');
      if (!r.ok) throw new Error(r.error || 'refused');
      return r.result?.houses ?? [];
    },
  });
  return (
    <div className="lk-property min-h-full">
      <LensBody label="Property">
        <header className="mb-3 flex min-w-0 flex-wrap items-baseline justify-between gap-2">
          <h1 className="min-w-0 break-words text-xl font-semibold">Property</h1>
          {LIST_ACTION && q.data ? <span className="text-sm text-[color:var(--lk-text-muted)]"><SourcedNumber n={counted(rows.length, 'records')} /> records</span> : null}
        </header>
        <LensTabStrip label="Property rooms" tabs={ROOMS} active={room} onSelect={setRoom} />
        <main className="mt-3 min-w-0">
          {room === 'homes' ? (
            <LensAsync status={statusOf(homes, (d) => !Array.isArray(d) || d.length === 0)} error={homes.error} onRetry={() => homes.refetch()}
              empty={{ title: 'No homes yet', why: 'You don\'t hold a home. A house you claim in the world shows up here.' }}>
              <ul className="min-w-0 divide-y divide-[color:var(--lk-line)]">
                {(homes.data ?? []).map((h, i) => <li key={h.id ?? i} className="min-w-0 break-words py-2">{h.name ?? h.id}</li>)}
              </ul>
            </LensAsync>
          ) : LIST_ACTION === null ? (
            <LensAsync status="empty" empty={{ title: 'Not wired yet', why: 'This room does not list anything until LIST_ACTION names a registered realestate action (docs/LENS_KIT.md).' }} />
          ) : (
            <LensAsync status={statusOf(q, (d) => !Array.isArray(d) || d.length === 0)} error={q.error} onRetry={() => q.refetch()}
              empty={{ title: 'Nothing here yet', why: 'The server returned no records for you.' }}>
              <ul className="min-w-0 divide-y divide-[color:var(--lk-line)]">
                {rows.map((r, i) => <li key={r.id ?? i} className="min-w-0 break-words py-2">{r.title ?? r.title ?? r.name ?? r.id}</li>)}
              </ul>
            </LensAsync>
          )}
        </main>
      </LensBody>
    </div>
  );
}
