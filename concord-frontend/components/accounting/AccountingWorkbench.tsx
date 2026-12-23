'use client';

/** Look up any line in the book, tag it to a project or place, and keep a copy of the entry elsewhere in Concord. */
import { useEffect, useState, useCallback } from 'react';
import { X, AlertTriangle, Tag } from 'lucide-react';
import { lensRun } from './tool-run';
import { SkeletonTableRows } from '@/components/ui';
import { AccountingKeepMenu } from './AccountingKeepMenu';
import type { AccountingJournalEntry, AccountingJournalLine } from './accountingEntryReport';
import css from './book/book.module.css';
import { bookFonts } from './book/fonts';

export interface Account {
  id: string;
  code: string;
  name: string;
  category: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense' | 'cogs';
  parent: string | null;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export function AccountingWorkbench({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div role="dialog" aria-label="Look up an entry" onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
      className={`${css.book} ${css.older} ${bookFonts} fixed inset-y-0 right-0 z-40 flex w-[640px] max-w-[100vw] flex-col overflow-hidden shadow-2xl`} style={{ margin: 0, minHeight: 0 }}>
      <header className="flex items-center justify-between border-b border-white/10 px-4 py-2">
        <h2 className="text-base font-semibold">Look up an entry</h2>
        <button type="button" autoFocus onClick={onClose} className="inline-flex h-11 w-11 items-center justify-center rounded-md" aria-label="Close look up"><X className="h-4 w-4" /></button>
      </header>
      <div className="flex-1 overflow-y-auto"><LedgerTab /></div>
    </div>
  );
}

// ── Ledger tab ────────────────────────────────────────────────────────────

interface LedgerDimTag { id: string; kind: string; name: string }
interface LedgerRow {
  entryId: string;
  number: string;
  date: string;
  memo: string;
  accountId: string;
  debit: number;
  credit: number;
  lineMemo: string;
  dimensions?: LedgerDimTag[];
}
interface DimensionOpt { id: string; kind: string; name: string }

function LedgerTab() {
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [dims, setDims] = useState<DimensionOpt[]>([]);
  const [accountFilter, setAccountFilter] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tagMenuFor, setTagMenuFor] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [coa, ledger, dimList] = await Promise.all([
        lensRun({ domain: 'accounting', action: 'coa-list', input: {} }),
        lensRun({
          domain: 'accounting', action: 'ledger-list',
          input: { accountId: accountFilter || undefined, limit: 100 },
        }),
        lensRun({ domain: 'accounting', action: 'dimension-list', input: {} }),
      ]);
      setAccounts(((coa.data as { result?: { accounts?: Account[] } })?.result?.accounts || []));
      setRows(((ledger.data as { result?: { rows?: LedgerRow[] } })?.result?.rows || []));
      setDims(((dimList.data as { result?: { dimensions?: DimensionOpt[] } })?.result?.dimensions || []));
    } catch (e) {
      console.error('[LedgerTab] fetch failed', e);
      setError('Could not load ledger entries. Retry in a moment.');
    } finally {
      setLoading(false);
    }
  }, [accountFilter]);

  useEffect(() => { refresh(); }, [refresh]);

  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name || id;

  const applyTag = async (entryId: string, dimensionId: string) => {
    if (!dimensionId) return;
    try {
      await lensRun({ domain: 'accounting', action: 'je-tag-dimension', input: { entryId, dimensionId } });
      setTagMenuFor(null);
      await refresh();
    } catch (e) {
      console.error('[LedgerTab] tag failed', e);
    }
  };

  return (
    <div className="p-3 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <select aria-label="Filter by account"
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value)}
          className="px-2 py-1.5 text-xs bg-black/40 border border-white/10 rounded text-gray-100 w-full max-w-xs"
        >
          <option value="">All accounts</option>
          {accounts.filter((a) => !a.archived).map((a) => (
            <option key={a.id} value={a.id}>{a.code} · {a.name}</option>
          ))}
        </select>
        {dims.length === 0 && !loading && (
          <span className="text-[10px] text-gray-400 italic">
            No class/location/project tags yet — create one in More tools, under Currencies, files, then tag entries here for segment P&L.
          </span>
        )}
      </div>

      {loading ? (
        <div className="border border-white/10 rounded overflow-hidden">
          <SkeletonTableRows rows={6} columns={6} />
        </div>
      ) : error ? (
        <p className="flex items-center justify-center gap-1.5 text-center text-xs text-rose-300 py-8">
          <AlertTriangle className="w-3 h-3 flex-shrink-0" /> {error}
        </p>
      ) : rows.length === 0 ? (
        <p className="text-center text-xs text-gray-400 py-8">No entries posted yet.</p>
      ) : (
        <div className="border border-white/10 rounded overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-black/40 text-gray-400 uppercase text-[10px] tracking-wider">
              <tr>
                <th scope="col" className="text-left px-2 py-1.5">Date</th>
                <th scope="col" className="text-left px-2 py-1.5">Entry</th>
                <th scope="col" className="text-left px-2 py-1.5">Account</th>
                <th scope="col" className="text-right px-2 py-1.5">Debit</th>
                <th scope="col" className="text-right px-2 py-1.5">Credit</th>
                <th scope="col" className="text-left px-2 py-1.5">Tags</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.entryId}_${i}`} className="border-t border-white/5 align-top">
                  <td className="px-2 py-1 text-gray-400 font-mono tabular-nums">{r.date}</td>
                  <td className="px-2 py-1 text-gray-400 font-mono tabular-nums">{r.number}</td>
                  <td className="px-2 py-1 text-gray-200">{accountName(r.accountId)}</td>
                  <td className="px-2 py-1 text-right font-mono tabular-nums text-emerald-300">
                    {r.debit > 0 ? r.debit.toFixed(2) : ''}
                  </td>
                  <td className="px-2 py-1 text-right font-mono tabular-nums text-cyan-300">
                    {r.credit > 0 ? r.credit.toFixed(2) : ''}
                  </td>
                  <td className="px-2 py-1">
                    <div className="flex items-center gap-1 flex-wrap">
                      {(r.dimensions || []).map((d) => (
                        <span key={d.id} className="px-1.5 py-0.5 rounded bg-sky-500/10 border border-sky-500/30 text-[9px] text-sky-200 uppercase tracking-wide">
                          {d.kind}: {d.name}
                        </span>
                      ))}
                      {dims.length > 0 && (
                        tagMenuFor === r.entryId ? (
                          <select aria-label="Apply dimension tag"
                            autoFocus
                            defaultValue=""
                            onChange={(e) => applyTag(r.entryId, e.target.value)}
                            onBlur={() => setTagMenuFor(null)}
                            className="text-[10px] px-1 py-0.5 bg-black/40 border border-sky-500/30 rounded text-gray-100"
                          >
                            <option value="" disabled>pick tag…</option>
                            {dims.map((d) => (
                              <option key={d.id} value={d.id}>{d.kind}: {d.name}</option>
                            ))}
                          </select>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setTagMenuFor(r.entryId)}
                            className="p-0.5 text-gray-600 hover:text-sky-300"
                            aria-label="Tag entry with a dimension"
                            title="Tag with class/location/project"
                          >
                            <Tag className="w-3 h-3" />
                          </button>
                        )
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default AccountingWorkbench;
