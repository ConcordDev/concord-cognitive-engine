'use client';

/** Approvals: apps that were given permission to move a coin, often without a limit, and still have it. */
import { useState, type FormEvent } from 'react';
import { Field, Remove, Tray, day, many, moment, run, type Approval, type RoomProps } from './kit';
import css from './cabinet.module.css';

export default function ApprovalsRoom({ w, act, busy, go }: RoomProps) {
  const [f, setF] = useState({ token: '', app: '', network: 'ethereum', allowance: '' });
  const wallets = w.wallets.filter((x) => x.hasApprovals), on = w.approvals.filter((a) => !a.gone), gone = w.approvals.filter((a) => a.gone);
  const check = () => act(async () => { const r = await run<{ found: number; gone: number; troubles: string[] }>('cabinet-approvals-check'); return [r.found ? `Found ${many(r.found, 'approval')}.` : 'None of them can move your coins.', r.gone ? `${r.gone} since taken away.` : '', ...r.troubles].filter(Boolean).join(' '); });
  const add = async (e: FormEvent) => { e.preventDefault(); if (await act(async () => { await run('cabinet-approval-record', f); return 'Written down.'; })) setF({ ...f, token: '', app: '', allowance: '' }); };
  const row = (a: Approval) => (
    <li key={a.id} data-risk={(!a.gone && a.unlimited) || undefined}>
      <p><b>{a.app} {a.gone ? 'could' : 'can'} move {a.unlimited ? `all your ${a.token}` : `${a.allowance} ${a.token}`}</b><small>{[a.wallet, a.network, a.gone ? (a.gone.seen ? `gone ${day(a.gone.at)}, seen on the network` : `you took it away ${day(a.gone.at)}`) : a.read ? `read ${day(a.at)}` : 'written down by you'].filter(Boolean).join(', ')}</small></p>
      <span className={css.row}>{!a.gone && a.manage && <a className={css.btn} href={a.manage} target="_blank" rel="noreferrer noopener">Take it away</a>}{!a.gone && !a.read && <button type="button" className={css.link} disabled={busy} onClick={() => act(async () => { await run('cabinet-approval-revoke-record', { id: a.id }); return 'Marked as taken away.'; })}>I took it away</button>}{(a.gone || !a.read) && <Remove what={`${a.app} and ${a.token}`} busy={busy} onYes={() => act(async () => { await run('cabinet-approval-delete', { id: a.id }); return 'Removed from the list.'; })} />}</span>
    </li>
  );
  return (
    <div className={css.cols}>
      <div className={css.stack}>
        <Tray title="Who can move your coins" aside={wallets.length > 0 && <button type="button" className={css.main} disabled={busy} onClick={check}>{w.checks.length ? 'Check again' : 'Check my wallets'}</button>}>
          {on.length ? <ul className={css.list}>{on.map(row)}</ul> : <div className={css.blank}><p>{!wallets.length ? 'Add a wallet whose address starts with 0x, and Concord can check which apps may move its coins.' : w.checks.length ? 'None of the apps Concord checks can move your coins.' : 'Check your wallets to see which apps can move your coins.'}</p>{!wallets.length && <button type="button" className={css.btn} onClick={() => go('wallets')}>Add a wallet</button>}</div>}
        </Tray>
        {gone.length > 0 && <Tray title="Taken away"><ul className={css.list}>{gone.map(row)}</ul></Tray>}
      </div>
      <div className={css.stack}>
        <Tray title="What this is"><div className={css.pad}>
          <p>When you use an app like Uniswap or OpenSea, it asks to move one of your coins, often without a limit. That permission stays until you take it away. If the app is ever broken into, it can be used against you.</p>
          <p>“Take it away” opens that network’s explorer. You confirm in your own wallet, and it costs a small network fee.</p>
          {w.checks.map((c) => <p key={c.walletId} className={css.note}>“{c.name}”, {c.network}: checked {many(c.coins, 'coin')} against {many(c.apps, 'well-known app')} on {moment(c.at)}.{c.missed > 0 && ` ${many(c.missed, 'question')} got no answer.`}</p>)}
          <p className={css.note}>Other coins and lesser-known apps are not covered. The explorer lists every one.</p>
        </div></Tray>
        <Tray title="Write one down"><form className={css.form} aria-label="Write down an approval" onSubmit={add}><div className={css.two}><Field label="Coin"><input required maxLength={20} value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} placeholder="USDC" /></Field><Field label="App"><input required maxLength={100} value={f.app} onChange={(e) => setF({ ...f, app: e.target.value })} /></Field><Field label="Network"><select value={f.network} onChange={(e) => setF({ ...f, network: e.target.value })}>{w.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></Field><Field label="How much (blank for all)"><input maxLength={60} value={f.allowance} onChange={(e) => setF({ ...f, allowance: e.target.value })} /></Field></div><button type="submit" className={css.btn} disabled={busy}>Write it down</button></form></Tray>
      </div>
    </div>
  );
}
