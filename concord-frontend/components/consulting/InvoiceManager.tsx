'use client';

/**
 * InvoiceManager — generate invoices from logged time, mark paid,
 * export a printable document, and track outstanding / overdue / collected
 * totals. A new invoice is a Draft; Issue is a confirmed step; an issued
 * invoice is voided, never deleted. Wires consulting.invoice-create /
 * invoice-list / invoice-issue / invoice-mark-paid / invoice-void /
 * invoice-delete (drafts only) / invoice-export.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, Loader2, Trash2, Check, Download, Plus } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { act } from './act';
import { saveServerFile, type ServerFile } from '@/components/projects/download';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { usd } from './money';

interface LineItem { timeEntryId: string; hours: number; date: string; note: string; rate: number; amount: number }
interface Invoice {
  id: string; number: string; engagementId: string; engagementName: string; client: string;
  lineItems: LineItem[]; subtotal: number; taxRate: number; tax: number; total: number;
  status: string; issuedAt: string; dueDate: string; paidAt: string | null;
}
interface EngagementOption { id: string; name: string }

const STATUS_COLOR: Record<string, string> = {
  draft: 'text-zinc-300 bg-zinc-700/40',
  void: 'text-zinc-500 bg-zinc-800 line-through',
  issued: 'text-sky-400 bg-sky-500/10',
  paid: 'text-emerald-400 bg-emerald-500/10',
  overdue: 'text-rose-400 bg-rose-500/10',
};

export function InvoiceManager({ engagements }: { engagements: EngagementOption[] }) {
  const [engId, setEngId] = useState('');
  const [taxRate, setTaxRate] = useState('');
  const [dueInDays, setDueInDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [exportDoc, setExportDoc] = useState<{ number: string; text: string } | null>(null);

  const { data, isLoading, isError, error: loadError, refetch } = useQuery({
    queryKey: ['consulting', 'invoices'],
    queryFn: async () => {
    const r = await lensRun('consulting', 'invoice-list', {});
      if (!r.data?.ok) throw new Error(r.data?.message || r.data?.error || 'Could not load invoices');
    const res = r.data?.result as { invoices?: Invoice[]; outstanding?: number; overdue?: number; collected?: number } | null;
      return {
        invoices: res?.invoices || [],
        totals: { outstanding: res?.outstanding || 0, overdue: res?.overdue || 0, collected: res?.collected || 0 },
      };
    },
  });
  const invoices = data?.invoices || [];
  const totals = data?.totals || { outstanding: 0, overdue: 0, collected: 0 };

  async function generate() {
    if (!engId) { setError('Pick an engagement'); return; }
    setBusy(true); setError('');
    const r = await lensRun('consulting', 'invoice-create', {
      engagementId: engId,
      taxRate: taxRate ? Number(taxRate) / 100 : 0,
      dueInDays: dueInDays ? Number(dueInDays) : 30,
    });
    setBusy(false);
    // FIX-consulting-013: prefer the server's human message over the
    // raw machine code ('no unbilled time entries' was the toast).
    if (!r.data?.ok) { setError(r.data?.message || r.data?.error || 'No unbilled time to invoice'); return; }
    setEngId(''); setTaxRate(''); setDueInDays('');
    await refetch();
  }
  const [confirmIssue, setConfirmIssue] = useState<Invoice | null>(null);
  async function issue(inv: Invoice) {
    const r = await lensRun('consulting', 'invoice-issue', { id: inv.id });
    if (!r.data?.ok) setError(r.data?.message || r.data?.error || 'Could not issue the invoice');
    setConfirmIssue(null);
    await refetch();
  }
  async function voidInvoice(id: string) {
    const r = await lensRun('consulting', 'invoice-void', { id });
    if (!r.data?.ok) setError(r.data?.message || r.data?.error || 'Could not void the invoice');
    await refetch();
  }
  async function markPaid(id: string) {
    const r = await lensRun('consulting', 'invoice-mark-paid', { id });
    if (!r.data?.ok) setError(r.data?.message || r.data?.error || 'Could not mark the invoice paid');
    await refetch();
  }
  async function del(id: string) {
    if (!(await act('invoice-delete', { id }))) return;
    await refetch();
  }
  async function exportInvoice(inv: Invoice) {
    const r = await lensRun('consulting', 'invoice-export', { id: inv.id });
    const res = r.data?.result as { document?: string } | null;
    if (res?.document) setExportDoc({ number: inv.number, text: res.document });
    else setError(r.data?.message || r.data?.error || 'Could not export this invoice.');
  }
  const [fileError, setFileError] = useState('');
  async function downloadPdf(inv: Invoice) {
    setFileError('');
    const r = await lensRun('consulting', 'invoice-pdf', { id: inv.id });
    if (!r.data?.ok || !saveServerFile(r.data?.result as ServerFile)) setFileError(`Could not make the PDF for ${inv.number}.`);
  }
  function downloadDoc() {
    if (!exportDoc) return;
    const blob = new Blob([exportDoc.text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${exportDoc.number}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (isLoading) return <div className="flex justify-center py-6 text-zinc-400" role="status" aria-busy="true"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (isError) return <div role="alert" className="text-sm text-rose-300">{loadError instanceof Error ? loadError.message : 'Could not load invoices'}</div>;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        {([['Outstanding', totals.outstanding, 'text-amber-400'], ['Overdue', totals.overdue, 'text-rose-400'], ['Collected', totals.collected, 'text-emerald-400']] as const).map(([l, v, c]) => (
          <div key={l} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2 text-center">
            <p className={`text-base font-bold ${c}`}>{usd(v)}</p>
            <p className="text-[10px] text-zinc-400 uppercase tracking-wide">{l}</p>
          </div>
        ))}
      </div>

      <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-3 flex flex-wrap items-end gap-2">
        <div className="flex-1 min-w-[160px]">
          <label className="block text-[10px] text-zinc-400 mb-1 uppercase">Engagement</label>
          <select aria-label="Engagement" value={engId} onChange={e => setEngId(e.target.value)}
            className="min-h-11 w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200">
            <option value="">Select engagement…</option>
            {engagements.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </div>
        <div className="w-20">
          <label className="block text-[10px] text-zinc-400 mb-1 uppercase">Tax %</label>
          <input value={taxRate} onChange={e => setTaxRate(e.target.value)} placeholder="0"
            className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        </div>
        <div className="w-24">
          <label className="block text-[10px] text-zinc-400 mb-1 uppercase">Net days</label>
          <input value={dueInDays} onChange={e => setDueInDays(e.target.value)} placeholder="30"
            className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
        </div>
        <button onClick={generate} disabled={busy}
          className="px-3 py-1.5 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-40 inline-flex items-center gap-1">
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}Generate
        </button>
      </div>
      {error && <p className="text-[11px] text-rose-400">{error}</p>}

      {fileError && <p role="alert" className="text-xs text-rose-300">{fileError}</p>}
      <ul className="space-y-1.5">
        {invoices.length === 0 && <li className="text-xs text-zinc-400 italic py-3 text-center">No invoices yet — log time on an engagement, then generate.</li>}
        {invoices.map(inv => (
          <li key={inv.id} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-3 py-2">
            <div className="group flex flex-wrap items-center gap-2 sm:flex-nowrap">
              <FileText className="w-4 h-4 text-indigo-400 shrink-0" />
              <div className="min-w-0 flex-1 basis-3/4 sm:basis-0">
                <p className="text-xs font-semibold text-zinc-100 truncate">{inv.number} · {inv.client}</p>
                <p className="text-[10px] text-zinc-400">{inv.engagementName} · {inv.lineItems.length} items · {inv.issuedAt ? `issued ${inv.issuedAt} · due ${inv.dueDate}` : 'not issued yet'}</p>
              </div>
              <span className="text-sm font-bold text-zinc-100">{usd(inv.total)}</span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-semibold uppercase ${STATUS_COLOR[inv.status] || 'text-zinc-400 bg-zinc-800'}`}>{inv.status}</span>
              <button onClick={() => exportInvoice(inv)} aria-label="Export" className="text-zinc-400 hover:text-indigo-400"><Download className="w-3.5 h-3.5" /></button>
              <button onClick={() => { void downloadPdf(inv); }} aria-label={`Download PDF for ${inv.number}`} className="min-h-11 px-2 text-[11px] text-zinc-300 hover:text-indigo-400">PDF</button>
              {inv.status === 'draft' && (
                <button onClick={() => setConfirmIssue(inv)} className="min-h-11 px-2 text-[11px] rounded bg-indigo-600 hover:bg-indigo-500 text-white font-semibold">Issue</button>
              )}
              {(inv.status === 'issued' || inv.status === 'overdue') && (
                <>
                  <button onClick={() => markPaid(inv.id)} aria-label="Mark paid" className="text-zinc-400 hover:text-emerald-400"><Check className="w-3.5 h-3.5" /></button>
                  <StickyDeleteConfirm onConfirm={() => { void voidInvoice(inv.id); }} armLabel={<span className="text-[11px]">Void</span>} armAriaLabel={`Void invoice ${inv.number}`} confirmAriaLabel={`Confirm void invoice ${inv.number}`} className="text-zinc-400 hover:text-rose-400" />
                </>
              )}
              {inv.status === 'draft' && (
                <StickyDeleteConfirm onConfirm={() => { void del(inv.id); }} armLabel={<Trash2 className="w-3.5 h-3.5" />} armAriaLabel={`Delete invoice ${inv.number}`} confirmAriaLabel={`Confirm delete invoice ${inv.number}`} className="text-rose-400" />
              )}
            </div>
          </li>
        ))}
      </ul>

      {confirmIssue && (
        <div role="alertdialog" aria-label="Issue invoice" className="rounded-lg border border-indigo-500/40 bg-indigo-500/10 p-3 text-xs text-zinc-200">
          <p>Issue {confirmIssue.number} to {confirmIssue.client} for {usd(confirmIssue.total)}? It will count as owed and can no longer be deleted, only voided. Concord does not send it for you.</p>
          <div className="mt-2 flex gap-2">
            <button onClick={() => issue(confirmIssue)} className="min-h-11 rounded bg-indigo-600 px-3 font-semibold text-white">Issue invoice</button>
            <button onClick={() => setConfirmIssue(null)} className="min-h-11 rounded bg-zinc-800 px-3 text-zinc-300">Keep as draft</button>
          </div>
        </div>
      )}

      {exportDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={() => setExportDoc(null)} role="button" tabIndex={0}>
          <div className="w-full max-w-md bg-zinc-950 border border-zinc-800 rounded-xl p-4" onClick={e => e.stopPropagation()} role="button" tabIndex={0}>
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-sm font-bold text-zinc-100">{exportDoc.number}</h2>
              <button onClick={downloadDoc} className="px-2 py-1 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white inline-flex items-center gap-1">
                <Download className="w-3 h-3" />Download
              </button>
            </div>
            <pre className="text-[11px] text-zinc-300 bg-zinc-900/60 border border-zinc-800 rounded p-3 whitespace-pre-wrap font-mono max-h-[60vh] overflow-y-auto">{exportDoc.text}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
