'use client';

/** Belongings: what you own, room by room, ready for the day you have to prove it. */
import { WorkThread } from '@/components/threads/WorkThread';
import { useEffect, useState } from 'react';
import { AddDoc, day, DocList, Field, Remove, run, saveFile, Sheet, type Asset, type PageProps } from './kit';
import css from './folder.module.css';

const blank = { name: '', value: '', room: '', serialNumber: '', boughtOn: '', policyId: '' };

function ThingForm({ a, f, act, busy, close }: PageProps & { a?: Asset; close?: () => void }) {
  const [d, setD] = useState(a ? { name: a.name, value: a.value == null ? '' : String(a.value), room: a.room || '', serialNumber: a.serialNumber || '', boughtOn: a.boughtOn || '', policyId: a.policyId || '' } : blank);
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value }));
  return (
    <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run(a ? 'asset-update' : 'asset-add', a ? { ...d, id: a.id } : d); if (!a) setD({ ...blank, room: d.room, policyId: d.policyId }); close?.(); return a ? `${d.name} saved.` : `${d.name} added.`; }); }}>
      <div className={css.grid}>
        <Field label="What is it"><input required maxLength={120} value={d.name} onChange={set('name')} /></Field>
        <Field label="Worth"><input type="number" min={0} step="any" value={d.value} onChange={set('value')} /></Field>
        <Field label="Room or place"><input maxLength={60} list="pf-rooms" value={d.room} onChange={set('room')} /></Field>
        <Field label="Serial number"><input maxLength={60} value={d.serialNumber} onChange={set('serialNumber')} /></Field>
        <Field label="Bought on"><input type="date" max={f.today} value={d.boughtOn} onChange={set('boughtOn')} /></Field>
        <Field label="Policy it is on"><select value={d.policyId} onChange={set('policyId')}><option value="">None</option>{f.policies.map((p) => <option key={p.id} value={p.id}>{p.carrier} ({p.policyNumber})</option>)}</select></Field>
      </div>
      <datalist id="pf-rooms">{[...new Set(f.assets.map((x) => x.room).filter(Boolean))].map((r) => <option key={r} value={r!} />)}</datalist>
      <div className={css.row}><button type="submit" className={css.main} disabled={busy}>{a ? 'Save' : 'Add belonging'}</button>{close && <button type="button" className={css.link} onClick={close}>Close</button>}</div>
    </form>
  );
}

export default function BelongingsPage(props: PageProps) {
  const { f, fmt, act, busy, open } = props;
  const [bare, setBare] = useState(false);
  const [openId, setOpen] = useState<string | null>(f.assets.some((a) => a.id === open) ? open : null);
  const [vans, setVans] = useState(0);
  useEffect(() => { run<{ waiting: number }>('belongings-from-automotive').then((r) => setVans(r.waiting)).catch(() => setVans(0)); }, [f.assets.length]);
  const shown = f.assets.filter((a) => !bare || !a.policyId);
  const rooms = [...new Set(shown.map((a) => a.room || ''))].sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || a.localeCompare(b));
  const policy = (id: string | null) => f.policies.find((p) => p.id === id)?.carrier || '';
  return (
    <div className={css.cols}>
      <Sheet title={`${f.assets.length} ${f.assets.length === 1 ? 'belonging' : 'belongings'}`} aside={<div className={css.row}>
        {f.assets.length > 0 && <button type="button" className={css.btn} aria-pressed={bare} onClick={() => setBare(!bare)}>Not on a policy ({f.totals.belongingsUncovered})</button>}
        {f.assets.length > 0 && <button type="button" className={css.link} onClick={() => saveFile('belongings.csv', [['Room', 'Item', 'Worth', 'Serial number', 'Bought on', 'Policy', 'Photos and papers'], ...f.assets.map((a) => [a.room, a.name, a.value, a.serialNumber, a.boughtOn, policy(a.policyId), a.files?.length || 0])])}>Download list</button>}
      </div>}>
        {rooms.map((r) => {
          const here = shown.filter((a) => (a.room || '') === r);
          return (
            <div key={r || 'none'} className={css.room}>
              <h3>{r || 'No room set'}<span className={css.typed}>{fmt(here.reduce((n, a) => n + (a.value || 0), 0))}</span></h3>
              <ul className={css.lines}>{here.map((a) => (
                <li key={a.id}>
                  <div className={css.split2}>
                    <button type="button" className={css.name} aria-expanded={openId === a.id} onClick={() => setOpen(openId === a.id ? null : a.id)}>{a.name}</button>
                    <span className={css.note}>{[policy(a.policyId) || 'Not on a policy', a.serialNumber, a.boughtOn && `bought ${day(a.boughtOn)}`, a.files?.length ? `${a.files.length} ${a.files.length === 1 ? 'photo or paper' : 'photos and papers'}` : ''].filter(Boolean).join(', ')}</span>
                    <b className={css.typed}>{a.value == null ? 'No value' : fmt(a.value)}</b>
                  </div>
                  {openId === a.id && <div className={css.inset}><WorkThread on={`insurance.belonging:${a.id}`} within="insurance" /><ThingForm {...props} a={a} close={() => setOpen(null)} /><DocList docs={a.files || []} owner="asset" id={a.id} act={act} busy={busy} /><div className={`${css.pad} ${css.row}`}><AddDoc owner="asset" id={a.id} act={act} busy={busy} photo /><Remove label="Delete" what={a.name} busy={busy} onYes={() => void act(async () => { await run('asset-delete', { id: a.id }); return `${a.name} deleted.`; })} /></div></div>}
                </li>))}</ul>
            </div>);
        })}
        {!shown.length && <p className={css.empty}>{f.assets.length ? 'Everything here is on a policy.' : 'Start with the things that would hurt to replace. A photo and a serial number make a claim much easier.'}</p>}
      </Sheet>
      <div className={css.stack}>
        <Sheet title="Add a belonging"><ThingForm {...props} /></Sheet>
        {vans > 0 && <Sheet title="From Automotive"><div className={css.pad}><p>{vans === 1 ? 'One vehicle you keep in Automotive is not here yet.' : `${vans} vehicles you keep in Automotive are not here yet.`}</p><button type="button" className={css.btn} disabled={busy} onClick={() => void act(async () => { const r = await run<{ added: number }>('belongings-from-automotive', { bring: true }); return `${r.added} ${r.added === 1 ? 'vehicle' : 'vehicles'} added.`; })}>{vans === 1 ? 'Add it' : 'Add them'}</button></div></Sheet>}
      </div>
    </div>
  );
}
