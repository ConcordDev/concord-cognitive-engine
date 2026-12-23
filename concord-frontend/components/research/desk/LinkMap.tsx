'use client';

/** Every note and source you have, joined where a note links to it. */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LensAsync, statusOf } from '@/components/lens-kit';
import { call, keys } from './data';

interface Node { id: string; title: string; degree: number; kind?: 'note' | 'source' }
interface Edge { source: string; target: string }
interface Graph { nodes: Node[]; edges: Edge[] }
const SHOWN = 120;

const WIDE = 176; const TALL = 50; // the room one point and its label need

export interface Layout { at: Map<string, { x: number; y: number }>; height: number; shelf: number | null }

/** Same input, same picture. Linked points are pulled together and kept off each other's labels; the rest wait in rows below. */
export function layOut(nodes: Node[], edges: Edge[], w: number): Layout {
  const ids = new Set(nodes.map((n) => n.id));
  const real = edges.filter((e) => ids.has(e.source) && ids.has(e.target) && e.source !== e.target);
  const joined = new Set(real.flatMap((e) => [e.source, e.target]));
  const some = nodes.filter((n) => joined.has(n.id)); const rest = nodes.filter((n) => !joined.has(n.id));
  const across = Math.max(1, Math.floor(w / WIDE));
  const h = some.length ? Math.min(1600, Math.max(200, 120 + Math.ceil(some.length / Math.max(1, across - 1)) * TALL * 2)) : 0;
  const edge = Math.min(WIDE / 2, w / 2);
  const keepIn = (p: { x: number; y: number }) => { p.x = Math.min(Math.max(p.x, edge), w - edge); p.y = Math.min(Math.max(p.y, 24), h - 34); };
  const pts = some.map((_, i) => { const a = i * 2.39996; const r = Math.sqrt((i + 0.5) / some.length); return { x: w / 2 + Math.cos(a) * r * w * 0.4, y: h / 2 + Math.sin(a) * r * h * 0.4 }; });
  const at = new Map(some.map((n, i) => [n.id, i]));
  const links = real.map((e) => [at.get(e.source) as number, at.get(e.target) as number]);
  for (let step = 0; step < 160; step += 1) {
    const cool = 1 - step / 160;
    const move = pts.map((p) => ({ x: (w / 2 - p.x) * 0.02, y: (h / 2 - p.y) * 0.02 }));
    for (let i = 0; i < pts.length; i += 1) for (let j = i + 1; j < pts.length; j += 1) {
      const dx = (pts[i].x - pts[j].x) / WIDE; const dy = (pts[i].y - pts[j].y) / TALL; const d = Math.max(dx * dx + dy * dy, 0.05);
      const fx = (dx * 26) / d; const fy = (dy * 14) / d; move[i].x += fx; move[i].y += fy; move[j].x -= fx; move[j].y -= fy;
    }
    for (const [a, b] of links) {
      const dx = pts[b].x - pts[a].x; const dy = pts[b].y - pts[a].y; const d = Math.hypot(dx, dy) || 1; const pull = (Math.max(0, d - 90) * 0.08) / d;
      move[a].x += dx * pull; move[a].y += dy * pull; move[b].x -= dx * pull; move[b].y -= dy * pull;
    }
    pts.forEach((p, i) => { const m = move[i]; const d = Math.hypot(m.x, m.y) || 1; const by = Math.min(d, 26 * cool) / d; p.x += m.x * by; p.y += m.y * by; keepIn(p); });
  }
  // Whatever still overlaps is nudged apart, the shorter way first.
  for (let pass = 0; pass < 60; pass += 1) {
    let clear = true;
    for (let i = 0; i < pts.length; i += 1) for (let j = i + 1; j < pts.length; j += 1) {
      const a = pts[i]; const b = pts[j]; const ox = WIDE - Math.abs(a.x - b.x); const oy = TALL - Math.abs(a.y - b.y);
      if (ox <= 0.5 || oy <= 0.5) continue;
      clear = false;
      if (oy <= ox && pass < 40) { const s = (a.y <= b.y ? -oy : oy) / 2; a.y += s; b.y -= s; } else { const s = (a.x <= b.x ? -ox : ox) / 2; a.x += s; b.x -= s; }
      keepIn(a); keepIn(b);
    }
    if (clear) break;
  }
  const out = new Map(some.map((n, i) => [n.id, pts[i]]));
  const shelf = rest.length ? h + (h ? 28 : 0) : null;
  rest.forEach((n, i) => out.set(n.id, { x: (w / across) * ((i % across) + 0.5), y: (shelf as number) + 34 + Math.floor(i / across) * 64 }));
  return { at: out, shelf, height: rest.length ? (shelf as number) + 20 + Math.ceil(rest.length / across) * 64 : h };
}

const short = (t: string, n = 26) => (t.length > n ? `${t.slice(0, n).trimEnd()}…` : t);

export function LinkMap({ onOpenNote, onOpenSource, onStart }: { onOpenNote: (id: string) => void; onOpenSource: (id: string) => void; onStart: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [near, setNear] = useState<string | null>(null);
  const q = useQuery({ queryKey: [...keys.notes, 'map'], queryFn: async () => { const r = await call<Graph>('note-graph', { includeReferences: true }); if (!r.ok || !r.result) throw new Error(r.error); return r.result; } });
  useEffect(() => {
    const el = box.current; if (!el) return undefined;
    const seen = new ResizeObserver(() => setWidth(Math.max(320, el.clientWidth))); seen.observe(el); setWidth(Math.max(320, el.clientWidth || 900));
    return () => seen.disconnect();
  }, []);
  const nodes = useMemo(() => [...(q.data?.nodes || [])].sort((a, b) => b.degree - a.degree).slice(0, SHOWN), [q.data]);
  const edges = useMemo(() => q.data?.edges || [], [q.data]);
  const { at: place, height, shelf } = useMemo(() => layOut(nodes, edges, width), [nodes, edges, width]);
  const lit = near ? new Set(edges.filter((e) => e.source === near || e.target === near).flatMap((e) => [e.source, e.target])) : null;
  const open = (n: Node) => (n.kind === 'source' ? onOpenSource(n.id) : onOpenNote(n.id));
  return (
    <div ref={box} className="rs-map">
      <LensAsync status={statusOf(q, () => !nodes.length)} error={q.error} onRetry={() => void q.refetch()} loadingLabel="Drawing your map"
        empty={{ title: 'Nothing to join up yet', why: 'Add a source, then link it from a note by typing [[ and its title.', action: { label: 'Start a note', onClick: onStart } }}>
        <p className="rs-meta">{edges.length ? 'A line means the note links to it.' : 'None of these are linked yet. In a note, type [[ and a title to join two.'}{(q.data?.nodes.length || 0) > SHOWN ? ` Showing the ${SHOWN} most linked.` : ''}</p>
        <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="group" aria-label="Map of your notes and sources">
          {edges.map((e, i) => { const a = place.get(e.source); const b = place.get(e.target); return a && b ? <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} data-lit={near === e.source || near === e.target || undefined} /> : null; })}
          {shelf ? <text className="rs-map-shelf" x={12} y={shelf}>Not linked yet</text> : null}
          {nodes.map((n) => {
            const p = place.get(n.id); if (!p) return null;
            return (
              <g key={n.id} transform={`translate(${p.x},${p.y})`} role="button" tabIndex={0} aria-label={`${n.kind === 'source' ? 'Source' : 'Note'}: ${n.title}`} data-kind={n.kind || 'note'} data-dim={(lit && n.id !== near && !lit.has(n.id)) || undefined}
                onClick={() => open(n)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(n); } }} onMouseEnter={() => setNear(n.id)} onMouseLeave={() => setNear(null)} onFocus={() => setNear(n.id)} onBlur={() => setNear(null)}>
                <title>{n.title}</title>
                <rect x={-70} y={-16} width={140} height={44} fill="transparent" />
                {n.kind === 'source' ? <path d="M-5-9H5V8L0 4-5 8Z" /> : <circle r={5} />}
                <text y={22} textAnchor="middle">{short(n.title)}</text>
              </g>
            );
          })}
        </svg>
      </LensAsync>
    </div>
  );
}
