'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { addDays, food, isoDay, weekStart } from './kitchenApi';
import type { TinRecipe } from './lib';

interface Cell { date: string; slot: string; recipeId: string; title: string; servings: number; calories: number; missing?: boolean; allergenHits: { allergen: string }[] }
interface Week { dates: string[]; cells: Cell[]; totalsByDay: Record<string, { calories: number; protein: number; carbs: number; fat: number }> }
const SLOTS = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
const dayName = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

export function WeekRoom({ recipes, onChanged }: { recipes: TinRecipe[]; onChanged?: () => void }) {
  const [start, setStart] = useState(() => weekStart(new Date()));
  const [week, setWeek] = useState<Week | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [picker, setPicker] = useState<{ date: string; slot: string } | null>(null);
  const [pick, setPick] = useState({ recipeId: '', servings: 1 });
  const [busy, setBusy] = useState(false);
  const startIso = isoDay(start);

  const load = useCallback(async () => {
    try { setWeek(await food<Week>('meal-plan-week', { startDate: startIso, days: 7 })); setErr(''); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not load the week.'); }
  }, [startIso]);
  useEffect(() => { void load(); }, [load]);

  const cellAt = useMemo(() => {
    const m = new Map<string, Cell>();
    for (const c of week?.cells ?? []) m.set(`${c.date}|${c.slot}`, c);
    return m;
  }, [week]);

  async function save() {
    if (!picker) return;
    if (!pick.recipeId) { setErr('Choose a recipe first.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await food<{ allergenHits: { allergen: string }[] }>('meal-plan-set', { date: picker.date, slot: picker.slot, recipeId: pick.recipeId, servings: pick.servings });
      setNote(r.allergenHits.length ? `Planned, but it contains ${[...new Set(r.allergenHits.map((h) => h.allergen))].join(', ')}, which you marked as an allergen.` : '');
      setPicker(null); await load(); onChanged?.();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not plan that.'); } finally { setBusy(false); }
  }
  async function clear(c: Cell) {
    setErr('');
    try { await food('meal-plan-clear', { date: c.date, slot: c.slot }); await load(); onChanged?.(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not clear that.'); }
  }
  async function planWeek() {
    setBusy(true); setErr(''); setNote('');
    try {
      const r = await food<{ meals: unknown[]; skippedForAllergen?: number; emptySlots?: string[] }>('meal-plan-auto', { startDate: startIso, days: 7, mealsPerDay: 3 });
      setNote(`Planned ${r.meals.length} meals from your recipes.${r.emptySlots?.length ? ` No recipes for ${r.emptySlots.join(' or ')}, so ${r.emptySlots.length > 1 ? 'those are' : 'that is'} left empty.` : ''}${r.skippedForAllergen ? ` Left out ${r.skippedForAllergen} recipe${r.skippedForAllergen > 1 ? 's' : ''} with your allergens.` : ''}`);
      await load(); onChanged?.();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not plan the week.'); } finally { setBusy(false); }
  }

  const chooseRecipe = (id: string) => { const r = recipes.find((x) => x.id === id); setPick({ recipeId: id, servings: r?.servings || 1 }); };

  return (
    <section aria-label="Week plan" className="tin-board" style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button type="button" className="tin-btn" onClick={() => setStart(addDays(start, -7))} aria-label="Previous week">←</button>
        <h2 style={{ fontSize: 22, flex: 1, minWidth: 160 }}>Week of {dayName(startIso)}</h2>
        <button type="button" className="tin-btn" onClick={() => setStart(addDays(start, 7))} aria-label="Next week">→</button>
        <button type="button" className="tin-btn" onClick={() => setStart(weekStart(new Date()))}>This week</button>
        <button type="button" className="tin-btn-primary" disabled={busy || recipes.length === 0} onClick={planWeek}>Plan my week</button>
      </div>
      {recipes.length === 0 && <p className="tin-muted">Add a recipe first, then plan it here.</p>}
      {note && <p role="status" className="tin-muted">{note}</p>}
      {err && <p role="alert" className="tin-flag-red">{err}</p>}
      <div className="tin-week">
        {(week?.dates ?? []).map((d) => (
          <section key={d} className="tin-card tin-day" aria-label={dayName(d)}>
            <h3 style={{ fontSize: 16 }}>{dayName(d)}</h3>
            {SLOTS.map((slot) => {
              const c = cellAt.get(`${d}|${slot}`);
              return (
                <div key={slot} className="tin-cell">
                  <span className="tin-muted" style={{ fontSize: 13 }}>{slot}</span>
                  {c ? (
                    <div>
                      <strong style={{ fontWeight: 600 }}>{c.title}</strong>
                      <span className="tin-muted tin-mono" data-qty style={{ display: 'block', fontSize: 13 }}>{c.servings} serving{c.servings === 1 ? '' : 's'}{c.calories ? ` · ${Math.round(c.calories)} kcal` : ''}</span>
                      {c.missing && <span className="tin-flag-red" style={{ display: 'block', fontSize: 13 }}>This recipe was deleted.</span>}
                      {c.allergenHits.length > 0 && <span className="tin-flag-red" style={{ display: 'block', fontSize: 13 }}>Contains {[...new Set(c.allergenHits.map((h) => h.allergen))].join(', ')}</span>}
                      <span style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                        <button type="button" className="tin-btn-quiet" aria-label={`Change ${slot} on ${dayName(d)}`} onClick={() => { setPicker({ date: d, slot }); setPick({ recipeId: c.recipeId, servings: c.servings }); }}>Change</button>
                        <button type="button" className="tin-btn-quiet" aria-label={`Clear ${slot} on ${dayName(d)}`} onClick={() => clear(c)}>Clear</button>
                      </span>
                    </div>
                  ) : (
                    <button type="button" className="tin-btn-quiet" aria-label={`Add ${slot} on ${dayName(d)}`} disabled={recipes.length === 0} onClick={() => { setPicker({ date: d, slot }); setPick({ recipeId: '', servings: 1 }); }}>+ Add</button>
                  )}
                </div>
              );
            })}
            <p className="tin-muted tin-mono" data-qty style={{ fontSize: 13, marginTop: 8 }}>{Math.round(week?.totalsByDay[d]?.calories ?? 0)} kcal planned</p>
          </section>
        ))}
      </div>
      {picker && (
        <div className="tin-modal-back" role="presentation" onKeyDown={(e) => { if (e.key === 'Escape') setPicker(null); }}>
          <div className="tin-card tin-modal" role="dialog" aria-modal="true" aria-label={`Plan ${picker.slot} on ${dayName(picker.date)}`}>
            <h3 style={{ fontSize: 20 }}>{picker.slot}, {dayName(picker.date)}</h3>
            <label>Recipe
              <select value={pick.recipeId} autoFocus onChange={(e) => chooseRecipe(e.target.value)}>
                <option value="">Choose a recipe</option>
                {recipes.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
              </select>
            </label>
            <label>Servings
              <input type="number" min={0.5} max={100} step={0.5} value={pick.servings} onChange={(e) => setPick({ ...pick, servings: Number(e.target.value) || 1 })} />
            </label>
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" className="tin-btn-primary" disabled={busy} onClick={save}>Save to the plan</button>
              <button type="button" className="tin-btn" onClick={() => setPicker(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
