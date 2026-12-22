'use client';

import { useCallback, useEffect, useState } from 'react';
import { food } from './kitchenApi';

interface Entry { id: string; dish: string; portions: number; calories: number; source: string; macros: Record<string, number> | null }
interface Day { entries: Entry[]; totals: { calories: number; protein_g: number; carbs_g: number; fat_g: number }; goal: { calories: number } | null }
interface Product { name: string; brand: string | null; servingSize: string | null; basis: 'serving' | '100g'; nutrition: { calories: number; protein_g: number; carbs_g: number; fat_g: number } }

export function DiaryRoom() {
  const [day, setDay] = useState<Day | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [goal, setGoal] = useState('');
  const [code, setCode] = useState('');
  const [prod, setProd] = useState<Product | null>(null);
  const [portions, setPortions] = useState('1');
  const [man, setMan] = useState({ dish: '', calories: '', protein: '', carbs: '', fat: '', portions: '1' });

  const load = useCallback(async () => {
    try { setDay(await food<Day>('nutrition-day-summary')); setErr(''); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not load your diary.'); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<unknown>, ok = '') => {
    setErr(''); setMsg('');
    try { await fn(); if (ok) setMsg(ok); await load(); } catch (e) { setErr(e instanceof Error ? e.message : 'That did not work.'); }
  };

  const setGoalNow = () => run(async () => {
    const r = await food<{ warnings?: string[] }>('nutrition-goal-set', { calories: Number(goal) });
    if (r.warnings?.length) setMsg(r.warnings.join(' '));
  });
  const lookup = () => run(async () => {
    const r = await food<{ found: boolean } & Partial<Product>>('barcode-lookup', { barcode: code });
    if (!r.found) { setProd(null); throw new Error('No product found for that barcode. You can log it by hand below.'); }
    setProd(r as Product); setPortions('1');
  });
  const logProduct = () => prod && run(async () => {
    await food('nutrition-log', { dish: prod.name, calories: prod.nutrition.calories, portions: Number(portions) || 1, source: 'barcode', macros: { protein_g: prod.nutrition.protein_g, carbs_g: prod.nutrition.carbs_g, fat_g: prod.nutrition.fat_g } });
    setProd(null); setCode('');
  }, 'Added to today.');
  const logManual = (e: React.FormEvent) => { e.preventDefault(); void run(async () => {
    await food('nutrition-log', { dish: man.dish, calories: Number(man.calories) || 0, portions: Number(man.portions) || 1, source: 'manual', macros: { protein_g: Number(man.protein) || 0, carbs_g: Number(man.carbs) || 0, fat_g: Number(man.fat) || 0 } });
    setMan({ dish: '', calories: '', protein: '', carbs: '', fat: '', portions: '1' });
  }, 'Added to today.'); };

  const pct = day?.goal ? Math.min(100, Math.round((day.totals.calories / day.goal.calories) * 100)) : 0;
  return (
    <section aria-label="Diary" className="ct-diary">
      <div className="ct-card" style={{ padding: 18 }}>
        <h2 className="ct-h" style={{ fontSize: 26 }}>Today</h2>
        <p className="ct-mono" data-qty style={{ fontSize: 28 }}>{Math.round(day?.totals.calories ?? 0)} kcal{day?.goal ? ` of ${day.goal.calories}` : ''}</p>
        {day?.goal && <div role="progressbar" aria-label="Calories against your goal" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="ct-meter"><span style={{ width: `${pct}%` }} /></div>}
        <p className="ct-muted ct-mono" data-qty>protein {day?.totals.protein_g ?? 0} g · carbs {day?.totals.carbs_g ?? 0} g · fat {day?.totals.fat_g ?? 0} g</p>
        <form style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap', marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); void setGoalNow(); }}>
          <label>Daily calorie goal<input type="number" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder={day?.goal ? String(day.goal.calories) : 'e.g. 2000'} style={{ width: 160 }} /></label>
          <button type="submit" className="ct-btn">Set goal</button>
          {day?.goal && <button type="button" className="ct-btn-quiet" onClick={() => run(() => food('nutrition-goal-clear'))}>Remove goal</button>}
        </form>
      </div>
      {msg && <p role="status" className="ct-muted">{msg}</p>}
      {err && <p role="alert" className="ct-alert">{err}</p>}

      <div className="ct-card" style={{ padding: 18 }}>
        <h3 className="ct-h" style={{ fontSize: 20 }}>Log a packaged food</h3>
        <form style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); void lookup(); }}>
          <label style={{ flex: '1 1 200px' }}>Barcode number<input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} placeholder="From the pack" /></label>
          <button type="submit" className="ct-btn">Look it up</button>
        </form>
        {prod && (
          <div style={{ marginTop: 12, display: 'grid', gap: 8 }} data-testid="product">
            <strong>{prod.name}{prod.brand ? `, ${prod.brand}` : ''}</strong>
            <span className="ct-muted ct-mono" data-qty>{prod.nutrition.calories} kcal per {prod.basis === 'serving' ? `serving${prod.servingSize ? ` (${prod.servingSize})` : ''}` : '100 g'}</span>
            <label>How many {prod.basis === 'serving' ? 'servings' : 'portions of 100 g'}
              <input type="number" min={0.25} max={20} step={0.25} value={portions} onChange={(e) => setPortions(e.target.value)} style={{ width: 120, marginLeft: 8 }} />
            </label>
            <button type="button" className="ct-btn-go" onClick={logProduct}>Add to today ({Math.round(prod.nutrition.calories * (Number(portions) || 1))} kcal)</button>
          </div>
        )}
      </div>

      <form className="ct-card" style={{ padding: 16, display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', alignItems: 'end' }} onSubmit={logManual}>
        <h3 className="ct-h" style={{ fontSize: 20, gridColumn: '1 / -1' }}>Or log it by hand (per portion)</h3>
        <label style={{ gridColumn: 'span 2' }}>What you ate<input value={man.dish} onChange={(e) => setMan({ ...man, dish: e.target.value })} /></label>
        <label>Calories<input type="number" min={0} value={man.calories} onChange={(e) => setMan({ ...man, calories: e.target.value })} /></label>
        <label>Protein g<input type="number" min={0} value={man.protein} onChange={(e) => setMan({ ...man, protein: e.target.value })} /></label>
        <label>Carbs g<input type="number" min={0} value={man.carbs} onChange={(e) => setMan({ ...man, carbs: e.target.value })} /></label>
        <label>Fat g<input type="number" min={0} value={man.fat} onChange={(e) => setMan({ ...man, fat: e.target.value })} /></label>
        <label>Portions<input type="number" min={0.25} max={20} step={0.25} value={man.portions} onChange={(e) => setMan({ ...man, portions: e.target.value })} /></label>
        <button type="submit" className="ct-btn-go">Add to today</button>
      </form>

      <section className="ct-card" style={{ padding: 18 }} aria-label="Today's diary">
        <h3 className="ct-h" style={{ fontSize: 20 }}>Today's diary</h3>
        {day && day.entries.length === 0 && <p className="ct-muted">Nothing logged today.</p>}
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {day?.entries.map((e) => (
            <li key={e.id} className="ct-row" style={{ padding: '6px 0' }}>
              <span style={{ flex: 1 }}>{e.dish || 'Food'} <span className="ct-muted ct-mono" data-qty>{Math.round(e.calories)} kcal</span></span>
              <label className="ct-muted">Portions
                <input type="number" min={0.25} max={20} step={0.25} defaultValue={e.portions} aria-label={`Portions of ${e.dish}`} style={{ width: 90, marginLeft: 6 }}
                  onBlur={(ev) => { const v = Number(ev.target.value); if (v && v !== e.portions) void run(() => food('nutrition-entry-update', { id: e.id, portions: v })); }} />
              </label>
              <button type="button" className="ct-btn-quiet" aria-label={`Delete ${e.dish}`} onClick={() => run(() => food('nutrition-entry-delete', { id: e.id }))}>Delete</button>
            </li>
          ))}
        </ul>
      </section>
      <p className="ct-notice">Numbers come from what you log and from Open Food Facts. Not nutritional or dietary advice. A calorie goal is optional and off until you set one.</p>
    </section>
  );
}
