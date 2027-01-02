'use client';

/** The pieces every room of the Campaign Board shares. */
import { useState, type ReactNode } from 'react';
import { lensRun } from '@/lib/api/client';
import css from './board.module.css';

/** Show a piece's words the way they will read: **bold** drawn bold, # and _ marks dropped. */
export function plainWords(text: string): ReactNode[] {
  const clean = text.replace(/^#{1,6}\s+/gm, '').replace(/(^|\s)_(\S[^_]*\S|\S)_(?=\s|$|[.,!?])/g, '$1$2');
  return clean.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part, i) =>
    /^\*\*[^*]+\*\*$/.test(part) ? <strong key={i}>{part.slice(2, -2)}</strong> : <span key={i}>{part}</span>);
}

export type Stage = 'draft' | 'in_review' | 'approved' | 'scheduled' | 'run_recorded';
export interface Piece {
  id: string; campaignId: string; campaignName: string; channel: string; channelName: string; title: string; body: string; link: string; trackedLink: string;
  picture: { url: string; name: string } | null; drafted: boolean; approved: boolean; date: string | null; time: string | null; inCalendar: boolean; out: { date: string; url: string } | null;
}
export interface Result {
  id: string; date: string; sourceLabel: string; views: number | null; saves: number | null; clicks: number | null; conversions: number | null; pieceId: string | null; channel: string | null; priorCampaignName: string | null;
  rates: { saveRatePct: number | null; clickRatePct: number | null; conversionRatePct: number | null };
}
export interface Effort { id: string; hours: number; date: string; note: string | null }
export interface Campaign {
  id: string; name: string; goal: string; stage: Stage; stageLabel: string; audienceGroupId: string | null; audienceName: string | null; audienceCount: number | null;
  pieces: Piece[]; schedule: { date: string; state: string; label: string } | null; effortPlannedHours: number | null; effortRecordedHours: number; effortEntries: Effort[]; results: Result[]; source: string | null; stageEnteredAt: string;
}
export interface Group { id: string; name: string; optedInCount: number; optOutCount: number; consentSource: string; consentDate: string | null; about: string; history: { date: string; count: number }[] }
export interface Side { label: string; visitors: number; conversions: number; conversionRate: number }
export interface Test { id: string; name: string; variantA: Side; variantB: Side; winner: 'a' | 'b' | null; verdict: string }
export interface BoardData {
  stages: { id: Stage; label: string; count: number }[]; channels: { id: string; name: string }[]; campaigns: Campaign[]; nextStep: { do: 'post' | 'read'; campaignId: string; label: string } | null;
  audienceGroups: Group[]; audienceNote: string; hours: { planned: number; used: number }; abtests: Test[];
}
export type Room = 'campaigns' | 'audience' | 'content' | 'results' | 'budget';
export type Go = (room: Room, campaign?: string) => void;
/** Runs something that changes the records, reads them again, then says what happened. */
export type Act = (fn: () => Promise<string | void>) => Promise<boolean>;
export interface RoomProps { w: BoardData; act: Act; busy: boolean; go: Go; open: string | null }

export async function run<T = Record<string, unknown>>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  // The board says what went wrong beside the work, so the site-wide pop-up stays quiet.
  const r = await lensRun({ domain: 'marketing', action, input, inlineError: true });
  if (!r.data?.ok) { const d = r.data as { message?: string; error?: string } | undefined; throw new Error(d?.message || d?.error || 'That did not work. Try again.'); }
  return r.data.result as T;
}

/** The person's own date, not the server's. */
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const plusDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const day = (iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { ...opts, timeZone: 'UTC' }) : '');
export const clock = (t: string | null) => (t ? new Date(`2000-01-01T${t}:00`).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '');
export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
export const piecesOf = (w: BoardData) => w.campaigns.flatMap((c) => c.pieces);

/** How long a post may be, where the channel sets a limit. */
const LIMIT: Record<string, number> = { x: 280, bluesky: 300, mastodon: 500, sms: 160, instagram: 2200, tiktok: 2200, linkedin: 3000, youtube: 5000 };
type Words = Pick<Piece, 'channel' | 'title' | 'body' | 'trackedLink'>;
/** Email, video, website and poster headings are kept apart from the words; a post's heading is its first line. */
const apart = (channel: string) => ['email', 'youtube', 'blog', 'poster'].includes(channel);
export const postText = (p: Words) => [apart(p.channel) ? '' : p.title, p.body, p.trackedLink].filter(Boolean).join('\n\n');
export function room(p: Words) {
  const max = LIMIT[p.channel]; if (!max) return null;
  // X counts any link as 23 characters.
  const text = postText(p.channel === 'x' && p.trackedLink ? { ...p, trackedLink: 'x'.repeat(23) } : p);
  return { used: [...text].length, max };
}
/** The channel's own "write a post" page with the words filled in, where it has one. */
export function composer(p: Words): string | null {
  const t = encodeURIComponent(postText(p));
  if (p.channel === 'x') return `https://twitter.com/intent/tweet?text=${t}`;
  if (p.channel === 'bluesky') return `https://bsky.app/intent/compose?text=${t}`;
  if (p.channel === 'linkedin') return `https://www.linkedin.com/feed/?shareActive=true&text=${t}`;
  if (p.channel === 'facebook' && p.trackedLink) return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(p.trackedLink)}`;
  if (p.channel === 'email') return `mailto:?subject=${encodeURIComponent(p.title)}&body=${t}`;
  if (p.channel === 'sms') return `sms:?&body=${t}`;
  return null;
}

export function Card({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`${css.card} ${className || ''}`} aria-label={title}><header><h2>{title}</h2>{aside}</header>{children}</section>;
}
export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) { return <label className={css.field} data-wide={wide || undefined}>{label}{children}</label>; }
/** Removing asks once more, in place. */
export function Remove({ what, onYes, busy, label = 'Remove' }: { what: string; onYes: () => void; busy: boolean; label?: string }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className={css.link} aria-label={`${label} ${what}`} onClick={() => setSure(true)}>{label}</button>;
  return <span className={css.row}><button type="button" className={css.danger} disabled={busy} aria-label={`Yes, ${label.toLowerCase()} ${what}`} onClick={() => { setSure(false); onYes(); }}>Yes, {label.toLowerCase()}</button><button type="button" className={css.link} onClick={() => setSure(false)}>Keep</button></span>;
}
/** The printer's strip of ink patches: one more is filled at every stage. */
export function Inks({ w, stage }: { w: BoardData; stage: Stage }) {
  const at = w.stages.findIndex((x) => x.id === stage);
  return <span className={css.inks} role="img" aria-label={`Stage ${at + 1} of ${w.stages.length}: ${w.stages[at]?.label}`}>{w.stages.map((x, i) => <i key={x.id} data-stage={x.id} data-on={i <= at || undefined} />)}</span>;
}

/** A piece as it will read, printed slightly out of register until its words are approved. */
export function Proof({ p, small }: { p: Pick<Piece, 'channel' | 'channelName' | 'title' | 'body' | 'trackedLink' | 'approved'> & { picture?: Piece['picture']; date?: string | null; time?: string | null; out?: Piece['out'] }; small?: boolean }) {
  const [before] = useState(p.approved);
  return (
    <article className={css.proof} data-fresh={(p.approved && !before) || undefined} data-channel={p.channel} data-ok={p.approved || undefined} data-small={small || undefined}>
      <p className={css.slug}><b>{p.channelName}</b><span className={css.swatch} aria-hidden><i /><i /><i /><i /></span><span>{p.out ? `Out ${day(p.out.date)}` : p.date ? `${day(p.date)}${p.time ? `, ${clock(p.time)}` : ''}` : 'No date yet'}</span></p>
      {p.title && <h3>{p.title}</h3>}
      {/* eslint-disable-next-line @next/next/no-img-element -- the person's own picture */}
      {p.picture && <img src={p.picture.url} alt={p.picture.name} loading="lazy" />}
      {p.body && <p className={css.words}>{plainWords(p.body)}</p>}
      {p.trackedLink && !small && <p className={css.address}>{p.trackedLink}</p>}
      {p.approved && !small && <p className={css.stamp}>Approved</p>}
      {!p.title && !p.body && <p className={css.words}>Your words appear here as you write.</p>}
    </article>
  );
}
