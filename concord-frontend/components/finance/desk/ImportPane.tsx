'use client';
import { useEffect, useState } from 'react';
import { ask, day, inAccount, money, plural, type Tx } from './data';
import { Pane, Sure } from './parts';
import type { Ready } from './useDesk';
import s from './desk.module.css';

interface Look { askDateOrder?: boolean; from: string; to: string; added: number; deduped: number; matched: number; rejected: number; skipped: number; closingBalance: number | null; closingDay?: string | null; allPositive: boolean; sample: Tx[] }
interface Past { statements: { id: string; accountId: string; name: string; from: string; to: string; added: number }[]; files: { dtuId: string; name: string }[] }

export function ImportPane({ desk, close }: { desk: Ready; close: () => void }) {
  const accounts = desk.books.accounts.filter((a) => a.provider !== 'plaid');
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? '');
  const [source, setSource] = useState<{ name: string; text?: string; fileId?: string } | null>(null);
  const [order, setOrder] = useState('');
  const [flip, setFlip] = useState(false);
  const [close2, setUseClosing] = useState(true);
  const [look, setLook] = useState<Look | null>(null);
  const [error, setError] = useState('');
  const [past, setPast] = useState<Past>({ statements: [], files: [] });
  const recent = () => ask<Past>('statement-list').then(setPast, () => undefined);
  useEffect(() => { void recent(); }, []);
  const input = { accountId, name: source?.name, text: source?.text, fileId: source?.fileId, dateOrder: order || undefined, flip };
  useEffect(() => {
    if (!source || !accountId) return undefined;
    let live = true;
    ask<Look>('statement-import', { accountId, name: source.name, text: source.text, fileId: source.fileId, dateOrder: order || undefined, flip, preview: true }).then((r) => { if (live) { setLook(r); setError(''); } }, (e: Error) => { if (live) { setLook(null); setError(e.message); } });
    return () => { live = false; };
  }, [source, accountId, order, flip]);
  const pick = (next: typeof source) => { setLook(null); setError(''); setOrder(''); setFlip(false); setSource(next); };
  const account = accounts.find((a) => a.id === accountId);
  if (!accounts.length) return <Pane title="Import a statement" close={close}><p>Add the account first, then bring its statement in.</p></Pane>;
  return (
    <Pane title="Import a statement" close={close}>
      <div className={s.form}>
        <label>For which account<select value={accountId} onChange={(e) => { setLook(null); setAccountId(e.target.value); }}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className={`${s.quiet} ${s.fileButton}`}>Choose a file<input type="file" accept=".csv,.tsv,.ofx,.qfx,.txt" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void f.text().then((text) => pick({ name: f.name, text }), () => setError('That file could not be read.')); }} /></label>
        {past.files.length > 0 && <label>Or one from your Files<select value={source?.fileId ?? ''} onChange={(e) => { const f = past.files.find((x) => x.dtuId === e.target.value); if (f) pick({ name: f.name, fileId: f.dtuId }); }}><option value="">Choose…</option>{past.files.map((f) => <option key={f.dtuId} value={f.dtuId}>{f.name}</option>)}</select></label>}
        {!source && <p className={s.hint}>Download it from your bank as CSV, OFX or QFX. Nothing is added until you have looked.</p>}
      </div>
      {error && <p className={s.bad} role="alert">{error}</p>}
      {look?.askDateOrder && <fieldset className={s.form}><legend>In this file, does the day or the month come first?</legend><div className={s.row}><button type="button" className={s.quiet} onClick={() => setOrder('dmy')}>Day first</button><button type="button" className={s.quiet} onClick={() => setOrder('mdy')}>Month first</button></div></fieldset>}
      {source && look && !look.askDateOrder && <section className={s.form}>
        <h3>{source.name}</h3>
        <p>{plural(look.added, 'new transaction')}, {day(look.from)} to {day(look.to)}.{look.matched ? ` ${plural(look.matched, 'one', 'more')} you typed yourself ${look.matched === 1 ? 'is' : 'are'} matched.` : ''}{look.deduped ? ` ${look.deduped} already here.` : ''}{look.skipped + look.rejected ? ` ${plural(look.skipped + look.rejected, 'line')} could not be read and will be left out.` : ''}</p>
        <ul className={s.sample}>{look.sample.map((t, i) => <li key={i}><span>{day(t.date)}</span><span>{t.description}<small>{t.category}</small></span><span className={s.amount}>{money(t.amount)}</span></li>)}</ul>
        {(look.allPositive || flip) && <label className={s.check}><input type="checkbox" checked={flip} onChange={(e) => setFlip(e.target.checked)} /> These are all purchases, so take them away</label>}
        {look.closingBalance != null && account && <label className={s.check}><input type="checkbox" checked={close2} onChange={(e) => setUseClosing(e.target.checked)} /> Set {account.name} to the closing balance, {inAccount(account, look.closingBalance)}{look.closingDay ? ` on ${day(look.closingDay)}` : ''}</label>}
        <button type="button" className={s.go} disabled={desk.busy || (!look.added && !look.matched && !(close2 && look.closingBalance != null))} onClick={() => void desk.act(async () => { const r = await ask<Look>('statement-import', { ...input, useClosingBalance: close2 && look.closingBalance != null }); return `${plural(r.added, 'transaction')} added to ${account?.name}.`; }).then((ok) => { if (ok) { pick(null); void recent(); } })}>Add {plural(look.added, 'transaction')}</button>
      </section>}
      {past.statements.length > 0 && <section><h3>Already imported</h3><ul className={s.lines}>{past.statements.slice(0, 8).map((x) => <li key={x.id}><span>{x.name}<small>{plural(x.added, 'transaction')}, {day(x.from)} to {day(x.to)}</small></span><Sure ask={`Take back ${x.added}`} busy={desk.busy} onYes={() => void desk.act(async () => { const r = await ask<{ removed: number }>('statement-undo', { id: x.id }); return `${plural(r.removed, 'transaction')} taken back out.`; }).then(recent)}>Undo</Sure></li>)}</ul></section>}
    </Pane>
  );
}
