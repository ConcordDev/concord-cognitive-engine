'use client';

/** The pieces every room of the Commission Board shares. */
import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { lensRun } from '@/lib/api/client';
import { FILE_TYPES, keepFile } from '@/lib/keep-file';
import css from './board.module.css';

export type Status = 'open' | 'claimed' | 'in_review' | 'finished' | 'cancelled';
export interface Said { id: string; name: string; mine: boolean; fromPoster: boolean; body: string; at: string }
export interface StoredFile { id: string; name: string; mime: string | null; size: number | null; url: string }
export interface Work { id: string; version: number; name: string; summary: string; link: string | null; commit: string | null; files: StoredFile[]; status: 'waiting' | 'changes' | 'accepted' | 'replaced' | 'withdrawn'; answer: string | null; late: boolean; at: string }
export interface Dispute { id: string; status: 'open' | 'settled' | 'dropped'; mine: boolean; by: string; said: Said[]; offer: { mine: boolean; by: string; words: string; then: string; thenName: string } | null; agreed: { words: string; thenName: string } | null; at: string; endedAt: string | null }
export interface Milestone { id: string; title: string; status: 'open' | 'ready' | 'confirmed' }
export interface Commission {
  id: string; title: string; brief: string; kind: string; kindName: string; level: string; levelName: string; size: string | null; sizeName: string | null; status: Status; late: boolean; due: string | null; tz: string; links: string[];
  pick: 'first' | 'ask'; seenBy: 'everyone' | 'members' | 'invited'; advisory: { id: string; url: string; publishedAt: string } | null; role: 'poster' | 'worker' | null; poster: string; worker: string | null; workerFinished: number;
  claimedAt: string | null; finishedAt: string | null; thanks: string | null; createdAt: string; updatedAt: string; steps: Milestone[]; questions: Said[]; versions: number; asks: { id: string; name: string; note: string; finished: number; at: string }[]; asked: boolean;
  invited: string[]; hidden: boolean; claimNote: string | null; files: StoredFile[]; notes: Said[]; work: Work[]; disputes: Dispute[]; disputed: boolean; history: { text: string; name: string; at: string }[]; task: { id: string; ref: string; project: string } | null; inCalendar: boolean;
}
export interface BoardData { commissions: Commission[]; next: { id: string; label: string } | null; signedIn: boolean; kinds: Record<string, string>; levels: Record<string, string>; sizes: Record<string, string>; outcomes: Record<string, string> }
export type Room = 'board' | 'post' | 'mine' | 'milestones' | 'disputes' | 'finished';
/** Runs something that changes the records, reads them again, then says what happened. */
export type Act = (fn: () => Promise<string | void>) => Promise<boolean>;
/** What a new notice starts from. */
export interface Draft { title?: string; brief?: string; kind?: string; level?: string; size?: string | null; links?: string[]; steps?: string[]; advisory?: Commission['advisory'] }
export interface RoomProps { w: BoardData; act: Act; busy: boolean; open: (id: string | null) => void; at: string | null; go: (r: Room) => void; post: (d: Draft) => void; draft: Draft | null }

export async function run<T = { commission: Commission }>(action: string, input: Record<string, unknown> = {}, domain = 'bounties'): Promise<T> {
  // The board says what went wrong beside the work, so the site-wide pop-up stays quiet.
  const r = await lensRun({ domain, action, input, inlineError: true });
  if (!r.data?.ok) { const d = r.data as { message?: string; error?: string; code?: string } | undefined; throw Object.assign(new Error(d?.message || d?.error || 'That did not work. Try again.'), { code: d?.code }); }
  return r.data.result as T;
}

export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
export const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
export const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const moment = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
export const dueText = (c: Pick<Commission, 'due' | 'late' | 'status'>) => (!c.due ? 'No date' : ['finished', 'cancelled'].includes(c.status) ? `Was due ${day(c.due)}` : c.late ? `Past its date, ${day(c.due)}` : c.due === today() ? 'Due today' : `Due ${day(c.due)}`);
export const STATUS: Record<Status, string> = { open: 'Open', claimed: 'Claimed', in_review: 'In review', finished: 'Finished', cancelled: 'Taken down' };
export const live = (c: Commission) => ['open', 'claimed', 'in_review'].includes(c.status);

/** Uploads each file to the person's own private storage, then hands all of them over at once. If that fails, every file is taken back. */
export const keepAll = (files: File[], hand: (ids: string[]) => Promise<unknown>, ids: string[] = []): Promise<unknown> => (files.length ? keepFile(files[0], files[0].name.replace(/\.[^.]+$/, '') || 'File', (id) => keepAll(files.slice(1), hand, [...ids, id]), 'commission') : hand(ids));

export function Panel({ title, aside, children, className }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }) { return <section className={`${css.panel} ${className || ''}`} aria-label={title}><header><h2>{title}</h2>{aside}</header>{children}</section>; }
export function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) { return <label className={css.field} data-wide={wide || undefined}><span>{label}{hint && <small> {hint}</small>}</span>{children}</label>; }
export function Choose({ options, value, onChange, blank }: { options: Record<string, string>; value: string; onChange: (v: string) => void; blank?: string }) { return <select value={value} onChange={(e) => onChange(e.target.value)}>{blank !== undefined && <option value="">{blank}</option>}{Object.entries(options).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>; }

/** Something that cannot be taken back asks once more, in place. `why` asks for a reason too. */
export function Sure({ label, yes, onYes, busy, why, danger }: { label: string; yes: string; onYes: (why: string) => void; busy: boolean; why?: string; danger?: boolean }) {
  const [sure, setSure] = useState(false);
  const [words, setWords] = useState('');
  if (!sure) return <button type="button" className={css.link} onClick={() => setSure(true)}>{label}</button>;
  return (
    <form className={css.sure} aria-label={label} onSubmit={(e) => { e.preventDefault(); onYes(words); setSure(false); setWords(''); }}>
      {why && <Field label={why} wide><input value={words} maxLength={600} required onChange={(e) => setWords(e.target.value)} /></Field>}
      <button type="submit" className={danger === false ? css.main : css.danger} disabled={busy}>{yes}</button><button type="button" className={css.link} onClick={() => setSure(false)}>Never mind</button>
    </form>
  );
}

export function Files({ files, onPick, label = 'Add files' }: { files: File[]; onPick: (f: File[]) => void; label?: string }) {
  const [bad, setBad] = useState('');
  return (
    <div className={css.pick}>
      <label className={css.btn}>{label}<input className={css.sr} type="file" multiple accept={FILE_TYPES.join(',')} onChange={(e) => { const all = [...(e.target.files || [])]; e.target.value = ''; const fine = all.filter((f) => FILE_TYPES.includes(f.type)); setBad(fine.length < all.length ? 'Only PDFs and pictures can be added. Use a link for anything else.' : ''); onPick([...files, ...fine].slice(0, 8)); }} /></label>
      {files.map((f, i) => <span key={`${f.name}${i}`} className={css.chip}>{f.name}<button type="button" aria-label={`Leave out ${f.name}`} onClick={() => onPick(files.filter((_, j) => j !== i))}>×</button></span>)}
      {bad ? <small role="alert">{bad}</small> : !files.length && <small>PDF or pictures</small>}
    </div>
  );
}
export function FileList({ files, onRemove }: { files: StoredFile[]; onRemove?: (f: StoredFile) => void }) {
  if (!files.length) return null;
  return <ul className={css.files}>{files.map((f) => <li key={f.id}><a href={f.url} target="_blank" rel="noopener noreferrer">
    {/* eslint-disable-next-line @next/next/no-img-element -- a private file shared between two people */}
    {f.mime?.startsWith('image/') ? <img src={f.url} alt="" loading="lazy" /> : <i aria-hidden>PDF</i>}<span>{f.name}</span></a>{onRemove && <button type="button" className={css.link} aria-label={`Remove ${f.name}`} onClick={() => onRemove(f)}>Remove</button>}</li>)}</ul>;
}
export function Link({ href }: { href: string }) { return <a href={href} target="_blank" rel="noopener noreferrer nofollow ugc">{href.replace(/^https?:\/\/(www\.)?/, '').slice(0, 70)}</a>; }

/** Words back and forth, newest last. */
export function Talk({ said, onSay, busy, label, empty, onTake }: { said: Said[]; onSay?: (body: string) => Promise<boolean>; busy: boolean; label: string; empty: string; onTake?: (m: Said) => void }) {
  const [body, setBody] = useState('');
  const send = async (e: FormEvent) => { e.preventDefault(); if (onSay && body.trim() && await onSay(body)) setBody(''); };
  return (
    <div className={css.talk}>
      {said.length ? <ol>{said.map((m) => <li key={m.id} data-mine={m.mine || undefined}><b>{m.mine ? 'You' : m.name}{m.fromPoster && !m.mine ? <small> posted this</small> : null}</b><p>{m.body}</p><small>{moment(m.at)}{m.mine && onTake && <> <button type="button" className={css.link} onClick={() => onTake(m)}>Remove</button></>}</small></li>)}</ol> : <p className={css.note}>{empty}</p>}
      {onSay && <form onSubmit={send}><textarea aria-label={label} placeholder={label} rows={2} maxLength={1500} value={body} onChange={(e) => setBody(e.target.value)} /><button type="submit" className={css.btn} disabled={busy || !body.trim()}>Send</button></form>}
    </div>
  );
}

const next = (c: Commission) => (c.disputed ? 'Disagreement open' : c.role === 'poster' && c.asks.length ? `${many(c.asks.length, 'person', 'people')} asked` : c.status === 'claimed' ? `${c.role === 'worker' ? 'You are' : `${c.worker} is`} on it` : c.status === 'in_review' ? 'Work handed in' : c.status === 'finished' ? `Done by ${c.role === 'worker' ? 'you' : c.worker}` : c.asked ? 'You asked to do it' : c.pick === 'ask' ? 'Poster chooses' : null);
/** A printed card on the board. It drops into place when the work has just moved. */
const SEEN = new Map<string, string>();
export function Card({ c, on, onOpen }: { c: Commission; on: boolean; onOpen: () => void }) {
  // A card is rebuilt when it changes column, so where it was last seen is kept outside it.
  const [moved, setMoved] = useState(() => (SEEN.has(c.id) ? SEEN.get(c.id) !== c.status : c.role === 'poster' && Date.now() - Date.parse(c.createdAt) < 15_000));
  useEffect(() => { if (SEEN.has(c.id) && SEEN.get(c.id) !== c.status) setMoved(true); SEEN.set(c.id, c.status); }, [c.id, c.status]);
  const spot = useRef<HTMLLIElement>(null);
  useEffect(() => { if (!moved) return; if (window.innerWidth > 900) spot.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); const t = setTimeout(() => setMoved(false), 1500); return () => clearTimeout(t); }, [moved]);
  const word = next(c);
  return (
    <li ref={spot} className={css.card} data-kind={c.kind} data-moved={moved || undefined} style={{ '--hang': `${([...c.id].reduce((n, x) => (n * 31 + x.charCodeAt(0)) % 997, 7) % 13 - 6) / 10}deg` } as CSSProperties}>
      <button type="button" aria-pressed={on} onClick={onOpen}>
        <span className={css.tab}>{c.kindName}{c.seenBy === 'invited' && ', invited only'}</span>
        <strong>{c.title}</strong>
        <span className={css.brief}>{c.brief}</span>
        <span className={css.foot}><span>{c.role === 'poster' ? 'Yours' : c.poster}</span><span data-late={(c.late && live(c)) || undefined}>{c.due ? dueText(c) : c.sizeName || c.levelName}</span></span>
        {word && <span className={css.state}>{word}</span>}
      </button>
    </li>
  );
}
