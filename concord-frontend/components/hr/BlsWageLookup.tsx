'use client';

/**
 * BlsWageLookup — "What does this job pay here?" from the real BLS OEWS series.
 * Shows the figure with its series id and year, or says there is no data for that
 * job and area. It never estimates, and pay guidance in HR comes only from here.
 */

import { useEffect, useState } from 'react';
import { Loader2, Search } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

interface Options {
  occupations: { code: string; title: string }[];
  states: { abbr: string; name: string }[];
  metros: { cbsa: string; name: string }[];
  measures: { id: string; label: string }[];
}
interface Found { found: boolean; seriesId: string; occupation: { code: string; title: string | null }; area: string; measure: string; value?: number; year?: string; footnotes?: string[]; message?: string; source: string }

const field = 'bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-sm text-zinc-100 min-h-[44px]';
const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export function BlsWageLookup() {
  const [opts, setOpts] = useState<Options | null>(null);
  const [occ, setOcc] = useState('35-2014');
  const [custom, setCustom] = useState('');
  const [areaType, setAreaType] = useState<'national' | 'state' | 'metro'>('national');
  const [area, setArea] = useState('');
  const [measure, setMeasure] = useState('median');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<Found | null>(null);

  useEffect(() => {
    let live = true;
    lensRun('hr', 'bls-wage-options', {}).then((r) => { if (live) setOpts((r.data?.result as Options) || null); }).catch(() => { if (live) setError('The job list could not load. Try again in a moment.'); });
    return () => { live = false; };
  }, []);

  const search = async () => {
    setBusy(true); setError(null); setRes(null);
    try {
      const r = await lensRun('hr', 'bls-wage-lookup', { occupation: custom.trim() || occ, areaType, area, measure });
      if (r.data?.ok === false) setError(r.data?.message || r.data?.error || 'The lookup failed.');
      else setRes(r.data?.result as Found);
    } catch { setError('BLS could not be reached. Try again in a moment.'); }
    setBusy(false);
  };

  return (
    <section aria-label="Job pay lookup" className="space-y-3">
      <header>
        <h3 className="pc-display text-xl">What does this job pay here?</h3>
        <p className="pc-note">From the Bureau of Labor Statistics wage survey (OEWS). If there is no figure for a job and place, this says so. It does not guess.</p>
      </header>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs">Job
          <select aria-label="Job" value={custom ? '' : occ} onChange={(e) => { setOcc(e.target.value); setCustom(''); }} className={`${field} w-full`}>
            {(opts?.occupations || []).map((o) => <option key={o.code} value={o.code}>{o.title}</option>)}
            {!opts && <option value="35-2014">Cooks, Restaurant</option>}
          </select>
        </label>
        <label className="text-xs">Or a SOC code
          <input aria-label="SOC code" placeholder="e.g. 35-2014" value={custom} onChange={(e) => setCustom(e.target.value)} className={`${field} w-full`} />
        </label>
        <label className="text-xs">Where
          <select aria-label="Where" value={areaType} onChange={(e) => { setAreaType(e.target.value as 'national' | 'state' | 'metro'); setArea(''); }} className={`${field} w-full`}>
            <option value="national">United States</option><option value="state">A state</option><option value="metro">A metro area</option>
          </select>
        </label>
        {areaType === 'state' && (
          <label className="text-xs">State
            <select aria-label="State" value={area} onChange={(e) => setArea(e.target.value)} className={`${field} w-full`}>
              <option value="">Pick a state</option>
              {(opts?.states || []).map((s) => <option key={s.abbr} value={s.abbr}>{s.name}</option>)}
            </select>
          </label>
        )}
        {areaType === 'metro' && (
          <label className="text-xs">Metro area
            <input aria-label="Metro area" list="pc-metros" placeholder="Pick one or type a 5-digit CBSA code" value={area} onChange={(e) => setArea(e.target.value.split(' ')[0])} className={`${field} w-full`} />
            <datalist id="pc-metros">{(opts?.metros || []).map((m) => <option key={m.cbsa} value={m.cbsa}>{m.name}</option>)}</datalist>
          </label>
        )}
        <label className="text-xs">Measure
          <select aria-label="Measure" value={measure} onChange={(e) => setMeasure(e.target.value)} className={`${field} w-full`}>
            {(opts?.measures || [{ id: 'median', label: 'Annual median wage' }]).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
      </div>
      <button type="button" onClick={search} disabled={busy} className="pc-btn pc-btn-punch inline-flex items-center gap-2">
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Search className="h-4 w-4" aria-hidden="true" />}
        {busy ? 'Looking it up' : 'Look it up'}
      </button>
      {error && <p role="alert" className="pc-refused pl-2 text-sm">{error}</p>}
      {res && res.found && (
        <div className="pc-card p-4" data-testid="wage-result">
          <p className="pc-note">{res.measure} · {res.occupation.title || res.occupation.code} · {res.area}</p>
          <p className="pc-display text-5xl">{usd(res.value as number)}<span className="pc-note ml-2 normal-case">a year, {res.year}</span></p>
          <p className="pc-mono mt-2 text-xs">Series {res.seriesId} · {res.source}</p>
          {res.footnotes && res.footnotes.length > 0 && <p className="pc-note mt-1">{res.footnotes.join(' ')}</p>}
        </div>
      )}
      {res && !res.found && (
        <p className="pc-card p-3 text-sm" data-testid="wage-none">{res.message || 'No BLS data for this job and area.'} <span className="pc-mono text-xs">Series {res.seriesId}</span></p>
      )}
    </section>
  );
}
