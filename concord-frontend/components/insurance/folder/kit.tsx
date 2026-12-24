'use client';

/** The pieces every page of the Policy Folder shares. */
import { useRef, useState, type ReactNode } from 'react';
import { Briefcase, Car, FileQuestion, HeartPulse, Home, KeyRound, PawPrint, Plane, Shield, Umbrella, type LucideIcon } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import css from './folder.module.css';

export interface StoredFile { mediaId: string; name: string; mime: string | null; size: number | null }
export interface Doc { id: string; title: string; kind: string; url: string | null; file?: StoredFile | null; source: string; createdAt?: string; policyId?: string }
export interface CoverLine { label: string; limit: number | null; deductible: number | null }
export interface Term { effectiveDate: string | null; renewalDate: string | null; annualPremium: number | null; policyNumber?: string }
export interface Policy {
  id: string; carrier: string; policyNumber: string; kind: string | null; status: string; userStatus?: string | null; effectiveDate: string | null; renewalDate: string | null; daysUntilRenewal: number | null;
  annualPremium: number | null; premiumEvery?: string | null; nextPayment?: string | null; deductible: number | null; liabilityLimit: number | null; insuredName: string | null; covers?: CoverLine[]; terms?: Term[];
  claimsPhone?: string | null; website?: string | null; agentName?: string | null; agentPhone?: string | null; agentEmail?: string | null; notes?: string | null; calendar?: { eventId: string; date: string } | null;
}
export interface ClaimItem { name: string; amount: number | null; assetId: string | null }
export interface Claim {
  id: string; policyId: string; policyNumber: string | null; carrier: string; description: string; kind: string | null; status: string; incidentDate: string | null; submittedDate: string | null; claimAmount: number | null; payoutAmount: number | null;
  outcomeNote: string | null; claimNumber?: string | null; adjuster?: string | null; adjusterPhone?: string | null; items?: ClaimItem[]; files?: Doc[]; notes?: { text: string; at: string }[]; checklist: Record<string, boolean>;
}
export interface Reminder { id: string; title: string; dueDate: string | null; done: boolean; daysUntil: number | null; policyId: string | null }
export interface Payment { id: string; policyId: string; amount: number; date: string; method: string | null }
export interface Beneficiary { id: string; policyId: string; name: string; relationship: string | null; sharePct: number | null }
export interface Asset { id: string; name: string; kind: string; value: number | null; policyId: string | null; serialNumber: string | null; room?: string | null; boughtOn?: string | null; files?: Doc[]; from?: { product: string } }
export interface Renewal { policyId: string; daysUntil: number; renewalDate: string; reminderRecorded: boolean }
export interface Folder {
  today: string; currency: string | null; policies: Policy[]; documents: Doc[]; missingDocuments: { policyId: string }[]; claims: Claim[]; reminders: Reminder[]; renewals: Renewal[]; nextRenewal: Renewal | null;
  payments: Payment[]; beneficiaries: Beneficiary[]; assets: Asset[];
  totals: { yearlyPremium: number; policiesRunning: number; policiesPriced: number; paidThisYear: number; belongings: number; belongingsUncovered: number };
}

export async function run<T = Record<string, unknown>>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensRun('insurance', action, input);
  if (!r.data?.ok) { const d = r.data as { message?: string; error?: string } | undefined; throw new Error(d?.message || d?.error || 'That did not work. Try again.'); }
  return r.data.result as T;
}

export type Room = 'cover' | 'policies' | 'claims' | 'documents' | 'belongings' | 'renewals';
/** Where to go, and what to open there: a policy or claim id, or 'new'. */
export type Go = (room: Room, open?: string, about?: string) => void;
/** Runs something that changes the folder, reads the folder again, then says what happened. */
export type Act = (fn: () => Promise<string | void>) => Promise<boolean>;
export interface PageProps { f: Folder; fmt: (n: number) => string; act: Act; busy: boolean; go: Go; open: string | null; about: string | null }

export const KINDS: Record<string, [string, LucideIcon]> = {
  auto: ['Car', Car], home: ['Home', Home], renters: ['Renters', KeyRound], health: ['Health', HeartPulse], life: ['Life', Shield], pet: ['Pet', PawPrint], travel: ['Travel', Plane], umbrella: ['Umbrella', Umbrella], business: ['Business', Briefcase],
};
export const kindName = (k: string | null) => (k && KINDS[k]?.[0]) || 'Other';
export function KindIcon({ kind, size = 18 }: { kind: string | null; size?: number }) { const I = (kind && KINDS[kind]?.[1]) || FileQuestion; return <I size={size} aria-hidden />; }
export const EVERY: Record<string, [string, number]> = { monthly: ['a month', 12], quarterly: ['a quarter', 4], semiannual: ['every six months', 2], annual: ['a year', 1] };
const STATUS: Record<string, [string, string]> = { active: ['Running', 'good'], expired: ['Ended', 'bad'], not_yet_started: ['Not yet started', 'wait'], dates_unrecorded: ['No dates yet', 'wait'], lapsed: ['Lapsed', 'bad'], cancelled: ['Cancelled', 'off'], pending: ['Waiting', 'wait'] };
export function Stamp({ status }: { status: string }) { const [word, tone] = STATUS[status] || STATUS.dates_unrecorded; return <span className={css.stamp} data-tone={tone}>{word}</span>; }

export const day = (iso: string | null | undefined, today?: string) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: today && iso.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric', timeZone: 'UTC' }) : '');
export const shift = (iso: string, days: number) => new Date(Date.parse(iso) + days * 86400000).toISOString().slice(0, 10);
export const yearOn = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.toISOString().slice(0, 10); };
export function renews(days: number | null) {
  if (days == null) return 'No renewal date yet';
  if (days === 0) return 'Renews today';
  if (days > 0) return `Renews in ${days} ${days === 1 ? 'day' : 'days'}`;
  return `Ended ${-days} ${days === -1 ? 'day' : 'days'} ago`;
}
export const tel = (v: string) => `tel:${v.replace(/[^\d+*#,]/g, '')}`;

export function Sheet({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return <section className={css.sheet} aria-label={title}><header><h2>{title}</h2>{aside}</header>{children}</section>;
}
export function Field({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) { return <label className={css.field} data-wide={wide || undefined}>{label}{children}</label>; }
export function PolicyPick({ label = 'Policy', policies, value, onChange, empty }: { label?: string; policies: Policy[]; value: string; onChange: (id: string) => void; empty?: string }) {
  return <Field label={label}><select value={value} onChange={(e) => onChange(e.target.value)}>{empty !== undefined && <option value="">{empty}</option>}{policies.map((p) => <option key={p.id} value={p.id}>{p.carrier}, {kindName(p.kind).toLowerCase()} ({p.policyNumber})</option>)}</select></Field>;
}
/** Removing asks once more, in place. */
export function Remove({ what, onYes, busy, label = 'Remove' }: { what: string; onYes: () => void; busy: boolean; label?: string }) {
  const [sure, setSure] = useState(false);
  if (!sure) return <button type="button" className={css.link} aria-label={`${label} ${what}`} onClick={() => setSure(true)}>{label}</button>;
  return <span className={css.row}><button type="button" className={css.danger} disabled={busy} aria-label={`Yes, remove ${what}`} onClick={() => { setSure(false); onYes(); }}>Yes, remove</button><button type="button" className={css.link} onClick={() => setSure(false)}>Keep</button></span>;
}

export function saveFile(name: string, rows: (string | number | null | undefined)[][]) {
  // A leading = + - @ would run as a formula when the file is opened in a spreadsheet.
  const cell = (v: string | number | null | undefined) => (typeof v === 'number' ? String(v) : `"${(/^[=+\-@\t]/.test(v || '') ? `'${v}` : v || '').replace(/"/g, '""')}"`);
  const url = URL.createObjectURL(new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

const csrf = (): Record<string, string> => { const m = document.cookie.match(/csrf_token=([^;]+)/); return m ? { 'X-CSRF-Token': decodeURIComponent(m[1]) } : {}; };
const TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'];

/** Sends a PDF or photo to the person's own private storage, then lets `keep` record it. If recording fails the file is taken back. */
export async function keepFile(file: File, title: string, keep: (mediaId: string) => Promise<unknown>) {
  if (!TYPES.includes(file.type)) throw new Error('Choose a PDF or a photo (JPEG, PNG, WebP or GIF).');
  const q = new URLSearchParams({ title, filename: file.name, mediaType: file.type.startsWith('image/') ? 'image' : 'document', privacy: 'private', tier: 'regular', tags: 'insurance' });
  let res: Response;
  try { res = await fetch(`/api/media/upload-raw?${q}`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': file.type, ...csrf() }, body: file }); }
  catch { throw new Error('The upload was interrupted. Check your connection and try again.'); }
  const body = (await res.json().catch(() => ({}))) as { mediaDTU?: { id?: string }; error?: string; message?: string };
  const id = body.mediaDTU?.id;
  if (!res.ok || !id) throw new Error(res.status === 413 ? 'That file is too large to upload.' : body.message || body.error || 'The upload failed. Try again.');
  try { await keep(id); }
  catch (e) { await fetch(`/api/media/${id}`, { method: 'DELETE', credentials: 'include', headers: csrf() }).catch(() => {}); throw e; }
}

export const docHref = (d: Doc) => (d.file ? `/api/media/${encodeURIComponent(d.file.mediaId)}/stream` : d.url || null);
export function DocName({ d }: { d: Doc }) {
  const href = docHref(d);
  const pic = d.file?.mime?.startsWith('image/');
  return (
    <span className={css.doc}>
      {/* eslint-disable-next-line @next/next/no-img-element -- a private file from the person's own storage */}
      {pic && href ? <img src={href} alt="" loading="lazy" /> : <i aria-hidden>{d.file ? 'PDF' : d.url ? 'Link' : 'Note'}</i>}
      <span>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{d.title}</a> : <b>{d.title}</b>}{!href && <small>Written down only, no file</small>}{d.file?.size ? <small>{d.file.size > 1e6 ? `${(d.file.size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(d.file.size / 1000))} KB`}</small> : null}</span>
    </span>
  );
}

/** Add a file or a link to a policy, a claim or a belonging. */
export function AddDoc({ owner, id, act, busy, photo }: { owner: 'policy' | 'claim' | 'asset'; id: string; act: Act; busy: boolean; photo?: boolean }) {
  const pick = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState(false);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const add = (more: Record<string, unknown>) => run(`${owner}-document-add`, { [`${owner}Id`]: id, ...more });
  const files = (list: FileList | null) => {
    const all = [...(list || [])];
    if (all.length) void act(async () => { for (const x of all) { const name = x.name.replace(/\.[^.]+$/, '').slice(0, 120) || 'File'; await keepFile(x, name, (mediaId) => add({ title: name, mediaId })); } return all.length === 1 ? 'File added. Only you can open it.' : `${all.length} files added. Only you can open them.`; });
    if (pick.current) pick.current.value = '';
  };
  return (
    <div className={css.row}>
      <button type="button" className={css.btn} disabled={busy} onClick={() => pick.current?.click()}>{photo ? 'Add photos or a PDF' : 'Add a PDF or photo'}</button>
      <input ref={pick} type="file" hidden multiple accept={TYPES.join(',')} aria-label="Choose files" onChange={(e) => files(e.target.files)} />
      {!link ? <button type="button" className={css.link} onClick={() => setLink(true)}>Add a link</button> : (
        <form className={css.row} onSubmit={(e) => { e.preventDefault(); void act(async () => { await add({ title, url }); setTitle(''); setUrl(''); setLink(false); return 'Link added.'; }); }}>
          <input aria-label="Name of the document" placeholder="Name" required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
          <input aria-label="Web address" type="url" placeholder="https://" required value={url} onChange={(e) => setUrl(e.target.value)} />
          <button type="submit" className={css.main} disabled={busy}>Add link</button><button type="button" className={css.link} onClick={() => setLink(false)}>Cancel</button>
        </form>
      )}
    </div>
  );
}
export function DocList({ docs, owner, id, act, busy }: { docs: Doc[]; owner: 'policy' | 'claim' | 'asset'; id: string; act: Act; busy: boolean }) {
  if (!docs.length) return null;
  return <ul className={css.lines}>{docs.map((d) => <li key={d.id} className={css.split2}><DocName d={d} /><Remove what={d.title} busy={busy} onYes={() => void act(async () => { await run(`${owner}-document-delete`, { [`${owner}Id`]: id, id: d.id }); return `${d.title} removed.`; })} /></li>)}</ul>;
}
