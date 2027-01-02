'use client';

/** The pieces every drawer of the Coin Cabinet shares. */
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { lensRun } from '@/lib/api/client';
import css from './cabinet.module.css';

export interface Price { usd: number; change24h: number | null; source: string; at: string; old: boolean }
export interface Lot { id: string; qty: number; network: string | null; networkName: string | null; date: string | null; note: string | null; paid: number | null; read: boolean; costMoved: boolean; from: string | null }
export interface Held { id: string; ticker: string; name: string; qty: number; paid: number | null; paidQty: number; lots: Lot[]; price: Price | null; worth: number | null; gain: number | null; gainPct: number | null; share: number | null }
export interface Totals { worth: number | null; unpriced: string[]; paid: number | null; gain: number | null; gainPct: number | null; noCost: string[]; day: number | null; pricedAt: string | null; old: boolean }
export interface WalletRow { id: string; name: string; network: string; networkName: string; address: string; full: boolean; canRead: boolean; readAt: string | null; trouble: string | null; missed: string[]; hasApprovals: boolean }
export interface Approval { id: string; token: string; app: string; spender: string; network: string; wallet: string | null; unlimited: boolean; allowance: string; read: boolean; at: string; gone: { at: string; seen: boolean } | null; manage: string | null }
export interface AlertRow { id: string; symbol: string; ticker: string; direction: 'above' | 'below'; threshold: number; now: number | null; rang: { at: string; price: number | null } | null }
export interface Out { id: string; symbol: string; ticker: string; qty: number; date: string; why: string; whyName: string; got: number | null; paid: number | null; gain: number | null; note: string | null; parts: { lotId: string; qty: number; since: string | null; paid: number | null; got: number | null }[] }
export type Room = 'holdings' | 'chart' | 'wallets' | 'alerts' | 'approvals' | 'activity';
export interface CabinetData {
  coins: Held[]; totals: Totals; wallets: WalletRow[]; approvals: Approval[]; alerts: AlertRow[]; out: Out[]; next: { room: Room; label: string } | null; attribution: string; finance: string | null;
  activity: { id: string; group: string; text: string; at: string }[]; checks: { walletId: string; name: string; network: string; at: string; coins: number; apps: number; missed: number }[];
  networks: { id: string; name: string; canRead: boolean }[]; waysOut: { id: string; name: string; settles: boolean }[];
}
export type Go = (room: Room, coin?: string) => void;
/** Runs something that changes the records, reads them again, then says what happened. */
export type Act = (fn: () => Promise<string | void>) => Promise<boolean>;
export interface RoomProps { w: CabinetData; act: Act; busy: boolean; go: Go; coin: string | null }

export async function run<T = Record<string, unknown>>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  // The cabinet says what went wrong beside the work, so the site-wide pop-up stays quiet.
  const r = await lensRun({ domain: 'crypto', action, input, inlineError: true });
  if (!r.data?.ok) { const d = r.data as { message?: string; error?: string } | undefined; throw new Error(d?.message || d?.error || 'That did not work. Try again.'); }
  return r.data.result as T;
}

const near0 = (n: number) => Math.abs(n) > 0 && Math.abs(n) < 1;
export const usd = (n: number) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: near0(n) ? 6 : 2 });
export const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${usd(Math.abs(n))}`;
export const pct = (n: number) => (Math.abs(n) < 0.05 ? '0%' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 1 })}%`);
export const amount = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 8 });
export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const day = (iso: string) => new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', ...(iso.length === 10 ? { timeZone: 'UTC' } : {}) });
/** A moment with its time zone, so "7:05 AM" says whose 7:05 it is. */
export const moment = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
export const trend = (n: number | null | undefined) => (!n ? undefined : n > 0 ? 'up' : 'down');

export function Tray({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`${css.tray} ${className || ''}`} aria-label={title}><header><h2>{title}</h2>{aside}</header>{children}</section>;
}
export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) { return <label className={css.field} data-wide={wide || undefined}>{label}{children}</label>; }
export const Dollars = ({ value, onChange, ...rest }: { value: string; onChange: (v: string) => void; required?: boolean; placeholder?: string }) => <input type="number" min="0" step="any" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} {...rest} />;
/** Removing asks once more, in place. */
export function Remove({ what, onYes, busy, label = 'Remove' }: { what: string; onYes: () => void; busy: boolean; label?: string }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className={css.link} aria-label={`${label} ${what}`} onClick={() => setSure(true)}>{label}</button>;
  return <span className={css.row}><button type="button" className={css.danger} disabled={busy} aria-label={`Yes, ${label.toLowerCase()} ${what}`} onClick={() => { setSure(false); onYes(); }}>Yes, {label.toLowerCase()}</button><button type="button" className={css.link} onClick={() => setSure(false)}>Keep</button></span>;
}

const METALS = ['silver', 'copper', 'steel', 'bronze', 'rose', 'nickel'];
const metal = (id: string) => (id === 'bitcoin' ? 'gold' : id === 'ethereum' ? 'silver' : METALS[[...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7) % METALS.length]);
/** A struck coin: its letters on the face, its share of the cabinet on the back. `hero` leans with the lamp; `landed` drops in once the server has it. */
export function Coin({ id, ticker, share, turned, size, hero, landed }: { id: string; ticker: string; share?: number | null; turned?: boolean; size: number; hero?: boolean; landed?: boolean }) {
  return (
    <span className={css.coin} data-metal={metal(id)} data-turned={turned || undefined} data-hero={hero || undefined} data-landed={landed || undefined} style={{ '--size': `${size}px`, '--letters': Math.max(3, ticker.length) } as CSSProperties} aria-hidden="true">
      <span className={css.disc}>
        {size >= 60 && [-2, -1, 0, 1, 2].map((z) => <i key={z} style={{ '--z': z } as CSSProperties} />)}
        <span className={css.face}><b>{ticker.slice(0, 6)}</b></span>
        <span className={css.face} data-back="true"><b>{share == null ? '?' : `${Math.round(share)}%`}</b></span>
      </span>
    </span>
  );
}

/** The lamp over the cabinet leans toward the pointer, and every coin catches it. */
export function useLamp() {
  const room = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    const move = (e: PointerEvent) => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
      const el = room.current; if (!el) return;
      const lean = (v: number, whole: number) => Math.max(-1, Math.min(1, (v / whole - 0.5) * 2)).toFixed(3);
      el.style.setProperty('--lx', lean(e.clientX, window.innerWidth)); el.style.setProperty('--ly', lean(e.clientY, window.innerHeight));
    }); };
    window.addEventListener('pointermove', move, { passive: true });
    return () => { cancelAnimationFrame(frame); window.removeEventListener('pointermove', move); };
  }, []);
  return room;
}

export interface Pick { id: string; ticker: string; name: string; priceUsd?: number }
/** Finds a coin by name or ticker from CoinGecko's list. */
export function CoinPicker({ value, onPick, mine = [] }: { value: Pick | null; onPick: (p: Pick | null) => void; mine?: Pick[] }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Pick[] | null>(null);
  const [trouble, setTrouble] = useState(false);
  const listId = useId();
  useEffect(() => {
    if (value || !q.trim()) { setFound(null); return; }
    let live = true;
    const t = setTimeout(async () => {
      try {
        const { coins } = await run<{ coins: { id: string; ticker: string; name: string; usd: number | null }[] }>('cabinet-coin-search', { query: q.trim() });
        if (live) { setFound(coins.map(({ usd: priceUsd, ...c }) => ({ ...c, priceUsd: priceUsd ?? undefined }))); setTrouble(false); }
      } catch { if (live) { const s = q.trim().toLowerCase(); setTrouble(true); setFound(mine.filter((m) => m.name.toLowerCase().includes(s) || m.ticker.toLowerCase().includes(s))); } }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, value]); // eslint-disable-line react-hooks/exhaustive-deps -- the person's own coins only matter when the list cannot be reached
  if (value) return <div className={css.picked}><Coin id={value.id} ticker={value.ticker} size={36} /><span><b>{value.name}</b> {value.ticker}</span><button type="button" className={css.link} onClick={() => { onPick(null); setQ(''); }}>Change</button></div>;
  return (
    <div className={css.picker}>
      <Field label="Coin"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or ticker, like Bitcoin or ETH" autoComplete="off" role="combobox" aria-expanded={!!found?.length} aria-controls={listId} /></Field>
      {trouble && <p className={css.note}>The full coin list cannot be reached right now. You can type a ticker like BTC and press Use it. <button type="button" className={css.link} onClick={() => onPick({ id: q.trim(), ticker: q.trim().toUpperCase(), name: '' })}>Use it</button></p>}
      <ul id={listId} role="listbox" aria-label="Coins found">{(found || []).map((c) => <li key={c.id} role="option" aria-selected={false}><button type="button" onClick={() => onPick(c)}><b>{c.name}</b><span>{c.ticker}</span>{c.priceUsd ? <span>{usd(c.priceUsd)}</span> : null}</button></li>)}</ul>
      {found && !found.length && !trouble && <p className={css.note}>No coin by that name.</p>}
    </div>
  );
}

export type Point = [number, number];
/** A price or worth over time. Move along it, or use the arrow keys, to read any point. */
export function Line({ points, label, marks = [], tall }: { points: Point[]; label: string; marks?: { at: number; text: string }[]; tall?: boolean }) {
  const [at, setAt] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  const x0 = xs[0], x1 = xs[xs.length - 1], lo = Math.min(...ys), hi = Math.max(...ys), pad = (hi - lo) * 0.08 || hi * 0.02 || 1;
  const X = (ms: number) => ((ms - x0) / (x1 - x0 || 1)) * 100, Y = (v: number) => 100 - ((v - lo + pad) / (hi - lo + pad * 2)) * 100;
  const path = points.map(([ms, v], i) => `${i ? 'L' : 'M'}${X(ms).toFixed(2)} ${Y(v).toFixed(2)}`).join('');
  const seek = (clientX: number) => { const r = box.current?.getBoundingClientRect(); if (!r?.width) return; const ms = x0 + Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * (x1 - x0); setAt(points.reduce((best, p, i) => (Math.abs(p[0] - ms) < Math.abs(points[best][0] - ms) ? i : best), 0)); };
  const i = at ?? points.length - 1, [ms, v] = points[i], short = x1 - x0 < 3 * 86400000;
  const when = (t: number) => new Date(t).toLocaleString(undefined, short ? { weekday: 'short', hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <figure className={css.line} data-tall={tall || undefined}>
      <figcaption><b>{usd(v)}</b><span>{when(ms)}</span><span>Low {usd(lo)}, high {usd(hi)}</span></figcaption>
      <div ref={box} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={points.length - 1} aria-valuenow={i} aria-valuetext={`${when(ms)}: ${usd(v)}`}
        onPointerMove={(e) => seek(e.clientX)} onPointerDown={(e) => seek(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
        onKeyDown={(e) => { const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (step) { e.preventDefault(); setAt(Math.min(points.length - 1, Math.max(0, i + step))); } }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={`${path}L100 100L0 100Z`} data-fill="true" /><path d={path} /></svg>
        {marks.filter((m) => m.at >= x0 && m.at <= x1).map((m, n) => { const near = points.reduce((b, p) => (Math.abs(p[0] - m.at) < Math.abs(b[0] - m.at) ? p : b), points[0]); return <i key={n} title={m.text} style={{ left: `${X(m.at)}%`, top: `${Y(near[1])}%` }} data-mark="true" />; })}
        {at !== null && <i style={{ left: `${X(ms)}%`, top: `${Y(v)}%` }} />}
      </div>
      <p><span>{when(x0)}</span><span>{when(x1)}</span></p>
    </figure>
  );
}

export const RANGES: [number, string][] = [[1, 'Day'], [7, 'Week'], [30, 'Month'], [90, '3 months'], [365, 'Year']];
interface History { days: number; source: string; points: Point[]; left: string[]; waiting?: string[]; undated?: boolean }
/** Reads and draws a history, for one coin or for the whole cabinet. */
export function HistoryChart({ symbol, label, marks, tall, start = 30, since, empty }: { symbol?: string; label: string; marks?: { at: number; text: string }[]; tall?: boolean; start?: number; since?: string; empty: string }) {
  const [days, setDays] = useState(start);
  const [h, setH] = useState<History | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true, tries = 0, t: ReturnType<typeof setTimeout>;
    setH(null); setFailed(null);
    // The price service answers a few questions a minute, so a full cabinet can take a moment.
    const read = () => run<History>('cabinet-history', { days, ...(symbol ? { symbol } : {}) })
      .then((r) => { if (!live) return; setH(r); if (r.waiting?.length && ++tries < 8) t = setTimeout(read, 20000); })
      .catch((e: Error) => { if (live) setFailed(e.message); });
    read();
    return () => { live = false; clearTimeout(t); };
  }, [days, symbol, since, again]);
  const from = h?.points.find((p) => p[1] > 0)?.[1], last = h?.points[h.points.length - 1]?.[1];
  return (
    <div className={css.history}>
      <div className={css.split}><span className={css.ranges} role="group" aria-label="How far back">{RANGES.map(([d, word]) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{word}</button>)}</span>{symbol && from && last !== undefined && h!.points.length > 1 && <span data-trend={trend(last - from)}>{pct(((last - from) / from) * 100)}</span>}</div>
      {failed ? <p className={css.blank}><span>{failed}</span><button type="button" className={css.link} onClick={() => setAgain((n) => n + 1)}>Try again</button></p>
        : !h || (h.points.length < 2 && !!h.waiting?.length) ? <p className={css.blank} role="status">{h ? 'Waiting for CoinGecko. It answers a few questions a minute.' : 'Reading prices'}</p>
          : h.points.length < 2 ? <p className={css.blank}>{empty}</p>
            : <><Line points={h.points} label={label} marks={marks} tall={tall} />{!!h.waiting?.length && <p className={css.note} role="status">Still reading {h.waiting.join(', ')}.</p>}{h.left.length > 0 && <p className={css.note}>Not counted here: {h.left.join(', ')}.</p>}{h.undated && <p className={css.note}>Coins with no date count from the day you added them.</p>}{h.source !== 'CoinGecko' && <p className={css.note}>{h.source}.</p>}</>}
    </div>
  );
}
