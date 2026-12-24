'use client';

/** Wallets to watch. A public address is enough to look, and never enough to move anything. */
import { useState, type FormEvent } from 'react';
import { Coin, Field, Remove, Tray, amount, moment, run, usd, type RoomProps, type WalletRow } from './kit';
import css from './cabinet.module.css';

function Wallet({ w, act, busy, go, row }: RoomProps & { row: WalletRow }) {
  const [full, setFull] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const inside = w.coins.flatMap((c) => c.lots.filter((l) => l.read && l.from === row.name && l.network === row.network).map((l) => ({ c, l })));
  const worth = inside.reduce((n, { c, l }) => n + (c.price ? l.qty * c.price.usd : 0), 0);
  const read = () => act(async () => { const r = await run<{ coins: { ticker: string; qty: number }[]; missed: string[] }>('cabinet-wallet-sync', { id: row.id }); return `${r.coins.length ? `Found ${r.coins.map((c) => `${amount(c.qty)} ${c.ticker}`).join(', ')}.` : 'Nothing in it.'}${r.missed.length ? ` No answer for ${r.missed.join(', ')}.` : ''}`; });
  return (
    <li>
      <div className={css.split}>
        {name === null ? <h3>{row.name}</h3> : <form className={css.row} onSubmit={async (e) => { e.preventDefault(); if (await act(async () => { await run('cabinet-wallet-update', { id: row.id, name }); return 'Renamed.'; })) setName(null); }}><Field label="Name"><input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field><button type="submit" className={css.btn} disabled={busy}>Save</button></form>}
        {inside.length > 0 && <b>{usd(worth)}</b>}
      </div>
      <p className={css.note}>{row.networkName} <button type="button" className={css.address} aria-label={full ? 'Hide the full address' : `Show the full address of ${row.name}`} onClick={async () => { if (full) setFull(null); else await act(async () => { setFull((await run<{ wallet: WalletRow }>('cabinet-wallet-update', { id: row.id, reveal: true })).wallet.address); }); }}>{full || row.address}</button></p>
      {inside.length > 0 && <ul className={css.inside}>{inside.map(({ c, l }) => <li key={l.id}><Coin id={c.id} ticker={c.ticker} size={32} /><span>{amount(l.qty)} {c.ticker}</span></li>)}</ul>}
      {row.trouble && <p className={css.note} data-warn="true">{row.trouble}{row.readAt && ' These are the last balances it gave.'}</p>}
      {row.missed.length > 0 && !row.trouble && <p className={css.note} data-warn="true">No answer for {row.missed.join(', ')} last time.</p>}
      <div className={css.row}>
        {row.canRead ? <button type="button" className={row.readAt ? css.link : css.main} disabled={busy} aria-label={`Read ${row.name}`} onClick={read}>{row.readAt ? 'Read again' : 'Read what is in it'}</button> : <span className={css.note}>Concord cannot read {row.networkName} balances yet. Put in what it holds yourself.</span>}
        {row.hasApprovals && row.readAt && <button type="button" className={css.link} onClick={() => go('approvals')}>Check approvals</button>}
        {name === null && <button type="button" className={css.link} aria-label={`Rename ${row.name}`} onClick={() => setName(row.name)}>Rename</button>}
        <Remove what={row.name} busy={busy} onYes={() => act(async () => { await run('cabinet-wallet-delete', { id: row.id }); return `${row.name} is no longer watched.`; })} />
        {row.readAt && <span className={css.note}>Read {moment(row.readAt)}</span>}
      </div>
    </li>
  );
}

export default function WalletsRoom(props: RoomProps) {
  const { w, act, busy } = props;
  const [f, setF] = useState({ name: '', network: 'ethereum', address: '' });
  const readable = w.networks.find((n) => n.id === f.network)?.canRead;
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (await act(async () => {
      const r = await run<{ wallet: WalletRow }>('cabinet-wallet-record', f);
      if (!r.wallet.canRead) return `${r.wallet.name} added.`;
      // The wallet is kept even when its network does not answer.
      try { const got = await run<{ coins: { ticker: string; qty: number }[] }>('cabinet-wallet-sync', { id: r.wallet.id }); return `${r.wallet.name} added. ${got.coins.length ? `Found ${got.coins.map((c) => `${amount(c.qty)} ${c.ticker}`).join(', ')}.` : 'There is nothing in it.'}`; }
      catch (err) { return `${r.wallet.name} added. ${(err as Error).message}`; }
    })) setF({ name: '', network: f.network, address: '' });
  };
  return (
    <div className={css.cols}>
      <Tray title="Wallets you watch">{w.wallets.length ? <ul className={css.wallets}>{w.wallets.map((row) => <Wallet key={row.id} {...props} row={row} />)}</ul> : <p className={css.blank}>No wallets yet. Add one and what is inside appears in the cabinet.</p>}</Tray>
      <div className={css.stack}>
        <Tray title="Add a wallet">
          <form className={css.form} aria-label="Add a wallet" onSubmit={add}>
            <Field label="Network"><select value={f.network} onChange={(e) => setF({ ...f, network: e.target.value })}>{w.networks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}</select></Field>
            <Field label="Public address"><input required value={f.address} autoComplete="off" spellCheck={false} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
            <Field label="Name (optional)"><input maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Savings" /></Field>
            <button type="submit" className={css.main} disabled={busy || !f.address.trim()}>{readable ? 'Add and read it' : 'Add it'}</button>
            <p className={css.note}>Reading asks that network’s public service about the address.{f.network === 'solana' ? ' It finds SOL, USDC and Tether.' : f.network !== 'bitcoin' && f.network !== 'sui' ? ' It finds the network’s own coin and a list of well-known ones.' : ''}</p>
          </form>
        </Tray>
        <Tray title="Never your recovery phrase"><div className={css.pad}><p>Concord never needs your 12 or 24 words or a private key. If one is typed here by mistake it is refused and not kept. Anyone who asks you for them is trying to take your coins.</p></div></Tray>
      </div>
    </div>
  );
}
