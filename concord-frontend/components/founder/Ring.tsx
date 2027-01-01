'use client';
import { useState } from 'react';
import { arcsOf, CENTER, labelAt, path, RADIUS, type Arc } from '@/lib/founder/ring';
import type { Need, RingClient } from '@/lib/founder/types';
import { greeting, headline } from '@/lib/founder/words';

const SAYS = { wait: 'Waiting on you', on: 'Answering customers', setup: 'Being set up', off: 'Not turned on' } as const;

/** One arc of light per client, round what needs the founder. */
export function Ring({ clients, needs, now, onOpen }: { clients: RingClient[]; needs: Need[]; now: number; onOpen: (id: string | null) => void }) {
  const [looking, setLooking] = useState<Arc | null>(null);
  const arcs = arcsOf(clients, now);
  const at = looking && arcs.find((a) => a.key === looking.key);
  return (
    <section className="fd-ring" aria-label="Clients">
      <svg viewBox="0 14 860 732" role="group" aria-label={`${clients.length} clients`}>
        <defs><filter id="fd-blur" filterUnits="userSpaceOnUse" x="0" y="0" width="860" height="760"><feGaussianBlur stdDeviation="11" /></filter></defs>
        {!arcs.length && <g className="fd-arc"><circle className="fd-under" cx={CENTER.x} cy={CENTER.y} r={RADIUS} fill="none" /></g>}
        {arcs.map((a) => {
          const lit = a.from + (a.to - a.from) * a.fill, label = labelAt(a.from, a.to), name = a.name.length > label.room ? `${a.name.slice(0, label.room - 1).trimEnd()}…` : a.name;
          const open = () => onOpen(a.client?.id ?? null);
          return (
            <g key={a.key} className={`fd-arc fd-${a.tone}`} role="button" tabIndex={0} aria-label={`${a.name}. ${SAYS[a.tone]}. ${a.line}`}
              onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
              onMouseEnter={() => setLooking(a)} onMouseLeave={() => setLooking(null)} onFocus={() => setLooking(a)} onBlur={() => setLooking(null)}>
              <path className="fd-hit" d={path(a.from, a.to)} />
              <path className="fd-under" d={path(a.from, a.to)} />
              {a.fill > 0 && <><path className="fd-glow" d={path(a.from, lit)} /><path className="fd-lit" d={path(a.from, lit)} /></>}
              {a.label && <><text x={label.x} y={label.y} textAnchor={label.side}>{name}</text><text className="fd-sub" x={label.x} y={label.y + 20} textAnchor={label.side}>{a.line}</text></>}
            </g>
          );
        })}
      </svg>
      <div className="fd-mid">
        {at
          ? <><p>{SAYS[at.tone]}</p><h1 className="fd-long">{at.name}</h1><p>{at.line}</p></>
          : <><p>{greeting(new Date(now * 1000))}</p><h1>{headline(needs.length)}</h1><p>{clients.length ? (needs.length ? firstUp(needs[0], clients) : 'Every client is fine') : 'No clients yet'}</p></>}
      </div>
    </section>
  );
}

/** "Maple Auto Repair first", or which part of the business to start with. */
function firstUp(need: Need, clients: RingClient[]) {
  const c = need.screen === 'clients' && clients.find((x) => need.text.includes(x.name));
  return `${c ? c.name : { money: 'Money', clients: 'Your clients', operators: 'Your operators', system: 'The system' }[need.screen]} first`;
}
