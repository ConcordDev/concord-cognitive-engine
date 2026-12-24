/** What to try next: values just past what your own and public records cover. It varies one thing at a time and shows which record each idea came from. */
import { useState } from 'react';
import { apiHelpers } from '@/lib/api/client';
import { useUIStore } from '@/store/ui';
import css from './bench.module.css';
import { KeepAsPage } from './KeepAsPage';
import type { BenchState } from './useBench';
import { card, input, btn, primary } from './bench-shared';

interface Limit { key: string; min: string; max: string }
interface Idea { configuration: Record<string, unknown>; physicsCheck: { valid: boolean; issues?: string[] }; knownSimilar?: { summary?: string } | null }
interface Found { ok?: boolean; error?: string; adjacentRealities?: Idea[]; knownMatches?: { id: string; summary?: string }[] }
const refuse = (message: string) => useUIStore.getState().addToast({ type: 'error', message });
/** a varied value is a number; the limits the person set come back as ranges */
const values = (c: Record<string, unknown>) => Object.entries(c).filter(([, v]) => typeof v !== 'object').map(([k, v]) => `${k} ${v}`).join(', ');

export function RealityExplorer({ bench }: { bench: Pick<BenchState, 'act' | 'busy'> }) {
  const [domain, setDomain] = useState('');
  const [limits, setLimits] = useState<Limit[]>([{ key: '', min: '', max: '' }]);
  const [found, setFound] = useState<Found | null>(null);
  const [loading, setLoading] = useState(false);
  const set = (i: number, part: Partial<Limit>) => setLimits(limits.map((l, k) => (k === i ? { ...l, ...part } : l)));

  const explore = async () => {
    if (!domain.trim()) return refuse('Give the exploration a domain first, such as physics.');
    const ranges: Record<string, { min: number; max: number }> = {};
    for (const l of limits) {
      const key = l.key.trim();
      if (!key) continue;
      const min = Number(l.min), max = Number(l.max);
      if (!l.min.trim() || !l.max.trim() || !Number.isFinite(min) || !Number.isFinite(max)) return refuse(`Constraint "${key}" needs a numeric min and max.`);
      if (min >= max) return refuse(`Constraint "${key}": min must be less than max.`);
      ranges[key] = { min, max };
    }
    setLoading(true);
    try {
      const { data } = await apiHelpers.explore.run(domain.trim(), ranges);
      if (data?.ok === false) refuse(data.error || 'That did not work. Try again.'); else setFound(data);
    } catch { refuse('Concord could not be reached. Try again.'); }
    setLoading(false);
  };
  const ideas = found?.adjacentRealities || [];

  return (
    <section className={card} aria-label="What to try next">
      <h2>What to try next</h2>
      <p className="mt-1 text-sm text-[color:var(--muted)]">Reads your saved Concord records and public ones, and suggests values just past what they cover.</p>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <div className="space-y-3">
          <label className="block text-sm font-medium">Field<input className={`${input} mt-1 w-full`} value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="Domain (e.g., physics)" /></label>
          <fieldset className="min-w-0 space-y-2"><legend className="mb-1 text-sm font-medium">Keep within</legend>
            {limits.map((l, i) => (
              <div key={i} className={`grid ${limits.length > 1 ? 'grid-cols-[minmax(0,1fr)_72px_72px_44px]' : 'grid-cols-[minmax(0,1fr)_72px_72px]'} items-center gap-2`}>
                <input aria-label={`Name of limit ${i + 1}`} className={`${input} w-full min-w-0`} value={l.key} onChange={(e) => set(i, { key: e.target.value })} placeholder="parameter" />
                <input aria-label={`Lowest value of limit ${i + 1}`} className={`${input} ${css.num} w-full min-w-0`} inputMode="decimal" value={l.min} onChange={(e) => set(i, { min: e.target.value })} placeholder="min" />
                <input aria-label={`Highest value of limit ${i + 1}`} className={`${input} ${css.num} w-full min-w-0`} inputMode="decimal" value={l.max} onChange={(e) => set(i, { max: e.target.value })} placeholder="max" />
                {limits.length > 1 && <button type="button" className={btn} aria-label={`Remove limit ${i + 1}`} onClick={() => setLimits(limits.filter((_, k) => k !== i))}>×</button>}
              </div>
            ))}
          </fieldset>
          <button type="button" className={btn} onClick={() => setLimits([...limits, { key: '', min: '', max: '' }])}>Add a limit</button>
          <button type="button" className={`${primary} w-full`} disabled={loading} onClick={() => void explore()}>{loading ? 'Looking' : 'Explore'}</button>
        </div>
        <div aria-live="polite">
          {ideas.length > 0 ? (
            <>
              <div className={css.head}><h3>{ideas.length} to consider</h3><KeepAsPage act={bench.act} busy={bench.busy} title={`What to try next, ${domain}`} body={ideas.map((x) => `- ${values(x.configuration)}${x.physicsCheck.valid ? '' : ` (${(x.physicsCheck.issues || ['not physical']).join('; ')})`}`).join('\n')} /></div>
              <div className="max-h-[60vh] overflow-auto"><table className="mt-2 w-full text-sm"><thead><tr className="text-left text-[color:var(--muted)]"><th className="pr-3">Try</th><th className="pr-3">Basic physics</th><th>Closest record</th></tr></thead>
                <tbody>{ideas.map((x, i) => <tr key={i} className="border-t border-[color:var(--line)]"><td className={`${css.num} py-2 pr-3`}>{values(x.configuration)}</td><td className={`py-2 pr-3 ${x.physicsCheck.valid ? '' : 'text-[color:var(--bad)]'}`}>{x.physicsCheck.valid ? 'Nothing against it' : (x.physicsCheck.issues || ['Not physical']).join('; ')}</td><td className="py-2">{x.knownSimilar?.summary || 'Untitled record'}</td></tr>)}</tbody></table></div>
            </>
          ) : <>{found && <p className="mb-4 text-sm font-medium">{found.knownMatches?.length ? `${found.knownMatches.length} saved records match, but their numbers do not vary, so there is nothing to step past yet.` : 'No saved record covers this, so there is nothing to step past. Record a few results with numbers first.'}</p>}
              <section aria-label="How it works"><h3 className="mb-2">How it works</h3><dl className={css.guide}>
                <dt>Reads</dt><dd>Saved records that mention the limits you name, with numbers in them.</dd>
                <dt>Varies</dt><dd>One number at a time, across the range seen and one step past each end.</dd>
                <dt>Checks</dt><dd>Only the basics: no negative mass, pressure or energy, nothing below absolute zero.</dd>
                <dt>Does not</dt><dd>Say whether an idea will work. That is what the bench is for.</dd>
              </dl></section></>}
        </div>
      </div>
    </section>
  );
}
