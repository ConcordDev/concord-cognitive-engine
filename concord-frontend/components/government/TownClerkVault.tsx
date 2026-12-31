'use client';

import Link from 'next/link';

/**
 * Government — The Town Clerk's Vault (approved concept, 2026-12-22). Municipal record-book vault: archival paper, vault-green
 * spines with gilt labels, brass index tabs, deep civic green sole
 * action. Practice space — nothing here is filed with any agency;
 * register stamps derive from real practice-record status and counts
 * reconcile to the register total.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { PaymentsPanel } from './PaymentsPanel';
import './town-clerk-vault.css';

const GREEN = 'var(--tcv-green)';
const BRASS = 'var(--tcv-brass)';
const INK = 'var(--tcv-ink)';
const ROOMS = ['Oversight', 'Congress', '311/Permits', 'Case Files', 'Open Data'] as const;
type Room = (typeof ROOMS)[number];

function ConfirmButton({ question, onConfirm, children, className, disabled, ...rest }:
  { question: string; onConfirm: () => unknown; children: React.ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span role="alertdialog" aria-label={question} className="inline-flex flex-wrap items-center gap-2 text-sm font-semibold">
        {question}
        <button type="button" disabled={disabled} className={className} onClick={() => { setAsking(false); void onConfirm(); }}>{children}</button>
        <button type="button" className={className} onClick={() => setAsking(false)}>Keep</button>
      </span>
    );
  }
  return <button {...rest} type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>{children}</button>;
}


const panel = 'rounded-2xl border border-[color:var(--tcv-line)] bg-[color:var(--tcv-card)] p-4 shadow-sm';
const input = 'min-h-11 w-full rounded-lg border border-[color:var(--tcv-line-2)] bg-[color:var(--tcv-field)] px-3 py-2 text-[14px] text-[color:var(--tcv-ink)] placeholder:text-[color:var(--tcv-hint)]';
const primary = 'min-h-11 rounded-lg px-5 py-2.5 text-sm font-extrabold text-[color:var(--tcv-on-green)] disabled:opacity-50';
const ghost = 'min-h-11 rounded-lg border border-[color:var(--tcv-green-50)] px-4 py-2 text-sm font-bold text-[color:var(--tcv-green)] disabled:opacity-50';
const smallGhost = 'min-h-11 rounded-lg border border-[color:var(--tcv-green-40)] px-3 py-1.5 text-[13px] font-bold text-[color:var(--tcv-green)] disabled:opacity-50';

async function run(action: string, input: Record<string, unknown> = {}) {
  const res = await lensRun({ domain: 'government', action, input, inlineError: true } as never);
  if (!res.data?.ok) {
    throw new Error(res.data?.message || res.data?.error || `${action} failed`);
  }
  return res.data.result as Record<string, any>;
}
const fmtDate = (v?: string | null) => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v).slice(0, 10)
    : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};
const money = (v: unknown) => `$${Number(v || 0).toFixed(2)}`;
// Strict numeric parsing: "" / "40abc" never coerce to 0 / NaN.
function strictNum(v: string): number | null {
  const t = v.trim();
  if (!/^-?(0|[1-9]\d*)(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
// External-source refusals are shown plainly: never echo env-var names,
// private IPs, hostnames or raw upstream bodies into the register.
function plainExternalError(msg: unknown): string {
  const m = String(msg || '');
  if (/env var|API_KEY|not configured/i.test(m)) return 'not configured on this server (an operator API key is required). Nothing is invented in its place.';
  if (/private|resolves to|ECONN|ETIMEDOUT|fetch failed|network|hostname/i.test(m)) return 'the source could not be reached from this server just now. Nothing is invented in its place.';
  return m.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '[address]').slice(0, 240);
}
function download(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
function StampChip({ stamp }: { stamp: string }) {
  const cls = stamp === 'In review' ? 'bg-[color:var(--tcv-green-wash-2)] text-[color:var(--tcv-green)]'
    : stamp === 'Waiting on you' ? 'bg-[color:var(--tcv-brass-wash)] text-[color:var(--tcv-brass-ink)]'
    : stamp === 'Closed' ? 'bg-[color:var(--tcv-stone-2)] text-[color:var(--tcv-ink-3)]'
    : 'bg-[color:var(--tcv-stone)] text-[color:var(--tcv-ink-2)]';
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px] font-bold ${cls}`}>
    <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" />{stamp}</span>;
}

export function TownClerkVault() {
  const [board, setBoard] = useState<any>(null);
  const [tab, setTab] = useState<Room>('Case Files');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState('');
  const [external, setExternal] = useState<Record<string, any>>({});
  const [foia, setFoia] = useState({ agency: '', subject: '', body: '' });
  const [sr, setSr] = useState({ category: 'pothole', description: '', address: '', lat: '', lng: '', priority: 'medium' });
  const [srStatus, setSrStatus] = useState<Record<string, string>>({});
  const [srDept, setSrDept] = useState<Record<string, string>>({});
  const [dept, setDept] = useState({ name: '', shortCode: '', head: '' });
  const [rule, setRule] = useState({ category: 'pothole', departmentId: '' });
  const [permit, setPermit] = useState({ applicantName: '', applicantEmail: '', kind: 'fence', description: '', siteAddress: '', feeUsd: '0' });
  const [denyReason, setDenyReason] = useState('');
  const [insp, setInsp] = useState({ permitId: '', kind: 'framing', date: '', inspectorName: '' });
  const [fine, setFine] = useState({ payerName: '', reason: '', amountUsd: '', caseNumber: '' });
  const [asset, setAsset] = useState({ kind: 'streetlight', label: '', lat: '', lng: '', condition: 'good' });
  const [maintWork, setMaintWork] = useState('');
  const [repsQuery, setRepsQuery] = useState('');
  const [billTopic, setBillTopic] = useState('');
  const [adv, setAdv] = useState({ billId: '', billTitle: '', stance: 'support', channel: 'comment', message: '', representative: '' });
  const [meeting, setMeeting] = useState({ title: '', body: 'city_council', scheduledAt: '', location: '', agenda: '' });
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const [voter, setVoter] = useState({ fullName: '', residentialAddress: '', dateOfBirth: '', stateCode: '', partyPreference: 'unaffiliated', mailInRequested: false });
  const [electionState, setElectionState] = useState('');
  const [pollAddress, setPollAddress] = useState('');
  const [budgetYear, setBudgetYear] = useState(String(new Date().getFullYear() - 1));
  const [coords, setCoords] = useState({ lat: '', lng: '' });
  const [sub, setSub] = useState({ subjectKind: 'permit', subjectId: '', channel: 'email', contact: '' });
  const [docForm, setDocForm] = useState({ title: '', category: 'application_form', bodyText: '' });
  const [sign, setSign] = useState({ signerName: '', signerEmail: '', typedSignature: '' });
  const [dataQuery, setDataQuery] = useState('');
  const [importText, setImportText] = useState('');

  const load = useCallback(async () => {
    try {
      const b = await run('vault-board');
      setBoard(b);
      return b;
    } catch (e) {
      const msg = e instanceof Error ? e.message : '';
      if (/guest|sign up|sign in/i.test(msg)) {
        // Signed-out visitors get the honest empty register, not a
        // stuck loading sheet. Signed-in failures still surface.
        const empty = { viewer: { signedIn: false }, register: [],
          queue: { received: 0, inReview: 0, waiting: 0, closed: 0, closedThisWeek: 0, total: 0 },
          counts: {}, books: {}, departments: [], routingRules: [], serviceRequests: [],
          permits: [], inspections: [], assets: [], fines: [], payments: [], meetings: [],
          advocacy: [], documents: [], notifications: [], foia: [], registration: null };
        setBoard(empty);
        return empty;
      }
      throw e;
    }
  }, []);
  useEffect(() => {
    load().catch((e) => setError(e instanceof Error ? e.message : 'Vault could not be opened.'));
  }, [load]);
  const dirty = Boolean(foia.subject || foia.body || sr.description || permit.description
    || fine.reason || docForm.bodyText || importText.trim() || meeting.title);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function act(fn: () => Promise<any>, note?: string) {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (r?.board) setBoard(r.board); else await load();
      setNotice(r?.note || note || 'Logged — practice copy.');
      return r;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not save.');
      return null;
    } finally { setBusy(false); }
  }
  async function externalLoad(key: string, fn: () => Promise<any>) {
    setBusy(true); setError('');
    try {
      const r = await fn();
      setExternal((x) => ({ ...x, [key]: r }));
      return r;
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Source unavailable.';
      setExternal((x) => ({ ...x, [key]: { error: msg } }));
      return null;
    } finally { setBusy(false); }
  }

  const register: any[] = board?.register || [];
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return register;
    return register.filter((e) => [e.recordNo, e.title, e.subtitle, e.kind, e.stamp]
      .join(' ').toLowerCase().includes(q));
  }, [register, search]);
  const pageSize = 7;
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const selected = register.find((e) => e.id === selectedId) || pageRows[0] || null;
  const queue = board?.queue || { received: 0, inReview: 0, waiting: 0, closed: 0, closedThisWeek: 0, total: 0 };
  const counts = board?.counts || {};
  const books = board?.books || {};

  if (!board) {
    return <section aria-label="Government Town Clerk Vault" className="tcv-root rounded-3xl bg-[color:var(--tcv-paper)] p-6 text-[color:var(--tcv-ink)]">
      <p className="font-serif text-xl">Opening the vault register…</p>
      {error && <p role="alert" className="mt-2 text-sm font-bold text-red-800">{error}</p>}
    </section>;
  }

  const bookRows: { spine: string; title: string; hint: string; count: number; room: Room }[] = [
    { spine: 'FOIA', title: 'FOIA drafts', hint: 'Drafts only — never sent from here', count: books.foia || 0, room: 'Oversight' },
    { spine: 'CONGRESS', title: 'Advocacy actions', hint: 'Your recorded calls, comments & letters', count: books.advocacy || 0, room: 'Congress' },
    { spine: '311', title: '311 requests', hint: 'Practice service requests by topic', count: books.requests311 || 0, room: '311/Permits' },
    { spine: 'PERMITS', title: 'Permits', hint: 'Practice permit desk', count: books.permits || 0, room: '311/Permits' },
    { spine: 'CASE FILES', title: 'Case files', hint: 'Open register, right page', count: books.caseFiles || 0, room: 'Case Files' },
    { spine: 'OPEN DATA', title: 'Documents', hint: 'Practice forms & datasets', count: books.documents || 0, room: 'Open Data' },
  ];

  return (
    <section aria-label="Government Town Clerk Vault"
      className="tcv-root rounded-3xl bg-[color:var(--tcv-paper)] p-3 text-[color:var(--tcv-ink)] sm:p-5 [&_h3]:font-serif">
      <nav aria-label="Vault rooms" className="flex flex-wrap items-center gap-1 border-b border-[color:var(--tcv-line)] pb-3">
        {ROOMS.map((r) => (
          <button key={r} type="button" onClick={() => setTab(r)}
            aria-current={tab === r ? 'page' : undefined}
            className={`min-h-11 rounded-t-lg px-4 py-2 font-serif text-[17px] ${tab === r
              ? 'border-b-[3px] font-black text-[color:var(--tcv-green)]' : 'text-[color:var(--tcv-ink-2)] hover:text-[color:var(--tcv-green)]'}`}
            style={tab === r ? { borderColor: GREEN } : undefined}>{r}</button>
        ))}
        <span className="ml-auto font-mono text-[12px] text-[color:var(--tcv-mute)]">
          {counts.register || 0} register entries · {counts.unreadNotifications || 0} unread notices
        </span>
      </nav>

      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-[color:var(--tcv-line-2)] bg-[color:var(--tcv-card-2)] px-4 py-3">
        <p className="min-w-0 flex-1 text-[15px]">
          <strong>Practice space — not an official government site. Nothing here is filed with any agency.</strong>{' '}
          <span className="opacity-80">Prepare here, then review and send it yourself on the official site.</span>
        </p>
        <span aria-label="Sandbox stamp"
          className="rotate-[-4deg] rounded border-[3px] border-[color:var(--tcv-green)] px-3 py-1 font-mono text-sm font-black tracking-widest text-[color:var(--tcv-green)] opacity-80">
          SANDBOX</span>
      </div>
      {!board.viewer?.signedIn && (
        <p role="alert" className="mt-3 rounded-xl bg-[color:var(--tcv-brass-wash)] px-4 py-3 text-sm font-bold">
          Sign in to keep practice records. The register below is empty for signed-out visitors — nothing is invented to fill it.
        </p>
      )}
      {notice && <p role="status" className="mt-3 rounded-xl bg-[color:var(--tcv-field-2)] px-4 py-2.5 text-sm font-bold">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-xl bg-[color:var(--tcv-brass-wash)] px-4 py-2.5 text-sm font-bold text-[color:var(--tcv-brass-ink)]">{error}</p>}

      {tab === 'Case Files' && (
        <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid overflow-hidden rounded-[20px] border-[6px] border-[color:var(--tcv-green-deep)] bg-[color:var(--tcv-card)] shadow-lg lg:grid-cols-[340px_minmax(0,1fr)]">
            <div className="border-b border-[color:var(--tcv-line)] p-5 lg:border-b-0 lg:border-r">
              <h3 className="text-[26px] font-black leading-tight">Index of record books</h3>
              <p className="mt-1 text-sm opacity-75">Bound volumes, kept in order. Counts are your practice records only.</p>
              <label className="mt-4 block">
                <span className="sr-only">Search the records</span>
                <input aria-label="Search the records" className={input} value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                  placeholder="Search the records" />
              </label>
              <div className="mt-3 divide-y divide-[color:var(--tcv-line-3)]">
                {bookRows.map((b) => (
                  <button key={b.title} type="button" onClick={() => setTab(b.room)}
                    className={`flex w-full items-center gap-3 rounded-lg px-2 py-3 text-left ${b.room === 'Case Files' ? 'bg-[color:var(--tcv-green-wash)]' : 'hover:bg-[color:var(--tcv-paper)]'}`}>
                    <span aria-hidden className="flex h-14 w-8 shrink-0 items-center justify-center rounded-sm bg-[color:var(--tcv-green-deep)] font-mono text-[9px] font-black tracking-widest text-[color:var(--tcv-label)] [writing-mode:vertical-rl]">
                      {b.spine}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-serif text-[17px] font-bold">{b.title}
                        {b.room === 'Case Files' && <span className="ml-2 rounded-full bg-[color:var(--tcv-green-wash-2)] px-2 py-0.5 text-[11px] font-bold text-[color:var(--tcv-green)]">You are here</span>}
                      </span>
                      <span className="block text-[13px] opacity-70">{b.hint}</span>
                    </span>
                    <span className="font-mono text-[15px]">{b.count}</span>
                  </button>
                ))}
              </div>
              <p className="mt-4 text-center text-[13px] italic opacity-70">
                Volumes are shelved A to Z. Counts update when a book is closed.</p>
            </div>

            <div className="relative min-w-0 p-5">
              <div className="flex flex-wrap items-start gap-3">
                <div className="min-w-0 flex-1">
                  <h3 className="text-[30px] font-black leading-tight">Case register{' '}
                    <span className="align-middle rounded-full bg-[color:var(--tcv-green-wash-2)] px-2.5 py-1 text-[12px] font-bold text-[color:var(--tcv-green)]">Case Files</span>
                  </h3>
                  <p className="text-sm opacity-75">Ruled register · Newest first · practice copies only</p>
                </div>
                <span aria-label="Logged practice copy stamp"
                  className="rotate-[-6deg] rounded border-[3px] border-[color:var(--tcv-rust)] px-3 py-1 text-center font-mono text-[12px] font-black leading-tight text-[color:var(--tcv-rust)] opacity-80">
                  LOGGED —<br />practice copy</span>
              </div>

              <p className="mt-4 font-serif text-[19px]">
                <strong className="text-[26px]">{queue.inReview}</strong> in review ·{' '}
                <strong className="text-[26px]">{queue.waiting}</strong> waiting on you ·{' '}
                <strong className="text-[26px]">{queue.closedThisWeek}</strong> closed this week
                <span className="ml-2 text-[13px] opacity-70">
                  (of {queue.total} register entries: {queue.received} received · {queue.inReview} in review · {queue.waiting} waiting · {queue.closed} closed)
                </span>
              </p>
              <div aria-hidden className="mt-2 flex h-2 overflow-hidden rounded-full bg-[color:var(--tcv-stone)]">
                {queue.total > 0 && <>
                  <span style={{ width: `${(queue.inReview / queue.total) * 100}%`, backgroundColor: GREEN }} />
                  <span style={{ width: `${(queue.waiting / queue.total) * 100}%`, backgroundColor: BRASS }} />
                  <span style={{ width: `${(queue.closed / queue.total) * 100}%`, backgroundColor: '#A79E83' }} />
                  <span style={{ width: `${(queue.received / queue.total) * 100}%`, backgroundColor: '#D8CFB4' }} />
                </>}
              </div>

              {filtered.length === 0 ? (
                <div className="mt-6 rounded-xl border border-dashed border-[color:var(--tcv-line-2)] p-6 text-center">
                  <p className="font-serif text-xl font-bold">No case entries yet.</p>
                  <p className="mt-1 text-sm opacity-75">
                    {search ? 'No practice record matches that search.' :
                      'Prepare a 311 request, draft a FOIA request, or apply for a practice permit — each becomes a ruled line here.'}
                  </p>
                  <button type="button" className={`${primary} mt-4`} style={{ backgroundColor: GREEN }}
                    onClick={() => setTab('311/Permits')}>Prepare my 311 request</button>
                </div>
              ) : (
                <>
                  <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-b border-[color:var(--tcv-line-2)] pb-1 font-mono text-[11px] uppercase tracking-wider opacity-60 sm:grid-cols-[112px_minmax(0,1fr)_auto_90px]">
                    <span className="hidden sm:block">Record No.</span><span>Case</span><span>Status</span>
                    <span className="hidden text-right sm:block">Date</span>
                  </div>
                  <ul className="divide-y divide-[color:var(--tcv-line-3)]">
                    {pageRows.map((e) => (
                      <li key={e.kind + e.id}>
                        <button type="button" onClick={() => setSelectedId(e.id)}
                          aria-label={`Select ${e.recordNo} ${e.title}`}
                          className={`grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-md px-2 py-3 text-left sm:grid-cols-[112px_minmax(0,1fr)_auto_90px] ${selected?.id === e.id ? 'bg-[color:var(--tcv-brass-wash-70)] shadow-[inset_4px_0_0_#B08A3C]' : 'hover:bg-[color:var(--tcv-paper)]'}`}>
                          <span className="hidden break-all font-mono text-[12.5px] sm:block">
                            {e.overdue && <span aria-label="Overdue flag" className="mr-1 text-red-700">⚑</span>}
                            {e.recordNo}</span>
                          <span className="min-w-0">
                            <span className="block break-words font-serif text-[16.5px] font-bold leading-snug">
                              {e.flag && <span className="mr-1.5 rounded bg-red-100 px-1.5 py-0.5 text-[12px] font-black text-red-800">{e.flag}</span>}
                              {e.title}</span>
                            <span className="block truncate text-[13px] opacity-70">{e.subtitle}</span>
                            <span className="block font-mono text-[11.5px] opacity-60 sm:hidden">{e.recordNo} · {fmtDate(e.date)}</span>
                          </span>
                          <StampChip stamp={e.stamp} />
                          <span className={`hidden text-right text-[13.5px] sm:block ${e.overdue ? 'font-black text-red-800' : ''}`}>{fmtDate(e.date)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                    <span>Showing {filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–{Math.min(filtered.length, safePage * pageSize)} of {filtered.length}
                      {search ? ` matching “${search}”` : ''} · Sorted by date</span>
                    <span className="ml-auto flex items-center gap-2">
                      <button type="button" className={smallGhost} disabled={safePage <= 1}
                        onClick={() => setPage(safePage - 1)}>Previous page</button>
                      <span className="font-mono">Page {safePage} of {pages}</span>
                      <button type="button" className={smallGhost} disabled={safePage >= pages}
                        onClick={() => setPage(safePage + 1)}>Next page</button>
                    </span>
                  </div>
                  {selected && (
                    <div className="mt-4 rounded-xl border border-[color:var(--tcv-line-2)] bg-[color:var(--tcv-card-2)] p-4">
                      <p className="font-mono text-[12px] uppercase tracking-wider opacity-60">
                        Selected · {selected.recordNo} · raw status {String(selected.rawStatus).replace(/_/g, ' ')}</p>
                      <p className="mt-1 font-serif text-xl font-black">{selected.title}</p>
                      <p className="mt-1 text-sm">{selected.detail}</p>
                      <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                        <StampChip stamp={selected.stamp} />
                        {selected.flag && <span className="rounded bg-red-100 px-2 py-1 text-[12px] font-black text-red-800">{selected.flag}</span>}
                        <span className="opacity-70">Logged {fmtDate(selected.date)} — practice copy, not filed.</span>
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          <aside className="space-y-4">
            <div className={panel}>
              <h3 className="text-[22px] font-black">Next step</h3>
              <p className="mt-1 text-sm">Start a new 311 request in plain language. Prepare it here first.</p>
              <button type="button" className={`${primary} mt-3 w-full`} style={{ backgroundColor: GREEN }}
                onClick={() => setTab('311/Permits')}>Prepare my 311 request →</button>
              <p className="mt-2 text-[13px] opacity-80">
                You will review and send it yourself on the official site — nothing is filed here.</p>
            </div>
            <div className={panel}>
              <h3 className="text-[20px] font-black">Oversight snapshot</h3>
              <div className="mt-2 grid grid-cols-2 divide-x divide-[color:var(--tcv-line)] text-center">
                <p><span className="block font-serif text-[34px] font-black">{queue.inReview + queue.waiting + queue.received}</span>
                  <span className="text-[13px]">Open practice entries</span></p>
                <p><span className="block font-serif text-[34px] font-black">{queue.closedThisWeek}</span>
                  <span className="text-[13px]">Closed this week</span></p>
              </div>
              <p className="mt-2 text-[12.5px] opacity-70">Source: your practice register above ({queue.total} entries). Not agency caseload figures.</p>
              <button type="button" className={`${smallGhost} mt-2`} onClick={() => setTab('Oversight')}>Open Oversight</button>
            </div>
            <div className={panel}>
              <h3 className="text-[20px] font-black">Congress tracker</h3>
              {board.advocacy?.length ? board.advocacy.slice(0, 3).map((a: any) => (
                <p key={a.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-mono text-[12px]">{a.billId}</span>
                  <span className="min-w-0 flex-1 truncate">{a.billTitle || a.message || a.channel}</span>
                  <span className="rounded-full bg-[color:var(--tcv-green-wash)] px-2 py-0.5 text-[12px] font-bold text-[color:var(--tcv-green)]">{a.stance}</span>
                </p>
              )) : <p className="mt-1 text-sm opacity-75">No advocacy actions recorded yet. Live bills load from Congress.gov in the Congress room when configured.</p>}
              <button type="button" className={`${smallGhost} mt-2`} onClick={() => setTab('Congress')}>Open Congress</button>
            </div>
            <div className={panel}>
              <h3 className="text-[20px] font-black">Open Data</h3>
              <p className="mt-1 text-sm">{counts.documents || 0} practice document(s) on the shelf.
                Dataset search reads data.gov when this server is configured; nothing is invented when it is not.</p>
              <button type="button" className={`${smallGhost} mt-2`} onClick={() => setTab('Open Data')}>Open datasets & documents</button>
            </div>
          </aside>
        </div>
      )}

      {tab === 'Oversight' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <form className={panel} onSubmit={async (e) => { e.preventDefault();
            const r = await act(() => run('foia-create', foia), 'FOIA draft logged — practice copy, not sent to the agency.');
            if (r) setFoia({ agency: '', subject: '', body: '' }); }}>
            <h3 className="text-[22px] font-black">FOIA drafts ({counts.foia || 0})</h3>
            <p className="mt-1 text-sm opacity-80">Draft a records request here. It is <strong>not sent</strong> — file it yourself through the agency&apos;s official channel.</p>
            <div className="mt-3 grid gap-2">
              <input aria-label="FOIA agency" required className={input} value={foia.agency}
                onChange={(e) => setFoia({ ...foia, agency: e.target.value })} placeholder="Agency" />
              <input aria-label="FOIA subject" required className={input} value={foia.subject}
                onChange={(e) => setFoia({ ...foia, subject: e.target.value })} placeholder="Subject" />
              <textarea aria-label="FOIA body" required className={input} rows={3} value={foia.body}
                onChange={(e) => setFoia({ ...foia, body: e.target.value })} placeholder="Records requested…" />
            </div>
            <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: GREEN }}>Save FOIA draft</button>
            {(board.foia || []).map((f: any) => (
              <p key={f.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                <strong>{f.subject}</strong><span className="opacity-70">{f.agency} · draft {fmtDate(f.submittedAt)} · not sent</span>
                <ConfirmButton question={`Delete FOIA draft ${f.subject}?`} className="ml-auto font-bold underline" disabled={busy}
                  aria-label={`Delete FOIA draft ${f.subject}`}
                  onConfirm={() => void act(() => run('foia-delete', { id: f.id }), 'FOIA draft removed.')}>Delete</ConfirmButton>
              </p>
            ))}
          </form>

          <div className={panel}>
            <h3 className="text-[22px] font-black">Federal spending snapshot</h3>
            <p className="mt-1 text-sm opacity-80">USAspending.gov budget functions, loaded on request with source and fiscal year. State/local budgets are not centrally aggregated — no hardcoded tables.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input aria-label="Budget fiscal year" className={`${input} max-w-[160px]`} value={budgetYear}
                onChange={(e) => setBudgetYear(e.target.value)} inputMode="numeric" />
              <button type="button" disabled={busy} className={ghost}
                onClick={() => { const y = strictNum(budgetYear);
                  if (y === null || !Number.isInteger(y)) { setError('Budget fiscal year must be a whole year.'); return; }
                  void externalLoad('budget', () => run('budget-breakdown', { scope: 'federal', year: y })); }}>
                Load federal spending</button>
            </div>
            {external.budget?.error && <p className="mt-2 text-sm font-bold text-[color:var(--tcv-brass-ink)]">{plainExternalError(external.budget.error)}</p>}
            {external.budget?.categories && (
              <div className="mt-3">
                <p className="text-sm font-bold">FY{external.budget.year} · total ${Number(external.budget.totalBillions).toFixed(1)}B · source {external.budget.source}
                  {external.budget.note ? ` · ${external.budget.note}` : ''}</p>
                {external.budget.categories.slice(0, 8).map((c: any) => (
                  <p key={c.name} className="mt-1 flex flex-wrap gap-2 border-b border-[color:var(--tcv-line-3)] py-1 text-sm">
                    <span className="min-w-0 flex-1">{c.name}</span>
                    <span className="font-mono">${Number(c.amountBillions).toFixed(1)}B · {Number(c.pctOfTotal).toFixed(1)}%</span>
                    <span className="font-mono opacity-70">{c.yoyChangePct == null ? 'YoY —' : `YoY ${Number(c.yoyChangePct).toFixed(1)}%`}</span>
                  </p>
                ))}
              </div>
            )}
            <h3 className="mt-6 text-[22px] font-black">Weather & civic alerts (NWS)</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              <input aria-label="Alert latitude" className={`${input} max-w-[140px]`} value={coords.lat}
                onChange={(e) => setCoords({ ...coords, lat: e.target.value })} />
              <input aria-label="Alert longitude" className={`${input} max-w-[140px]`} value={coords.lng}
                onChange={(e) => setCoords({ ...coords, lng: e.target.value })} />
              <button type="button" disabled={busy} className={ghost}
                onClick={() => { const la = strictNum(coords.lat); const ln = strictNum(coords.lng);
                  if (la === null || ln === null || la < -90 || la > 90 || ln < -180 || ln > 180) {
                    setError('Alert latitude and longitude must be numbers (lat -90 to 90, lng -180 to 180).'); return; }
                  void externalLoad('alerts', () => run('alerts-current', { lat: la, lng: ln })); }}>
                Load NWS alerts</button>
            </div>
            {external.alerts && (external.alerts.alerts?.length
              ? external.alerts.alerts.map((a: any) => (
                <p key={a.id} className="mt-2 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                  <strong>{a.title}</strong> · {a.severity} · {a.area} · source {a.source} · expires {fmtDate(a.expiresAt)}</p>))
              : <p className="mt-2 text-sm">{external.alerts.error
                ? `NWS alerts unavailable right now — ${plainExternalError(external.alerts.error)}`
                : `No active NWS alerts at ${coords.lat}, ${coords.lng} (source: NWS, checked just now).`}</p>)}
          </div>

          <div className={panel}>
            <h3 className="text-[22px] font-black">Notices ({counts.unreadNotifications || 0} unread)</h3>
            <p className="mt-1 text-sm opacity-80">In-vault notices from your practice records. Subscriptions record a contact preference here — the vault itself sends no email or SMS.</p>
            {(board.notifications || []).slice(0, 8).map((n: any) => (
              <p key={n.id} className={`mt-2 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-sm ${n.read ? 'bg-[color:var(--tcv-paper)] opacity-70' : 'bg-[color:var(--tcv-green-wash)]'}`}>
                <span className="min-w-0 flex-1">{n.message} <span className="opacity-60">· {fmtDate(n.createdAt)}</span></span>
                {!n.read && <button type="button" className="font-bold underline" disabled={busy}
                  aria-label={`Mark notice read ${n.message}`}
                  onClick={() => void act(() => run('notifications-mark-read', { id: n.id }), 'Notice marked read.')}>Mark read</button>}
              </p>
            ))}
            {!(board.notifications || []).length && <p className="mt-2 text-sm opacity-75">No notices yet — status changes on practice permits and 311 requests log one here.</p>}
            <button type="button" disabled={busy} className={`${smallGhost} mt-3`}
              onClick={() => void act(() => run('notifications-mark-read', {}), 'All notices marked read.')}>Mark all read</button>
            <form className="mt-4 grid gap-2 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault();
              await act(() => run('notifications-subscribe', sub), 'Subscription recorded in the vault — nothing is sent from here.'); }}>
              <select aria-label="Subscription subject kind" className={input} value={sub.subjectKind}
                onChange={(e) => setSub({ ...sub, subjectKind: e.target.value })}>
                <option value="permit">Permit</option><option value="service_request">311 request</option>
                <option value="fine">Fine</option><option value="court_case">Court case</option>
              </select>
              <input aria-label="Subscription subject id" required className={input} value={sub.subjectId}
                onChange={(e) => setSub({ ...sub, subjectId: e.target.value })} placeholder="Record id" />
              <select aria-label="Subscription channel" className={input} value={sub.channel}
                onChange={(e) => setSub({ ...sub, channel: e.target.value })}>
                <option value="email">Email preference</option><option value="sms">SMS preference</option><option value="both">Both</option>
              </select>
              <input aria-label="Subscription contact" required className={input} value={sub.contact}
                onChange={(e) => setSub({ ...sub, contact: e.target.value })} placeholder="Contact (stored, not messaged)" />
              <button type="submit" disabled={busy} className={ghost}>Record subscription</button>
            </form>
          </div>

          <form className={panel} onSubmit={async (e) => { e.preventDefault();
            const la = strictNum(asset.lat); const ln = strictNum(asset.lng);
            if (la === null || ln === null || la < -90 || la > 90 || ln < -180 || ln > 180) {
              setError('Asset latitude and longitude must be numbers (lat -90 to 90, lng -180 to 180).'); return; }
            const r = await act(() => run('assets-add', { ...asset, lat: la, lng: ln }), 'Asset logged in the practice register.');
            if (r) setAsset({ ...asset, label: '', lat: '', lng: '' }); }}>
            <h3 className="text-[22px] font-black">Town assets ({counts.assets || 0})</h3>
            <p className="mt-1 text-sm opacity-80">Streetlights, hydrants, signs — your practice inventory, not a city asset system.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <select aria-label="Asset kind" className={input} value={asset.kind}
                onChange={(e) => setAsset({ ...asset, kind: e.target.value })}>
                {['streetlight', 'hydrant', 'sign', 'road_segment', 'park_bench', 'bus_stop', 'trash_can', 'traffic_signal', 'manhole']
                  .map((k) => <option key={k} value={k}>{k.replace(/_/g, ' ')}</option>)}
              </select>
              <input aria-label="Asset label" className={input} value={asset.label}
                onChange={(e) => setAsset({ ...asset, label: e.target.value })} placeholder="Label" />
              <input aria-label="Asset latitude" required className={input} value={asset.lat}
                onChange={(e) => setAsset({ ...asset, lat: e.target.value })} placeholder="Latitude" />
              <input aria-label="Asset longitude" required className={input} value={asset.lng}
                onChange={(e) => setAsset({ ...asset, lng: e.target.value })} placeholder="Longitude" />
              <select aria-label="Asset condition" className={input} value={asset.condition}
                onChange={(e) => setAsset({ ...asset, condition: e.target.value })}>
                {['good', 'fair', 'poor', 'broken'].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: GREEN }}>Log asset</button>
            <input aria-label="Maintenance work" className={`${input} mt-4`} value={maintWork}
              onChange={(e) => setMaintWork(e.target.value)} placeholder="Maintenance work to log against an asset below" />
            {(board.assets || []).map((a: any) => (
              <p key={a.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                <strong>{a.label || a.kind}</strong>
                <span className={a.condition === 'broken' || a.condition === 'poor' ? 'font-black text-red-800' : 'opacity-70'}>
                  {a.kind.replace(/_/g, ' ')} · {a.condition} · {(a.maintenanceLog || []).length} maintenance entr{(a.maintenanceLog || []).length === 1 ? 'y' : 'ies'}</span>
                <button type="button" className="ml-auto font-bold underline" disabled={busy || !maintWork.trim()}
                  aria-label={`Log maintenance for ${a.label || a.kind}`}
                  onClick={() => void act(() => run('assets-log-maintenance', { id: a.id, work: maintWork }), 'Maintenance logged.')}>Log maintenance</button>
                <ConfirmButton question={`Delete asset ${a.label || a.kind}?`} className="font-bold underline" disabled={busy}
                  aria-label={`Delete asset ${a.label || a.kind}`}
                  onConfirm={() => void act(() => run('assets-delete', { id: a.id }), 'Asset removed.')}>Delete</ConfirmButton>
              </p>
            ))}
          </form>
        </div>
      )}

      {tab === 'Congress' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[22px] font-black">Representatives & bills</h3>
            <p className="mt-1 text-sm opacity-80">Live from api.congress.gov when this server has a key; otherwise the refusal is shown plainly and nobody is invented.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input aria-label="Address or ZIP" className={`${input} min-w-[200px] flex-1`} value={repsQuery}
                onChange={(e) => setRepsQuery(e.target.value)} placeholder="Address or ZIP (state resolved)" />
              <button type="button" disabled={busy} className={ghost}
                onClick={() => void externalLoad('reps', () => run('representatives-find', { address: repsQuery }))}>
                Find representatives</button>
            </div>
            {external.reps?.error && <p className="mt-2 text-sm font-bold text-[color:var(--tcv-brass-ink)]">Representatives unavailable: {plainExternalError(external.reps.error)}</p>}
            {external.reps?.representatives && (
              <div className="mt-2">
                <p className="text-sm font-bold">{external.reps.total} current federal member(s) for {external.reps.state} · source {external.reps.source}</p>
                {external.reps.representatives.slice(0, 12).map((m: any) => (
                  <p key={m.bioguideId || m.name} className="mt-1 border-b border-[color:var(--tcv-line-3)] py-1 text-sm">
                    <strong>{m.name}</strong> · {m.office} · {m.partyName || m.party}
                    {m.district ? ` · district ${m.district}` : ''} · term {m.termStart || '—'}–{m.termEnd || '—'}</p>
                ))}
                <p className="mt-1 text-[12.5px] opacity-70">{external.reps.notes}</p>
              </div>
            )}
            <div className="mt-5 flex flex-wrap gap-2">
              <input aria-label="Bill topic" className={`${input} min-w-[200px] flex-1`} value={billTopic}
                onChange={(e) => setBillTopic(e.target.value)} placeholder="Bill topic filter (optional)" />
              <button type="button" disabled={busy} className={ghost}
                onClick={() => void externalLoad('bills', () => run('bills-list', { topic: billTopic, limit: 10 }))}>
                Load recent bills</button>
            </div>
            {external.bills?.error && <p className="mt-2 text-sm font-bold text-[color:var(--tcv-brass-ink)]">Bills unavailable: {plainExternalError(external.bills.error)}</p>}
            {external.bills?.bills && (
              <div className="mt-2">
                <p className="text-sm font-bold">{external.bills.bills.length} shown of {external.bills.total} · source {external.bills.source}</p>
                {external.bills.bills.map((b: any) => (
                  <p key={b.billId} className="mt-1 border-b border-[color:var(--tcv-line-3)] py-1 text-sm">
                    <span className="font-mono text-[12px]">{b.type} {b.number}</span> <strong>{b.title}</strong>
                    <span className="block opacity-70">{b.originChamber || ''} · latest: {b.latestAction || '—'} {b.latestActionDate ? `(${b.latestActionDate})` : ''}</span>
                  </p>
                ))}
              </div>
            )}
          </div>

          <form className={panel} onSubmit={async (e) => { e.preventDefault();
            const r = await act(() => run('advocacy-record', adv), 'Advocacy action recorded in your register — nothing was sent to Congress from here.');
            if (r) setAdv({ ...adv, message: '' }); }}>
            <h3 className="text-[22px] font-black">Advocacy log ({counts.advocacy || 0})</h3>
            <p className="mt-1 text-sm opacity-80">Record a call, comment, email or letter <em>you</em> made. The vault sends nothing; tally counts only your recorded actions.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <input aria-label="Advocacy bill id" required className={input} value={adv.billId}
                onChange={(e) => setAdv({ ...adv, billId: e.target.value })} placeholder="Bill id, e.g. HR1234-119" />
              <input aria-label="Advocacy bill title" className={input} value={adv.billTitle}
                onChange={(e) => setAdv({ ...adv, billTitle: e.target.value })} placeholder="Bill title" />
              <select aria-label="Advocacy stance" className={input} value={adv.stance}
                onChange={(e) => setAdv({ ...adv, stance: e.target.value })}>
                <option value="support">Support</option><option value="oppose">Oppose</option><option value="comment">Comment</option>
              </select>
              <select aria-label="Advocacy channel" className={input} value={adv.channel}
                onChange={(e) => setAdv({ ...adv, channel: e.target.value })}>
                <option value="comment">Comment</option><option value="call">Call</option>
                <option value="email">Email</option><option value="letter">Letter</option>
              </select>
              <input aria-label="Advocacy representative" className={input} value={adv.representative}
                onChange={(e) => setAdv({ ...adv, representative: e.target.value })} placeholder="Representative (optional)" />
              <input aria-label="Advocacy message" className={input} value={adv.message}
                onChange={(e) => setAdv({ ...adv, message: e.target.value })} placeholder="Message / notes" />
            </div>
            <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: GREEN }}>Record advocacy action</button>
            {(board.advocacy || []).map((a: any) => (
              <p key={a.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                <span className="font-mono text-[12px]">{a.billId}</span>
                <strong>{a.stance}</strong><span className="opacity-70">via {a.channel} · {fmtDate(a.contactedAt)}{a.representative ? ` · ${a.representative}` : ''}</span>
                <ConfirmButton question={`Delete advocacy ${a.billId}?`} className="ml-auto font-bold underline" disabled={busy}
                  aria-label={`Delete advocacy ${a.billId}`}
                  onConfirm={() => void act(() => run('advocacy-delete', { id: a.id }), 'Advocacy record removed.')}>Delete</ConfirmButton>
              </p>
            ))}
          </form>

          <form className={panel} onSubmit={async (e) => { e.preventDefault();
            const r = await act(() => run('meetings-schedule', {
              ...meeting, scheduledAt: new Date(meeting.scheduledAt).toISOString(),
              agenda: meeting.agenda.split(',').map((x) => x.trim()).filter(Boolean),
            }), 'Meeting logged in the practice register — not an official notice.');
            if (r) setMeeting({ title: '', body: 'city_council', scheduledAt: '', location: '', agenda: '' }); }}>
            <h3 className="text-[22px] font-black">Meetings & hearings ({counts.meetings || 0})</h3>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <input aria-label="Meeting title" required className={input} value={meeting.title}
                onChange={(e) => setMeeting({ ...meeting, title: e.target.value })} placeholder="Meeting title" />
              <select aria-label="Meeting body" className={input} value={meeting.body}
                onChange={(e) => setMeeting({ ...meeting, body: e.target.value })}>
                {['city_council', 'planning_commission', 'school_board', 'zoning_board', 'budget_committee', 'public_hearing', 'special_session', 'other']
                  .map((b) => <option key={b} value={b}>{b.replace(/_/g, ' ')}</option>)}
              </select>
              <input aria-label="Meeting date and time" required type="datetime-local" className={input} value={meeting.scheduledAt}
                onChange={(e) => setMeeting({ ...meeting, scheduledAt: e.target.value })} />
              <input aria-label="Meeting location" className={input} value={meeting.location}
                onChange={(e) => setMeeting({ ...meeting, location: e.target.value })} placeholder="Location" />
              <input aria-label="Meeting agenda" className={`${input} sm:col-span-2`} value={meeting.agenda}
                onChange={(e) => setMeeting({ ...meeting, agenda: e.target.value })} placeholder="Agenda items, comma separated" />
            </div>
            <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: GREEN }}>Log meeting</button>
            {(board.meetings || []).map((m: any) => (
              <div key={m.id} className="mt-3 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <strong>{m.title}</strong>
                  <span className="opacity-70">{String(m.body).replace(/_/g, ' ')} · {fmtDate(m.scheduledAt)}{m.location ? ` · ${m.location}` : ''} · {(m.agenda || []).length} agenda item(s)</span>
                </p>
                {m.minutes
                  ? <p className="mt-1">Minutes: {m.minutes}</p>
                  : <div className="mt-2 flex flex-wrap gap-2">
                      <input aria-label={`Minutes for ${m.title}`} className={`${input} min-w-[200px] flex-1`}
                        value={minutes[m.id] || ''} onChange={(e) => setMinutes({ ...minutes, [m.id]: e.target.value })}
                        placeholder="Minutes text" />
                      <button type="button" className={smallGhost} disabled={busy || !(minutes[m.id] || '').trim()}
                        onClick={() => void act(() => run('meetings-publish-minutes', { id: m.id, minutes: minutes[m.id] }),
                          'Minutes published in the practice register.')}>Publish minutes</button>
                    </div>}
                <p className="mt-2 flex flex-wrap gap-3">
                  <button type="button" className="font-bold underline" disabled={busy}
                    aria-label={`Add ${m.title} to Calendar`}
                    onClick={() => void act(() => run('vault-calendar', { meetingId: m.id }))}>Add hearing to Calendar</button>
                  <ConfirmButton question={`Delete meeting ${m.title}?`} className="font-bold underline" disabled={busy}
                    aria-label={`Delete meeting ${m.title}`}
                    onConfirm={() => void act(() => run('meetings-delete', { id: m.id }), 'Meeting removed.')}>Delete</ConfirmButton>
                </p>
              </div>
            ))}
          </form>

          <div className={panel}>
            <h3 className="text-[22px] font-black">Elections & voter practice record</h3>
            <p className="mt-1 text-sm opacity-80">
              Election dates and polling places load live from Google Civic when configured — no hardcoded calendar.
              The registration below is a <strong>practice record only</strong>: do not enter a real date of birth or home
              address, and nothing is submitted to election officials. Register for real at vote.gov / your state site.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input aria-label="Election state code" className={`${input} max-w-[110px]`} value={electionState}
                onChange={(e) => setElectionState(e.target.value.toUpperCase())} maxLength={2} />
              <button type="button" disabled={busy} className={ghost}
                onClick={() => void externalLoad('elections', () => run('elections-upcoming', { stateCode: electionState }))}>
                Load elections</button>
              <input aria-label="Polling address" className={`${input} min-w-[200px] flex-1`} value={pollAddress}
                onChange={(e) => setPollAddress(e.target.value)} placeholder="Address for polling lookup" />
              <button type="button" disabled={busy} className={ghost}
                onClick={() => void externalLoad('polling', () => run('polling-place-lookup', { address: pollAddress }))}>
                Find polling place</button>
            </div>
            {external.elections?.error && <p className="mt-2 text-sm font-bold text-[color:var(--tcv-brass-ink)]">Elections unavailable: {plainExternalError(external.elections.error)}</p>}
            {external.elections?.elections && (
              <p className="mt-2 text-sm">{external.elections.total} election(s) · source {external.elections.source}
                {external.elections.elections.slice(0, 6).map((e: any) => (
                  <span key={e.id} className="block border-b border-[color:var(--tcv-line-3)] py-1"><strong>{e.name}</strong> · {e.electionDay}</span>))}
              </p>
            )}
            {external.polling?.error && <p className="mt-2 text-sm font-bold text-[color:var(--tcv-brass-ink)]">Polling lookup unavailable: {plainExternalError(external.polling.error)}</p>}
            {external.polling?.pollingLocations && (
              <p className="mt-2 text-sm">Source {external.polling.source}
                {external.polling.pollingLocations.map((p: any, i: number) => (
                  <span key={i} className="block border-b border-[color:var(--tcv-line-3)] py-1">
                    <strong>{p.name}</strong> · {p.line1}, {p.city} {p.state} {p.zip} {p.pollingHours}</span>))}
                {!external.polling.pollingLocations.length && <span className="block">No polling locations returned for that address.</span>}
              </p>
            )}
            {board.registration ? (
              <div className="mt-4 rounded-lg bg-[color:var(--tcv-green-wash)] px-3 py-3 text-sm">
                <p><strong>Practice registration on file</strong> · {board.registration.stateCode} · status {board.registration.status}
                  · logged {fmtDate(board.registration.submittedAt)} · mail-in {board.registration.mailInRequested ? 'requested (practice)' : 'not requested'}.
                  Name, address and date of birth are never shown in the register or export.</p>
                <ConfirmButton question={"Withdraw and remove this practice registration?"} disabled={busy} className={`${smallGhost} mt-2`}
                  onConfirm={() => void act(() => run('voter-registration-withdraw', {}), 'Practice registration withdrawn and removed.')}>
                  Withdraw practice registration</ConfirmButton>
              </div>
            ) : (
              <form className="mt-4 grid gap-2 sm:grid-cols-2" onSubmit={async (e) => { e.preventDefault();
                await act(() => run('voter-registration-submit', voter),
                  'Practice registration logged — NOT submitted to election officials.'); }}>
                <input aria-label="Voter full name" required className={input} value={voter.fullName}
                  onChange={(e) => setVoter({ ...voter, fullName: e.target.value })} placeholder="Full name (practice)" />
                <input aria-label="Voter residential address" required className={input} value={voter.residentialAddress}
                  onChange={(e) => setVoter({ ...voter, residentialAddress: e.target.value })} placeholder="Residential address (practice — not real)" />
                <input aria-label="Voter date of birth" required type="date" className={input} value={voter.dateOfBirth}
                  onChange={(e) => setVoter({ ...voter, dateOfBirth: e.target.value })} />
                <input aria-label="Voter state code" required className={input} value={voter.stateCode} maxLength={2}
                  onChange={(e) => setVoter({ ...voter, stateCode: e.target.value.toUpperCase() })} placeholder="State" />
                <label className="flex min-h-11 items-center gap-2 text-sm font-bold">
                  <input type="checkbox" aria-label="Mail-in ballot practice" checked={voter.mailInRequested}
                    onChange={(e) => setVoter({ ...voter, mailInRequested: e.target.checked })} />
                  Mail-in ballot (practice)</label>
                <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: GREEN }}>
                  Save practice registration</button>
              </form>
            )}
          </div>
        </div>
      )}

      {tab === '311/Permits' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <form className={panel} onSubmit={async (e) => { e.preventDefault();
            const la = strictNum(sr.lat); const ln = strictNum(sr.lng);
            if (la === null || ln === null || la < -90 || la > 90 || ln < -180 || ln > 180) {
              setError('311 latitude and longitude must be numbers (lat -90 to 90, lng -180 to 180).'); return; }
            const r = await act(() => run('service-requests-create', {
              ...sr, lat: la, lng: ln,
            }), '311 request prepared and logged — practice copy. Review and send it yourself on the official 311 site; nothing was filed here.');
            if (r) setSr({ ...sr, description: '', address: '' }); }}>
            <h3 className="text-[22px] font-black">Prepare my 311 request</h3>
            <p className="mt-1 text-sm opacity-80">
              Plain-language practice request — <strong>not a filing with your city or county 311</strong>.
              Coordinates are required so the practice record names a real place; routing rules below can auto-assign it.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <select aria-label="311 category" className={input} value={sr.category}
                onChange={(e) => setSr({ ...sr, category: e.target.value })}>
                {['pothole', 'streetlight_out', 'graffiti', 'trash_missed', 'tree_down', 'noise_complaint', 'abandoned_vehicle', 'sidewalk_damage', 'traffic_signal', 'water_leak', 'illegal_dumping', 'park_maintenance', 'animal_control', 'other']
                  .map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
              </select>
              <select aria-label="311 priority" className={input} value={sr.priority}
                onChange={(e) => setSr({ ...sr, priority: e.target.value })}>
                {['low', 'medium', 'high', 'urgent'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <input aria-label="311 description" required className={`${input} sm:col-span-2`} value={sr.description}
                onChange={(e) => setSr({ ...sr, description: e.target.value })} placeholder="What needs attention?" />
              <input aria-label="311 address" className={`${input} sm:col-span-2`} value={sr.address}
                onChange={(e) => setSr({ ...sr, address: e.target.value })} placeholder="Street address / nearest corner" />
              <input aria-label="311 latitude" required className={input} value={sr.lat}
                onChange={(e) => setSr({ ...sr, lat: e.target.value })} placeholder="Latitude" />
              <input aria-label="311 longitude" required className={input} value={sr.lng}
                onChange={(e) => setSr({ ...sr, lng: e.target.value })} placeholder="Longitude" />
            </div>
            <button type="submit" disabled={busy} className={`${primary} mt-3 w-full`} style={{ backgroundColor: GREEN }}>
              Prepare my 311 request</button>
            <p className="mt-2 text-[13px] opacity-80">You will review and send it yourself on the official site — nothing is filed here.</p>
            {(board.serviceRequests || []).map((r: any) => (
              <div key={r.id} className="mt-3 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[12px]">{r.referenceNumber}</span>
                  <strong>{r.description}</strong>
                  <span className="opacity-70">{String(r.category).replace(/_/g, ' ')} · {String(r.status).replace(/_/g, ' ')}
                    {r.assignedDepartmentName ? ` · ${r.assignedDepartmentName}` : ' · unassigned'} · {r.priority}</span>
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <select aria-label={`Status for ${r.referenceNumber}`} className={`${input} max-w-[190px]`}
                    value={srStatus[r.id] || r.status}
                    onChange={(e) => setSrStatus({ ...srStatus, [r.id]: e.target.value })}>
                    {['submitted', 'assigned', 'in_progress', 'needs_more_info', 'closed_resolved', 'closed_duplicate', 'closed_invalid']
                      .map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
                  </select>
                  <button type="button" className={smallGhost} disabled={busy}
                    aria-label={`Update status ${r.referenceNumber}`}
                    onClick={() => void act(() => run('service-requests-update-status',
                      { id: r.id, status: srStatus[r.id] || r.status }), `Practice request ${r.referenceNumber} status logged.`)}>Update status</button>
                  <select aria-label={`Department for ${r.referenceNumber}`} className={`${input} max-w-[190px]`}
                    value={srDept[r.id] || ''} onChange={(e) => setSrDept({ ...srDept, [r.id]: e.target.value })}>
                    <option value="">Department…</option>
                    {(board.departments || []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  </select>
                  <button type="button" className={smallGhost} disabled={busy || !srDept[r.id]}
                    aria-label={`Assign ${r.referenceNumber}`}
                    onClick={() => void act(() => run('service-requests-assign',
                      { id: r.id, departmentId: srDept[r.id] }), `Practice request ${r.referenceNumber} assigned.`)}>Assign</button>
                  <ConfirmButton question={`Delete ${r.referenceNumber}?`} className="min-h-11 px-2 font-bold underline" disabled={busy}
                    aria-label={`Delete ${r.referenceNumber}`}
                    onConfirm={() => void act(() => run('service-requests-delete', { id: r.id }), 'Practice 311 request removed.')}>Delete</ConfirmButton>
                </div>
              </div>
            ))}
          </form>

          <div className="space-y-4">
            <form className={panel} onSubmit={async (e) => { e.preventDefault();
              const r = await act(() => run('departments-add', dept), 'Department logged in the practice register.');
              if (r) setDept({ name: '', shortCode: '', head: '' }); }}>
              <h3 className="text-[22px] font-black">Departments & routing ({counts.departments || 0})</h3>
              <div className="mt-3 grid gap-2 sm:grid-cols-3">
                <input aria-label="Department name" required className={input} value={dept.name}
                  onChange={(e) => setDept({ ...dept, name: e.target.value })} placeholder="Department name" />
                <input aria-label="Department short code" className={input} value={dept.shortCode}
                  onChange={(e) => setDept({ ...dept, shortCode: e.target.value })} placeholder="Short code" />
                <input aria-label="Department head" className={input} value={dept.head}
                  onChange={(e) => setDept({ ...dept, head: e.target.value })} placeholder="Head (practice)" />
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: GREEN }}>Add department</button>
              {(board.departments || []).map((d: any) => (
                <p key={d.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                  <strong>{d.name}</strong><span className="opacity-70">{d.shortCode}{d.head ? ` · ${d.head}` : ''}</span>
                  <ConfirmButton question={`Delete department ${d.name}?`} className="ml-auto font-bold underline" disabled={busy}
                    aria-label={`Delete department ${d.name}`}
                    onConfirm={() => void act(() => run('departments-delete', { id: d.id }), 'Department removed.')}>Delete</ConfirmButton>
                </p>
              ))}
              <div className="mt-4 flex flex-wrap gap-2">
                <select aria-label="Routing category" className={`${input} max-w-[200px]`} value={rule.category}
                  onChange={(e) => setRule({ ...rule, category: e.target.value })}>
                  {['pothole', 'streetlight_out', 'graffiti', 'trash_missed', 'tree_down', 'noise_complaint', 'abandoned_vehicle', 'sidewalk_damage', 'traffic_signal', 'water_leak', 'illegal_dumping', 'park_maintenance', 'animal_control', 'other']
                    .map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
                </select>
                <select aria-label="Routing department" className={`${input} max-w-[220px]`} value={rule.departmentId}
                  onChange={(e) => setRule({ ...rule, departmentId: e.target.value })}>
                  <option value="">Department…</option>
                  {(board.departments || []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
                <button type="button" className={ghost} disabled={busy || !rule.departmentId}
                  onClick={() => void act(() => run('routing-rules-set', rule),
                    'Routing rule logged — new practice requests in that category auto-assign.')}>Set routing rule</button>
              </div>
              {(board.routingRules || []).map((r: any) => (
                <p key={r.id} className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  <span>{String(r.category).replace(/_/g, ' ')} → <strong>{r.departmentName}</strong></span>
                  <ConfirmButton question={`Delete routing rule ${r.category}?`} className="ml-auto font-bold underline" disabled={busy}
                    aria-label={`Delete routing rule ${r.category}`}
                    onConfirm={() => void act(() => run('routing-rules-delete', { id: r.id }), 'Routing rule removed.')}>Delete</ConfirmButton>
                </p>
              ))}
            </form>

            <form className={panel} onSubmit={async (e) => { e.preventDefault();
              const fee = strictNum(permit.feeUsd);
              if (fee === null || fee < 0) { setError('Permit fee must be a number >= 0.'); return; }
              const r = await act(() => run('permits-apply', { ...permit, feeUsd: fee }),
                'Practice permit logged — not applied for with any authority.');
              if (r) setPermit({ ...permit, description: '', siteAddress: '' }); }}>
              <h3 className="text-[22px] font-black">Permit desk ({counts.permits || 0})</h3>
              <p className="mt-1 text-sm opacity-80">Practice permits only. Fees are operator-recorded amounts; recording an offline fee charges no card, and online payments are not open.</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <input aria-label="Permit applicant name" required className={input} value={permit.applicantName}
                  onChange={(e) => setPermit({ ...permit, applicantName: e.target.value })} placeholder="Applicant name" />
                <input aria-label="Permit applicant email" required className={input} value={permit.applicantEmail}
                  onChange={(e) => setPermit({ ...permit, applicantEmail: e.target.value })} placeholder="Applicant email (not shown in register)" />
                <input aria-label="Permit kind" required className={input} value={permit.kind}
                  onChange={(e) => setPermit({ ...permit, kind: e.target.value })} placeholder="Kind, e.g. fence" />
                <input aria-label="Permit fee" className={input} value={permit.feeUsd} inputMode="decimal"
                  onChange={(e) => setPermit({ ...permit, feeUsd: e.target.value })} placeholder="Fee USD (recorded)" />
                <input aria-label="Permit description" className={`${input} sm:col-span-2`} value={permit.description}
                  onChange={(e) => setPermit({ ...permit, description: e.target.value })} placeholder="Description" />
                <input aria-label="Permit site address" className={`${input} sm:col-span-2`} value={permit.siteAddress}
                  onChange={(e) => setPermit({ ...permit, siteAddress: e.target.value })} placeholder="Site address" />
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: GREEN }}>Apply for practice permit</button>
              <input aria-label="Permit denial reason" className={`${input} mt-4`} value={denyReason}
                onChange={(e) => setDenyReason(e.target.value)} placeholder="Denial reason (required to deny)" />
              {(board.permits || []).map((p: any) => (
                <div key={p.id} className="mt-3 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[12px]">{p.recordNumber}</span>
                    <strong>{p.description || p.kind}</strong>
                    <span className="opacity-70">{p.kind} · {String(p.status).replace(/_/g, ' ')} · fee {money(p.feeUsd)} · {p.paid ? 'offline fee recorded' : 'fee not recorded'}
                      {p.expiresAt ? ` · expires ${fmtDate(p.expiresAt)}` : ''}{p.denialReason ? ` · denied: ${p.denialReason}` : ''}</span>
                  </p>
                  <p className="mt-2 flex flex-wrap gap-2">
                    {!p.paid && <button type="button" className={smallGhost} disabled={busy}
                      aria-label={`Record offline fee ${p.recordNumber}`}
                      onClick={() => void act(() => run('permits-pay-fee', { id: p.id, method: 'offline' }),
                        'Offline fee recorded by clerk entry — no card was charged.')}>Record offline fee</button>}
                    {p.status !== 'approved' && p.status !== 'issued' && <button type="button" className={smallGhost} disabled={busy}
                      aria-label={`Approve ${p.recordNumber}`}
                      onClick={() => void act(() => run('permits-approve', { id: p.id }), 'Practice permit approved in the register.')}>Approve</button>}
                    {p.status === 'approved' && <button type="button" className={smallGhost} disabled={busy}
                      aria-label={`Issue ${p.recordNumber}`}
                      onClick={() => void act(() => run('permits-issue', { id: p.id, validForDays: 365 }),
                        'Practice permit issued in the register — not a real permit.')}>Issue</button>}
                    {p.status !== 'issued' && p.status !== 'denied' && p.status !== 'cancelled' && <>
                      <button type="button" className={smallGhost} disabled={busy || !denyReason.trim()}
                        aria-label={`Deny ${p.recordNumber}`}
                        onClick={() => void act(() => run('permits-deny', { id: p.id, reason: denyReason }), 'Practice permit denied with reason logged.')}>Deny</button>
                      <ConfirmButton question={"Cancel this practice permit?"} className={smallGhost} disabled={busy}
                        aria-label={`Cancel ${p.recordNumber}`}
                        onConfirm={() => void act(() => run('permits-cancel', { id: p.id }), 'Practice permit cancelled; the register line stays for the record.')}>Cancel</ConfirmButton>
                    </>}
                  </p>
                </div>
              ))}
            </form>

            <form className={panel} onSubmit={async (e) => { e.preventDefault();
              const r = await act(() => run('inspections-schedule', insp), 'Practice inspection scheduled — no inspector is dispatched.');
              if (r) setInsp({ ...insp, kind: 'framing', date: '' }); }}>
              <h3 className="text-[22px] font-black">Inspections ({counts.inspections || 0})</h3>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <select aria-label="Inspection permit" required className={input} value={insp.permitId}
                  onChange={(e) => setInsp({ ...insp, permitId: e.target.value })}>
                  <option value="">Permit…</option>
                  {(board.permits || []).map((p: any) => <option key={p.id} value={p.id}>{p.recordNumber} — {p.kind}</option>)}
                </select>
                <input aria-label="Inspection kind" required className={input} value={insp.kind}
                  onChange={(e) => setInsp({ ...insp, kind: e.target.value })} placeholder="Kind, e.g. framing" />
                <input aria-label="Inspection date" required type="date" className={input} value={insp.date}
                  onChange={(e) => setInsp({ ...insp, date: e.target.value })} />
                <input aria-label="Inspector name" className={input} value={insp.inspectorName}
                  onChange={(e) => setInsp({ ...insp, inspectorName: e.target.value })} placeholder="Inspector (practice)" />
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: GREEN }}>Schedule practice inspection</button>
              {(board.inspections || []).map((i: any) => (
                <p key={i.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                  <strong>{i.kind}</strong>
                  <span className="opacity-70">{i.date} · {i.status}{i.result ? ` · ${i.result}` : ''}{i.notes ? ` · ${i.notes}` : ''}</span>
                  {i.status === 'scheduled' && <>
                    <button type="button" className="ml-auto font-bold underline" disabled={busy}
                      aria-label={`Pass inspection ${i.kind}`}
                      onClick={() => void act(() => run('inspections-complete', { id: i.id, result: 'pass' }), 'Inspection passed in the practice register.')}>Pass</button>
                    <button type="button" className="font-bold underline" disabled={busy}
                      aria-label={`Fail inspection ${i.kind}`}
                      onClick={() => void act(() => run('inspections-complete', { id: i.id, result: 'fail', notes: 'Correction required (practice)' }), 'Inspection failed in the practice register — flag shows in Case Files.')}>Fail</button>
                  </>}
                  <ConfirmButton question={`Delete inspection ${i.kind}?`} className="font-bold underline" disabled={busy}
                    aria-label={`Delete inspection ${i.kind}`}
                    onConfirm={() => void act(() => run('inspections-delete', { id: i.id }), 'Inspection removed.')}>Delete</ConfirmButton>
                </p>
              ))}
            </form>

            <form className={panel} onSubmit={async (e) => { e.preventDefault();
              const amt = strictNum(fine.amountUsd);
              if (amt === null || amt <= 0) { setError('Fine amount must be a number > 0.'); return; }
              const r = await act(() => run('fines-create', { ...fine, amountUsd: amt }),
                'Practice fine logged — payments are not open and nothing is owed to Concord.');
              if (r) setFine({ payerName: '', reason: '', amountUsd: '', caseNumber: '' }); }}>
              <h3 className="text-[22px] font-black">Fines & payments ({counts.fines || 0} fines)</h3>
              <p className="mt-1 text-sm opacity-80">Log a fine here. Paying a fine or a permit fee by card is in Card payments below; a payment counts only once Stripe confirms it.</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <input aria-label="Fine payer name" required className={input} value={fine.payerName}
                  onChange={(e) => setFine({ ...fine, payerName: e.target.value })} placeholder="Payer name" />
                <input aria-label="Fine reason" required className={input} value={fine.reason}
                  onChange={(e) => setFine({ ...fine, reason: e.target.value })} placeholder="Reason" />
                <input aria-label="Fine amount" required className={input} value={fine.amountUsd} inputMode="decimal"
                  onChange={(e) => setFine({ ...fine, amountUsd: e.target.value })} placeholder="Amount USD" />
                <input aria-label="Fine case number" className={input} value={fine.caseNumber}
                  onChange={(e) => setFine({ ...fine, caseNumber: e.target.value })} placeholder="Case number" />
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: GREEN }}>Log practice fine</button>
              {(board.fines || []).map((f: any) => (
                <p key={f.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                  <span className="font-mono text-[12px]">{f.caseNumber || f.id}</span>
                  <strong>{f.reason}</strong><span className="opacity-70">{f.payerName} · {money(f.amountUsd)} · {f.paid ? 'paid (recorded)' : 'unpaid'}</span>
                  <ConfirmButton question={`Delete fine ${f.reason}?`} className="ml-auto font-bold underline" disabled={busy}
                    aria-label={`Delete fine ${f.reason}`}
                    onConfirm={() => void act(() => run('fines-delete', { id: f.id }), 'Practice fine removed.')}>Delete</ConfirmButton>
                </p>
              ))}
              {(board.payments || []).length > 0 && (
                <p className="mt-3 text-sm">Payment ledger (read-only here): {(board.payments || []).map((p: any) =>
                  `${p.description} ${money(p.amountUsd)} ${p.status}`).join(' · ')}</p>
              )}
            </form>
          </div>
          <section aria-label="Card payments" className="mt-4">
            <h3 className="text-[22px] font-black">Card payments</h3>
            <p className="mt-1 text-sm opacity-80">Pay an approved permit's fee or a fine by card, or refund a confirmed payment. A payment counts as received only after Stripe confirms it.</p>
            <div className="mt-3"><PaymentsPanel /></div>
          </section>
        </div>
      )}

      {tab === 'Open Data' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[22px] font-black">Open datasets (data.gov)</h3>
            <p className="mt-1 text-sm opacity-80">Search reads the data.gov catalog through this server when configured, with source and last-modified dates. Ingest stamps provenance on one record — it does not create a DTU until you create one from it.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <input aria-label="Dataset search query" className={`${input} min-w-[200px] flex-1`} value={dataQuery}
                onChange={(e) => setDataQuery(e.target.value)} placeholder="Search datasets, e.g. transit" />
              <button type="button" disabled={busy} className={ghost}
                onClick={() => void externalLoad('datasets', () => run('open-data-search', { query: dataQuery }))}>
                Search datasets</button>
              <button type="button" disabled={busy} className={ghost}
                onClick={() => void externalLoad('ingest', () => run('open-data-ingest', { query: dataQuery }))}>
                Ingest top record</button>
            </div>
            {external.datasets?.error && <p className="mt-2 text-sm font-bold text-[color:var(--tcv-brass-ink)]">Dataset search unavailable: {plainExternalError(external.datasets.error)}</p>}
            {external.datasets?.results && (
              <div className="mt-2">
                <p className="text-sm font-bold">{external.datasets.results.length} shown of {external.datasets.total} · source {external.datasets.source}</p>
                {external.datasets.results.slice(0, 8).map((d: any) => (
                  <p key={d.id} className="mt-1 border-b border-[color:var(--tcv-line-3)] py-1.5 text-sm">
                    <strong>{d.title}</strong>
                    <span className="block opacity-70">{d.organization} · {d.resourceCount} resource(s)
                      {d.firstResourceFormat ? ` · first ${d.firstResourceFormat}` : ''} · updated {fmtDate(d.lastModified)}</span>
                    {/^https?:\/\//i.test(d.firstResourceUrl || '') && <a className="font-bold text-[color:var(--tcv-green)] underline" href={d.firstResourceUrl} target="_blank" rel="noreferrer">Open first resource</a>}
                  </p>
                ))}
              </div>
            )}
            {external.ingest?.error && <p className="mt-2 text-sm font-bold text-[color:var(--tcv-brass-ink)]">Ingest unavailable: {plainExternalError(external.ingest.error)}</p>}
            {external.ingest?.dtu && (
              <p className="mt-2 rounded-lg bg-[color:var(--tcv-green-wash)] px-3 py-2 text-sm">
                Provenance-stamped record ready: <strong>{external.ingest.dtu.title || external.ingest.dtu.name || 'data.gov record'}</strong>
                {' '}· source {external.ingest.source}
                {external.ingest.provenance?.contentSha256 ? ` · sha256 ${String(external.ingest.provenance.contentSha256).slice(0, 12)}…` : ''}
                {' '}· ready for DTU create, not yet created.</p>
            )}
            <h3 className="mt-6 text-[22px] font-black">Vault export & import</h3>
            <p className="mt-1 text-sm opacity-80">Export downloads your practice register as JSON — contact details, dates of birth and payment secrets stripped. Importing the same file twice adds nothing; paid, approved, issued, signed and minutes-published stamps downgrade on import and must be re-recorded here.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={busy} className={primary} style={{ backgroundColor: GREEN }}
                onClick={async () => {
                  const r = await act(() => run('vault-export'), 'Vault export downloaded — practice copies only.');
                  if (r?.content) download(r.filename || 'town-clerk-vault.json', r.content);
                }}>Export vault JSON</button>
            </div>
            <textarea aria-label="Import vault JSON" className={`${input} mt-3 font-mono text-[12px]`} rows={5}
              value={importText} onChange={(e) => setImportText(e.target.value)}
              placeholder="Paste a Town Clerk's Vault export JSON…" />
            <button type="button" disabled={busy || !importText.trim()} className={`${ghost} mt-2`}
              onClick={async () => {
                const r = await act(() => run('vault-import', { content: importText }));
                if (r) setImportText('');
              }}>Import vault file</button>
          </div>

          <form className={panel} onSubmit={async (e) => { e.preventDefault();
            const r = await act(() => run('documents-publish', docForm), 'Practice document shelved in the vault.');
            if (r) setDocForm({ title: '', category: 'application_form', bodyText: '' }); }}>
            <h3 className="text-[22px] font-black">Document shelf ({counts.documents || 0})</h3>
            <p className="mt-1 text-sm opacity-80">Practice forms and notices. A typed signature records a tamper-evident fingerprint here — it is not a legal e-signature service.</p>
            <div className="mt-3 grid gap-2">
              <input aria-label="Document title" required className={input} value={docForm.title}
                onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} placeholder="Document title" />
              <select aria-label="Document category" className={input} value={docForm.category}
                onChange={(e) => setDocForm({ ...docForm, category: e.target.value })}>
                {['application_form', 'permit_form', 'tax_form', 'policy', 'ordinance', 'notice', 'agreement', 'other']
                  .map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
              </select>
              <textarea aria-label="Document body" required className={input} rows={4} value={docForm.bodyText}
                onChange={(e) => setDocForm({ ...docForm, bodyText: e.target.value })} placeholder="Document text…" />
            </div>
            <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: GREEN }}>Publish practice document</button>
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              <input aria-label="Signer name" className={input} value={sign.signerName}
                onChange={(e) => setSign({ ...sign, signerName: e.target.value })} placeholder="Signer full name" />
              <input aria-label="Signer email" className={input} value={sign.signerEmail}
                onChange={(e) => setSign({ ...sign, signerEmail: e.target.value })} placeholder="Signer email" />
              <input aria-label="Typed signature" className={input} value={sign.typedSignature}
                onChange={(e) => setSign({ ...sign, typedSignature: e.target.value })} placeholder="Type name to sign" />
            </div>
            {(board.documents || []).map((d: any) => (
              <div key={d.id} className="mt-3 rounded-lg bg-[color:var(--tcv-paper)] px-3 py-2 text-sm">
                <p className="flex flex-wrap items-center gap-2">
                  <strong>{d.title}</strong>
                  <span className="opacity-70">{String(d.category).replace(/_/g, ' ')} · published {fmtDate(d.publishedAt)}
                    · {(d.signatures || []).length} signature(s)
                    {(d.signatures || []).map((s: any) => ` · ${s.signerName} ${s.fingerprint}`).join('')}</span>
                </p>
                <p className="mt-1 whitespace-pre-wrap opacity-85">{String(d.bodyText || '').slice(0, 300)}</p>
                <p className="mt-2 flex flex-wrap gap-3">
                  <button type="button" className="font-bold underline" disabled={busy}
                    aria-label={`Sign document ${d.title}`}
                    onClick={() => void act(() => run('documents-sign', { id: d.id, ...sign }),
                      'Practice signature recorded with fingerprint — not a legal e-signature.')}>Sign practice document</button>
                  <ConfirmButton question={`Delete document ${d.title}?`} className="font-bold underline" disabled={busy}
                    aria-label={`Delete document ${d.title}`}
                    onConfirm={() => void act(() => run('documents-delete', { id: d.id }), 'Document removed from the shelf.')}>Delete</ConfirmButton>
                </p>
              </div>
            ))}
          </form>
        </div>
      )}

      <footer className="mt-5 space-y-1 border-t border-[color:var(--tcv-line)] pt-3 text-[13px] text-[color:var(--tcv-ink-3)]">
        <p>Hearings in Calendar (counted when confirmed + deduped from a meeting) · Files via vault export (download verified) ·
          Discuss in <Link className="font-bold underline" href="/lenses/council">Council</Link> (link-only) ·
          Documents on your computer via <Link className="font-bold underline" href="/lenses/analytics">Concord Local</Link> (link-only) ·
          Fees in <Link className="font-bold underline" href="/lenses/wallet">Wallet</Link> — payments not open yet (link-only).</p>
        <p>Not here, named: pin-drop map reporter,
          old case-file artifact registers (Permit/Public works/Code/Emergency/Records/Court panels unmounted, records preserved),
          artifact bench calculators (permit timeline, violation escalation, budget/compliance/docket/fee/fine/milestone/redaction/hearing),
          notification sending (subscriptions record preference only); manifest label and approved fonts held for the Home pass.</p>
      </footer>
    </section>
  );
}
