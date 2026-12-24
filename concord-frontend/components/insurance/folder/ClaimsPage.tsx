'use client';

/** Claims: what happened, what was lost, who you spoke to, and what the insurer said. You keep the record; Concord sends nothing to an insurer. */
import { WorkThread } from '@/components/threads/WorkThread';
import { useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { AddDoc, day, DocList, Field, PolicyPick, Remove, run, Sheet, tel, type Asset, type Claim, type ClaimItem, type PageProps } from './kit';
import css from './folder.module.css';

const WORDS: Record<string, [string, string]> = { recorded: ['Only in this folder', 'wait'], submitted: ['Sent to the insurer', 'wait'], under_review: ['With the insurer', 'wait'], approved: ['Accepted', 'good'], denied: ['Turned down', 'bad'], paid: ['Paid', 'good'], closed: ['Closed', 'off'] };
const STEPS: [string, string][] = [['incidentRecorded', 'What happened'], ['documentsGathered', 'Photos and papers'], ['sentToInsurer', 'Sent to insurer'], ['decisionRecorded', 'Decision']];
interface Row { name: string; amount: string; assetId: string }
const total = (items: ClaimItem[]) => items.reduce((n, i) => n + (i.amount || 0), 0);

function Items({ rows, setRows, assets }: { rows: Row[]; setRows: (fn: (r: Row[]) => Row[]) => void; assets: Asset[] }) {
  const left = assets.filter((a) => !rows.some((r) => r.assetId === a.id));
  const edit = (i: number, k: 'name' | 'amount') => (e: { target: { value: string } }) => setRows((all) => all.map((r, n) => (n === i ? { ...r, [k]: e.target.value } : r)));
  return (
    <fieldset className={css.covers}><legend>What was lost or damaged</legend>
      {rows.map((r, i) => (
        <div key={i} className={css.coverLine} data-two="">
          <input aria-label={`Item ${i + 1}`} placeholder="Item" maxLength={120} value={r.name} onChange={edit(i, 'name')} />
          <input aria-label={`Cost of item ${i + 1}`} placeholder="Cost" type="number" min={0} step="any" value={r.amount} onChange={edit(i, 'amount')} />
          <button type="button" className={css.link} aria-label={`Take out item ${i + 1}`} onClick={() => setRows((all) => all.filter((_, n) => n !== i))}>Remove</button>
        </div>))}
      <div className={css.row}>
        <button type="button" className={css.link} onClick={() => setRows((all) => [...all, { name: '', amount: '', assetId: '' }])}>Add an item</button>
        {left.length > 0 && <select aria-label="Add from your belongings" value="" onChange={(e) => { const a = left.find((x) => x.id === e.target.value); if (a) setRows((all) => [...all, { name: a.name, amount: a.value == null ? '' : String(a.value), assetId: a.id }]); }}><option value="">Add from your belongings</option>{left.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
      </div>
    </fieldset>
  );
}
const pack = (rows: Row[]) => rows.filter((r) => r.name.trim()).map((r) => ({ name: r.name, amount: r.amount, assetId: r.assetId || undefined }));

function NewClaim({ f, act, busy, go, about }: PageProps) {
  const [policyId, setPolicy] = useState(about || f.policies[0]?.id || '');
  const [what, setWhat] = useState(''); const [when, setWhen] = useState(f.today); const [rows, setRows] = useState<Row[]>([]);
  const policy = f.policies.find((p) => p.id === policyId);
  return (
    <Sheet title="Start a claim record">
      <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await run<{ claim: Claim }>('claim-file', { policyId, carrier: policy?.carrier, description: what, incidentDate: when, items: pack(rows) }); go('claims', r.claim.id); return 'Claim record started. Add photos next, then call your insurer.'; }); }}>
        <div className={css.grid}><PolicyPick policies={f.policies} value={policyId} onChange={setPolicy} /><Field label="When it happened"><input type="date" max={f.today} required value={when} onChange={(e) => setWhen(e.target.value)} /></Field></div>
        <Field label="What happened"><textarea rows={3} required maxLength={5000} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="Where you were, what was damaged, who else was there" /></Field>
        <Items rows={rows} setRows={setRows} assets={f.assets} />
        <div className={css.row}><button type="submit" className={css.main} disabled={busy}>Start record</button><button type="button" className={css.link} onClick={() => go('claims')}>Cancel</button></div>
        <p className={css.note}>This keeps your record. To make the claim, contact {policy?.carrier || 'your insurer'}{policy?.claimsPhone ? <> on <a href={tel(policy.claimsPhone)}>{policy.claimsPhone}</a></> : ''}.</p>
      </form>
    </Sheet>
  );
}

function OpenClaim({ c, f, fmt, act, busy, go }: PageProps & { c: Claim }) {
  const policy = f.policies.find((p) => p.id === c.policyId);
  const [d, setD] = useState({ status: c.status, submittedDate: c.submittedDate || '', claimNumber: c.claimNumber || '', adjuster: c.adjuster || '', adjusterPhone: c.adjusterPhone || '', claimAmount: c.claimAmount == null ? '' : String(c.claimAmount), payoutAmount: c.payoutAmount == null ? '' : String(c.payoutAmount), outcomeNote: c.outcomeNote || '' });
  const [rows, setRows] = useState<Row[]>(() => (c.items || []).map((i) => ({ name: i.name, amount: i.amount == null ? '' : String(i.amount), assetId: i.assetId || '' })));
  const [note, setNote] = useState('');
  const set = (k: keyof typeof d) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value }));
  const items = c.items || [];
  return (
    <>
      <Sheet title={policy ? `Claim with ${policy.carrier}` : `Claim with ${c.carrier}`} aside={<span className={css.stamp} data-tone={(WORDS[c.status] || WORDS.recorded)[1]}>{(WORDS[c.status] || WORDS.recorded)[0]}</span>}>
        <div className={css.pad}>
          <p className={css.story}>{c.description}</p>
          <p className={css.note}>{c.incidentDate ? `Happened ${day(c.incidentDate)}. ` : ''}Policy <span className={css.typed}>{c.policyNumber || 'not linked'}</span>{c.claimNumber && <>, claim <span className={css.typed}>{c.claimNumber}</span></>}{policy?.claimsPhone && <>. Claims line <a href={tel(policy.claimsPhone)}>{policy.claimsPhone}</a></>}</p>
          <div className={css.stepper} role="group" aria-label="Steps">{STEPS.map(([k, label]) => <button key={k} type="button" aria-pressed={!!c.checklist[k]} disabled={busy || k === 'incidentRecorded'} onClick={() => void act(async () => { await run('claim-update', { id: c.id, checklist: { [k]: !c.checklist[k] } }); return c.checklist[k] ? `${label}: not done yet.` : `${label}: done.`; })}>{label}</button>)}</div>
        </div>
      </Sheet>
      <div className={css.halves}>
        <Sheet title="Where it stands">
          <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('claim-update', { id: c.id, ...d }); return 'Claim saved.'; }); }}>
            <div className={css.grid}>
              <Field label="Status"><select value={d.status} onChange={set('status')}>{Object.entries(WORDS).map(([k, [w]]) => <option key={k} value={k}>{w}</option>)}</select></Field>
              <Field label="Sent on"><input type="date" value={d.submittedDate} onChange={set('submittedDate')} /></Field>
              <Field label="Claim number"><input maxLength={64} value={d.claimNumber} onChange={set('claimNumber')} /></Field>
              <Field label="Who is handling it"><input maxLength={120} value={d.adjuster} onChange={set('adjuster')} /></Field>
              <Field label="Their phone"><input type="tel" maxLength={40} value={d.adjusterPhone} onChange={set('adjusterPhone')} /></Field>
              <Field label="You claimed"><input type="number" min={0} step="any" value={d.claimAmount} onChange={set('claimAmount')} /></Field>
              <Field label="They paid"><input type="number" min={0} step="any" value={d.payoutAmount} onChange={set('payoutAmount')} /></Field>
              <Field label="What they decided"><input maxLength={500} value={d.outcomeNote} onChange={set('outcomeNote')} /></Field>
            </div>
            <div className={css.row}><button type="submit" className={css.main} disabled={busy}>Save</button><Remove label="Delete" what="this claim" busy={busy} onYes={() => void act(async () => { await run('claim-delete', { id: c.id }); go('claims'); return 'Claim record and its files deleted.'; })} /></div>
          </form>
        </Sheet>
        <Sheet title="Photos and papers"><DocList docs={c.files || []} owner="claim" id={c.id} act={act} busy={busy} /><div className={css.pad}><AddDoc owner="claim" id={c.id} act={act} busy={busy} photo /></div></Sheet>
        <Sheet title="Lost or damaged" aside={items.length ? <b className={css.typed}>{fmt(total(items))}</b> : undefined}>
          <form className={css.pad} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('claim-update', { id: c.id, items: pack(rows) }); return 'Item list saved.'; }); }}><Items rows={rows} setRows={setRows} assets={f.assets} /><button type="submit" className={css.btn} disabled={busy}>Save list</button></form>
        </Sheet>
        <Sheet title="Calls and letters">
          {!!c.notes?.length && <ul className={css.lines}>{[...c.notes].reverse().map((n, i) => <li key={i}><span className={css.note}>{new Date(n.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span> {n.text}</li>)}</ul>}
          <form className={`${css.pad} ${css.row}`} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('claim-update', { id: c.id, note }); setNote(''); return 'Note added.'; }); }}><input aria-label="New note" placeholder="Who you spoke to and what they said" required maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /><button type="submit" className={css.btn} disabled={busy}>Add note</button></form>
        </Sheet>
      </div>
    </>
  );
}

export default function ClaimsPage(props: PageProps) {
  const { f, fmt, go, open } = props;
  const c = open === 'new' ? undefined : f.claims.find((x) => x.id === open) || f.claims[0];
  const adding = open === 'new' || !f.claims.length;
  return (
    <div className={css.desk} data-open={open || !f.claims.length ? '' : undefined}>
      <WorkThread on={c ? `insurance.claim:${c.id}` : null} within="insurance" stamp={c?.status} />
      <div>
        <Sheet title={`${f.claims.length} ${f.claims.length === 1 ? 'claim' : 'claims'}`}>
          <ul className={css.picks}>
            {f.claims.map((x) => <li key={x.id}><button type="button" aria-current={c?.id === x.id ? 'true' : undefined} onClick={() => go('claims', x.id)}><span><b>{x.description}</b><small>{x.carrier}{x.incidentDate ? `, ${day(x.incidentDate, f.today)}` : ''}</small></span><span><b className={css.typed}>{x.claimAmount == null ? '' : fmt(x.claimAmount)}</b><small>{(WORDS[x.status] || WORDS.recorded)[0]}</small></span></button></li>)}
            {!f.claims.length && <li className={css.empty}>Nothing has gone wrong yet. Good.</li>}
          </ul>
          <div className={css.pad}><button type="button" className={css.main} onClick={() => go('claims', 'new')}>Start a claim record</button></div>
        </Sheet>
      </div>
      <div className={css.stack}>
        {open && <button type="button" className={css.back} onClick={() => go('claims')}><ChevronLeft size={18} aria-hidden />All claims</button>}
        {adding ? (f.policies.length ? <NewClaim key={props.about || 'new'} {...props} /> : <p className={css.empty}>Add the policy first, then start a claim record against it.</p>) : c && <OpenClaim key={c.id} {...props} c={c} />}
      </div>
    </div>
  );
}
