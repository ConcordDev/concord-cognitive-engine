'use client';

/**
 * The Policy Folder: policies, claims, papers and belongings a person keeps
 * so they are ready on a bad day. Everything here is their own record.
 * Concord does not sell insurance, price it, decide cover or file claims, and
 * no page here may suggest it does while money and advice are off.
 */
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useCallback, useEffect, useRef, useState } from 'react';
import BelongingsPage from './folder/BelongingsPage';
import ClaimsPage from './folder/ClaimsPage';
import CoverPage from './folder/CoverPage';
import DocumentsPage from './folder/DocumentsPage';
import PoliciesPage, { PolicyForm } from './folder/PoliciesPage';
import RenewalsPage from './folder/RenewalsPage';
import { folderFonts } from './folder/fonts';
import { day, renews, run, Sheet, type Act, type Folder, type Go, type Room } from './folder/kit';
import css from './folder/folder.module.css';

export type { Room } from './folder/kit';
export const ROOMS: [Room, string][] = [['cover', 'Cover'], ['policies', 'Policies'], ['claims', 'Claims'], ['documents', 'Documents'], ['belongings', 'Belongings'], ['renewals', 'Renewals']];
const PAGES = { cover: CoverPage, policies: PoliciesPage, claims: ClaimsPage, documents: DocumentsPage, belongings: BelongingsPage, renewals: RenewalsPage };
const COMMON = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'INR', 'JPY', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'ZAR', 'NGN', 'KES', 'BRL', 'MXN', 'SGD', 'HKD', 'PHP', 'AED'];

export default function PolicyFolder({ room = 'cover', onRoomChange, open = null }: { room?: Room; onRoomChange?: (r: Room) => void; open?: string | null }) {
  const [f, setF] = useState<Folder | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [spot, setSpot] = useState<{ open: string | null; about: string | null }>({ open, about: null });
  const turn = useRef(0);
  const working = useRef(false);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const next = await run<Folder>('folder-summary');
    if (mine === turn.current) { setF(next); setFailed(null); }
  }, []);
  useEffect(() => { load().catch((e: Error) => setFailed(e.message)); }, [load]);

  const act: Act = useCallback(async (fn) => {
    if (working.current) return false;
    working.current = true; setBusy(true); setSaid(null);
    try { const text = await fn(); await load(); if (text) setSaid({ text }); return true; }
    catch (e) { setSaid({ text: e instanceof Error ? e.message : 'That did not work. Try again.', bad: true }); return false; }
    finally { working.current = false; setBusy(false); }
  }, [load]);
  const go: Go = useCallback((r, open, about) => { setSpot({ open: open || null, about: about || null }); setSaid(null); onRoomChange?.(r); }, [onRoomChange]);

  const currency = f?.currency || null;
  const fmt = useCallback((n: number) => (Number(n) || 0).toLocaleString(undefined, { ...(currency ? { style: 'currency' as const, currency } : {}), minimumFractionDigits: 0, maximumFractionDigits: 2, ...(Number.isInteger(n) ? {} : { minimumFractionDigits: 2 }) }), [currency]);

  if (!f) {
    return <div className={`${css.folder} ${folderFonts}`}>{failed ? <UnlessVisitor because={failed}><p className={css.empty} role="alert">Your folder would not open. {failed} <button type="button" className={css.btn} onClick={() => { setFailed(null); load().catch((e: Error) => setFailed(e.message)); }}>Try again</button></p></UnlessVisitor> : <p className={css.empty} role="status">Opening your folder…</p>}</div>;
  }
  const Page = PAGES[room];
  const empty = !f.policies.length && !f.claims.length && !f.assets.length;
  const next = f.nextRenewal;
  const t = f.totals;
  const waiting = f.claims.filter((c) => !['paid', 'closed', 'denied'].includes(c.status)).length;
  return (
    <div className={`${css.folder} ${folderFonts}`} aria-busy={busy}>
      <div className={css.label} data-room={room}>
        <div>
          <h1>Your policy folder</h1>
          <p>Your own records, not advice. Concord does not sell insurance or send claims to an insurer.</p>
        </div>
        <dl>
          <div><dt>Policies running</dt><dd>{t.policiesRunning}</dd></div>
          <div><dt>Premiums a year</dt><dd>{fmt(t.yearlyPremium)}{t.policiesPriced < t.policiesRunning && <small>{t.policiesPriced} of {t.policiesRunning} priced</small>}</dd></div>
          <div><dt>Next renewal</dt><dd>{next ? day(next.renewalDate, f.today) : 'None'}{next && <small>{renews(next.daysUntil).replace('Renews ', '')}</small>}</dd></div>
          <div><dt>Belongings</dt><dd>{fmt(t.belongings)}</dd></div>
        </dl>
      </div>
      <nav className={css.tabs} aria-label="Insurance rooms">
        {ROOMS.map(([id, word]) => <button key={id} type="button" aria-current={room === id ? 'page' : undefined} onClick={() => go(id)}>{word}{id === 'claims' && waiting > 0 && <i aria-label={`${waiting} open`}>{waiting}</i>}</button>)}
      </nav>
      <div className={css.page}>
        {(said || failed) && <p className={css.said} role={said && !said.bad ? 'status' : 'alert'}>{said?.text || failed}</p>}
        {empty && room === 'cover' ? <Sheet title="Start with one policy"><PolicyForm act={act} busy={busy} done={(id) => go('policies', id)} close={() => go('policies')} /></Sheet>
          : <Page key={room} f={f} fmt={fmt} act={act} busy={busy} go={go} open={spot.open} about={spot.about} />}
        <label className={css.currency}>Show amounts in <select value={currency || ''} disabled={busy} onChange={(e) => { const c = e.target.value; void act(async () => { await run('folder-settings-update', { currency: c }); return c ? `Amounts are shown in ${c}.` : 'Amounts are shown as plain numbers.'; }); }}><option value="">Plain numbers</option>{[...new Set([...COMMON, ...(currency ? [currency] : [])])].map((c) => <option key={c}>{c}</option>)}</select></label>
      </div>
    </div>
  );
}
