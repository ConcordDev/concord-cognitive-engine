'use client';
/** Shared benches: who is on them, what they may do, and the way in. Below, Concord's other science workspaces. */
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Atom, Beaker, Check, Dna, Layers, Link2, Magnet, Sigma } from 'lucide-react';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { lensRun } from '@/lib/api/client';
import css from './bench.module.css';
import { chipStone } from './bench-shared';
import { when, type BenchState, type Entry, type Org } from './useBench';

const ROLE: Record<string, string> = { pi: 'Lead', tech: 'Member', guest: 'Guest' };
const MAY: Record<string, string> = { pi: 'Can also edit protocols and set roles', tech: 'Can write, sign, run and use stock', guest: 'Can read' };
const SCIENCE = [
  ['chem', 'Chemistry', 'Solutions, spectra, structures', Beaker], ['bio', 'Biology', 'Sequences, primers, CRISPR guides', Dna], ['physics', 'Physics', 'Simulations you can share', Magnet],
  ['materials', 'Materials', 'Properties and selection', Layers], ['quantum', 'Quantum', 'Circuits and states', Atom], ['math', 'Math', 'Algebra, calculus, statistics', Sigma],
] as const;
interface Roster { members: { userId: string; tier: string; you?: boolean }[]; canManageMembers: boolean }

function BenchCard({ org, bench, onOpen }: { org: Org; bench: BenchState; onOpen: () => void }) {
  const { act, busy } = bench;
  const [roster, setRoster] = useState<Roster | null>(null);
  const [copied, setCopied] = useState(false);
  const read = useCallback(async () => { try { const { data } = await lensRun('lab', 'org-members', { orgId: org.orgId }); if (data?.ok) setRoster(data.result as Roster); } catch { /* the card still shows the bench */ } }, [org.orgId]);
  // read when the count changes, so someone who just joined shows up
  useEffect(() => { void read(); }, [read, org.memberCount]);
  const [on, setOn] = useState<{ pages: Entry[]; protocols: number; stock: number } | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all(['notebook-list', 'protocol-list', 'inventory-list'].map((a) => lensRun('lab', a, { orgId: org.orgId })))
      .then(([n, p, s]) => { if (live) setOn({ pages: n.data?.result?.entries || [], protocols: p.data?.result?.protocols?.length || 0, stock: s.data?.result?.items?.length || 0 }); }).catch(() => {});
    return () => { live = false; };
  }, [org.orgId]);
  const here = bench.org?.orgId === org.orgId;
  return (
    <li className={css.card}>
      <div className={css.head}><h2>{org.name}</h2><span className={chipStone}>You: {ROLE[org.tier] || org.tier}</span></div>
      {org.description && <p className={`${css.muted} mt-1`}>{org.description}</p>}
      <div className="mt-3 grid gap-x-8 gap-y-3 md:grid-cols-2"><ul className={css.lines}>{(roster?.members || []).map((m) => (
        <li key={m.userId} className={css.head}>
          <span className="min-w-0 flex-1"><b>{m.userId}</b>{m.you && ' (you)'}<span className={`${css.small} block`}>{MAY[m.tier]}</span></span>
          {roster?.canManageMembers && !m.you
            ? <select aria-label={`Role of ${m.userId}`} className={css.field} disabled={busy} value={m.tier} onChange={async (e) => { if (await act('org-set-role', { orgId: org.orgId, username: m.userId, tier: e.target.value }, `${m.userId} is now ${ROLE[e.target.value]}.`)) void read(); }}>{Object.entries(ROLE).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            : <span className={css.muted}>{ROLE[m.tier]}</span>}
        </li>))}</ul>
        <div className={css.well}>
          <h3>Latest pages</h3>
          {on?.pages.length ? <ul className={css.lines}>{on.pages.slice(0, 5).map((e) => <li key={e.id} style={{ padding: '7px 0' }} className="text-[14px]"><b className="font-semibold">{e.title}</b><span className={`${css.small} block`}>{e.author}, {e.status}, {when(e.updatedAt || e.createdAt)}</span></li>)}</ul> : <p className={`${css.muted} mt-1`}>{on ? 'No pages here yet.' : 'Loading'}</p>}
          {on && <p className={`${css.small} mt-1`}>{on.pages.length} {on.pages.length === 1 ? 'page' : 'pages'}, {on.protocols} {on.protocols === 1 ? 'protocol' : 'protocols'}, {on.stock} in stock</p>}
        </div>
      </div>
      <div className={`${css.head} mt-3`}>
        <button className={here ? css.button : css.act} disabled={here} onClick={onOpen}>{here ? <><Check />You are working here</> : 'Work on this bench'}</button>
        <button className={css.button} onClick={async () => { try { await navigator.clipboard.writeText(`${window.location.origin}/lenses/lab?room=benches&join=${encodeURIComponent(org.orgId)}`); setCopied(true); } catch { bench.setError(`Your browser did not allow copying. The bench id is ${org.orgId}.`); } }}>{copied ? <><Check />Invite link copied</> : <><Link2 />Copy invite link</>}</button>
        <span className={css.push}><StickyDeleteConfirm armLabel="Leave" confirmLabel={`Leave ${org.name}?`} armAriaLabel={`Leave ${org.name}`} confirmAriaLabel="Confirm leaving" cancelAriaLabel="Stay" className={css.button} disabled={busy} onConfirm={async () => { if (await act('org-leave', { orgId: org.orgId }, `You left ${org.name}.`) && here) bench.chooseBench(''); }} /></span>
      </div>
    </li>
  );
}

export function BenchesRoom({ bench, invite, onOpen }: { bench: BenchState; invite: string; onOpen: (id: string) => void }) {
  const { orgs, act, busy } = bench;
  const [name, setName] = useState(''), [join, setJoin] = useState(invite);
  const already = orgs.some((o) => o.orgId === join.trim());
  return (
    <div className={css.run}>
      <div className={css.stack}>
        {!orgs.length && <section className={css.card}><h2>Work with other people</h2><p className={`${css.muted} mt-1`}>A bench shares one notebook, protocol library and stock. Your own stay private. Start one here, or open the invite link someone sent you.</p></section>}
        {!!orgs.length && <ul className={css.stack}>{orgs.map((o) => <BenchCard key={o.orgId} org={o} bench={bench} onOpen={() => onOpen(o.orgId)} />)}</ul>}
        <section className={css.card} aria-label="Science workspaces">
          <h2>More science in Concord</h2>
          <div className="mt-3 grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 230px), 1fr))' }}>{SCIENCE.map(([id, label, what, Icon]) => <Link key={id} href={`/lenses/${id}`} className={`${css.well} flex items-center gap-3 hover:bg-[color:var(--glass-wash)]`} style={{ padding: 16 }}><Icon className="h-6 w-6 shrink-0" style={{ color: 'var(--glass)' }} /><span><b className="block text-[15px]">{label}</b><span className={css.small}>{what}</span></span></Link>)}</div>
        </section>
      </div>
      <aside className={css.stack}>
        <form className={css.card} aria-label="Join a bench" onSubmit={async (e) => { e.preventDefault(); const id = join.trim().match(/[?&]join=([^&#]+)/)?.[1]; if (await act('org-join', { orgId: id ? decodeURIComponent(id) : join.trim() }, 'You joined as a guest. The bench lead can change your role.')) setJoin(''); }}>
          <h3>Join a bench</h3>
          <label className={`${css.label} mt-2`}>Invite link<input className={css.field} required value={join} onChange={(e) => setJoin(e.target.value)} /></label>
          <button className={`${invite && !already ? css.act : css.button} mt-2 w-full`} disabled={busy || !join.trim() || already}>{already ? 'Joined' : 'Join'}</button>
        </form>
        <form className={css.card} aria-label="Start a bench" onSubmit={async (e) => { e.preventDefault(); if (await act('org-create', { name }, `${name.trim()} is ready. Send someone the invite link.`)) setName(''); }}>
          <h3>Start a bench</h3>
          <label className={`${css.label} mt-2`}>Name<input className={css.field} required maxLength={160} value={name} onChange={(e) => setName(e.target.value)} placeholder="Kitchen Chemistry Lab" /></label>
          <button className={`${orgs.length || invite ? css.button : css.act} mt-2 w-full`} disabled={busy || !name.trim()}>Create</button>
        </form>
        <section className={css.card} aria-label="Roles"><h3>Who can do what</h3><dl className={css.facts} style={{ marginBottom: 0 }}>{Object.keys(ROLE).map((k) => [<dt key={k}>{ROLE[k]}</dt>, <dd key={`${k}d`}>{MAY[k]}</dd>])}</dl></section>
      </aside>
    </div>
  );
}
