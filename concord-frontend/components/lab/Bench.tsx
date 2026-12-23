'use client';
/**
 * Lab, The Bench (approved look v2, 2026-12-22): one place to run a protocol,
 * keep the notebook, trace stock, analyse, and share a bench. This file is the
 * frame; each room is its own file and every record comes from useBench.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChartScatter, Check, FlaskConical, LayoutGrid, NotebookPen, Search, ShieldAlert, TestTubes, TriangleAlert, X } from 'lucide-react';
import { useUIStore } from '@/store/ui';
import css from './bench.module.css';
import { benchFonts } from './benchFonts';
import AnalysisRoom from './AnalysisRoom';
import { BenchesRoom } from './BenchesRoom';
import { NotebookRoom } from './NotebookRoom';
import { ProtocolsRoom } from './ProtocolsRoom';
import { SafetyRoom } from './SafetyRoom';
import SamplesRoom, { type Sub } from './SamplesRoom';
import { CommandBar, type CmdItem } from './bench-tools';
import { useBench } from './useBench';

const ROOMS = [
  { id: 'protocols', label: 'Protocols', icon: FlaskConical }, { id: 'notebook', label: 'Notebook', icon: NotebookPen }, { id: 'samples', label: 'Samples', icon: TestTubes },
  { id: 'analysis', label: 'Analysis', icon: ChartScatter }, { id: 'safety', label: 'Safety', icon: ShieldAlert }, { id: 'benches', label: 'Benches', icon: LayoutGrid },
] as const;
export type Room = (typeof ROOMS)[number]['id'];

export default function Bench() {
  const bench = useBench();
  const { entries, protocols, runs, items, orgs, org, inbox, ready, signedOut, error, notice, chooseBench, setError, setNotice } = bench;
  const [room, setRoom] = useState<Room>('protocols');
  const [entryId, setEntryId] = useState(''), [protocolId, setProtocolId] = useState(''), [runId, setRunId] = useState(''), [invite, setInvite] = useState('');
  const [writing, setWriting] = useState(false), [drafting, setDrafting] = useState<'new' | 'revise' | null>(null);
  const [sub, setSub] = useState<Sub>('stock');
  const [searching, setSearching] = useState(false);
  const searchAll = useUIStore((s) => s.setCommandPaletteOpen);

  // The address says what is open, so a reload, a link from ConKay or a shared link lands on it.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search), r = q.get('room');
    if (ROOMS.some((x) => x.id === r)) setRoom(r as Room);
    setEntryId(q.get('page') || ''); setProtocolId(q.get('protocol') || ''); setRunId(q.get('run') || ''); setInvite(q.get('join') || '');
    if (q.get('bench')) chooseBench(q.get('bench')!);
  }, [chooseBench]);
  const note = useCallback((set: Record<string, string>) => {
    const u = new URL(window.location.href);
    for (const [k, v] of Object.entries(set)) { if (v) u.searchParams.set(k, v); else u.searchParams.delete(k); }
    window.history.replaceState(null, '', u);
  }, []);
  // Coming back mid-run, the step in hand is what you came for.
  const landed = useRef(false);
  useEffect(() => {
    if (!ready || landed.current) return;
    landed.current = true;
    const q = new URLSearchParams(window.location.search);
    if (!q.has('protocol') && !q.has('run')) setRunId(runs.find((r) => r.kind === 'protocol' && r.status !== 'completed')?.id || '');
  }, [ready, runs]);
  const go = useCallback((r: Room) => { setRoom(r); note({ room: r, join: '' }); }, [note]);
  const openPage = (id: string) => { setEntryId(id); setWriting(false); go('notebook'); note({ page: id }); };
  const openRun = (id: string) => { setRunId(id); if (id) go('protocols'); note({ run: id }); };
  const openProtocol = (id: string) => { setProtocolId(id); setRunId(''); go('protocols'); note({ protocol: id, run: '' }); };
  const switchBench = (id: string) => { chooseBench(id); setEntryId(''); setProtocolId(''); setWriting(false); setDrafting(null); note({ bench: id, page: '', protocol: '' }); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        // the site's own search is one press further, inside this one
        e.preventDefault(); e.stopImmediatePropagation(); setSearching((v) => !v);
        return;
      }
      const el = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || el?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      const to = ROOMS[Number(e.key) - 1];
      if (to) go(to.id);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go]);

  const live = runs.find((r) => r.kind === 'protocol' && r.status !== 'completed');
  const waiting = inbox.filter((e) => e.canWitness).length;
  const alerts = items.filter((i) => i.lowStock || (i.expiryStatus && i.expiryStatus !== 'ok')).length;
  const counts: Partial<Record<Room, number>> = { notebook: entries.length, protocols: protocols.length, samples: items.length, benches: orgs.length };

  const commands: CmdItem[] = [
    { id: 'new-page', label: 'Write a notebook page', sub: '', group: 'Do', run: () => { go('notebook'); setWriting(true); } },
    { id: 'new-protocol', label: 'Write a protocol', sub: '', group: 'Do', run: () => { setRunId(''); note({ run: '' }); go('protocols'); setDrafting('new'); } },
    { id: 'site', label: 'Search the rest of Concord', sub: '', group: 'Do', run: () => searchAll?.(true) },
    ...ROOMS.map((r, i) => ({ id: `room-${r.id}`, label: r.label, sub: `press ${i + 1}`, group: 'Go to', run: () => go(r.id) })),
    ...runs.filter((r) => r.kind === 'protocol').map((r) => ({ id: r.id, label: r.protocolName || r.name, sub: r.status === 'completed' ? 'finished' : `step ${r.currentStep} of ${r.steps.length}`, group: 'Runs', run: () => openRun(r.id) })),
    ...entries.map((e) => ({ id: e.id, label: e.title, sub: e.status, group: 'Notebook', run: () => openPage(e.id) })),
    ...protocols.map((p) => ({ id: p.id, label: p.name, sub: `version ${p.version}`, group: 'Protocols', run: () => openProtocol(p.id) })),
    ...items.map((i) => ({ id: i.id, label: i.name, sub: `${i.quantity} ${i.unit}${i.lot ? `, lot ${i.lot}` : ''}`, group: 'Stock', run: () => { setSub('stock'); go('samples'); } })),
  ];

  return (
    <div className={`${css.bench} ${benchFonts}`}>
      <CommandBar open={searching} onClose={() => setSearching(false)} items={commands} />
      <div className={css.frame}>
        <nav aria-label="Lab rooms" className={css.rail}>
          {ROOMS.map(({ id, label, icon: Icon }) => (
            <button key={id} className={css.door} aria-current={room === id ? 'page' : undefined} onClick={() => go(id)}>
              <Icon aria-hidden />{label}
              {id === 'protocols' && live ? <span className={css.live} role="img" aria-label="A run is in progress" /> : !!counts[id] && <span className={css.count}>{counts[id]}</span>}
            </button>
          ))}
        </nav>
        <div className={css.body}>
          <div className={css.strip}>
            <button className={css.search} onClick={() => setSearching(true)} aria-label="Search your records or do something"><Search className="h-4 w-4 shrink-0" aria-hidden /><span>Search the Lab</span><kbd>⌘K</kbd></button>
            {!!orgs.length && <select aria-label="Which bench" className={css.field} style={{ minHeight: 40, maxWidth: 190, fontSize: 14 }} value={org?.orgId || ''} onChange={(e) => switchBench(e.target.value)}><option value="">My bench</option>{orgs.map((o) => <option key={o.orgId} value={o.orgId}>{o.name}</option>)}</select>}
            {live && !(room === 'protocols' && runId === live.id) && <button className={css.button} style={{ minHeight: 40 }} onClick={() => openRun(live.id)}><span className={css.live} style={{ position: 'static', margin: 0 }} />Step {live.currentStep} of {live.steps.length}</button>}
            {!!waiting && <button className={css.button} style={{ minHeight: 40 }} onClick={() => openPage(inbox.find((e) => e.canWitness)!.id)}>{waiting} to witness</button>}
            {!!alerts && <button className={`${css.button} ${css.warn}`} style={{ minHeight: 40, borderColor: 'var(--warn-line)' }} onClick={() => { setSub('stock'); go('samples'); }}>{alerts} stock {alerts === 1 ? 'alert' : 'alerts'}</button>}
          </div>
          <div className={css.room} key={room}>
            {error && <div role="alert" className={`${css.note} ${css.bad}`}><TriangleAlert /><span>{error}</span><button aria-label="Dismiss" onClick={() => setError('')}><X /></button></div>}
            {notice && <div role="status" className={css.note}><Check /><span>{notice}</span><button aria-label="Dismiss" onClick={() => setNotice('')}><X /></button></div>}
            {org && !bench.canWrite && ['notebook', 'protocols', 'samples'].includes(room) && <p className={`${css.note} ${css.warn}`}><span>You are a guest on {org.name}: you can read everything here. The bench lead can let you write.</span></p>}
            {signedOut ? (
              <section className={`${css.card} ${css.blank}`}><FlaskConical /><h2>Your own lab bench</h2><p className={css.muted}>Run protocols step by step, keep a notebook you can sign and have witnessed, and trace every result to the bottle it came from. It is free.</p><Link className={css.act} href="/login?from=%2Flenses%2Flab">Sign in to start</Link></section>
            ) : !ready ? <div className={css.two} role="status" aria-label="Opening your bench"><div className={css.bone} style={{ height: 240 }} /><div className={css.bone} style={{ height: 420 }} /></div> : (
              <>
                {room === 'protocols' && <ProtocolsRoom bench={bench} picked={protocolId} pick={openProtocol} runId={runId} openRun={openRun} editing={drafting} setEditing={setDrafting} openPage={openPage} />}
                {room === 'notebook' && <NotebookRoom bench={bench} picked={entryId} pick={(id) => { setEntryId(id); note({ page: id }); }} editing={writing} setEditing={setWriting} openRun={openRun} />}
                {room === 'samples' && <SamplesRoom bench={bench} sub={sub} setSub={setSub} openRun={openRun} openPage={openPage} />}
                {room === 'analysis' && <AnalysisRoom bench={bench} />}
                {room === 'safety' && <SafetyRoom bench={bench} />}
                {room === 'benches' && <BenchesRoom bench={bench} invite={invite} onOpen={(id) => { switchBench(id); go('notebook'); }} />}
              </>
            )}
          </div>
          <div className={css.keys} aria-label="Keyboard shortcuts"><span><kbd>⌘K</kbd> search</span><span><kbd>1</kbd> to <kbd>6</kbd> switch room</span></div>
        </div>
      </div>
    </div>
  );
}
