'use client';

/**
 * VulnManager — OpenCVE / NVD-shape vulnerability management: an asset
 * inventory, a CVE/vulnerability tracker with severity + remediation
 * status, a risk-posture dashboard, and a live CVE feed. Wires the
 * security.asset-*, security.vuln-*, security.security-dashboard and
 * security.feed macros.
 */

import { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, Plus, Trash2, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { LensFeedButton } from '@/components/lens/LensFeedButton';
import { cn } from '@/lib/utils';

interface Asset { id: string; name: string; type: string; vendor: string | null; version: string | null; openVulnCount: number }
interface Vuln { id: string; cveId: string | null; title: string; cvss: number | null; severity: string; status: string; kev: boolean; affectedAssetIds: string[] }
interface Dash { assets: number; openVulns: number; bySeverity: Record<string, number>; kev: number; riskScore: number; posture: string }

const SEV_COLOR: Record<string, string> = {
  critical: 'bg-rose-600 text-white', high: 'bg-orange-600 text-white',
  medium: 'bg-amber-700 text-white', low: 'bg-zinc-700 text-zinc-200', unknown: 'bg-zinc-800 text-zinc-400',
};
const STATUSES = ['open', 'triaged', 'in_progress', 'remediated', 'accepted'];

export function VulnManager() {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [vulns, setVulns] = useState<Vuln[]>([]);
  const [dash, setDash] = useState<Dash | null>(null);
  const [loading, setLoading] = useState(true);
  const [assetForm, setAssetForm] = useState({ name: '', type: 'service', vendor: '' });
  const [vulnForm, setVulnForm] = useState({ cveId: '', title: '', cvss: '' });
  // FIX-security-005: the vuln Add form had no error state at all — a blank
  // Add was a silent no-op and a rejected add surfaced only as a transient
  // toast. The message renders inline under the Add row (the SOCConsole
  // intelError idiom on this lens).
  const [vulnError, setVulnError] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  // FIX-security-006: neither list had search; the vuln list had no sort.
  const [assetQuery, setAssetQuery] = useState('');
  const [vulnQuery, setVulnQuery] = useState('');
  const [vulnSort, setVulnSort] = useState<'default' | 'cvss' | 'severity'>('default');
  const SEV_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  const visibleAssets = assets.filter(a => {
    const q = assetQuery.trim().toLowerCase();
    if (!q) return true;
    return [a.name, a.type, a.vendor || ''].some(x => x.toLowerCase().includes(q));
  });
  const visibleVulns = vulns
    .filter(v => {
      const q = vulnQuery.trim().toLowerCase();
      if (!q) return true;
      return [v.cveId || '', v.title, v.severity, v.status].some(x => x.toLowerCase().includes(q));
    })
    .sort((a, b) => vulnSort === 'cvss' ? (b.cvss ?? -1) - (a.cvss ?? -1)
      : vulnSort === 'severity' ? (SEV_RANK[a.severity] ?? 9) - (SEV_RANK[b.severity] ?? 9) : 0);

  const refresh = useCallback(async () => {
    const [al, vl, d] = await Promise.all([
      lensRun('security', 'asset-list', {}),
      lensRun('security', 'vuln-list', statusFilter ? { status: statusFilter } : {}),
      lensRun('security', 'security-dashboard', {}),
    ]);
    setAssets((al.data?.result?.assets as Asset[]) || []);
    setVulns((vl.data?.result?.vulns as Vuln[]) || []);
    setDash((d.data?.result as Dash) || null);
    setLoading(false);
  }, [statusFilter]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function addAsset() {
    if (!assetForm.name.trim()) return;
    await lensRun('security', 'asset-add', assetForm);
    setAssetForm({ name: '', type: 'service', vendor: '' });
    await refresh();
  }
  async function addVuln() {
    if (!vulnForm.title.trim()) { setVulnError('A title is required to add a vulnerability.'); return; }
    const res = await lensRun('security', 'vuln-add', { cveId: vulnForm.cveId.trim(), title: vulnForm.title.trim(), cvss: vulnForm.cvss ? Number(vulnForm.cvss) : undefined });
    // FIX-security-005: lensRun returns the error envelope instead of
    // throwing, so read it — the server's human message becomes the inline
    // error. The form is cleared and refreshed only on success, so the
    // user's input survives a rejection and the message stays actionable.
    // The rejection itself is unchanged: no acceptance, no clamping.
    if (!res.data?.ok) { setVulnError(res.data?.message || res.data?.error || 'Could not add vulnerability.'); return; }
    setVulnError('');
    setVulnForm({ cveId: '', title: '', cvss: '' });
    await refresh();
  }
  async function setVulnStatus(id: string, status: string) {
    await lensRun('security', 'vuln-update', { id, status });
    await refresh();
  }
  async function del(kind: 'asset' | 'vuln', id: string) {
    await lensRun('security', `${kind}-delete`, { id });
    await refresh();
  }

  if (loading) return <div className="flex items-center justify-center py-6 text-zinc-400"><Loader2 className="w-4 h-4 animate-spin" /></div>;

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
      <div className="flex items-center gap-2 mb-3">
        <ShieldAlert className="w-4 h-4 text-rose-400" />
        <h2 className="text-sm font-bold text-zinc-100">Vulnerability Manager</h2>
      </div>

      {dash && (
        <div className="grid grid-cols-5 gap-2 mb-3">
          {([['Assets', dash.assets], ['Open', dash.openVulns], ['Critical', dash.bySeverity.critical],
             ['KEV', dash.kev], ['Risk', `${dash.riskScore}`]] as const).map(([l, v]) => (
            <div key={l} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-2 py-1.5 text-center">
              <p className="text-sm font-bold text-zinc-100">{v}</p>
              <p className="text-[9px] text-zinc-400 uppercase tracking-wide">{l}</p>
            </div>
          ))}
        </div>
      )}
      {dash && (
        <p className={cn('text-[11px] mb-2', dash.posture === 'at-risk' ? 'text-rose-400' : dash.posture === 'needs-attention' ? 'text-amber-400' : dash.posture === 'healthy' ? 'text-emerald-400' : 'text-zinc-400')}>
          Posture: {dash.posture.replace('-', ' ')}
        </p>
      )}

      <div className="mb-3"><LensFeedButton domain="security" label="Latest known vulnerabilities (CIRCL)" /></div>

      <div className="grid sm:grid-cols-2 gap-3">
        {/* Assets */}
        <div>
          <p className="text-[10px] uppercase tracking-wide text-zinc-400 mb-1">Asset inventory</p>
          <div className="flex gap-1 mb-1.5">
            <input aria-label="Asset name" value={assetForm.name} onChange={e => setAssetForm({ ...assetForm, name: e.target.value })} placeholder="Asset name"
              className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
            <input aria-label="vendor" value={assetForm.vendor} onChange={e => setAssetForm({ ...assetForm, vendor: e.target.value })} placeholder="vendor"
              className="w-20 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
            <button aria-label="Add asset" onClick={addAsset} className="px-2 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300"><Plus className="w-3 h-3" /></button>
          </div>
          <input aria-label="Search assets" value={assetQuery} onChange={e => setAssetQuery(e.target.value)} placeholder="Search assets…"
            className="w-full mb-1.5 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
          {assets.length > 0 && visibleAssets.length === 0 && <p className="text-[11px] text-zinc-500 italic mb-1">No assets match the current search.</p>}
          <ul className="space-y-1 max-h-48 overflow-y-auto">
            {visibleAssets.map(a => (
              <li key={a.id} className="group flex items-center gap-2 bg-zinc-900/60 border border-zinc-800 rounded px-2 py-1">
                <span className="text-xs text-zinc-200 flex-1 truncate">{a.name} <span className="text-zinc-400">{a.vendor || a.type}</span></span>
                {a.openVulnCount > 0 && <span className="text-[10px] text-rose-400">{a.openVulnCount} open</span>}
                <StickyDeleteConfirm
                  onConfirm={() => del('asset', a.id)}
                  armLabel={<Trash2 className="w-3 h-3" />}
                  armAriaLabel={`Delete asset ${a.name}`}
                  confirmAriaLabel={`Confirm delete asset ${a.name}`}
                  className="text-rose-400"
                />
              </li>
            ))}
          </ul>
        </div>

        {/* Vulns */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <p className="text-[10px] uppercase tracking-wide text-zinc-400">Vulnerabilities</p>
            <select aria-label="Filter by status" value={statusFilter} onChange={e => setStatusFilter(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded px-1 py-0.5 text-[10px] text-zinc-300">
              <option value="">all</option>
              {STATUSES.map(st => <option key={st} value={st}>{st}</option>)}
            </select>
            <select aria-label="Sort vulnerabilities" value={vulnSort} onChange={e => setVulnSort(e.target.value as typeof vulnSort)}
              className="bg-zinc-950 border border-zinc-800 rounded px-1 py-0.5 text-[10px] text-zinc-300">
              <option value="default">delivered order</option>
              <option value="cvss">cvss</option>
              <option value="severity">severity</option>
            </select>
          </div>
          <input aria-label="Search vulnerabilities" value={vulnQuery} onChange={e => setVulnQuery(e.target.value)} placeholder="Search CVE, title…"
            className="w-full mb-1.5 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
          {vulns.length > 0 && visibleVulns.length === 0 && <p className="text-[11px] text-zinc-500 italic mb-1">No vulnerabilities match the current search.</p>}
          <div className="flex gap-1 mb-1.5">
            <input aria-label="CVE" value={vulnForm.cveId} onChange={e => setVulnForm({ ...vulnForm, cveId: e.target.value })} placeholder="CVE"
              className="w-24 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
            <input aria-label="Title" value={vulnForm.title} onChange={e => setVulnForm({ ...vulnForm, title: e.target.value })} placeholder="Title"
              className="flex-1 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
            <input aria-label="CVSS" value={vulnForm.cvss} onChange={e => setVulnForm({ ...vulnForm, cvss: e.target.value })} placeholder="CVSS"
              className="w-12 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-200" />
            <button aria-label="Add vulnerability" onClick={addVuln} className="px-2 rounded bg-rose-600 hover:bg-rose-500 text-white"><Plus className="w-3 h-3" /></button>
          </div>
          {vulnError && <p role="alert" className="text-[11px] text-rose-400 mb-1.5">{vulnError}</p>}
          <ul className="space-y-1 max-h-48 overflow-y-auto">
            {visibleVulns.map(v => (
              <li key={v.id} className="group flex items-center gap-1.5 bg-zinc-900/60 border border-zinc-800 rounded px-2 py-1">
                <span className={cn('text-[9px] px-1 rounded shrink-0', SEV_COLOR[v.severity])}>{v.cvss ?? '?'}</span>
                <span className="text-xs text-zinc-200 truncate flex-1">{v.cveId ? `${v.cveId} ` : ''}{v.title}</span>
                {v.kev && <span className="text-[9px] text-rose-400">KEV</span>}
                <select aria-label={`Status for ${v.cveId}`} value={v.status} onChange={e => setVulnStatus(v.id, e.target.value)}
                  className="bg-zinc-950 border border-zinc-800 rounded px-1 py-0.5 text-[9px] text-zinc-300">
                  {STATUSES.map(st => <option key={st} value={st}>{st}</option>)}
                </select>
                <StickyDeleteConfirm
                  onConfirm={() => del('vuln', v.id)}
                  armLabel={<Trash2 className="w-3 h-3" />}
                  armAriaLabel={`Delete vulnerability ${v.title}`}
                  confirmAriaLabel={`Confirm delete vulnerability ${v.title}`}
                  className="text-rose-400"
                />
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
