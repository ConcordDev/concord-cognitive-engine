'use client';

/**
 * CC-UI-04: live lanes. One row per worker claim, folded from the claim events the
 * server streams (claims.js, CC-PL-10): claimed / heartbeat / released / claim_failed.
 * A failed claim turns its lane red and says "worker stopped; re-queued" — it fails
 * loudly instead of going quiet. Heartbeat age is computed from the event time and the
 * `now` the caller passes (its own clock tick on SSE events), not from a local timer.
 */

export interface ClaimEvent { ticketId: string; seq: number; kind: 'claimed' | 'heartbeat' | 'released' | 'claim_failed' | string; at: number; data?: { worker?: string; attempts?: number; title?: string } }
export interface Lane { ticketId: string; worker: string | null; state: 'running' | 'released' | 'failed'; lastBeatAt: number; attempts: number; title: string }

export const HEARTBEAT_EVERY_MS = 30_000;
export const CLAIM_TTL_MS = 120_000;

export function foldLanes(events: ClaimEvent[]): Lane[] {
  const lanes = new Map<string, Lane>();
  for (const e of [...events].sort((a, b) => a.seq - b.seq)) {
    if (!e?.ticketId) continue;
    const l = lanes.get(e.ticketId) ?? { ticketId: e.ticketId, worker: null, state: 'running' as const, lastBeatAt: e.at, attempts: 0, title: e.ticketId };
    if (e.data?.title) l.title = e.data.title;
    if (e.kind === 'claimed') { l.state = 'running'; l.worker = e.data?.worker ?? null; l.lastBeatAt = e.at; }
    else if (e.kind === 'heartbeat') { if (l.state === 'running') l.lastBeatAt = e.at; }
    else if (e.kind === 'released') l.state = 'released';
    else if (e.kind === 'claim_failed') { l.state = 'failed'; l.attempts = e.data?.attempts ?? l.attempts + 1; }
    else continue;
    lanes.set(e.ticketId, l);
  }
  return [...lanes.values()];
}

/** Heartbeat dot: fresh within one beat, late after that, stale past the TTL (the server will fail it). */
export function beat(lane: Lane, now: number): 'fresh' | 'late' | 'stale' | null {
  if (lane.state !== 'running') return null;
  const age = now - lane.lastBeatAt;
  return age <= HEARTBEAT_EVERY_MS ? 'fresh' : age <= CLAIM_TTL_MS ? 'late' : 'stale';
}

const DOT = { fresh: 'bg-emerald-500', late: 'bg-amber-500', stale: 'bg-red-500' } as const;

export function LaneView({ events, now }: { events: ClaimEvent[]; now: number }) {
  const lanes = foldLanes(events);
  if (!lanes.length) return <p className="p-2 text-[12px] pf-faint" data-testid="pf-lanes-empty">No workers running.</p>;
  return (
    <ul className="p-2 text-[12px]" data-testid="pf-lanes">
      {lanes.map((l) => {
        const b = beat(l, now);
        return (
          <li key={l.ticketId} data-testid={`pf-lane-${l.ticketId}`} data-state={l.state}
            className={l.state === 'failed' ? 'border-l-2 border-red-500 pl-2 text-red-400' : 'pl-2'}>
            {b && <span className={`mr-1 inline-block h-2 w-2 rounded-full ${DOT[b]}`} aria-label={`heartbeat ${b}`} />}
            <span>{l.title}</span>
            {l.worker && <span className="pf-faint"> · {l.worker}</span>}
            {l.state === 'failed' && <span role="alert"> · worker stopped; re-queued (attempt {l.attempts + 1})</span>}
            {l.state === 'released' && <span className="pf-faint"> · done</span>}
          </li>
        );
      })}
    </ul>
  );
}
