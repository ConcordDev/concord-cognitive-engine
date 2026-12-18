'use client';

import { Check } from 'lucide-react';

const HUES = ['#6e56cf', '#c2603e', '#2f8f83', '#b5812a', '#4b7bd1', '#a14a8f', '#5a8f3c'];

export function hueFor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
  return HUES[Math.abs(h) % HUES.length];
}

export function Avatar({ name, kind = 'person' }: { name: string; kind?: 'person' | 'channel' }) {
  const initials = (name || '?').replace(/^[#@]/, '').slice(0, 2).toUpperCase();
  return (
    <span className="tube-avatar" data-kind={kind} style={{ background: hueFor(name || '?') }} aria-hidden>
      {kind === 'channel' ? '#' : initials}
    </span>
  );
}

/** The tick draws itself when the server confirms the message. */
export function Tick({ state }: { state: 'sending' | 'sent' }) {
  return (
    <svg className="tube-tick" data-state={state} viewBox="0 0 16 16" aria-label={state === 'sent' ? 'Sent' : 'Sending'} role="img">
      <path d="M3 8.5l3.2 3L13 4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
export { Check };

export interface Bubble { id: string; fromId: string; fromName: string; body: React.ReactNode; ts: number; state?: 'sending' | 'sent'; extra?: React.ReactNode; bare?: boolean }

/** Consecutive messages from one person fold into a run: names and times show once. */
export function groupRuns(items: Bubble[]): Bubble[][] {
  const runs: Bubble[][] = [];
  for (const m of items) {
    const last = runs[runs.length - 1];
    if (last && last[0].fromId === m.fromId && m.ts - last[last.length - 1].ts < 5 * 60 * 1000) last.push(m);
    else runs.push([m]);
  }
  return runs;
}

export function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function Runs({ items, myId, renderExtra, renderBody }: { items: Bubble[]; myId?: string | null; renderExtra?: (m: Bubble) => React.ReactNode; renderBody?: (m: Bubble) => React.ReactNode }) {
  return (
    <>
      {groupRuns(items).map((run) => {
        const mine = run[0].fromId === myId;
        const lastM = run[run.length - 1];
        return (
          <div key={run[0].id} className="tube-run" data-mine={mine}>
            {!mine && <span className="tube-who">{run[0].fromName}</span>}
            {run.map((m) => (
              <div key={m.id} className="tube-msg">
                {!m.bare && <div className="tube-bubble" data-state={m.state}>{renderBody ? renderBody(m) : m.body}</div>}
                {renderExtra?.(m)}
              </div>
            ))}
            <span className="tube-time">{clock(lastM.ts)}{mine && lastM.state ? <Tick state={lastM.state} /> : null}</span>
          </div>
        );
      })}
    </>
  );
}

export function TypingDots({ who }: { who: string }) {
  return (
    <div className="tube-typing" role="status" aria-label={`${who} is typing`}>
      <i /><i /><i />
    </div>
  );
}
