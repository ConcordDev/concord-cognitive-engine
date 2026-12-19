'use client';

// Recall board: the newest US FDA food recall records (food.food-recalls → openFDA food
// enforcement reports). When a record's product text names something in your pantry it is
// marked "check the label": a prompt, never a verdict. A dead feed says so.
import { useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

interface Recall { id: string; product: string; reason: string; firm: string; classification: string; status: string; distribution: string; reportDate: string | null; pantryHits: string[] }
interface Resp { recalls: Recall[]; source: string; fetchedAt?: string; stale?: boolean }

const CLASS_NOTE: Record<string, string> = {
  'Class I': 'serious risk',
  'Class II': 'temporary or reversible risk',
  'Class III': 'unlikely to cause harm',
};

/** The product's name: the FDA text before its first ";" or ingredient list, kept short. */
function productName(p: string): string {
  const name = p.split(/;|\bingredients?\b\s*:/i)[0].trim();
  return name.length > 140 ? `${name.slice(0, 139).trimEnd()}…` : name;
}

export function RecallBoard({ pantryKey }: { pantryKey: string }) {
  const [data, setData] = useState<Resp | null>(null);
  const [err, setErr] = useState('');
  const [all, setAll] = useState(false);
  useEffect(() => {
    let live = true;
    void lensRun<Resp>('food', 'food-recalls', { limit: 20 }).then(({ data: d }) => {
      if (!live) return;
      if (d.ok && d.result) { setData(d.result); setErr(''); } else setErr(d.message || 'The FDA recall feed did not answer. Try again later.');
    }).catch(() => { if (live) setErr('The FDA recall feed did not answer. Try again later.'); });
    return () => { live = false; };
  }, [pantryKey]);

  const recalls = data?.recalls ?? [];
  const hits = recalls.filter((r) => r.pantryHits.length > 0);
  const shown = all ? recalls : [...hits, ...recalls.filter((r) => r.pantryHits.length === 0)].slice(0, 4);
  return (
    <section className="ct-card ct-pad ct-stack ct-recalls" aria-labelledby="ct-rc-h" data-testid="recall-board">
      <div className="ct-section-h"><h2 id="ct-rc-h" className="ct-h" style={{ fontSize: 22 }}>Food recalls</h2>
        {data && <span className="ct-muted ct-small ct-mono">{data.stale ? 'saved copy · ' : ''}{data.fetchedAt ? `checked ${new Date(data.fetchedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}</span>}
      </div>
      {!data && !err && <p className="ct-muted ct-small" aria-busy="true">Checking the FDA recall list…</p>}
      {err && <p role="alert" className="ct-alert">{err}</p>}
      {data && recalls.length === 0 && <p className="ct-muted ct-small">No recent recall records.</p>}
      {hits.length > 0 && <p className="ct-chip ct-chip-alert" data-testid="recall-hits" style={{ justifySelf: 'start' }}>{hits.length === 1 ? '1 recall names' : `${hits.length} recalls name`} something in your pantry. Check the label.</p>}
      {shown.length > 0 && (
        <ul className="ct-recall-list">
          {shown.map((r) => (
            <li key={r.id || r.product} data-hit={r.pantryHits.length > 0}>
              <p className="ct-small" title={r.product}><strong>{productName(r.product)}</strong></p>
              <p className="ct-small">{r.reason}</p>
              <p className="ct-muted ct-small ct-mono">
                {[r.firm, r.classification && `${r.classification}${CLASS_NOTE[r.classification] ? ` (${CLASS_NOTE[r.classification]})` : ''}`, r.reportDate && new Date(`${r.reportDate}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }), r.distribution].filter(Boolean).join(' · ')}
              </p>
              {r.pantryHits.length > 0 && <p className="ct-small" style={{ fontWeight: 700 }}>Mentions your {r.pantryHits.join(', ')}. Compare the brand and lot code on yours.</p>}
            </li>
          ))}
        </ul>
      )}
      {recalls.length > 4 && <button type="button" className="ct-btn-quiet" style={{ justifySelf: 'start' }} aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${recalls.length}`}</button>}
      {data && <p className="ct-notice">Source: {data.source}. US recalls only, matched to your pantry by name, so a match is not proof yours is affected.</p>}
    </section>
  );
}
