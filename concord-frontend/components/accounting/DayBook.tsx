'use client';

/**
 * The Day Book: one book of double entries, and the pages an owner reads it by.
 * Every figure here is added up by the server from posted entries. Nothing
 * posted is edited or deleted; a wrong entry is undone by its opposite.
 * Records only: Concord moves no money from here.
 */
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useCallback, useEffect, useRef, useState } from 'react';
import BooksPage from './book/BooksPage';
import EntriesPage from './book/EntriesPage';
import OwedPage from './book/OwedPage';
import ReconcilePage, { type Suggestion } from './book/ReconcilePage';
import ReportsPage, { type Balance, type Range, type Report } from './book/ReportsPage';
import TaxPackPage, { type TaxPack } from './book/TaxPackPage';
import { bookFonts } from './book/fonts';
import { day, run, saveFile, today, type Act, type Entry, type Overview } from './book/kit';
import { BooksSection } from './BooksSection';
import { setBookCurrency } from './money';
import css from './book/book.module.css';

export type DayBookRoom = 'entries' | 'owed' | 'reconcile' | 'reports' | 'taxpack' | 'books' | 'more';
const ROOMS: [DayBookRoom, string][] = [['entries', 'Entries'], ['owed', 'Invoices and bills'], ['reconcile', 'Reconcile'], ['reports', 'Reports'], ['taxpack', 'Tax pack'], ['books', 'Books'], ['more', 'More tools']];

interface Loaded { ov: Overview; report: Report; balance: Balance; suggestions: Suggestion[]; pack: TaxPack }

export default function DayBook({ room = 'entries', invoice = null, bill = null, onRoomChange, onWorkbench }: { room?: DayBookRoom; invoice?: string | null; bill?: string | null; onRoomChange?: (r: DayBookRoom) => void; onWorkbench?: () => void }) {
  const [got, setGot] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [range, setRange] = useState<Range>({ start: `${today().slice(0, 4)}-01-01`, end: today() });
  const [year, setYear] = useState(Number(today().slice(0, 4)));
  const [search, setSearch] = useState('');
  const [asked, setAsked] = useState('');
  const turn = useRef(0);

  useEffect(() => { const t = setTimeout(() => setAsked(search.trim()), 250); return () => clearTimeout(t); }, [search]);

  const load = useCallback(async () => {
    const mine = ++turn.current;
    const [ov, report, balance, sug, pack] = await Promise.all([
      run<Overview>('daybook-overview', { q: asked }), run<Report>('reports-summary', { ...range }), run<Balance>('balance-sheet-compute', { asOf: range.end }),
      run<{ suggestions: Suggestion[] }>('reconcile-suggest'), run<TaxPack>('tax-pack', { year }),
    ]);
    if (mine !== turn.current) return;
    setBookCurrency(ov.settings.currency);
    setGot({ ov, report, balance, suggestions: sug.suggestions, pack }); setFailed(null);
  }, [asked, range, year]);
  useEffect(() => { load().catch((e: Error) => setFailed(e.message)); }, [load]);

  const act: Act = useCallback(async (fn) => {
    setBusy(true); setSaid(null);
    try { const text = await fn(); await load(); if (text) setSaid({ text }); }
    catch (e) { setSaid({ text: e instanceof Error ? e.message : 'That did not work. Try again.', bad: true }); }
    finally { setBusy(false); }
  }, [load]);

  const refresh = useCallback(() => { load().catch(() => {}); }, [load]);

  const currency = got?.ov.settings.currency || null;
  const fmt = useCallback((n: number) => {
    const v = Number(n) || 0; // also turns -0 into 0
    return v.toLocaleString(undefined, currency ? { style: 'currency', currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }, [currency]);

  const download = (only?: number) => act(async () => {
    const { entries } = await run<Overview>('daybook-overview', { all: true });
    // A leading = + - @ would run as a formula when the file is opened in a spreadsheet.
    const cell = (v: string) => `"${(/^[=+\-@\t]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
    const wanted = entries.filter((e: Entry) => !only || e.date.startsWith(`${only}-`));
    const rows = wanted.flatMap((e: Entry) => e.lines.map((l) => [e.number, e.date, cell(e.memo || ''), l.accountCode, cell(l.accountName), l.debit, l.credit, e.reversedBy ? 'undone' : 'posted'].join(',')));
    saveFile(`day-book-${only || today()}.csv`, ['Entry,Date,Description,Account number,Account,Debit,Credit,Status', ...rows].join('\n'), 'text/csv');
    return `${wanted.length} entries downloaded.`;
  });

  if (!got) {
    return (
      <div className={`${css.book} ${bookFonts}`}>
        {failed ? <UnlessVisitor because={failed}><p className={css.empty} role="alert">The book would not open. {failed} <button type="button" className={css.btn} onClick={() => { setFailed(null); load().catch((e: Error) => setFailed(e.message)); }}>Try again</button></p></UnlessVisitor>
          : <p className={css.empty} role="status">Opening the book…</p>}
      </div>
    );
  }
  const { ov, report, balance, suggestions, pack } = got;
  const shared = { ov, fmt, act, busy };
  const f = ov.front;
  const go = (r: DayBookRoom) => { setSaid(null); onRoomChange?.(r); };
  return (
    <div className={`${css.book} ${bookFonts}`} aria-busy={busy}>
      <div className={css.cover}>
        <div className={css.title}>
          <h1>{ov.settings.bookName || 'Your day book'}</h1>
          <p>{ov.entryTotal} {ov.entryTotal === 1 ? 'entry' : 'entries'}{ov.lockedThrough ? `, closed through ${day(ov.lockedThrough)}` : ''}{currency ? '' : '. Set your currency on the Books page'} {ov.entryTotal > 0 && <button type="button" className={css.link} disabled={busy} onClick={() => void download()}>Download</button>}</p>
        </div>
        {f && (
          <dl className={css.figures}>
            <div><dt>Cash</dt><dd><b>{fmt(f.cash)}</b></dd></div>
            <div><dt>Owed to you</dt><dd><b>{fmt(f.owedToYou)}</b>{f.owedToYouLate > 0 && <em>{fmt(f.owedToYouLate)} late</em>}</dd></div>
            <div><dt>You owe</dt><dd><b>{fmt(f.youOwe)}</b>{f.youOweLate > 0 && <em>{fmt(f.youOweLate)} late</em>}</dd></div>
            <div><dt>{f.profitYear < 0 ? 'Loss' : 'Profit'} this year</dt><dd><b>{fmt(Math.abs(f.profitYear))}</b></dd></div>
          </dl>
        )}
        <nav className={css.tabs} aria-label="Accounting rooms">
          {ROOMS.map(([id, label]) => <button key={id} type="button" aria-current={room === id ? 'page' : undefined} onClick={() => go(id)}>{label}{id === 'reconcile' && ov.reconcile.unmatched > 0 && <i aria-label={`${ov.reconcile.unmatched} to settle`}>{ov.reconcile.unmatched}</i>}</button>)}
        </nav>
      </div>
      {(said || failed) && <p className={css.said} role={said && !said.bad ? 'status' : 'alert'}>{said?.text || failed}</p>}
      <div key={room} className={css.page}>
        {room === 'entries' && <EntriesPage {...shared} search={search} setSearch={setSearch} />}
        {room === 'owed' && <OwedPage {...shared} first={invoice} firstBill={bill} refresh={refresh} />}
        {room === 'reconcile' && <ReconcilePage {...shared} suggestions={suggestions} />}
        {room === 'reports' && <ReportsPage {...shared} report={report} balance={balance} range={range} setRange={setRange} />}
        {room === 'taxpack' && <TaxPackPage {...shared} pack={pack} year={year} setYear={setYear} download={(y) => void download(y)} />}
        {room === 'books' && <BooksPage {...shared} look={(name) => { setSearch(name); go('entries'); }} />}
        {room === 'more' && onWorkbench && <div className={css.row}><span className={css.note} style={{ flex: 1 }}>These write in the same book.</span><button type="button" className={css.btn} onClick={onWorkbench}>Look up and keep an entry</button></div>}
        {room === 'more' && <div className={css.older}><BooksSection onChanged={refresh} /></div>}
      </div>
    </div>
  );
}
