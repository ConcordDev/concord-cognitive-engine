'use client';

/** The pieces every room of the Sealed Envelope shares. */
import { useState, type ReactNode } from 'react';
import { lensRun } from '@/lib/api/client';
import css from './envelope.module.css';

export interface Person { id: string; name: string; group: string; contact: string | null; checked: boolean; onConcord: boolean; username: string | null }
export interface Paper { id: string; title: string; where: string | null; url: string | null; gathered: boolean; from: string | null; file: { name: string; mime: string | null; size: number | null; url: string } | null }
export interface Letter { id: string; title: string; to: string[]; sealedAt: string; versions: number; length: number }
export interface Keeper { id: string; name: string; relationship: string | null; status: 'asked' | 'accepted' | 'declined'; askedAt: string; answeredAt: string | null }
export interface Claim { status: 'asking' | 'waiting' | 'checking' | 'opened'; at: string; by: string; note: string | null; agreed: string[]; needed: number; opensAt: string | null; openedAt: string | null; accountUsedAt: string | null }
export interface Envelope { id: string; people: Person[]; documents: Paper[]; letters: Letter[]; keepers: Keeper[]; need: 'one' | 'all'; waitDays: number; claim: Claim | null; review: string | null; inCalendar: boolean; next: { room: Room; text: string } | null; history: { text: string; name: string; at: string }[]; updatedAt: string }
export interface Other { envelopeId: string; owner: string; keeper: { status: Keeper['status']; relationship: string | null } | null; waitDays: number; claim: Claim | null; youSaidSo: boolean; opened: boolean; letters: { id: string; title: string; forYou: boolean; passTo: string[]; read: boolean }[]; people: Person[]; documents: Paper[] }
export interface Data { envelope: Envelope; others: Other[]; lettersReady: boolean; email: boolean; waits: number[] }
export type Room = 'plan' | 'people' | 'documents' | 'wishes' | 'review' | 'others';
/** Runs something that changes the envelope, shows it as it now is, then says what happened. */
export type Act = (fn: () => Promise<Data>, said?: string) => Promise<boolean>;
export interface RoomProps { w: Data; act: Act; busy: boolean; go: (r: Room) => void }

export async function run<T = Data>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun({ domain: 'insurance', action: `envelope-${action}`, input, inlineError: true });
  if (!r.data?.ok) { const d = r.data as { message?: string; error?: string } | undefined; throw new Error(d?.message || d?.error || 'That did not work. Try again.'); }
  return r.data.result as T;
}

export const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
export const list = (names: string[]) => (names.length < 2 ? names[0] || '' : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
/** A day someone picked is the same day everywhere. A moment is shown in the reader's own time. */
export const day = (when: string) => new Date(when.length === 10 ? `${when}T00:00:00Z` : when).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric', ...(when.length === 10 ? { timeZone: 'UTC' } : {}) });
export const accepted = (e: Envelope) => e.keepers.filter((k) => k.status === 'accepted');
export const saveText = (name: string, words: string) => { const url = URL.createObjectURL(new Blob([words], { type: 'text/plain' })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); URL.revokeObjectURL(url); };

export function Panel({ title, aside, children, note }: { title: string; aside?: ReactNode; children: ReactNode; note?: string }) { return <section className={css.panel} aria-label={title}><header><h2>{title}</h2>{aside}</header>{note && <p className={css.note}>{note}</p>}{children}</section>; }
export function Field({ label, hint, children, wide }: { label: string; hint?: string; children: ReactNode; wide?: boolean }) { return <label className={css.field} data-wide={wide || undefined}><span>{label}{hint && <small> {hint}</small>}</span>{children}</label>; }

/** Something that cannot be taken back asks once more, in place. */
export function Sure({ label, ask, yes, onYes, busy, plain }: { label: string; ask?: string; yes: string; onYes: () => void; busy: boolean; plain?: boolean }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className={css.link} disabled={busy} onClick={() => setSure(true)}>{label}</button>;
  return <span className={css.sure} role="group" aria-label={label}>{ask && <span>{ask}</span>}<button type="button" className={plain ? css.main : css.danger} disabled={busy} onClick={() => { setSure(false); onYes(); }}>{yes}</button><button type="button" className={css.link} onClick={() => setSure(false)}>Never mind</button></span>;
}

export function PaperLine({ d, children }: { d: Paper; children?: ReactNode }) {
  return (
    <div className={css.about}>
      <strong>{d.title}</strong>
      {d.where && <span>{d.where}</span>}
      {(d.file || d.url) && <span className={css.links}>{d.file && <a href={d.file.url} target="_blank" rel="noopener noreferrer">{d.file.name}</a>}{d.url && <a href={d.url} target="_blank" rel="noopener noreferrer nofollow">{d.url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)}</a>}</span>}
      {children}
    </div>
  );
}
/** A letter, unlocked for reading. */
export function Sheet({ title, words, from, onClose, children }: { title: string; words: string; from?: string; onClose: () => void; children?: ReactNode }) {
  return <article className={css.sheet} aria-label={title}><header><h2>{title}</h2><button type="button" className={css.link} onClick={onClose}>Close</button></header>{from && <p className={css.from}>From {from}</p>}<p className={css.words}>{words}</p>{children}</article>;
}
