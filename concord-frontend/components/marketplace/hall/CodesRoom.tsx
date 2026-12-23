'use client';
import { useState } from 'react';
import { ask, codeWords, csv, day, download, type Code } from './data';
import type { HallState } from './useHall';
import s from './hall.module.css';

function when(c: Code): string {
  const from = c.startsAt || c.validFrom, to = c.endsAt || c.validUntil, today = new Date().toISOString().slice(0, 10);
  if (!c.active) return 'Paused';
  if (to && to.slice(0, 10) < today) return `Ended ${day(to)}`;
  if (from && from.slice(0, 10) > today) return `Starts ${day(from)}`;
  return to ? `Until ${day(to)}` : 'No end date';
}

export function CodesRoom({ hall }: { hall: HallState }) {
  const [f, setF] = useState({ code: '', kind: 'percent', amount: '10', buyQty: '2', getQty: '1', startsAt: '', endsAt: '', maxRedemptions: '' });
  const [sure, setSure] = useState('');
  const { act, busy, codes } = hall;
  const make = () => act(async () => {
    if (f.startsAt && f.endsAt && f.endsAt < f.startsAt) throw new Error('It ends before it starts. Change one of the dates.');
    await ask('coupons-create', { ...f, amount: Number(f.amount), buyQty: Number(f.buyQty), getQty: Number(f.getQty), maxRedemptions: Number(f.maxRedemptions) || 0 });
    setF({ ...f, code: '' });
    return `${f.code.toUpperCase()} is ready for when purchases open.`;
  });
  return (
    <div className={s.two}>
      <div className={s.desk}>
        <div className={s.tools}><h2>Your codes</h2>{codes.length > 0 && <button type="button" className={`${s.quiet} ${s.push}`} onClick={() => download('market-hall-codes.csv', csv([['Code', 'Offer', 'When'], ...codes.map((c) => [c.code, codeWords(c), when(c)])]), 'text/csv')}>Save as spreadsheet</button>}</div>
        {codes.length ? <ul className={s.tickets}>{codes.map((c) => <li key={c.id} data-off={!c.active || undefined}><b>{c.code}</b><span>{codeWords(c)}</span><span className={s.hint}>{when(c)}</span>
          <span className={s.row}><button type="button" className={s.link} disabled={busy} onClick={() => void act(async () => { await ask(c.old ? 'promotions-toggle' : 'coupons-toggle', { id: c.id }); return c.active ? `${c.code} is paused.` : `${c.code} is on.`; })}>{c.active ? 'Pause' : 'Turn on'}</button>
            {!c.old && <button type="button" className={s.link} disabled={busy} onClick={() => (sure === c.id ? void act(async () => { await ask('coupons-delete', { id: c.id }); setSure(''); return `Deleted ${c.code}.`; }) : setSure(c.id))}>{sure === c.id ? 'Yes, delete it' : 'Delete'}</button>}</span></li>)}</ul>
          : <div className={s.wait}><b>No codes yet</b><p>Set one up now and it is ready the day purchases open.</p></div>}
      </div>
      <aside className={s.front}>
        <form className={s.pane} onSubmit={(e) => { e.preventDefault(); void make(); }}>
          <h2>Make a code</h2>
          <p>Codes take something off a price, so they start working when purchases open. Free listings never need one.</p>
          <label>Code<input value={f.code} maxLength={24} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, '') })} placeholder="KILN10" required /></label>
          <label>What it does<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="percent">A percentage off</option><option value="fixed">A set amount off</option><option value="free_shipping">Free postage</option><option value="bogo">Buy some, get some free</option></select></label>
          {f.kind === 'percent' && <label>Percent off<input type="number" min={1} max={100} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></label>}
          {f.kind === 'fixed' && <label>Amount off<input type="number" min={0.01} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} required /></label>}
          {f.kind === 'bogo' && <div className={s.pair}><label>Buy<input type="number" min={1} value={f.buyQty} onChange={(e) => setF({ ...f, buyQty: e.target.value })} /></label><label>Get free<input type="number" min={1} value={f.getQty} onChange={(e) => setF({ ...f, getQty: e.target.value })} /></label></div>}
          <div className={s.pair}><label>Starts<input type="date" value={f.startsAt} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></label><label>Ends<input type="date" value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} /></label></div>
          <label>How many times it can be used<input type="number" min={1} value={f.maxRedemptions} onChange={(e) => setF({ ...f, maxRedemptions: e.target.value })} placeholder="No limit" /></label>
          <button className={s.go} disabled={busy || !f.code}>Make code</button>
        </form>
      </aside>
    </div>
  );
}
