'use client';

/**
 * Bounties — The Commission Board (approved look, Ramaj 2026-12-22 18:24 ET).
 * Money is OFF. Rewards are not open yet — commissions and submissions are
 * a record here. No amounts, payout, stake, escrow or fees anywhere; amount
 * fields are stripped server-side. A card moves columns only when the
 * server confirms the state change. Legacy reward/payout/leaderboard and
 * autofix-staking surfaces stay unmounted — do not rewire while money is off.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Pin, Handshake, ClipboardCheck, Flag, Scale, UserRound, Search, Plus,
  Download, Loader2, AlertTriangle, Check, FolderKanban, Code2, MessageSquare,
  Files, ShieldAlert, ExternalLink, Send, X,
} from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useAuth } from '@/hooks/useAuth';

type Room = 'open' | 'claimed' | 'in_review' | 'milestones' | 'disputes' | 'mine';
const ROOMS: { id: Room; label: string; icon: typeof Pin }[] = [
  { id: 'open', label: 'Open', icon: Pin },
  { id: 'claimed', label: 'Claimed', icon: Handshake },
  { id: 'in_review', label: 'In review', icon: ClipboardCheck },
  { id: 'milestones', label: 'Milestones', icon: Flag },
  { id: 'disputes', label: 'Disputes', icon: Scale },
  { id: 'mine', label: 'My commissions', icon: UserRound },
];
const CATEGORIES = ['security', 'feature', 'bug', 'design', 'docs', 'research', 'infra', 'other'];
const DIFFICULTIES = ['beginner', 'intermediate', 'advanced', 'expert'];
const PLASTER = '#f7f1e3'; const PAPER = '#fffdf6'; const OAK = '#c9a876'; const OAKD = '#a8854f';
const TEAL = '#0f5e5c'; const INK = '#24302e'; const MUT = '#6b7268'; const LINE = '#e2d7bd';
type Rec = Record<string, any>;

async function run<T = any>(action: string, input: Rec = {}): Promise<T> {
  const res = await lensRun<T>('bounties', action, input);
  const d = res.data as any;
  if (!d?.ok) { const e: any = new Error(d?.message || d?.error || `${action} failed`); e.code = d?.code; throw e; }
  return d.result as T;
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (<label className="block min-w-0">
    <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider" style={{ color: TEAL }}>{label}</span>{children}
  </label>);
}
const inputCls = 'w-full min-w-0 rounded-lg border bg-white px-3 py-2 text-sm outline-none transition-shadow placeholder:text-[#9aa08f] focus:ring-2';
const inputStyle = { borderColor: LINE, color: INK } as React.CSSProperties;
const btnTeal = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-sm font-bold text-white shadow-sm transition hover:brightness-110 active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const btnGhost = 'inline-flex min-h-11 items-center justify-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium bg-white transition hover:bg-[#f3ecd9] active:scale-[0.99] disabled:opacity-50 motion-reduce:transition-none';
const chip = 'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium';
function Panel({ title, sub, children, right }: { title: string; sub?: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (<section className="min-w-0 rounded-2xl border p-4 shadow-[0_14px_34px_-24px_rgba(90,70,30,0.55)]"
    style={{ background: PAPER, borderColor: LINE }}>
    <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0"><h2 className="font-serif text-[17px] font-bold" style={{ color: INK }}>{title}</h2>
        {sub && <p className="mt-0.5 text-xs leading-relaxed" style={{ color: MUT }}>{sub}</p>}</div>{right}
    </div>{children}</section>);
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl border border-dashed px-3 py-4 text-sm leading-relaxed" style={{ borderColor: OAK, color: MUT, background: '#fbf6e9' }}>{children}</p>;
}
const statusWords = (s: string) => ({ open: 'Open', claimed: 'Claimed', in_review: 'In review', accepted: 'Accepted — record only', disputed: 'Dispute open', expired: 'Deadline passed', cancelled: 'Cancelled' } as Rec)[s] || s;
const fmtDate = (d?: string | null) => d ? new Date(d.length <= 10 ? d + 'T00:00:00' : d).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';

export default function CommissionBoard() {
  const { user } = useAuth();
  const me = (user as any)?.id || '';
  const [room, setRoom] = useState<Room>('open');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [data, setData] = useState<Rec | null>(null);
  const [mine, setMine] = useState<Rec | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [difficulty, setDifficulty] = useState('');
  const [sort, setSort] = useState('recent');
  const [showAll, setShowAll] = useState(false);
  const [showPost, setShowPost] = useState(false);
  const [advisories, setAdvisories] = useState<Rec[] | null>(null);
  const [advError, setAdvError] = useState('');
  const [post, setPost] = useState({ title: '', description: '', category: 'bug', difficulty: 'intermediate', tags: '', deadline: '', timezone: 'America/New_York', visibility: 'public', milestones: '', advisory: null as Rec | null });
  const [dupWarn, setDupWarn] = useState('');
  const [edit, setEdit] = useState({ title: '', description: '', deadline: '' });
  const [submit, setSubmit] = useState({ summary: '', link: '', hash: '', notes: '' });
  const [reviewNote, setReviewNote] = useState<Record<string, string>>({});
  const [msTitle, setMsTitle] = useState('');
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeMsg, setDisputeMsg] = useState('');
  const [resolution, setResolution] = useState('');

  const load = useCallback(async () => {
    const r = await run('board-list', { query: search || undefined,
      category: category || undefined, difficulty: difficulty || undefined, sortBy: sort, limit: 100 });
    setData(r);
    const m = await run('board-my').catch(() => null);
    setMine(m);
    if (!selectedId && r.commissions?.length) setSelectedId(r.commissions[0].id);
  }, [room, search, category, difficulty, sort, selectedId]);
  useEffect(() => { load().catch(e => setError(String(e.message || e))).finally(() => setLoading(false)); }, [room, category, difficulty, sort]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = setTimeout(() => { load().catch(() => {}); }, 350); return () => clearTimeout(t); }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(fn: () => Promise<string>) {
    setBusy(true); setError(''); setNotice('Waiting for server confirmation — the card has not moved yet.');
    try { const msg = await fn(); await load(); setNotice(msg); }
    catch (e: any) { setNotice(''); setError(String(e?.message || e)); if (e?.code === 'duplicate_warning') setDupWarn(String(e.message)); }
    finally { setBusy(false); }
  }
  const commissions: Rec[] = data?.commissions || [];
  const allMine: Rec[] = useMemo(() => {
    const seen = new Map<string, Rec>();
    for (const c of [...(mine?.posted || []), ...(mine?.claimed || [])]) seen.set(c.id, c);
    return [...seen.values()];
  }, [mine]);
  const roomFilter = (list: Rec[]) => room === 'open' ? list.filter(c => c.displayStatus === 'open')
    : room === 'claimed' ? list.filter(c => c.displayStatus === 'claimed')
    : room === 'in_review' ? list.filter(c => c.displayStatus === 'in_review' || c.counts.waiting > 0)
    : room === 'milestones' ? list.filter(c => c.counts.milestonesTotal > 0)
    : room === 'disputes' ? list.filter(c => c.counts.openDisputes > 0)
    : list;
  const roomList = room === 'mine' ? allMine : roomFilter(commissions);
  const columns = [
    { id: 'open', label: 'Open', sub: 'Available to claim', rows: commissions.filter(c => c.displayStatus === 'open') },
    { id: 'claimed', label: 'Claimed', sub: 'In progress by a claimant', rows: commissions.filter(c => c.displayStatus === 'claimed') },
    { id: 'in_review', label: 'In review', sub: 'Submission received', rows: commissions.filter(c => c.displayStatus === 'in_review' || c.counts.waiting > 0) },
  ];
  const selected = roomList.find(c => c.id === selectedId) || commissions.find(c => c.id === selectedId)
    || allMine.find(c => c.id === selectedId) || roomList[0] || null;
  const visibleCards = showAll ? roomList : roomList.slice(0, 6);
  const agg = data?.aggregates || { byCategory: {}, byDifficulty: {}, byStatus: {} };
  const isPoster = selected && me && selected.posterId === me;
  const isClaimant = selected && me && selected.claimantId === me;

  useEffect(() => { if (selected) setEdit({ title: selected.title || '', description: selected.description || '', deadline: selected.deadline || '' }); }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function loadAdvisories() {
    setAdvError('');
    try {
      const res = await lensRun('repos', 'github-advisories', {});
      const d = res.data as any;
      if (!d?.ok) throw new Error(d?.reason || d?.error || 'github_unavailable');
      setAdvisories((d.result?.items || []).slice(0, 5));
    } catch (e: any) { setAdvisories([]); setAdvError('GitHub advisories unavailable right now — nothing is shown in their place.'); }
  }
  function download(filename: string, content: string, type: string) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a'); a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  return (
    <div className="min-h-full w-full" style={{ background: `linear-gradient(180deg, ${PLASTER}, #efe5cd)`, color: INK }}>
      <div className="mx-auto w-full max-w-[1500px] px-3 py-3 sm:px-5 sm:py-4">
        {/* honesty strip */}
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2 text-[13px]"
          style={{ background: '#eef5f2', borderColor: '#bcd8d2', color: '#173f3d' }} role="note">
          <strong>Rewards are not open yet — commissions and submissions are a record here.</strong>
          <span>No amounts, payout, stake or escrow. A card moves only when the server confirms the state.</span>
        </div>
        {error && <p className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert"><AlertTriangle className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1">{error}</span><button className={btnGhost} style={{ borderColor: '#f0b4a8', color: '#8a3324' }} onClick={() => { setError(''); setLoading(true); load().catch(e => setError(String(e.message || e))).finally(() => setLoading(false)); }}>Retry</button></p>}
        {notice && <p className="mb-3 rounded-xl border px-3 py-2 text-sm" style={{ borderColor: '#bcd8d2', background: '#eef5f2', color: '#173f3d' }} aria-live="polite">{notice}</p>}

        {/* rooms once */}
        <nav aria-label="Commission Board rooms" className="mb-3 flex gap-1.5 overflow-x-auto rounded-2xl border p-1.5" style={{ background: PAPER, borderColor: OAK }}>
          {ROOMS.map(r => (
            <button key={r.id} onClick={() => { setRoom(r.id); setShowAll(false); }} aria-pressed={room === r.id}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition motion-reduce:transition-none"
              style={room === r.id ? { background: TEAL, color: '#fff' } : { color: INK }}>
              <r.icon className="h-4 w-4" />{r.label}
              {r.id === 'disputes' && (agg.byStatus?.disputed || 0) > 0 && <span className="rounded-full bg-red-100 px-1.5 text-[11px] font-bold text-red-800">{agg.byStatus.disputed}</span>}
            </button>
          ))}
          <span className="ml-auto hidden shrink-0 items-center gap-1.5 self-center pr-1 md:inline-flex">
            <button className={btnGhost} style={{ borderColor: LINE, color: INK }} disabled={busy}
              onClick={() => act(async () => { const r = await run('board-export', { format: 'json' }); download(r.filename, r.content, 'application/json'); return `Exported ${r.count} commission records (JSON, provenance included, no amounts).`; })}>
              <Download className="h-3.5 w-3.5" />Export JSON</button>
            <button className={btnGhost} style={{ borderColor: LINE, color: INK }} disabled={busy}
              onClick={() => act(async () => { const r = await run('board-export', { format: 'csv' }); download(r.filename, r.content, 'text/csv'); return `Exported ${r.count} commission records (CSV, provenance included, no amounts).`; })}>
              <Download className="h-3.5 w-3.5" />Export CSV</button>
          </span>
        </nav>

        {/* aggregate header — reconciles to board total */}
        <div className="mb-3 grid gap-3 lg:grid-cols-[240px_1fr]">
          <Panel title="On the board" sub={data ? `${data.boardTotal} commissions visible to you (cancelled excluded). Category and difficulty counts each sum to that total.` : 'Loading…'}>
            <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: MUT }}>By category</p>
            <ul className="mt-1 space-y-0.5 text-sm">
              {CATEGORIES.filter(c => (agg.byCategory?.[c] || 0) > 0).map(c => (
                <li key={c}><span className="flex justify-between"><button className="capitalize underline-offset-2 hover:underline" onClick={() => setCategory(category === c ? '' : c)}>{c}</button><span className="font-semibold">{agg.byCategory[c]}</span></span>
                  <span className="mt-0.5 block h-1.5 rounded-full" style={{ background: '#eee3c8' }}><span className="block h-1.5 rounded-full" style={{ background: TEAL, width: `${data?.boardTotal ? Math.round((agg.byCategory[c] / data.boardTotal) * 100) : 0}%` }} /></span></li>
              ))}
              {data && Object.values(agg.byCategory || {}).every(v => !v) && <li style={{ color: MUT }}>None yet.</li>}
            </ul>
            <p className="mt-3 text-xs font-semibold uppercase tracking-wider" style={{ color: MUT }}>By difficulty</p>
            <ul className="mt-1 space-y-0.5 text-sm">
              {DIFFICULTIES.filter(d => (agg.byDifficulty?.[d] || 0) > 0).map(d => (
                <li key={d}><span className="flex justify-between"><button className="capitalize underline-offset-2 hover:underline" onClick={() => setDifficulty(difficulty === d ? '' : d)}>{d}</button><span className="font-semibold">{agg.byDifficulty[d]}</span></span>
                  <span className="mt-0.5 block h-1.5 rounded-full" style={{ background: '#eee3c8' }}><span className="block h-1.5 rounded-full" style={{ background: OAKD, width: `${data?.boardTotal ? Math.round((agg.byDifficulty[d] / data.boardTotal) * 100) : 0}%` }} /></span></li>
              ))}
            </ul>
            <p className="mt-3 text-xs leading-relaxed" style={{ color: MUT }}>No leaderboard, no face wall — counts are of commissions, never of people.</p>
          </Panel>

          <Panel title={ROOMS.find(r => r.id === room)?.label || 'Board'}
            sub={data ? `Showing ${visibleCards.length} of ${roomList.length} in this room (${data.boardTotal} on the whole board) — search to narrow.` : undefined}
            right={room === 'open' ? (
              <button className={btnTeal} style={{ background: TEAL }} onClick={() => setShowPost(v => !v)}>
                <Plus className="h-4 w-4" />{showPost ? 'Close post form' : 'Post a commission'}</button>
            ) : undefined}>
            <div className="mb-3 flex flex-wrap items-end gap-2">
              <div className="min-w-[200px] flex-1"><Field label="Search commissions">
                <span className="relative block"><Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4" style={{ color: MUT }} />
                  <input aria-label="Search commissions" className={inputCls + ' pl-8'} style={inputStyle} value={search}
                    onChange={e => setSearch(e.target.value)} placeholder="Title, description, tag…" /></span></Field></div>
              <Field label="Category"><select aria-label="Category filter" className={inputCls} style={inputStyle} value={category} onChange={e => setCategory(e.target.value)}>
                <option value="">All categories</option>{CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></Field>
              <Field label="Difficulty"><select aria-label="Difficulty filter" className={inputCls} style={inputStyle} value={difficulty} onChange={e => setDifficulty(e.target.value)}>
                <option value="">All difficulties</option>{DIFFICULTIES.map(d => <option key={d} value={d}>{d}</option>)}</select></Field>
              <Field label="Sort"><select aria-label="Sort commissions" className={inputCls} style={inputStyle} value={sort} onChange={e => setSort(e.target.value)}>
                <option value="recent">Most recent</option><option value="deadline">Deadline soonest</option><option value="submissions">Most submissions</option></select></Field>
              {(category || difficulty || search) && <button className={btnGhost} style={{ borderColor: LINE, color: INK }}
                onClick={() => { setCategory(''); setDifficulty(''); setSearch(''); }}><X className="h-3.5 w-3.5" />Clear filters</button>}
            </div>

            {showPost && room === 'open' && (
              <form className="mb-4 rounded-xl border p-3" style={{ borderColor: OAK, background: '#fbf6e9' }}
                onSubmit={e => { e.preventDefault(); act(async () => {
                  const r = await run('board-create', { ...post, milestones: post.milestones.split('\n').map(t => t.trim()).filter(Boolean).map(title => ({ title })),
                    confirmDuplicate: !!dupWarn });
                  setSelectedId(r.commission.id); setShowPost(false); setDupWarn('');
                  setPost({ title: '', description: '', category: 'bug', difficulty: 'intermediate', tags: '', deadline: '', timezone: 'America/New_York', visibility: 'public', milestones: '', advisory: null });
                  return r.note;
                }); }}>
                <h3 className="mb-2 text-sm font-bold">Post a commission — record only, no reward amount exists to enter</h3>
                {post.advisory && <p className="mb-2 text-xs" style={{ color: MUT }}>Linked advisory {post.advisory.ghsaId} · source: GitHub Advisory Database · published {fmtDate(post.advisory.publishedAt)}</p>}
                <div className="grid gap-2 sm:grid-cols-2">
                  <Field label="Title"><input aria-label="Title" required className={inputCls} style={inputStyle} value={post.title} onChange={e => { setPost({ ...post, title: e.target.value }); setDupWarn(''); }} placeholder="What needs doing?" /></Field>
                  <Field label="Tags (comma separated)"><input aria-label="Tags" className={inputCls} style={inputStyle} value={post.tags} onChange={e => setPost({ ...post, tags: e.target.value })} /></Field>
                  <div className="sm:col-span-2"><Field label="Description"><textarea aria-label="Description" required rows={3} className={inputCls} style={inputStyle} value={post.description} onChange={e => setPost({ ...post, description: e.target.value })} placeholder="Scope, acceptance in words, links to context…" /></Field></div>
                  <Field label="Category"><select aria-label="Category" className={inputCls} style={inputStyle} value={post.category} onChange={e => setPost({ ...post, category: e.target.value })}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></Field>
                  <Field label="Difficulty"><select aria-label="Difficulty" className={inputCls} style={inputStyle} value={post.difficulty} onChange={e => setPost({ ...post, difficulty: e.target.value })}>{DIFFICULTIES.map(d => <option key={d}>{d}</option>)}</select></Field>
                  <Field label="Deadline"><input aria-label="Deadline" type="date" className={inputCls} style={inputStyle} value={post.deadline} onChange={e => setPost({ ...post, deadline: e.target.value })} /></Field>
                  <Field label="Timezone"><input aria-label="Timezone" className={inputCls} style={inputStyle} value={post.timezone} onChange={e => setPost({ ...post, timezone: e.target.value })} /></Field>
                  <Field label="Visibility"><select aria-label="Visibility" className={inputCls} style={inputStyle} value={post.visibility} onChange={e => setPost({ ...post, visibility: e.target.value })}>
                    <option value="public">Public on the board</option><option value="private">Private — poster and claimant only</option></select></Field>
                  <Field label="Milestones (one per line)"><textarea aria-label="Milestones" rows={2} className={inputCls} style={inputStyle} value={post.milestones} onChange={e => setPost({ ...post, milestones: e.target.value })} placeholder={'Reproduce\nFix\nRegression test'} /></Field>
                </div>
                {dupWarn && <p className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">{dupWarn} Press Post commission again to post anyway.</p>}
                <button type="submit" className={btnTeal + ' mt-3'} style={{ background: TEAL }} disabled={busy}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pin className="h-4 w-4" />}Post commission</button>
              </form>
            )}

            {loading ? <p role="status" className="flex items-center gap-2 text-sm" style={{ color: MUT }}><Loader2 className="h-4 w-4 animate-spin" />Loading the board…</p>
              : ((room === 'open' || room === 'claimed' || room === 'in_review') ? commissions.length === 0 : roomList.length === 0) ? <Empty>{room === 'open' ? 'No open commissions match. Post the first one — it is a record here, rewards are not open yet.'
                  : room === 'disputes' ? 'No open dispute records. Calm board.'
                  : room === 'mine' ? 'Nothing posted or claimed by you yet. Post a commission from Open, or claim one.'
                  : 'Nothing in this room matches the current filters.'}</Empty>
              : (<>
                {(() => {
                  const renderCard = (c: Rec) => (
                    <button key={c.id} onClick={() => setSelectedId(c.id)} aria-pressed={selected?.id === c.id}
                      className="relative block w-full min-w-0 rounded-xl border bg-white p-3 pt-4 text-left shadow-[0_8px_20px_-16px_rgba(90,70,30,0.7)] transition hover:-translate-y-px motion-reduce:transition-none"
                      style={{ borderColor: selected?.id === c.id ? TEAL : LINE }}>
                      <span aria-hidden className="absolute left-1/2 top-1.5 h-2 w-2 -translate-x-1/2 rounded-full shadow" style={{ background: c.displayStatus === 'open' ? '#7aa5c4' : c.displayStatus === 'claimed' ? '#4c9a6c' : c.displayStatus === 'in_review' ? '#d9a441' : OAKD }} />
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className={chip} style={{ borderColor: '#bcd8d2', background: '#eef5f2', color: '#173f3d' }}>{c.category}</span>
                        <span className="ml-auto text-[11px] capitalize" style={{ color: MUT }}>{c.difficulty}</span>
                        {c.visibility === 'private' && <span className={chip} style={{ borderColor: LINE, color: MUT }}>private</span>}
                      </span>
                      <span className="mt-1.5 block font-serif text-[16px] font-bold leading-snug" style={{ color: INK }}>{c.title}</span>
                      <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug" style={{ color: MUT }}>{c.description}</span>
                      <span className="mt-2 block text-xs" style={{ color: MUT }}>
                        {c.counts.milestonesTotal ? `Milestones ${c.counts.milestonesConfirmed}/${c.counts.milestonesTotal} confirmed · ` : ''}
                        {c.counts.submissions} submission{c.counts.submissions === 1 ? '' : 's'}
                        {c.counts.waiting ? ` · ${c.counts.waiting} waiting` : ''}
                        {c.deadline ? ` · due ${fmtDate(c.deadline)} (${c.timezone})` : ''}
                      </span>
                      {c.advisory && <span className="mt-1 block text-xs" style={{ color: MUT }}>{c.advisory.ghsaId} · GitHub Advisory Database</span>}
                      <span className="mt-2 block rounded-md px-2 py-1 text-xs font-medium" style={{ background: c.displayStatus === 'claimed' ? '#e6f2e9' : c.displayStatus === 'in_review' ? '#fdf3d7' : '#f1ecdd', color: INK }}>
                        {statusWords(c.displayStatus)}{c.displayStatus === 'open' ? ' · Not claimed' : c.displayStatus === 'claimed' ? ' · In progress' : c.displayStatus === 'in_review' ? ' · Awaiting decision' : ''}
                      </span>
                    </button>
                  );
                  if (room === 'open' || room === 'claimed' || room === 'in_review') {
                    return (
                      <div className="rounded-2xl border-4 p-2.5" style={{ borderColor: OAK, background: 'linear-gradient(180deg,#fbf3df,#f4ead2)' }}>
                        <div className="grid gap-2.5 md:grid-cols-3">
                          {columns.map(col => (
                            <div key={col.id} className="min-w-0">
                              <p className="px-1 pb-1.5"><span className="font-serif text-[16px] font-bold">{col.label}</span>
                                <span className="ml-1.5 rounded-full px-1.5 text-[11px] font-bold" style={{ background: '#eee3c8' }}>{col.rows.length}</span>
                                <span className="block text-[11px]" style={{ color: MUT }}>{col.sub}</span></p>
                              <div className="space-y-2.5">
                                {(showAll ? col.rows : col.rows.slice(0, 3)).map(renderCard)}
                                {col.rows.length === 0 && <Empty>Nothing {col.label.toLowerCase()} right now.</Empty>}
                                {!showAll && col.rows.length > 3 && (
                                  <button className={btnGhost + ' w-full'} style={{ borderColor: LINE, color: INK }} onClick={() => setShowAll(true)}>
                                    +{col.rows.length - 3} more — search to narrow, or show all</button>)}
                              </div>
                            </div>
                          ))}
                        </div>
                        <p className="px-1 pt-2 text-[11px]" style={{ color: MUT }}>A card moves columns only when a claim, submission or review state is confirmed by the server.</p>
                      </div>
                    );
                  }
                  return (<>
                    <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">{visibleCards.map(renderCard)}</div>
                    {roomList.length > visibleCards.length && (
                      <button className={btnGhost + ' mt-3'} style={{ borderColor: LINE, color: INK }} onClick={() => setShowAll(true)}>
                        +{roomList.length - visibleCards.length} more — search to narrow, or show all</button>)}
                  </>);
                })()}
              </>)}
          </Panel>
        </div>

        {/* selected commission */}
        {selected && (
          <div className="grid gap-3 lg:grid-cols-[1fr_380px]">
            <Panel title={selected.title}
              sub={`${statusWords(selected.displayStatus)} · ${selected.category} · ${selected.difficulty} · posted ${fmtDate(selected.createdAt)}${selected.deadline ? ` · deadline ${fmtDate(selected.deadline)} (${selected.timezone})` : ''} · ${selected.counts.submissions} submissions (${selected.counts.waiting} waiting, ${selected.counts.changesRequested} changes requested, ${selected.counts.accepted} accepted)`}>
              <p className="whitespace-pre-wrap text-sm leading-relaxed">{selected.description}</p>
              <p className="mt-2 text-xs" style={{ color: MUT }}>
                Poster: {selected.posterName || 'recorded account'}{isPoster ? ' (you)' : ''}
                {' · '}Claimant: {selected.claimantId ? `${selected.claimantName || 'recorded account'}${isClaimant ? ' (you)' : ''}` : 'not claimed yet'}
                {selected.tags?.length ? ` · tags: ${selected.tags.join(', ')}` : ''}
              </p>
              {selected.advisory && <p className="mt-1 text-xs" style={{ color: MUT }}>
                <ShieldAlert className="mr-1 inline h-3.5 w-3.5" />
                <a className="underline" href={selected.advisory.url} target="_blank" rel="noopener noreferrer">{selected.advisory.ghsaId}</a>
                {' '}· source: GitHub Advisory Database · published {fmtDate(selected.advisory.publishedAt)}</p>}
              {selected.projectLink && <p className="mt-1 text-xs" style={{ color: MUT }}>
                In Projects as {selected.projectLink.ref} — sending again updates that task, never duplicates it.</p>}

              <div className="mt-3 flex flex-wrap gap-2">
                {!isPoster && !selected.claimantId && selected.displayStatus === 'open' && (
                  <button className={btnTeal} style={{ background: TEAL }} disabled={busy}
                    onClick={() => act(async () => (await run('board-claim', { commissionId: selected.id })).note || 'Claim recorded.')}>
                    <Handshake className="h-4 w-4" />Claim commission</button>)}
                {(isClaimant || isPoster) && selected.claimantId && selected.status !== 'accepted' && (
                  <button className={btnGhost} style={{ borderColor: LINE, color: INK }} disabled={busy}
                    onClick={() => act(async () => { await run('board-release', { commissionId: selected.id }); return 'Claim released — the commission is open again on the record.'; })}>
                    Release claim</button>)}
                {(isPoster || isClaimant) && (
                  <button className={btnGhost} style={{ borderColor: LINE, color: INK }} disabled={busy}
                    onClick={() => act(async () => { const r = await run('board-send-to-projects', { commissionId: selected.id });
                      return r.deduped ? `Already in Projects as ${r.task.ref} — updated, no duplicate.` : `Sent to Projects as ${r.task.ref} in “${r.project.name}”.`; })}>
                    <FolderKanban className="h-4 w-4" />Send to Projects</button>)}
                {isPoster && selected.status !== 'accepted' && selected.status !== 'cancelled' && (
                  <button className={btnGhost} style={{ borderColor: LINE, color: '#8a3324' }} disabled={busy}
                    onClick={() => act(async () => { await run('board-cancel', { commissionId: selected.id }); return 'Commission cancelled on the record.'; })}>
                    Cancel commission</button>)}
              </div>
              {!me && <p className="mt-2 text-xs" style={{ color: MUT }}>Sign in to claim, submit or post — reading the board needs no account.</p>}

              {isPoster && !selected.claimantId && (selected.submissions || []).length === 0 && (
                <form className="mt-4 rounded-xl border p-3" style={{ borderColor: LINE, background: '#fbf6e9' }}
                  onSubmit={e => { e.preventDefault(); act(async () => { await run('board-update', { commissionId: selected.id, ...edit, deadline: edit.deadline || null }); return 'Commission updated.'; }); }}>
                  <h3 className="mb-2 text-sm font-bold">Edit before anyone claims it</h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Edit title"><input aria-label="Edit title" className={inputCls} style={inputStyle} value={edit.title} onChange={e => setEdit({ ...edit, title: e.target.value })} /></Field>
                    <Field label="Edit deadline"><input aria-label="Edit deadline" type="date" className={inputCls} style={inputStyle} value={edit.deadline} onChange={e => setEdit({ ...edit, deadline: e.target.value })} /></Field>
                    <div className="sm:col-span-2"><Field label="Edit description"><textarea aria-label="Edit description" rows={2} className={inputCls} style={inputStyle} value={edit.description} onChange={e => setEdit({ ...edit, description: e.target.value })} /></Field></div>
                  </div>
                  <button type="submit" className={btnGhost + ' mt-2'} style={{ borderColor: LINE, color: INK }} disabled={busy}>Save edits</button>
                </form>
              )}

              {/* submissions + review queue */}
              <h3 className="mb-2 mt-5 text-sm font-bold">Submissions — {selected.counts.submissions} on record, {selected.counts.waiting} waiting for review</h3>
              {(selected.submissions || []).length === 0
                ? <Empty>No submissions yet. {selected.claimantId ? 'The recorded claimant can submit work below.' : 'Once claimed, the claimant submits here.'}</Empty>
                : <ul className="space-y-2">{selected.submissions.map((s: Rec) => (
                  <li key={s.id} className="rounded-xl border bg-white p-3" style={{ borderColor: LINE }}>
                    <p className="flex flex-wrap items-center gap-1.5 text-sm">
                      <strong>v{s.version}</strong>
                      <span className={chip} style={{ borderColor: LINE, color: MUT }}>{s.status.replace(/_/g, ' ')}</span>
                      <span style={{ color: MUT }}>{s.claimantName || 'claimant'} · {fmtDate(s.createdAt)}{s.supersedesId ? ' · supersedes earlier version (kept above)' : ''}</span>
                    </p>
                    <p className="mt-1 text-sm">{s.summary}</p>
                    {s.link && <p className="mt-1 break-all text-xs"><a className="underline" style={{ color: TEAL }} href={s.link} target="_blank" rel="noopener noreferrer">{s.link}</a>
                      <span style={{ color: MUT }}> — link as supplied, not verified merged or passing here.</span></p>}
                    {s.hash && <p className="mt-0.5 font-mono text-xs" style={{ color: MUT }}>hash {s.hash} (as supplied)</p>}
                    {(s.files || []).map((f: Rec, i: number) => (
                      <p key={i} className="mt-0.5 text-xs"><a className="underline" style={{ color: TEAL }} href={f.url} target="_blank" rel="noopener noreferrer">{f.name}</a>
                        <span style={{ color: MUT }}> — file link as supplied, contents not verified here.</span></p>))}
                    {s.reviewNote && <p className="mt-1 rounded-lg px-2 py-1 text-xs" style={{ background: '#f3ecd9', color: INK }}>
                      {s.reviewKind || 'review'}: {s.reviewNote}</p>}
                    {isPoster && s.status === 'pending' && (
                      <div className="mt-2 flex flex-wrap items-end gap-2">
                        <div className="min-w-[220px] flex-1"><Field label="Review note">
                          <input aria-label={`Review note for v${s.version}`} className={inputCls} style={inputStyle}
                            value={reviewNote[s.id] || ''} onChange={e => setReviewNote({ ...reviewNote, [s.id]: e.target.value })}
                            placeholder="What is good, or what must change" /></Field></div>
                        <button className={btnTeal} style={{ background: TEAL }} disabled={busy}
                          onClick={() => act(async () => (await run('board-review', { commissionId: selected.id, submissionId: s.id, decision: 'accept', reviewNote: reviewNote[s.id] || '' })).note)}>
                          <Check className="h-4 w-4" />Accept submission</button>
                        <button className={btnGhost} style={{ borderColor: LINE, color: INK }} disabled={busy}
                          onClick={() => act(async () => (await run('board-review', { commissionId: selected.id, submissionId: s.id, decision: 'request_changes', reviewNote: reviewNote[s.id] || '' })).note)}>
                          Request changes</button>
                      </div>)}
                  </li>))}</ul>}

              {isClaimant && selected.status !== 'accepted' && (
                <form className="mt-4 rounded-xl border p-3" style={{ borderColor: OAK, background: '#fbf6e9' }}
                  onSubmit={e => { e.preventDefault(); act(async () => {
                    const r = await run('board-submit', { commissionId: selected.id, ...submit });
                    setSubmit({ summary: '', link: '', hash: '', notes: '' });
                    return `Submission v${r.submission.version} recorded — waiting for poster review. Earlier versions stay on record.`;
                  }); }}>
                  <h3 className="mb-2 text-sm font-bold">Submit work</h3>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div className="sm:col-span-2"><Field label="Summary"><input aria-label="Summary" required className={inputCls} style={inputStyle} value={submit.summary} onChange={e => setSubmit({ ...submit, summary: e.target.value })} placeholder="What did you do?" /></Field></div>
                    <Field label="Submission link"><input aria-label="Submission link" className={inputCls} style={inputStyle} value={submit.link} onChange={e => setSubmit({ ...submit, link: e.target.value })} placeholder="https://github.com/…/pull/…" /></Field>
                    <Field label="Commit or content hash"><input aria-label="Commit or content hash" className={inputCls} style={inputStyle} value={submit.hash} onChange={e => setSubmit({ ...submit, hash: e.target.value })} placeholder="abc1234" /></Field>
                    <div className="sm:col-span-2"><Field label="Notes"><textarea aria-label="Notes" rows={2} className={inputCls} style={inputStyle} value={submit.notes} onChange={e => setSubmit({ ...submit, notes: e.target.value })} /></Field></div>
                  </div>
                  <p className="mt-1 text-xs" style={{ color: MUT }}>Link and hash are recorded as supplied — this board does not claim they are merged or passing.</p>
                  <button type="submit" className={btnTeal + ' mt-2'} style={{ background: TEAL }} disabled={busy}><Send className="h-4 w-4" />Submit work</button>
                </form>
              )}
            </Panel>

            <div className="space-y-3">
              <Panel title="Milestones" sub={selected.counts.milestonesTotal
                ? `${selected.counts.milestonesConfirmed} of ${selected.counts.milestonesTotal} confirmed by the poster. Confirmation is a record — no reward is released.`
                : 'No milestones on this commission yet.'}>
                {(selected.milestones || []).length === 0 ? <Empty>No milestones recorded.</Empty> : (
                  <ul className="space-y-1.5">{selected.milestones.map((m: Rec) => (
                    <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-lg border bg-white px-2.5 py-2 text-sm" style={{ borderColor: LINE }}>
                      {m.status === 'confirmed' ? <Check className="h-4 w-4" style={{ color: TEAL }} /> : <Flag className="h-4 w-4" style={{ color: OAKD }} />}
                      <span className="min-w-0 flex-1"><strong>{m.title}</strong>
                        {m.detail && <span className="block text-xs" style={{ color: MUT }}>{m.detail}</span>}
                        <span className="block text-xs" style={{ color: MUT }}>{m.status === 'confirmed' ? `Confirmed ${fmtDate(m.confirmedAt)}` : 'Open'}</span></span>
                      {isPoster && m.status !== 'confirmed' && (
                        <button className={btnGhost} style={{ borderColor: LINE, color: INK }} disabled={busy}
                          onClick={() => act(async () => (await run('board-milestone-confirm', { commissionId: selected.id, milestoneId: m.id })).note)}>
                          Confirm milestone</button>)}
                      {isPoster && m.status !== 'confirmed' && (
                        <button className={btnGhost} style={{ borderColor: LINE, color: '#8a3324' }} disabled={busy} aria-label={`Remove milestone ${m.title}`}
                          onClick={() => act(async () => { await run('board-milestone-delete', { commissionId: selected.id, milestoneId: m.id }); return 'Milestone removed.'; })}>
                          Remove</button>)}
                    </li>))}</ul>)}
                {isPoster && (
                  <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault();
                    act(async () => { await run('board-milestone-add', { commissionId: selected.id, title: msTitle }); setMsTitle(''); return 'Milestone added.'; }); }}>
                    <div className="min-w-[140px] flex-1"><Field label="Milestone title">
                      <input aria-label="Milestone title" required className={inputCls} style={inputStyle} value={msTitle} onChange={e => setMsTitle(e.target.value)} /></Field></div>
                    <button type="submit" className={btnGhost} style={{ borderColor: LINE, color: INK }} disabled={busy}><Plus className="h-4 w-4" />Add milestone</button>
                  </form>)}
                {isClaimant && <p className="mt-2 text-xs" style={{ color: MUT }}>Milestones are confirmed by the poster — you cannot confirm your own.</p>}
              </Panel>

              <Panel title="Disputes" sub="A calm record both sides can point to. This board does not adjudicate or enforce anything.">
                {(selected.disputes || []).length === 0 ? <Empty>No dispute records on this commission.</Empty>
                  : <ul className="space-y-2">{selected.disputes.map((d: Rec) => (
                    <li key={d.id} className="rounded-xl border bg-white p-3 text-sm" style={{ borderColor: LINE }}>
                      <p><strong>{d.status === 'open' ? 'Open dispute record' : 'Resolved — recorded agreement'}</strong>
                        <span style={{ color: MUT }}> · opened {fmtDate(d.openedAt)}</span></p>
                      {(d.messages || []).map((m: Rec, i: number) => (
                        <p key={i} className="mt-1 rounded-lg px-2 py-1 text-[13px]" style={{ background: '#f7f1e3' }}>{m.body}
                          <span className="block text-[11px]" style={{ color: MUT }}>{m.by === selected.posterId ? 'Poster' : 'Claimant'} · {fmtDate(m.at)}</span></p>))}
                      {d.status === 'resolved' && <p className="mt-1 text-[13px]"><strong>Agreed:</strong> {d.resolution}
                        <span className="block text-[11px]" style={{ color: MUT }}>{d.resolutionKind} · {fmtDate(d.resolvedAt)}</span></p>}
                      {d.status === 'open' && (isPoster || isClaimant) && (<>
                        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault();
                          act(async () => { await run('board-dispute-message', { commissionId: selected.id, disputeId: d.id, body: disputeMsg }); setDisputeMsg(''); return 'Added to the dispute record.'; }); }}>
                          <div className="min-w-[180px] flex-1"><Field label="Add to the record">
                            <input aria-label="Add to the record" className={inputCls} style={inputStyle} value={disputeMsg} onChange={e => setDisputeMsg(e.target.value)} /></Field></div>
                          <button type="submit" className={btnGhost} style={{ borderColor: LINE, color: INK }} disabled={busy}>Add message</button>
                        </form>
                        <form className="mt-2" onSubmit={e => { e.preventDefault();
                          act(async () => { const r = await run('board-dispute-resolve', { commissionId: selected.id, disputeId: d.id, resolution }); setResolution(''); return r.note; }); }}>
                          <Field label="Resolution agreed">
                            <input aria-label="Resolution agreed" className={inputCls} style={inputStyle} value={resolution} onChange={e => setResolution(e.target.value)} placeholder="What did both sides agree?" /></Field>
                          <button type="submit" className={btnTeal + ' mt-2'} style={{ background: TEAL }} disabled={busy}>Record resolution</button>
                        </form>
                      </>)}
                    </li>))}</ul>}
                {(isPoster || isClaimant) && !(selected.disputes || []).some((d: Rec) => d.status === 'open') && (
                  <form className="mt-2" onSubmit={e => { e.preventDefault();
                    act(async () => { const r = await run('board-dispute-open', { commissionId: selected.id, reason: disputeReason }); setDisputeReason(''); return r.note; }); }}>
                    <Field label="Dispute reason">
                      <input aria-label="Dispute reason" className={inputCls} style={inputStyle} value={disputeReason} onChange={e => setDisputeReason(e.target.value)} placeholder="Say what happened, calmly" /></Field>
                    <button type="submit" className={btnGhost + ' mt-2'} style={{ borderColor: LINE, color: INK }} disabled={busy}><Scale className="h-4 w-4" />Open dispute</button>
                  </form>)}
              </Panel>

              {room === 'mine' && (
                <Panel title="Your two sides of the board" sub="Commissions you posted and commissions you claimed — both are records, neither pays here.">
                  <p className="text-sm">Posted: <strong>{mine?.posted?.length || 0}</strong> · Claimed: <strong>{mine?.claimed?.length || 0}</strong></p>
                </Panel>
              )}
            </div>
          </div>
        )}

        {/* GHSA advisories — real source only */}
        {room === 'open' && (
          <div className="mt-3"><Panel title="Security advisories" sub="From the GitHub Advisory Database via Concord's server — source and published date on every row. Nothing here is invented; if GitHub is unreachable, this says so."
            right={<button className={btnGhost} style={{ borderColor: LINE, color: INK }} onClick={loadAdvisories}><ShieldAlert className="h-4 w-4" />Load advisories</button>}>
            {advError && <Empty>{advError}</Empty>}
            {advisories === null && !advError && <Empty>Not loaded yet. Load advisories to draft a commission from a real GHSA record.</Empty>}
            {advisories && advisories.length > 0 && (
              <ul className="space-y-2">{advisories.map((a: Rec) => (
                <li key={a.ghsa_id} className="flex flex-wrap items-start gap-2 rounded-xl border bg-white p-3 text-sm" style={{ borderColor: LINE }}>
                  <span className="min-w-0 flex-1">
                    <a className="font-mono font-bold underline" style={{ color: TEAL }} href={a.html_url} target="_blank" rel="noopener noreferrer">{a.ghsa_id}</a>
                    <span className={chip + ' ml-2'} style={{ borderColor: LINE, color: MUT }}>{a.severity}</span>
                    <span className="mt-0.5 block">{a.summary}</span>
                    <span className="block text-xs" style={{ color: MUT }}>Source: GitHub Advisory Database · published {fmtDate(a.published_at)}</span>
                  </span>
                  <button className={btnGhost} style={{ borderColor: LINE, color: INK }}
                    onClick={() => { setPost(p => ({ ...p, title: `Fix ${a.ghsa_id}`, description: `${a.summary}\n\nAdvisory: ${a.html_url}`, category: 'security', tags: 'ghsa,security',
                      advisory: { ghsaId: a.ghsa_id, url: a.html_url, publishedAt: a.published_at } })); setShowPost(true); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                    Draft commission from advisory</button>
                </li>))}</ul>)}
          </Panel></div>
        )}

        {/* ecosystem + unsurfaced, honestly labelled */}
        <footer className="mt-3 rounded-2xl border p-3 text-[13px] leading-relaxed" style={{ background: PAPER, borderColor: LINE, color: MUT }}>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <strong style={{ color: INK }}>Ecosystem:</strong>
            <span><FolderKanban className="mr-1 inline h-4 w-4" />Projects — real handoff from a commission above (idempotent task, verified there)</span>
            <Link className="underline" href="/lenses/code"><Code2 className="mr-1 inline h-4 w-4" />Code (link only)</Link>
            <Link className="underline" href="/lenses/messages"><MessageSquare className="mr-1 inline h-4 w-4" />Messages (link only — nothing is sent from this board)</Link>
            <Link className="underline" href="/lenses/files"><Files className="mr-1 inline h-4 w-4" />Files (link only — submission file links are recorded as supplied)</Link>
          </p>
          <p className="mt-1">Not surfaced while rewards are off: legacy reward bounties and payouts, milestone reward release, earnings leaderboard, autofix staking. Those actions remain registered for their own tests and are not wired here — rewiring them is a money-on decision, not a redesign step.</p>
        </footer>
      </div>
    </div>
  );
}
