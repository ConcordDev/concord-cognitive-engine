'use client';
/** Protocols: the library, one protocol to read, and the runs made from it. */
import { WorkThread } from '@/components/threads/WorkThread';
import { useState } from 'react';
import { Copy, FlaskConical, Pencil, Play, Plus, TriangleAlert } from 'lucide-react';
import css from './bench.module.css';
import { chipAmber, chipStone } from './bench-shared';
import { ExportButtons } from './bench-tools';
import { RunView } from './RunView';
import { StepEditor, type ProtocolDraft } from './StepEditor';
import { when, type BenchState } from './useBench';

interface Validation { protocolId: string; valid: boolean; issues: { severity: string; message: string }[] }

export function ProtocolsRoom({ bench, picked, pick, runId, openRun, editing, setEditing, openPage }: {
  bench: BenchState; picked: string; pick: (id: string) => void; runId: string; openRun: (id: string) => void; editing: 'new' | 'revise' | null; setEditing: (e: 'new' | 'revise' | null) => void; openPage: (id: string) => void;
}) {
  const { protocols, runs, busy, act, canEditProtocols: canWrite } = bench;
  const [query, setQuery] = useState('');
  const [checked, setChecked] = useState<Validation | null>(null);
  const run = runs.find((r) => r.id === runId && r.kind === 'protocol');
  if (run) return <><WorkThread on={`lab.run:${run.id}`} within="lab" stamp={`${run.status}${run.currentStep}`} /><RunView run={run} bench={bench} onBack={() => openRun('')} onOpenPage={openPage} /></>;

  const proto = protocols.find((p) => p.id === picked) || protocols[0] || null;
  const shown = protocols.filter((p) => `${p.name} ${p.category} ${p.description || ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  const its = runs.filter((r) => r.kind === 'protocol' && (!proto || r.protocolId === proto.id));
  const other = runs.filter((r) => r.kind === 'protocol' && r.status !== 'completed' && r.protocolId !== proto?.id);
  const start = async () => { const r = await act('protocol-run', { id: proto!.id }); if (r?.run) openRun(r.run.id); };
  const save = async (d: ProtocolDraft) => {
    const r = editing === 'revise' && proto
      ? await act('protocol-revise', { id: proto.id, steps: d.steps }, `Version ${proto.version + 1} saved. Version ${proto.version} is kept.`)
      : await act('protocol-create', { ...d }, 'Protocol saved.');
    if (r?.protocol) { pick(r.protocol.id); setEditing(null); setChecked(null); }
  };
  const runList = (list: typeof runs) => <ul className={css.list}>{list.slice(0, 12).map((r) => <li key={r.id}><button className={css.row} onClick={() => openRun(r.id)}>{r.protocolName || r.name}<small>{r.status === 'completed' ? `Finished ${when(r.completedAt)}` : `At step ${r.currentStep} of ${r.steps.length}`}</small></button></li>)}</ul>;

  return (
    <div className={css.three}>
      {proto && <WorkThread on={`lab.protocol:${proto.id}`} within="lab" />}
      <section className={css.card} aria-label="Protocol library">
        <div className={css.head}><h3>Library</h3>{canWrite && <button className={`${css.link} ${css.push}`} onClick={() => setEditing('new')}><Plus className="h-4 w-4" />New</button>}</div>
        {protocols.length > 3 && <input aria-label="Search protocols" className={`${css.field} mt-2 w-full`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search protocols" />}
        <ul className={`${css.list} mt-2`}>{shown.map((p) => <li key={p.id}><button className={css.row} aria-pressed={proto?.id === p.id && editing !== 'new'} onClick={() => { pick(p.id); setEditing(null); setChecked(null); }}>{p.name}<small>{p.steps.length} {p.steps.length === 1 ? 'step' : 'steps'}, version {p.version}</small></button></li>)}</ul>
        {!protocols.length && <p className={`${css.muted} mt-2`}>Your protocols are listed here.</p>}
        {!!protocols.length && !shown.length && <p className={css.muted}>No protocol matches “{query}”.</p>}
        <div className="mt-3"><ExportButtons kind="protocols" records={protocols} rows={protocols.map((p) => ({ id: p.id, name: p.name, kind: p.category, version: p.version, steps: p.steps.map((s) => `${s.order}. ${s.text}`).join(' | ') }))} /></div>
      </section>

      <div className={`${css.stack} ${css.first}`}>
        {editing ? <StepEditor key={`${editing}-${editing === 'revise' ? proto?.id : ''}`} protocol={editing === 'revise' ? proto : null} busy={busy} onSave={save} onCancel={() => setEditing(null)} /> : !proto ? (
          <section className={`${css.card} ${css.blank}`}>
            <FlaskConical />
            <h2>No protocols yet</h2>
            <p className={css.muted}>Write the steps once. Then run them with a reading, a timer and a reason at each one. A ConKay design can also send its load test here.</p>
            {canWrite && <button className={css.act} onClick={() => setEditing('new')}>Write a protocol</button>}
          </section>
        ) : (
          <section className={css.card} aria-label={proto.name}>
            <div className={css.head}><h2>{proto.name}</h2><span className={`${chipStone} ${css.push}`}>Version {proto.version}</span></div>
            <p className={`${css.muted} mt-1`}>{[proto.category, proto.totalMinutes ? `about ${proto.totalMinutes} min` : '', proto.sourceLink ? `from the ConKay design ${proto.sourceLink.name || proto.sourceLink.id}` : ''].filter(Boolean).join(', ')}</p>
            {proto.description && <p className="mt-2">{proto.description}</p>}
            {(proto.warnings || []).map((w) => <p key={w} className={`${css.note} ${css.warn} mt-3`}><TriangleAlert /><span>{w}</span></p>)}
            <ol className={`${css.lines} mt-3`}>{proto.steps.map((s) => (
              <li key={s.order} className="grid grid-cols-[28px_minmax(0,1fr)_auto] gap-x-2">
                <span className={`${css.num} ${css.muted}`}>{s.order}</span>
                <span>{s.text}{s.critical && <> <span className={chipAmber}>Critical</span></>}{s.why && <span className={`${css.small} block whitespace-pre-line`}>{s.why}</span>}</span>
                {!!s.durationMinutes && <span className={`${css.num} ${css.small}`}>{s.durationMinutes} min</span>}
              </li>))}</ol>
            <div className={`${css.head} mt-4`}>
              <button className={`${css.act} ${css.wide}`} disabled={busy || !proto.steps.length} onClick={() => void start()}><Play />Start a run</button>
              {canWrite && <button className={css.button} onClick={() => setEditing('revise')}><Pencil />Revise</button>}
              {canWrite && <button className={css.button} disabled={busy} onClick={async () => { const r = await act('protocol-create', { name: `${proto.name} copy`, category: proto.category, description: proto.description || '', steps: proto.steps }, `Copied as “${proto.name} copy”.`); if (r?.protocol) pick(r.protocol.id); }}><Copy />Duplicate</button>}
              <button className={css.button} disabled={busy} onClick={async () => { const r = await act('validate-protocol', { id: proto.id }); if (r) setChecked(r); }}>Check it</button>
            </div>
            {its.some((x) => x.steps.some((k) => k.reading)) && (
              <div className="mt-6 overflow-x-auto" aria-label="Readings compared"><h3>Readings, run by run</h3>
                <table className={`${css.sheet} mt-1`}><thead><tr><th>Step</th>{its.slice(0, 5).map((x) => <th key={x.id}><button className="underline" onClick={() => openRun(x.id)}>{when(x.startedAt).replace(/, \d{4},/, ',')}</button></th>)}</tr></thead>
                  <tbody>{proto.steps.filter((k) => its.slice(0, 5).some((x) => x.protocolVersion === proto.version && x.steps[k.order - 1]?.reading)).map((k) => <tr key={k.order}><td className="max-w-[260px]">{k.order}. {k.text}</td>{its.slice(0, 5).map((x) => <td key={x.id} className={css.num}>{x.protocolVersion === proto.version ? x.steps[k.order - 1]?.reading || '' : <span className={css.small}>version {x.protocolVersion}</span>}</td>)}</tr>)}</tbody></table></div>
            )}
            {checked?.protocolId === proto.id && (
              <div className={`${css.well} mt-3`} role="status" aria-label="Protocol check">
                {checked.issues.length ? <ul className="grid gap-1.5">{checked.issues.map((i, k) => <li key={k} className="text-[14px]"><span className={i.severity === 'error' ? chipAmber : chipStone}>{i.severity === 'error' ? 'Fix' : 'Consider'}</span> {i.message}</li>)}</ul> : <p>Every step has text and every critical step has a time.</p>}
              </div>
            )}
          </section>
        )}
      </div>

      <aside className={css.stack}>
        {!!bench.items.length && !editing && <section className={css.card} style={{ order: 2 }} aria-label="Stock on hand"><h3>Stock on hand</h3><ul className={`${css.lines} mt-1`}>{bench.items.slice(0, 12).map((i) => <li key={i.id} className="flex items-baseline gap-2 text-[14px]" style={{ padding: '7px 0' }}><span className="min-w-0 flex-1 truncate">{i.name}</span>{i.lowStock && <span className={chipAmber}>Low</span>}<span className={css.num}>{i.quantity} {i.unit}</span></li>)}</ul></section>}
        {!!other.length && <section className={css.card}><h3 className="mb-1">In progress</h3>{runList(other)}</section>}
        <section className={css.card} aria-label="Runs">
          <h3 className="mb-1">{proto ? 'Runs of this protocol' : 'Runs'}</h3>
          {its.length ? runList(its) : <p className={css.muted}>None yet.</p>}
          <div className="mt-3"><ExportButtons kind="runs" records={runs} rows={runs.map((r) => ({ id: r.id, name: r.protocolName || r.name, version: r.protocolVersion ?? '', status: r.status || 'imported', started: r.startedAt || r.importedAt || '', finished: r.completedAt || '', readings: (r.steps || []).filter((s) => s.reading).map((s) => `${s.order}: ${s.reading}`).join(' | '), stock: (r.used || []).map((u) => `${u.amount} ${u.unit} ${u.name}${u.lot ? ` lot ${u.lot}` : ''}`).join(' | ') }))} /></div>
        </section>
      </aside>
    </div>
  );
}
