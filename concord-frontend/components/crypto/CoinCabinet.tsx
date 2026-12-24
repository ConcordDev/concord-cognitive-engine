'use client';

/**
 * The Coin Cabinet: what someone holds, what it is worth and what they paid.
 * Concord cannot buy, sell, move or hold a coin here. The older trading, swap,
 * staking and send panels in this folder stay unmounted.
 */
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readCsv, saveFile } from '@/lib/keep-file';
import ActivityRoom from './cabinet/ActivityRoom';
import AlertsRoom from './cabinet/AlertsRoom';
import ApprovalsRoom from './cabinet/ApprovalsRoom';
import ChartRoom from './cabinet/ChartRoom';
import HoldingsRoom from './cabinet/HoldingsRoom';
import WalletsRoom from './cabinet/WalletsRoom';
import { cabinetFonts } from './cabinet/fonts';
import { many, run, useLamp, type Act, type CabinetData, type Go, type Room } from './cabinet/kit';
import css from './cabinet/cabinet.module.css';

export type { Room } from './cabinet/kit';
export const ROOMS: [Room, string][] = [['holdings', 'Coins'], ['chart', 'Prices'], ['wallets', 'Wallets'], ['alerts', 'Alerts'], ['approvals', 'Approvals'], ['activity', 'Activity']];
const PAGES = { holdings: HoldingsRoom, chart: ChartRoom, wallets: WalletsRoom, alerts: AlertsRoom, approvals: ApprovalsRoom, activity: ActivityRoom };
const NAMES: Record<string, string[]> = { coin: ['coin', 'symbol', 'ticker', 'asset', 'currency'], qty: ['amount', 'quantity', 'qty', 'balance'], paid: ['paid', 'cost', 'cost basis', 'cost basis usd', 'total'], date: ['date', 'day', 'acquired', 'date acquired'], network: ['network', 'chain'], note: ['note', 'notes', 'source'] };

/** A number as a spreadsheet writes it: $1,234.50 has a thousands comma, 1,25 has a decimal one. */
export const plain = (v: string) => { const n = v.replace(/[$\s]/g, ''); return /^-?\d+,\d+$/.test(n) && !/^-?[1-9]\d{0,2},\d{3}$/.test(n) ? n.replace(',', '.') : n.replace(/,/g, ''); };

export default function CoinCabinet({ room = 'holdings', onRoomChange, start = null }: { room?: Room; onRoomChange?: (r: Room) => void; start?: string | null }) {
  const [w, setW] = useState<CabinetData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [coin, setCoin] = useState<string | null>(start);
  const lamp = useLamp(), turn = useRef(0), working = useRef(false);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const next = await run<CabinetData>('cabinet-state');
    if (mine === turn.current) { setW(next); setFailed(null); }
    return next;
  }, []);
  const open = useCallback(() => {
    setFailed(null);
    // Show what is recorded first, then today's prices when they arrive.
    load().then(async (d) => { if (d.coins.length || d.wallets.length || d.alerts.length) { await run('cabinet-refresh').catch(() => {}); await load().catch(() => {}); } }).catch((e: Error) => setFailed(e.message));
  }, [load]);
  useEffect(() => { open(); }, [open]);
  useEffect(() => { if (!said || said.bad) return; const t = setTimeout(() => setSaid(null), 7000); return () => clearTimeout(t); }, [said]);
  const act: Act = useCallback(async (fn) => {
    if (working.current) return false;
    working.current = true; setBusy(true); setSaid(null);
    try { const text = await fn(); await load(); if (text) setSaid({ text }); return true; }
    catch (e) { setSaid({ text: e instanceof Error ? e.message : 'That did not work. Try again.', bad: true }); return false; }
    finally { working.current = false; setBusy(false); }
  }, [load]);
  const go: Go = useCallback((r, c) => { setCoin(c || null); if (r !== room) { setSaid(null); onRoomChange?.(r); } }, [onRoomChange, room]);

  if (!w) return <div className={`${css.cabinet} ${cabinetFonts}`}>{failed ? <UnlessVisitor because={failed}><p className={css.blank} role="alert"><span>Your cabinet would not open. {failed}</span><button type="button" className={css.btn} onClick={open}>Try again</button></p></UnlessVisitor> : <p className={css.blank} role="status">Opening the cabinet</p>}</div>;
  const Page = PAGES[room];
  const addFile = (file: File) => act(async () => {
    const rows = readCsv(await file.text()).map((r) => { const by = Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v])); return Object.fromEntries(Object.entries(NAMES).map(([k, heads]) => [k, by[heads.find((h) => by[h]) || ''] ?? ''])); }).map((r) => ({ ...r, qty: plain(r.qty), paid: plain(r.paid) }));
    const r = await run<{ added: number; repeated: number; rejected: { row: number; reason: string }[] }>('cabinet-import', { file: file.name, rows });
    return [`${many(r.added, 'record')} added.`, r.repeated && `${r.repeated} already here.`, r.rejected.length && `${r.rejected.length} left out. Row ${r.rejected[0].row}: ${r.rejected[0].reason}`].filter(Boolean).join(' ');
  });
  const saveAll = () => saveFile('coins.csv', [['coin', 'ticker', 'amount', 'paid', 'date', 'network', 'note', 'price now', 'worth now'], ...w.coins.flatMap((c) => c.lots.map((l) => [c.name, c.ticker, l.qty, l.paid, l.date, l.networkName, [l.from, l.note].filter(Boolean).join(', '), c.price?.usd, c.price ? Math.round(l.qty * c.price.usd * 100) / 100 : null]))]);

  return (
    <div ref={lamp} className={`${css.cabinet} ${cabinetFonts}`} aria-busy={busy}>
      <header className={css.head}>
        <nav aria-label="Cabinet drawers">{ROOMS.map(([id, word]) => <button key={id} type="button" aria-current={room === id ? 'page' : undefined} onClick={() => go(id)}><span>{word}</span></button>)}</nav>
        {w.next && w.next.room !== room && <button type="button" className={css.todo} onClick={() => go(w.next!.room)}>{w.next.label}</button>}
      </header>
      <div className={css.floor}>
        {(said || failed) && <p className={css.said} role={said && !said.bad ? 'status' : 'alert'}>{said?.text || failed}</p>}
        <Page key={`${room}${coin}`} w={w} act={act} busy={busy} go={go} coin={coin} />
        <div className={css.base}><span>Concord cannot buy, sell, move or hold your coins. This is your own record, and none of it is advice.</span><span className={css.row}>{w.coins.length > 0 && <button type="button" className={css.link} onClick={saveAll}>Save as a spreadsheet</button>}<label className={css.link}>Add from a spreadsheet<input className={css.sr} type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) addFile(file); }} /></label></span></div>
      </div>
    </div>
  );
}
