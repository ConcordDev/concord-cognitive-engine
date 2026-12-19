'use client';

// Week: seven placemats on a linen table runner. Drag a recipe from the shelf onto a meal, or
// drag a planned dish to another day; tap "+ Add" for the same thing without dragging. Every cell
// and day total is what meal-plan-week returns. The shopping list is built from this plan.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, daysAhead, food, isoDay, weekStart } from './kitchenApi';
import type { Recipe } from './lib';
import type { PlanCell, Week, usePhotos } from './useKitchen';
import { Plate } from './Plate';

const SLOTS = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
const dayName = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const DRAG_TYPE = 'application/x-concord-recipe';

export function WeekRoom({ recipes, photos, onOpen, onChanged }: { recipes: Recipe[]; photos?: ReturnType<typeof usePhotos>; onOpen?: (id: string) => void; onChanged?: () => void }) {
  const [start, setStart] = useState(() => weekStart(new Date()));
  const [week, setWeek] = useState<Week | null>(null);
  const [err, setErr] = useState('');
  const [note, setNote] = useState('');
  const [picker, setPicker] = useState<{ date: string; slot: string } | null>(null);
  const [pick, setPick] = useState({ recipeId: '', servings: 1 });
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const startIso = isoDay(start);
  const today = isoDay(new Date());

  const load = useCallback(async () => {
    try { setWeek(await food<Week>('meal-plan-week', { startDate: startIso, days: 7 })); setErr(''); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not load the week.'); }
  }, [startIso]);
  useEffect(() => { void load(); }, [load]);
  // On a phone the days stack, so the week would open at Monday. Bring
  // today into view once the current week has loaded (desktop shows all
  // seven at once and is left alone).
  const todayRef = useRef<HTMLElement | null>(null);
  const scrolled = useRef(false);
  useEffect(() => {
    if (scrolled.current || !week || !todayRef.current) return;
    if (typeof window === 'undefined' || !window.matchMedia?.('(max-width: 860px)').matches) return;
    scrolled.current = true;
    todayRef.current.scrollIntoView?.({ block: 'start', behavior: 'auto' });
  }, [week]);

  const cellAt = useMemo(() => {
    const m = new Map<string, PlanCell>();
    for (const c of week?.cells ?? []) m.set(`${c.date}|${c.slot}`, c);
    return m;
  }, [week]);
  const byId = useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);

  const allergenNote = (hits: { allergen: string }[] | undefined) => {
    const al = [...new Set((hits || []).map((h) => h.allergen))];
    return al.length ? `Planned, but it contains ${al.join(', ')}, which you marked as an allergen.` : '';
  };

  async function place(date: string, slot: string, recipeId: string, servings: number, from?: { date: string; slot: string }) {
    const key = `${date}|${slot}`;
    setPending(key); setErr('');
    try {
      const r = await food<{ allergenHits: { allergen: string }[] }>('meal-plan-set', { date, slot, recipeId, servings });
      if (from && `${from.date}|${from.slot}` !== key) await food('meal-plan-clear', { date: from.date, slot: from.slot });
      setNote(allergenNote(r.allergenHits));
      await load(); onChanged?.();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not plan that.'); await load(); } finally { setPending(null); }
  }

  async function save() {
    if (!picker) return;
    if (!pick.recipeId) { setErr('Choose a recipe first.'); return; }
    setBusy(true); setErr('');
    try {
      const r = await food<{ allergenHits: { allergen: string }[] }>('meal-plan-set', { date: picker.date, slot: picker.slot, recipeId: pick.recipeId, servings: pick.servings });
      setNote(allergenNote(r.allergenHits));
      setPicker(null); await load(); onChanged?.();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not plan that.'); } finally { setBusy(false); }
  }
  async function clear(c: PlanCell) {
    setErr('');
    try { await food('meal-plan-clear', { date: c.date, slot: c.slot }); await load(); onChanged?.(); }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not clear that.'); }
  }
  async function planWeek() {
    setBusy(true); setErr(''); setNote('');
    try {
      const ahead = daysAhead(start);
      const r = await food<{ meals: unknown[]; skippedForAllergen?: number; emptySlots?: string[] }>('meal-plan-auto', { startDate: ahead.startIso, days: ahead.days, mealsPerDay: 3 });
      setNote(`Planned ${r.meals.length} meals from your recipes${ahead.fromToday ? ', from today to Sunday' : ''}.${r.emptySlots?.length ? ` No recipes for ${r.emptySlots.join(' or ')}, so ${r.emptySlots.length > 1 ? 'those are' : 'that is'} left empty.` : ''}${r.skippedForAllergen ? ` Left out ${r.skippedForAllergen} recipe${r.skippedForAllergen > 1 ? 's' : ''} with your allergens.` : ''}`);
      await load(); onChanged?.();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not plan the week.'); } finally { setBusy(false); }
  }

  const chooseRecipe = (id: string) => { const r = recipes.find((x) => x.id === id); setPick({ recipeId: id, servings: r?.servings || 1 }); };
  const onDrop = (date: string, slot: string) => (e: React.DragEvent) => {
    e.preventDefault(); setOver(null);
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    if (!raw) return;
    try {
      const d = JSON.parse(raw) as { recipeId: string; servings?: number; from?: { date: string; slot: string } };
      const r = byId.get(d.recipeId);
      void place(date, slot, d.recipeId, d.servings || r?.servings || 1, d.from);
    } catch { /* not ours */ }
  };
  const dragStart = (payload: object) => (e: React.DragEvent) => { e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(payload)); e.dataTransfer.effectAllowed = 'move'; };

  return (
    <section aria-label="Week plan" className="ct-stack" style={{ gap: 16 }}>
      <div className="ct-row">
        <button type="button" className="ct-btn ct-icon-btn" onClick={() => setStart(addDays(start, -7))} aria-label="Previous week"><ChevronLeft aria-hidden="true" size={18} /></button>
        <h2 className="ct-h ct-grow" style={{ fontSize: 26 }}>Week of {dayName(startIso)}</h2>
        <button type="button" className="ct-btn ct-icon-btn" onClick={() => setStart(addDays(start, 7))} aria-label="Next week"><ChevronRight aria-hidden="true" size={18} /></button>
        <button type="button" className="ct-btn" onClick={() => setStart(weekStart(new Date()))}>This week</button>
        <button type="button" className="ct-btn-go" disabled={busy || recipes.length === 0} onClick={planWeek}>Plan my week</button>
      </div>
      {recipes.length === 0 && <p className="ct-note">Add a recipe first, then plan it here.</p>}
      {note && <p role="status" className="ct-note">{note}</p>}
      {err && <p role="alert" className="ct-alert">{err}</p>}

      <div className="ct-week-wrap">
        <div className="ct-runner">
          <div className="ct-days">
            {(week?.dates ?? []).map((d) => (
              <section key={d} className="ct-mat" aria-label={dayName(d)} data-today={d === today} ref={d === today ? todayRef : undefined}>
                <h3><span>{dayName(d)}</span>{d === today && <span className="ct-chip" style={{ minHeight: 22, fontSize: 11, padding: '0 8px' }}>Today</span>}</h3>
                {SLOTS.map((slot) => {
                  const c = cellAt.get(`${d}|${slot}`);
                  const key = `${d}|${slot}`;
                  const r = c ? byId.get(c.recipeId) : undefined;
                  return (
                    <div key={slot} className="ct-slot" data-over={over === key}
                      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); setOver(key); } }}
                      onDragLeave={() => setOver((o) => (o === key ? null : o))}
                      onDrop={onDrop(d, slot)} aria-busy={pending === key || undefined}>
                      <span className="ct-slot-label">{slot}</span>
                      {c ? (
                        <div draggable={!c.missing} onDragStart={dragStart({ recipeId: c.recipeId, servings: c.servings, from: { date: d, slot } })}>
                          <div className="ct-slot-dish">
                            {r && <Plate recipe={r} photo={photos?.cover(r.id)} size={36} decorative />}
                            {r && onOpen
                              ? <button type="button" className="ct-btn-quiet" style={{ padding: 0, minHeight: 0, textAlign: 'left', fontWeight: 600, textDecoration: 'none' }} onClick={() => onOpen(r.id)}><strong>{c.title}</strong></button>
                              : <strong>{c.title}</strong>}
                          </div>
                          <span className="ct-muted ct-mono" data-qty style={{ display: 'block', fontSize: 12 }}>{c.servings} serving{c.servings === 1 ? '' : 's'}{c.calories ? ` · ${Math.round(c.calories)} kcal` : ''}</span>
                          {c.missing && <span className="ct-alert" style={{ display: 'block', fontSize: 13 }}>This recipe was deleted.</span>}
                          {c.allergenHits.length > 0 && <span className="ct-alert" style={{ display: 'block', fontSize: 13 }}>Contains {[...new Set(c.allergenHits.map((h) => h.allergen))].join(', ')}</span>}
                          <span className="ct-row" style={{ gap: 2 }}>
                            <button type="button" className="ct-btn-quiet" style={{ minHeight: 32, padding: '0 6px' }} aria-label={`Change ${slot} on ${dayName(d)}`} onClick={() => { setPicker({ date: d, slot }); setPick({ recipeId: c.recipeId, servings: c.servings }); }}>Change</button>
                            <button type="button" className="ct-btn-quiet" style={{ minHeight: 32, padding: '0 6px' }} aria-label={`Clear ${slot} on ${dayName(d)}`} onClick={() => clear(c)}>Clear</button>
                          </span>
                        </div>
                      ) : (
                        <button type="button" className="ct-btn-quiet" style={{ justifySelf: 'start', minHeight: 32, padding: '0 6px' }} aria-label={`Add ${slot} on ${dayName(d)}`} disabled={recipes.length === 0} onClick={() => { setPicker({ date: d, slot }); setPick({ recipeId: '', servings: 1 }); }}>+ Add</button>
                      )}
                    </div>
                  );
                })}
                <p className="ct-muted ct-mono" data-qty style={{ fontSize: 12 }}>{Math.round(week?.totalsByDay[d]?.calories ?? 0)} kcal planned</p>
              </section>
            ))}
          </div>
        </div>

        <aside className="ct-card ct-pad ct-stack" aria-label="Recipe shelf">
          <h3 className="ct-h" style={{ fontSize: 20 }}>Drag onto a day</h3>
          <p className="ct-muted ct-small">Or use “+ Add” on any meal. Planned meals make the shopping list.</p>
          <ul className="ct-shelf-list">
            {recipes.map((r) => (
              <li key={r.id} className="ct-drag" draggable onDragStart={dragStart({ recipeId: r.id, servings: r.servings })} title={`Drag ${r.title} onto a meal`}>
                <Plate recipe={r} photo={photos?.cover(r.id)} size={36} decorative /> <span>{r.title}</span>
              </li>
            ))}
          </ul>
          <p className="ct-notice">Calorie totals are what your saved recipes say. Not nutritional or dietary advice.</p>
        </aside>
      </div>

      {picker && (
        <div className="ct-modal-back" role="presentation" onKeyDown={(e) => { if (e.key === 'Escape') setPicker(null); }}>
          <div className="ct-card ct-modal" role="dialog" aria-modal="true" aria-label={`Plan ${picker.slot} on ${dayName(picker.date)}`}>
            <h3 className="ct-h" style={{ fontSize: 22 }}>{picker.slot}, {dayName(picker.date)}</h3>
            <label>Recipe
              <select value={pick.recipeId} autoFocus onChange={(e) => chooseRecipe(e.target.value)}>
                <option value="">Choose a recipe</option>
                {recipes.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
              </select>
            </label>
            <label>Servings
              <input type="number" min={0.5} max={100} step={0.5} value={pick.servings} onChange={(e) => setPick({ ...pick, servings: Number(e.target.value) || 1 })} />
            </label>
            <div className="ct-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="ct-btn" onClick={() => setPicker(null)}>Cancel</button>
              <button type="button" className="ct-btn-go" disabled={busy} onClick={save}>Save to the plan</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
