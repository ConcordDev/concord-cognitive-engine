'use client';

import { useState } from 'react';
import type { useAllergens } from './useAllergens';

/** Household allergens. Every recipe, plan cell and list is checked against these. */
export function AllergenBar({ a }: { a: ReturnType<typeof useAllergens> }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const toggle = (k: string) => a.save(a.allergens.includes(k) ? a.allergens.filter((x) => x !== k) : [...a.allergens, k]);
  return (
    <section aria-label="Household allergens" className="tin-card" style={{ padding: '8px 12px' }}>
      <button type="button" className="tin-btn-quiet" aria-expanded={open} onClick={() => setOpen(!open)}>
        Allergens in my home: {a.allergens.length ? a.allergens.join(', ') : 'none set'}
      </button>
      {open && (
        <div style={{ marginTop: 8 }}>
          <div role="group" aria-label="Allergens" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {a.known.map((k) => (
              <label key={k} className="tin-pill"><input type="checkbox" checked={a.allergens.includes(k)} onChange={() => toggle(k)} style={{ width: 20, minHeight: 20 }} /> {k}</label>
            ))}
          </div>
          <form style={{ display: 'flex', gap: 8, marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); if (custom.trim()) { void a.save([...a.allergens, custom.trim().toLowerCase()]); setCustom(''); } }}>
            <label style={{ flex: 1 }}>Something else<input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="e.g. mustard" /></label>
            <button type="submit" className="tin-btn" style={{ alignSelf: 'end' }}>Add</button>
          </form>
          <p className="tin-muted" style={{ fontSize: 14, marginTop: 8 }}>Matched on ingredient words, so “groundnut” counts as peanut. Always read the label on packaged food.</p>
        </div>
      )}
      {a.error && <p role="alert" className="tin-flag-red">{a.error}</p>}
    </section>
  );
}
