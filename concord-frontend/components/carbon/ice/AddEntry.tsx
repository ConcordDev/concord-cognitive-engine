'use client';
/** Adding a record: pick what it was, how much and when. The bubble freezes only once the server has it. */
import { useMemo, useState } from 'react';
import { KINDS, ask, day, num, today, tonnes, type Activity, type Bill, type Factor, type Supplier } from './data';
import type { Act } from './useIce';
import s from './ice.module.css';

const GRID = 'carbon-grid';
const remembered = () => { try { return localStorage.getItem(GRID) ?? ''; } catch { return ''; } };

export function AddEntry({ factors, suppliers, act, onSaved, onClose, onOwn }: {
  factors: Factor[]; suppliers: Supplier[]; act: Act; onSaved: (a: Activity) => void; onClose: () => void; onOwn: () => void;
}) {
  const [kind, setKind] = useState<string>('electricity');
  const list = useMemo(() => factors.filter((f) => (f.own ? 'own' : f.group ?? 'fuel') === kind), [factors, kind]);
  const [wanted, setKey] = useState('');
  const key = list.some((f) => f.key === wanted) ? wanted : (list.find((f) => f.key === remembered()) ?? list[0])?.key ?? '';
  const [amount, setAmount] = useState(''), [span, setSpan] = useState(false);
  const [date, setDate] = useState(today()), [start, setStart] = useState(''), [end, setEnd] = useState('');
  const [name, setName] = useState(''), [site, setSite] = useState(''), [proof, setProof] = useState('Invoice'), [supplier, setSupplier] = useState('');
  const [zip, setZip] = useState(''), [zipSaid, setZipSaid] = useState(''), [zipGrids, setZipGrids] = useState<Factor[]>([]);
  const [bills, setBills] = useState<Bill[] | null>(null), [bill, setBill] = useState<Bill | null>(null), [billSaid, setBillSaid] = useState('');
  const [busy, setBusy] = useState(false);

  const f = factors.find((x) => x.key === key && list.includes(x)), n = Number(amount.replace(/,/g, ''));
  const when = span ? Boolean(start && end && start <= end && end <= today()) : Boolean(date && date <= today());
  const worth = f && n > 0 ? (n * f.co2e) / 1000 : null, into = (span ? end : date).slice(0, 4);
  const choose = (k: string) => { setKey(k); if (kind === 'electricity') try { localStorage.setItem(GRID, k); } catch { /* private window */ } };

  const findGrid = async () => {
    setZipSaid(''); setZipGrids([]);
    try {
      const r = await ask<{ grids: Factor[]; needsChoice: boolean }>('grid-by-zip', { zip: zip.trim() });
      choose(r.grids[0].key); setZipGrids(r.needsChoice ? r.grids : []);
      setZipSaid(r.needsChoice ? 'More than one grid serves that ZIP. Your bill names the utility; pick the match.' : `Set to ${r.grids[0].label}.`);
    } catch (e) { setZipSaid((e as Error).message); }
  };
  const openBills = async () => {
    setBillSaid('');
    try { const r = await ask<{ bills: Bill[] }>('carbon-bills-to-log'); setBills(r.bills); if (!r.bills.length) setBillSaid('No energy or fuel bills in Finance are waiting to be logged.'); } catch (e) { setBillSaid((e as Error).message); }
  };
  const take = (b: Bill) => {
    const g = factors.find((x) => x.key === b.suggestedFactorKey);
    if (g) { setKind(g.own ? 'own' : g.group ?? 'fuel'); const mine = g.group === 'electricity' && factors.find((x) => x.key === remembered() && x.group === 'electricity'); setKey(mine ? mine.key : g.key); }
    setBill(b); setName(b.name); setDate(b.date); setSpan(false); setProof('Invoice'); setBills(null); setAmount('');
  };
  const freeze = async () => {
    if (!f || !when || !(n > 0) || busy) return;
    setBusy(true);
    const ok = await act(async () => {
      const r = await ask<{ activity: Activity; activities?: Activity[]; split?: boolean }>('activities-log', {
        factorKey: f.key, amount: n, ...(span ? { periodStart: start, periodEnd: end } : { date }), label: name.trim() || undefined, facility: site.trim() || undefined,
        evidenceSource: proof, supplierId: supplier || undefined, sourceRef: bill?.ref,
      });
      onSaved(r.activity);
      const all = r.activities?.length ? r.activities : [r.activity];
      return `Frozen into ${all.map((a) => a.date.slice(0, 4)).join(' and ')}: ${tonnes(all.reduce((t, a) => t + a.co2eTonnes, 0))} CO₂e.${all.length > 1 ? ' The bill crossed New Year, so it was split by days.' : ''}`;
    });
    setBusy(false);
    if (ok) { setAmount(''); setName(''); setBill(null); setStart(''); setEnd(''); }
  };

  return (
    <form className={s.add} aria-label="Add a record" onSubmit={(e) => { e.preventDefault(); void freeze(); }}>
      <div className={s.head}><h2>Add a record</h2><button type="button" className={`${s.close} lg:hidden`} aria-label="Close" onClick={onClose}>×</button></div>
      <div className={s.kinds} role="group" aria-label="What kind">{KINDS.map((k) => <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>{k.label}</button>)}</div>

      {list.length === 0 ? (
        <div className={s.inset}><p>Use a factor from your supplier, your utility or another country, with where it came from.</p><button type="button" className={s.quiet} onClick={onOwn}>Add your own factor</button></div>
      ) : (
        <>
          <label>{kind === 'electricity' ? 'Which grid' : 'What it was'}
            <select aria-label="What it was" value={key} onChange={(e) => choose(e.target.value)}>{(zipGrids.length ? [...zipGrids.map((g) => factors.find((x) => x.key === g.key) ?? g), ...list.filter((x) => !zipGrids.some((g) => g.key === x.key))] : list).map((x) => <option key={x.key} value={x.key}>{x.label}{kind === 'fuel' ? `, per ${x.unit}` : ''}</option>)}</select>
          </label>
          {kind === 'electricity' && (
            <div>
              <div className={s.pair}><input aria-label="ZIP code of the building" inputMode="numeric" maxLength={5} placeholder="ZIP of the building" value={zip} onChange={(e) => setZip(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (zip.length === 5) void findGrid(); } }} /><button type="button" className={s.quiet} disabled={zip.length !== 5} onClick={() => void findGrid()}>Find grid</button></div>
              {zipSaid && <p role="status" className={s.hint}>{zipSaid}</p>}
            </div>
          )}
          <label>How much
            <span className={s.unit}><input aria-label={`How much, in ${f?.unit ?? 'units'}`} inputMode="decimal" autoComplete="off" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} className={s.mono} /><span>{f?.unit}</span></span>
          </label>
          <div>
            <div className={s.when}><span>When</span><button type="button" aria-pressed={!span} onClick={() => setSpan(false)}>One date</button><button type="button" aria-pressed={span} onClick={() => setSpan(true)}>Billing period</button></div>
            {span ? <div className={s.pair}><input aria-label="Period start" type="date" max={today()} value={start} onChange={(e) => setStart(e.target.value)} /><input aria-label="Period end" type="date" max={today()} value={end} onChange={(e) => setEnd(e.target.value)} /></div>
              : <input aria-label="Date" type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value)} />}
            {!when && (span ? start && end : date) && <p className={s.bad}>{span && start > end ? 'The period ends before it starts.' : 'That is in the future. Log it once it has happened.'}</p>}
          </div>
          <div className={s.pair}>
            <label>Name<input value={name} maxLength={120} placeholder="Optional" onChange={(e) => setName(e.target.value)} /></label>
            <label>Site<input value={site} maxLength={120} placeholder="Optional" onChange={(e) => setSite(e.target.value)} /></label>
          </div>
          <div className={s.pair}>
            <label>The number came from<select value={proof} onChange={(e) => setProof(e.target.value)}>{['Invoice', 'Meter', 'Receipt', 'Supplier', 'Estimate'].map((o) => <option key={o}>{o}</option>)}</select></label>
            {suppliers.length > 0 && <label>Supplier<select value={supplier} onChange={(e) => setSupplier(e.target.value)}><option value="">None</option>{suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
          </div>
          {bill && <p className={s.hint}>From Finance: {bill.name}, ${num(bill.usd)}. Enter the {f?.unit} printed on the bill. <button type="button" className={s.link} onClick={() => setBill(null)}>Unlink</button></p>}
        </>
      )}

      <div className={s.freeze}>
        <p className={s.worth} aria-live="polite"><span>{worth == null ? 'Enter an amount' : 'Not saved yet'}</span><b>{worth == null ? '0 t' : tonnes(worth)}<span> CO₂e</span></b></p>
        {f && <p className={s.hint}>{num(f.co2e, 5)} kg CO₂e per {f.unit}. {f.source}, {f.edition}</p>}
        <button type="submit" className={s.go} disabled={!f || !when || !(n > 0) || busy}>{busy ? 'Freezing…' : `Freeze into ${into || 'the core'}`}</button>
      </div>

      <div className={s.fromFinance}>
        <button type="button" className={s.link} aria-expanded={Boolean(bills?.length)} onClick={() => (bills ? setBills(null) : void openBills())}>{bills?.length ? 'Hide Finance bills' : 'Take a bill from Finance'}</button>
        {billSaid && <p role="status" className={s.hint}>{billSaid}</p>}
        {bills && bills.length > 0 && <ul>{bills.slice(0, 12).map((b) => <li key={b.ref}><button type="button" onClick={() => take(b)}><span>{b.name}</span><span className={s.hint}>{day(b.date)}</span><span className={s.mono}>${num(b.usd)}</span></button></li>)}</ul>}
      </div>
    </form>
  );
}
