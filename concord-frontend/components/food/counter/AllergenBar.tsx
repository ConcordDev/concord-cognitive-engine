'use client';

import { useState } from 'react';
import type { useAllergens } from './useAllergens';

/** Household allergens. Every recipe, plan cell and list is checked against these. */
export function AllergenBar({ a }: { a: ReturnType<typeof useAllergens> }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const toggle = (k: string) => a.save(a.allergens.includes(k) ? a.allergens.filter((x) => x !== k) : [...a.allergens, k]);
  return (
    <section aria-label="Household allergens" className="ct-card" style={{ padding: '8px 14px' }}>
      <button type="button" className="ct-btn-quiet" style={{ paddingLeft: 0 }} aria-expanded={open} onClick={() => setOpen(!open)}>
        Allergens in my home: {a.allergens.length ? a.allergens.join(', ') : 'none set'}
      </button>
      {open && (
        <div className="ct-stack" style={{ marginTop: 8, gap: 10 }}>
          <div role="group" aria-label="Allergens" className="ct-filters">
            {a.known.map((k) => (
              <label key={k} className="ct-chip" style={{ display: 'inline-flex' }}><input type="checkbox" checked={a.allergens.includes(k)} onChange={() => toggle(k)} /> {k}</label>
            ))}
          </div>
          <form className="ct-row" style={{ alignItems: 'end' }} onSubmit={(e) => { e.preventDefault(); if (custom.trim()) { void a.save([...a.allergens, custom.trim().toLowerCase()]); setCustom(''); } }}>
            <label className="ct-grow">Something else<input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="e.g. mustard" /></label>
            <button type="submit" className="ct-btn">Add</button>
          </form>
          <p className="ct-muted ct-small">Matched on ingredient words, so “groundnut” counts as peanut. Always read the label on packaged food.</p>
        </div>
      )}
      {a.error && <p role="alert" className="ct-alert">{a.error}</p>}
    </section>
  );
}
