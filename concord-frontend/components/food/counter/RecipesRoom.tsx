'use client';

// Recipes: every recipe as a plate drawn from its own ingredients (or its photo), with search,
// meal and tag filters and sorting. A plate opens the recipe page: scaling, what is in the pantry,
// numbered steps, photos, a rating, cook history, add to the week, print as a card.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Printer, Star, Trash2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { SourcedNumber } from '@/components/lens-kit';
import { sourced } from '@/lib/lens-kit/sourced';
import { STARTER_RECIPES } from './starters';
import { food, isoDay } from './kitchenApi';
import { formatQty, ingredientToLine, parseIngredientLine, scaleIngredient, type Recipe } from './lib';
import type { RecipeInput, useRecipes } from './useRecipes';
import type { useAllergens } from './useAllergens';
import type { usePantry, usePhotos } from './useKitchen';
import { Plate, CookTally } from './Plate';
import { AllergenBar } from './AllergenBar';
import type { CounterRoom } from './CounterApp';

type Box = ReturnType<typeof useRecipes>;
type Photos = ReturnType<typeof usePhotos>;
type Pantry = ReturnType<typeof usePantry>;

const SLOTS = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
const SORTS = [
  { id: 'new', label: 'Newest first' },
  { id: 'cooked', label: 'Cooked most' },
  { id: 'rated', label: 'Best rated' },
  { id: 'quick', label: 'Quickest' },
  { id: 'az', label: 'A to Z' },
] as const;
type SortId = typeof SORTS[number]['id'];

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();
/** Same loose name rule the server uses for the shopping list. */
export function inPantry(item: string, pantryNames: string[]): boolean {
  const n = norm(item);
  return !!n && pantryNames.some((p) => p === n || n.includes(p) || p.includes(n));
}
const minutes = (r: Recipe) => (r.prepMin || 0) + (r.cookMin || 0);

export function Stars({ value, onRate, label }: { value: number; onRate?: (n: number) => void; label: string }) {
  const full = Math.round(value);
  if (!onRate) {
    return (
      <span className="ct-stars ct-stars-static" role="img" aria-label={`${label}: ${value} of 5`}>
        {[1, 2, 3, 4, 5].map((n) => <span key={n} className="ct-star" data-on={n <= full}><Star aria-hidden="true" fill="currentColor" /></span>)}
      </span>
    );
  }
  return (
    <span className="ct-stars" role="group" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className="ct-star" data-on={n <= full} aria-label={`Rate ${n} of 5`} aria-pressed={n === full} onClick={() => onRate(n)}>
          <Star aria-hidden="true" fill="currentColor" />
        </button>
      ))}
    </span>
  );
}

function useEscape(onClose: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
}

export function RecipeForm({ initial, onSave, onClose }: { initial?: Recipe; onSave: (i: RecipeInput) => Promise<void>; onClose: () => void }) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [servings, setServings] = useState(String(initial?.servings ?? 4));
  const [prep, setPrep] = useState(String(initial?.prepMin || ''));
  const [cook, setCook] = useState(String(initial?.cookMin || ''));
  const [slot, setSlot] = useState(initial?.slot ?? '');
  const [ing, setIng] = useState((initial?.ingredients ?? []).map(ingredientToLine).join('\n'));
  const [steps, setSteps] = useState((initial?.steps ?? []).join('\n'));
  const [tags, setTags] = useState((initial?.tags ?? []).join(', '));
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [source, setSource] = useState(initial?.sourceUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => { titleRef.current?.focus(); }, []);
  useEscape(onClose);

  const save = async () => {
    if (!title.trim()) { setErr('Give the recipe a name.'); titleRef.current?.focus(); return; }
    setBusy(true); setErr('');
    try {
      await onSave({
        title: title.trim(), servings: Number(servings) || 1, prepMin: Number(prep) || 0, cookMin: Number(cook) || 0, slot,
        ingredients: ing.split('\n').map((l) => l.trim()).filter(Boolean).map(parseIngredientLine),
        steps: steps.split('\n').map((l) => l.trim()).filter(Boolean),
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean), notes, sourceUrl: source,
      });
      onClose();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };

  return (
    <div className="ct-modal-back" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ct-card ct-modal" role="dialog" aria-modal="true" aria-labelledby="ct-rf-h">
        <h2 id="ct-rf-h" className="ct-h" style={{ fontSize: 28 }}>{initial ? 'Edit recipe' : 'New recipe'}</h2>
        <label>Recipe name<input ref={titleRef} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
          <label>Serves<input inputMode="numeric" value={servings} onChange={(e) => setServings(e.target.value)} /></label>
          <label>Prep (min)<input inputMode="numeric" value={prep} onChange={(e) => setPrep(e.target.value)} /></label>
          <label>Cook (min)<input inputMode="numeric" value={cook} onChange={(e) => setCook(e.target.value)} /></label>
          <label>Meal<select value={slot} onChange={(e) => setSlot(e.target.value)}><option value="">Any</option>{SLOTS.map((s) => <option key={s}>{s}</option>)}</select></label>
        </div>
        <label>Ingredients, one per line<textarea rows={6} value={ing} placeholder={'2 cups flour\n1½ cups milk\na pinch of salt'} onChange={(e) => setIng(e.target.value)} /></label>
        <label>Steps, one per line<textarea rows={6} value={steps} placeholder={'Whisk the flour and milk.\nHeat a pan.\nCook 2 minutes each side.'} onChange={(e) => setSteps(e.target.value)} /></label>
        <label>Collections, separated by commas<input value={tags} placeholder="weeknight, freezer, family" onChange={(e) => setTags(e.target.value)} /></label>
        <label>Where it came from (a link, if you have one)<input value={source} onChange={(e) => setSource(e.target.value)} /></label>
        <label>Notes<textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        {err && <p role="alert" className="ct-alert">{err}</p>}
        <div className="ct-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="ct-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="ct-btn-go" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save recipe'}</button>
        </div>
      </div>
    </div>
  );
}

interface Imported {
  title: string; servings: number | null; totalTimeMin: number | null; prepMin?: number; cookMin?: number;
  ingredients: { qty: number; unit: string; item: string }[]; steps: { order: number; instruction: string }[];
  sourceUrl: string; nutrition?: { calories?: number };
}

const PHOTO_MAX_BYTES = 6 * 1024 * 1024;

function readAsDataUrl(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('Could not read that photo.'));
    r.readAsDataURL(f);
  });
}

function ImportPanel({ add, onSaved, onClose }: { add: Box['add']; onSaved: (r: Recipe) => void; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [prev, setPrev] = useState<Imported | null>(null);
  const [from, setFrom] = useState<'link' | 'photo'>('link');
  const photoRef = useRef<HTMLInputElement>(null);
  const preview = async () => {
    setBusy(true); setErr(''); setPrev(null); setFrom('link');
    try {
      const { data } = await lensRun<{ recipe: Imported }>('food', 'recipe-import-url', { url: url.trim() });
      if (!data.ok || !data.result) {
        const why = data.error || data.message || 'could not read that page';
        setErr(/url not allowed/.test(why) ? 'That address cannot be fetched.' : `That page could not be read (${why}). Some sites block this. You can type the recipe in yourself.`);
      } else setPrev(data.result.recipe);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Import failed.'); } finally { setBusy(false); }
  };
  const fromPhoto = async (f: File | undefined) => {
    if (!f) return;
    setErr(''); setPrev(null); setFrom('photo');
    if (!f.type.startsWith('image/')) { setErr('That file is not a picture.'); return; }
    if (f.size > PHOTO_MAX_BYTES) { setErr('That photo is over 6 MB. Try a smaller one.'); return; }
    setBusy(true);
    try {
      const imageB64 = await readAsDataUrl(f);
      const { data } = await lensRun<{ recipe: Imported }>('food', 'recipe-import-photo', { imageB64 });
      if (!data.ok || !data.result) setErr(data.message || 'Could not read a recipe from that photo. You can type it in yourself.');
      else setPrev(data.result.recipe);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not read that photo.'); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!prev) return;
    setBusy(true);
    try {
      const r = await add({
        title: prev.title,
        servings: prev.servings ?? undefined,
        prepMin: prev.prepMin || undefined,
        cookMin: prev.cookMin || prev.totalTimeMin || undefined,
        sourceUrl: from === 'link' ? (prev.sourceUrl || url) : undefined,
        ingredients: prev.ingredients.map((i) => (i.qty ? { item: i.item, qty: i.qty, unit: i.unit } : { item: i.item, qty: null, unit: '', raw: i.item })),
        steps: prev.steps.map((s) => s.instruction),
        calories: prev.nutrition?.calories,
      });
      onSaved(r);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const previewPlate = prev ? { id: `import-${prev.title}`, title: prev.title, ingredients: prev.ingredients.map((i) => ({ item: i.item, qty: i.qty || null, unit: i.unit })), cookCount: 0 } : null;
  const facts = prev ? [
    prev.servings ? `serves ${prev.servings}` : 'servings not shown',
    prev.totalTimeMin ? `${prev.totalTimeMin} min` : (prev.prepMin || prev.cookMin) ? `${(prev.prepMin || 0) + (prev.cookMin || 0)} min` : 'time not shown',
    `${prev.ingredients.length} ingredients`, `${prev.steps.length} steps`,
  ].join(' · ') : '';
  return (
    <section className="ct-card ct-pad ct-stack" aria-labelledby="ct-imp-h">
      <div className="ct-section-h"><h2 id="ct-imp-h" className="ct-h">Import a recipe</h2><button type="button" className="ct-btn-quiet" onClick={onClose}>Close</button></div>
      <p className="ct-muted ct-small">Paste a link, or take a photo of a cookbook page or a recipe card. It is read once, you check what came through, then it goes in your box.</p>
      <div className="ct-row" style={{ alignItems: 'end' }}>
        <label className="ct-grow">Recipe link<input type="url" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && url.trim()) void preview(); }} /></label>
        <button type="button" className="ct-btn-go" disabled={busy || !url.trim()} onClick={preview}>{busy && from === 'link' && !prev ? 'Reading…' : 'Read the page'}</button>
      </div>
      <div className="ct-row">
        <button type="button" className="ct-btn" disabled={busy} onClick={() => photoRef.current?.click()}><Camera aria-hidden="true" size={18} /> {busy && from === 'photo' && !prev ? 'Reading the photo…' : 'From a photo'}</button>
        <input ref={photoRef} type="file" accept="image/*" capture="environment" className="ct-sr" aria-label="Photo of a recipe" onChange={(e) => { void fromPhoto(e.target.files?.[0]); e.target.value = ''; }} />
        <span className="ct-muted ct-small">Read by the photo reader. Check every amount before you save.</span>
      </div>
      {err && <p role="alert" className="ct-alert">{err}</p>}
      {prev && previewPlate && (
        <div data-testid="import-preview" className="ct-stack">
          <div className="ct-row"><Plate recipe={previewPlate} size={96} decorative /><div className="ct-grow"><h3 className="ct-h" style={{ fontSize: 24 }}>{prev.title}</h3>
            <p className="ct-muted ct-mono">{facts}</p></div></div>
          <ul className="ct-ing">{prev.ingredients.map((i, k) => <li key={k}>{[i.qty ? formatQty(i.qty) : '', i.unit, i.item].filter(Boolean).join(' ')}</li>)}</ul>
          <ol className="ct-steps">{prev.steps.map((s) => <li key={s.order}>{s.instruction}</li>)}</ol>
          <div><button type="button" className="ct-btn-go" disabled={busy} onClick={save}>Save to my recipes</button></div>
        </div>
      )}
    </section>
  );
}

function UsdaPanel({ recipe, onDone }: { recipe: Recipe; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  const n = recipe.usdaNutrition;
  const run = async () => {
    setBusy(true); setErr('');
    try {
      const { data } = await lensRun('food', 'recipe-nutrition-usda', { id: recipe.id });
      if (!data.ok) setErr(data.message || 'USDA could not be reached. Try again later.');
      else await onDone();
    } catch (e) { setErr(e instanceof Error ? e.message : 'USDA could not be reached.'); } finally { setBusy(false); }
  };
  if (recipe.ingredients.length === 0) return null;
  return (
    <section className="ct-card ct-pad ct-stack ct-noprint" aria-labelledby="ct-usda-h" data-testid="usda-panel">
      <div className="ct-section-h"><h3 id="ct-usda-h" className="ct-h" style={{ fontSize: 20 }}>USDA estimate</h3>
        <button type="button" className="ct-btn" disabled={busy} onClick={run}>{busy ? 'Looking up…' : n ? 'Look up again' : 'Look up in USDA'}</button>
      </div>
      {!n && !err && <p className="ct-muted ct-small">Looks each ingredient up in USDA FoodData Central. Only weighed or measured amounts are counted; eggs, cans and “a pinch” are left out rather than guessed.</p>}
      {n && (
        <>
          <div className="ct-nutri">
            {([['kcal', 'kcal', ''], ['protein', 'protein', 'g'], ['carbs', 'carbs', 'g'], ['fat', 'fat', 'g']] as const).map(([k, label, unit]) => (
              <div key={k}><strong><SourcedNumber n={sourced({
                value: Math.round(n.perServing[k]), unit, label, style: unit ? 'number' : 'integer',
                source: { kind: 'feed', name: 'USDA FoodData Central', at: n.computedAt },
                uncertainty: { kind: 'unknown', reason: `matched by name; ${n.notCounted} of ${n.counted + n.notCounted} ingredients not counted${n.hasApprox ? '; cups weighed as water' : ''}` },
              })} /></strong>{label}</div>
            ))}
          </div>
          <p className="ct-muted ct-small" data-testid="usda-summary">
            Per serving, from {n.counted} of {n.counted + n.notCounted} ingredients{n.partial ? ' (so the real figure is higher)' : ''}.
            {n.hasApprox ? ' Cups and spoons are weighed as if they were water, so those lines are rough.' : ''}
          </p>
          <button type="button" className="ct-btn-quiet" aria-expanded={open} onClick={() => setOpen(!open)} style={{ justifySelf: 'start' }}>{open ? 'Hide the lines' : 'Show each line'}</button>
          {open && (
            <ul className="ct-history" data-testid="usda-lines">
              {n.lines.map((l, k) => (
                <li key={k}>
                  <strong>{l.ingredient}</strong>{' · '}
                  {l.counted ? <>{l.grams} g{l.approx ? ' (rough)' : ''} as “{l.match?.description}”{l.kcal != null ? ` · ${l.kcal} kcal` : ''}</> : <span className="ct-muted">not counted: {l.why}</span>}
                </li>
              ))}
            </ul>
          )}
          <p className="ct-notice">Source: USDA FoodData Central, matched by name, so the match can be wrong. Your own figures above are not changed. Not nutritional or dietary advice.</p>
        </>
      )}
      {err && <p role="alert" className="ct-alert">{err}</p>}
    </section>
  );
}

function PlanDialog({ recipe, onClose, onPlanned }: { recipe: Recipe; onClose: () => void; onPlanned: (msg: string) => void }) {
  const [date, setDate] = useState(isoDay(new Date()));
  const [slot, setSlot] = useState(SLOTS.includes(recipe.slot) ? recipe.slot : 'Dinner');
  const [servings, setServings] = useState(recipe.servings || 1);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEscape(onClose);
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const r = await food<{ allergenHits: { allergen: string }[] }>('meal-plan-set', { date, slot, recipeId: recipe.id, servings });
      const al = [...new Set((r.allergenHits || []).map((h) => h.allergen))];
      const day = new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short' });
      onPlanned(`On the plan for ${slot.toLowerCase()}, ${day}.${al.length ? ` It contains ${al.join(', ')}, which you marked as an allergen.` : ''}`);
      onClose();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not plan that.'); } finally { setBusy(false); }
  };
  return (
    <div className="ct-modal-back" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="ct-card ct-modal" role="dialog" aria-modal="true" aria-labelledby="ct-plan-h">
        <h2 id="ct-plan-h" className="ct-h" style={{ fontSize: 24 }}>Add {recipe.title} to the week</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
          <label>Day<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          <label>Meal<select value={slot} onChange={(e) => setSlot(e.target.value)}>{SLOTS.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label>Servings<input type="number" min={0.5} max={100} step={0.5} value={servings} onChange={(e) => setServings(Number(e.target.value) || 1)} /></label>
        </div>
        {err && <p role="alert" className="ct-alert">{err}</p>}
        <div className="ct-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="ct-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="ct-btn-go" disabled={busy || !date} onClick={save}>Put it on the plan</button>
        </div>
      </div>
    </div>
  );
}

interface CookEvent { id: string; cookedAt: string; servings: number; note: string }

function RecipePage({ recipe, box, photos, pantryNames, flags, onBack, onCook, onPlanned }: {
  recipe: Recipe; box: Box; photos: Photos; pantryNames: string[]; flags?: string[]; onBack: () => void; onCook: (r: Recipe, servings: number) => void; onPlanned?: () => void;
}) {
  const [servings, setServings] = useState(recipe.servings || 1);
  const [ticked, setTicked] = useState<Record<number, boolean>>({});
  const [confirm, setConfirm] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [editing, setEditing] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [history, setHistory] = useState<CookEvent[] | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const factor = servings / (recipe.servings || 1);
  const pics = photos.byRecipe[recipe.id] ?? [];
  const cover = photos.cover(recipe.id);
  const have = recipe.ingredients.filter((i) => inPantry(i.item, pantryNames)).length;

  const loadHistory = useCallback(async () => {
    try { setHistory((await food<{ history: CookEvent[] }>('recipe-cook-history', { recipeId: recipe.id })).history || []); } catch { setHistory([]); }
  }, [recipe.id]);
  useEffect(() => { void loadHistory(); }, [loadHistory]);

  const act = async (fn: () => Promise<unknown>, ok = '') => {
    setErr(''); setMsg('');
    try { await fn(); if (ok) setMsg(ok); } catch (e) { setErr(e instanceof Error ? e.message : 'That did not work.'); }
  };
  const rate = (n: number) => act(async () => { await food('recipe-rate', { recipeId: recipe.id, rating: n }); await box.reload(); }, `Rated ${n} of 5.`);
  const cooked = () => act(async () => { await box.markCooked(recipe.id, servings); setFresh(true); await loadHistory(); });
  const addPhoto = (f: File | undefined) => f && act(async () => { await photos.add(recipe.id, f); }, 'Photo added.');

  return (
    <article className="ct-recipe ct-print" aria-labelledby="ct-rv-h">
      <div className="ct-row ct-noprint"><button type="button" className="ct-btn" onClick={onBack}>← All recipes</button></div>
      <header className="ct-card ct-recipe-hero">
        <Plate recipe={recipe} photo={cover} size={220} fresh={fresh} />
        <div className="ct-stack" style={{ minWidth: 0 }}>
          {recipe.sourceDomain && <p className="ct-eyebrow">Clipped from <a href={recipe.sourceUrl} target="_blank" rel="noreferrer noopener">{recipe.sourceDomain}</a></p>}
          <h2 id="ct-rv-h" className="ct-h">{recipe.title}</h2>
          <div className="ct-row">
            {minutes(recipe) > 0 && <span className="ct-chip ct-mono">{recipe.prepMin ? `prep ${recipe.prepMin} · ` : ''}{recipe.cookMin ? `cook ${recipe.cookMin} · ` : ''}{minutes(recipe)} min</span>}
            <span className="ct-chip ct-mono">serves {recipe.servings}</span>
            {recipe.slot && <span className="ct-chip">{recipe.slot}</span>}
            {recipe.tags.map((t) => <span key={t} className="ct-chip">{t}</span>)}
            {recipe.ingredients.length > 0 && <span className="ct-chip ct-chip-have">You have {have} of {recipe.ingredients.length}</span>}
          </div>
          {flags && flags.length > 0 && <p className="ct-chip ct-chip-alert" data-testid="allergen-flag" style={{ justifySelf: 'start' }}>Contains {flags.join(', ')}, which you have marked as an allergen.</p>}
          <div className="ct-row ct-noprint">
            <Stars value={recipe.avgRating} onRate={rate} label="Your rating" />
            <CookTally recipe={recipe} fresh={fresh} />
          </div>
          <div className="ct-row ct-noprint">
            {recipe.steps.length > 0 && <button type="button" className="ct-btn-go" onClick={() => onCook(recipe, servings)}>Start cooking</button>}
            <button type="button" className="ct-btn" onClick={() => setPlanning(true)}>Add to week</button>
            <button type="button" className="ct-btn" onClick={cooked}>I cooked this</button>
            <button type="button" className="ct-btn ct-icon-btn" aria-label="Print as a card" title="Print as a card" onClick={() => window.print()}><Printer aria-hidden="true" size={18} /></button>
            <button type="button" className="ct-btn" onClick={() => setEditing(true)}>Edit</button>
            {!confirm ? <button type="button" className="ct-btn-quiet" onClick={() => setConfirm(true)}>Delete</button> : (
              <span role="alert" className="ct-row">Delete this recipe?
                <button type="button" className="ct-btn-go" onClick={async () => { await box.remove(recipe.id); onBack(); }}>Yes, delete</button>
                <button type="button" className="ct-btn" onClick={() => setConfirm(false)}>Keep it</button>
              </span>
            )}
          </div>
          {msg && <p role="status" className="ct-muted ct-small">{msg}</p>}
          {err && <p role="alert" className="ct-alert">{err}</p>}
        </div>
      </header>

      <div className="ct-recipe-body">
        <section className="ct-card ct-pad ct-stack" aria-labelledby="ct-ing-h">
          <div className="ct-section-h"><h3 id="ct-ing-h" className="ct-h">Ingredients</h3>
            <label className="ct-row" style={{ fontWeight: 500 }}>Serves
              <input type="number" min={1} max={500} value={servings} aria-label="Servings to cook" style={{ width: 84 }} onChange={(e) => setServings(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
            </label>
          </div>
          <ul className="ct-ing">
            {recipe.ingredients.map((i, k) => {
              const s = scaleIngredient(i, factor);
              const h = inPantry(i.item, pantryNames);
              return (
                <li key={k} data-have={h}>
                  <input type="checkbox" aria-label={`Got ${s.text}`} checked={!!ticked[k]} onChange={(e) => setTicked({ ...ticked, [k]: e.target.checked })} />
                  <span data-qty className="ct-grow" style={ticked[k] ? { textDecoration: 'line-through', opacity: 0.6 } : undefined}>{s.text}</span>
                  <span className="ct-dot" title={h ? 'In your pantry' : 'Not in your pantry'} aria-label={h ? 'in your pantry' : undefined} />
                </li>
              );
            })}
          </ul>
          {recipe.ingredients.length === 0 && <p className="ct-muted">No ingredients yet. Edit the recipe to add them.</p>}
          {recipe.ingredients.length > 0 && <p className="ct-muted ct-small">A filled dot means it is in your pantry.</p>}
        </section>
        <div className="ct-stack">
          <section className="ct-card ct-pad ct-stack" aria-labelledby="ct-st-h">
            <h3 id="ct-st-h" className="ct-h" style={{ fontSize: 24 }}>Method</h3>
            {recipe.steps.length ? <ol className="ct-steps">{recipe.steps.map((s, k) => <li key={k}>{s}</li>)}</ol> : <p className="ct-muted">No steps yet. Edit the recipe to add them.</p>}
            {recipe.notes && <p className="ct-note">Notes: {recipe.notes}</p>}
          </section>
          {recipe.calories > 0 && (
            <section className="ct-card ct-pad ct-stack" aria-labelledby="ct-nu-h">
              <h3 id="ct-nu-h" className="ct-h" style={{ fontSize: 20 }}>Per serving</h3>
              <div className="ct-nutri">
                {([['calories', 'kcal', ''], ['protein', 'protein', 'g'], ['carbs', 'carbs', 'g'], ['fat', 'fat', 'g']] as const).map(([k, label, unit]) => (
                  <div key={k}><strong><SourcedNumber n={sourced({ value: Math.round(recipe[k] / (recipe.servings || 1)), unit, label, style: unit ? 'number' : 'integer', source: { kind: 'user', note: 'the figures saved with this recipe, divided by its servings' }, uncertainty: { kind: 'unknown', reason: 'entered by hand, not measured' } })} /></strong>{label}</div>
                ))}
              </div>
              <p className="ct-notice">From the numbers saved with this recipe, divided by its {recipe.servings} {recipe.servings === 1 ? 'serving' : 'servings'}. Not nutritional or dietary advice.</p>
            </section>
          )}
          <UsdaPanel recipe={recipe} onDone={box.reload} />
          <section className="ct-card ct-pad ct-stack ct-noprint" aria-labelledby="ct-ph-h">
            <div className="ct-section-h"><h3 id="ct-ph-h" className="ct-h" style={{ fontSize: 20 }}>Photos</h3>
              <button type="button" className="ct-btn" onClick={() => fileRef.current?.click()}><Camera aria-hidden="true" size={18} /> Add a photo</button>
              <input ref={fileRef} type="file" accept="image/*" className="ct-sr" aria-label="Photo of the dish" onChange={(e) => { void addPhoto(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            {pics.length === 0 ? <p className="ct-muted ct-small">No photos yet. The plate above is drawn from the ingredients until you add one.</p> : (
              <div className="ct-gallery">
                {pics.map((p) => (
                  <figure key={p.id}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- a user photo stored as a data URL */}
                    <img src={p.dataUrl} alt={p.caption || `Photo of ${recipe.title}`} />
                    <figcaption>{new Date(p.createdAt).toLocaleDateString()}<button type="button" className="ct-btn-quiet ct-icon-btn" aria-label="Delete this photo" onClick={() => act(() => photos.remove(p.id))}><Trash2 aria-hidden="true" size={16} /></button></figcaption>
                  </figure>
                ))}
              </div>
            )}
          </section>
          <section className="ct-card ct-pad ct-stack ct-noprint" aria-labelledby="ct-hi-h">
            <h3 id="ct-hi-h" className="ct-h" style={{ fontSize: 20 }}>When you made it</h3>
            {history === null ? <p className="ct-muted ct-small" aria-busy="true">Loading…</p> : history.length === 0 ? <p className="ct-muted ct-small">Not cooked yet. Finish it in Cook Mode or press “I cooked this”.</p> : (
              <ul className="ct-history">
                {history.slice(0, 8).map((h) => <li key={h.id}><span className="ct-mono">{new Date(h.cookedAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span> · {h.servings} {h.servings === 1 ? 'serving' : 'servings'}{h.note ? ` · ${h.note}` : ''}</li>)}
              </ul>
            )}
          </section>
        </div>
      </div>
      {editing && <RecipeForm initial={recipe} onSave={async (i) => { await box.update(recipe.id, i); }} onClose={() => setEditing(false)} />}
      {planning && <PlanDialog recipe={recipe} onClose={() => setPlanning(false)} onPlanned={(m) => { setMsg(m); onPlanned?.(); }} />}
    </article>
  );
}

interface CookingWaiting { recipesCopied: number; pantryCopied: number; waiting: number }

/** The old Cooking lens kept its own recipe box. This moves it across, once. */
export function CookingMove({ onMoved }: { onMoved: () => Promise<void> }) {
  const [peek, setPeek] = useState<CookingWaiting | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    void lensRun<CookingWaiting>('food', 'cooking-import', { dryRun: true }).then(({ data }) => {
      if (live && data.ok && data.result) setPeek(data.result);
    }).catch(() => { /* nothing to offer */ });
    return () => { live = false; };
  }, []);
  if (done) return <p role="status" className="ct-muted ct-small" data-testid="cooking-moved">{done}</p>;
  if (!peek || peek.waiting === 0) return null;
  const move = async () => {
    setBusy(true); setErr('');
    try {
      const { data } = await lensRun<CookingWaiting>('food', 'cooking-import', {});
      if (!data.ok || !data.result) { setErr(data.message || 'Could not bring them across.'); return; }
      await onMoved();
      const r = data.result;
      setDone(`Brought across ${r.recipesCopied} ${r.recipesCopied === 1 ? 'recipe' : 'recipes'}${r.pantryCopied ? ` and ${r.pantryCopied} pantry ${r.pantryCopied === 1 ? 'item' : 'items'}` : ''} from Cooking.`);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not bring them across.'); } finally { setBusy(false); }
  };
  const bits = [peek.recipesCopied ? `${peek.recipesCopied} ${peek.recipesCopied === 1 ? 'recipe' : 'recipes'}` : '', peek.pantryCopied ? `${peek.pantryCopied} pantry ${peek.pantryCopied === 1 ? 'item' : 'items'}` : ''].filter(Boolean).join(' and ');
  return (
    <div className="ct-card ct-pad ct-row" data-testid="cooking-move" style={{ alignItems: 'center' }}>
      <p className="ct-grow" style={{ margin: 0 }}>You have {bits} in the old Cooking lens. Cooking now lives here.</p>
      <button type="button" className="ct-btn-go" disabled={busy} onClick={move}>{busy ? 'Bringing them across…' : 'Bring them here'}</button>
      {err && <p role="alert" className="ct-alert">{err}</p>}
    </div>
  );
}

export function RecipesRoom({ box, photos, pantry, flags, allergens, openId, onOpen, onCook, onGo, importing, setImporting, onPlanned }: {
  box: Box; photos: Photos; pantry: Pantry; flags: Record<string, string[]>; allergens: ReturnType<typeof useAllergens>;
  openId: string | null; onOpen: (id: string | null) => void; onCook: (r: Recipe, servings: number) => void; onGo: (r: CounterRoom) => void;
  importing: boolean; setImporting: (v: boolean) => void; onPlanned?: () => void;
}) {
  const [q, setQ] = useState('');
  const [form, setForm] = useState(false);
  const [starting, setStarting] = useState(false);
  const [slot, setSlot] = useState('All');
  const [tag, setTag] = useState('');
  const [sort, setSort] = useState<SortId>('new');
  const pantryNames = useMemo(() => pantry.items.filter((p) => p.state !== 'expired').map((p) => norm(p.itemName)), [pantry.items]);
  const matchById = useMemo(() => new Map(pantry.matches.map((m) => [m.recipeId, m])), [pantry.matches]);
  const allTags = useMemo(() => [...new Set(box.recipes.flatMap((r) => r.tags))].sort(), [box.recipes]);

  async function addStarters() {
    setStarting(true);
    try { for (const r of STARTER_RECIPES) await box.add(r); } catch { /* the box shows its own error */ } finally { setStarting(false); }
  }
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    let out = box.recipes;
    if (slot !== 'All') out = out.filter((r) => (r.slot || 'Any meal') === slot);
    if (tag) out = out.filter((r) => r.tags.includes(tag));
    if (t) out = out.filter((r) => `${r.title} ${r.tags.join(' ')} ${r.ingredients.map((i) => i.item).join(' ')}`.toLowerCase().includes(t));
    const by: Record<SortId, (a: Recipe, b: Recipe) => number> = {
      new: (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
      cooked: (a, b) => (b.cookCount || 0) - (a.cookCount || 0) || a.title.localeCompare(b.title),
      rated: (a, b) => (b.avgRating || 0) - (a.avgRating || 0) || a.title.localeCompare(b.title),
      quick: (a, b) => (minutes(a) || 1e9) - (minutes(b) || 1e9) || a.title.localeCompare(b.title),
      az: (a, b) => a.title.localeCompare(b.title),
    };
    return [...out].sort(by[sort]);
  }, [box.recipes, q, slot, tag, sort]);

  const open = box.recipes.find((r) => r.id === openId) || null;
  if (open) {
    return <RecipePage key={open.id} recipe={open} box={box} photos={photos} pantryNames={pantryNames} flags={flags[open.id]} onBack={() => onOpen(null)} onCook={onCook} onPlanned={onPlanned} />;
  }
  const slotsPresent = ['All', ...SLOTS.filter((s) => box.recipes.some((r) => r.slot === s)), ...(box.recipes.some((r) => !r.slot) ? ['Any meal'] : [])];

  return (
    <section aria-label="Recipe box" className="ct-stack" style={{ gap: 18 }}>
      <AllergenBar a={allergens} />
      <div className="ct-toolbar">
        <label className="ct-grow" style={{ flex: '1 1 240px' }}>Search recipes<input type="search" value={q} placeholder="Name, collection or ingredient" onChange={(e) => setQ(e.target.value)} /></label>
        <label>Sort<select value={sort} onChange={(e) => setSort(e.target.value as SortId)}>{SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
        <button type="button" className="ct-btn" onClick={() => setImporting(!importing)}>Import a recipe</button>
        <button type="button" className="ct-btn-go" onClick={() => setForm(true)}>New recipe</button>
      </div>
      {box.recipes.length > 0 && (
        <div className="ct-stack" style={{ gap: 8 }}>
          <div className="ct-filters" role="group" aria-label="Meal">
            {slotsPresent.map((s) => <button key={s} type="button" className="ct-chip" aria-pressed={slot === s} onClick={() => setSlot(s)}>{s}</button>)}
          </div>
          {allTags.length > 0 && (
            <div className="ct-filters" role="group" aria-label="Collections">
              {allTags.map((t) => <button key={t} type="button" className="ct-chip" aria-pressed={tag === t} onClick={() => setTag(tag === t ? '' : t)}>#{t}</button>)}
            </div>
          )}
        </div>
      )}
      {importing && <ImportPanel add={box.add} onClose={() => setImporting(false)} onSaved={async (r) => { await box.reload(); setImporting(false); onOpen(r.id); }} />}
      {box.error && <p role="alert" className="ct-alert">{box.error}</p>}
      {!box.loaded && <p className="ct-muted" aria-busy="true">Opening the recipe box…</p>}
      {box.loaded && box.recipes.length === 0 && !importing && (
        <div className="ct-card ct-hero" data-testid="recipe-empty">
          <Plate recipe={{ id: 'empty', title: 'An empty plate', ingredients: [], cookCount: 0 }} size={180} decorative />
          <div className="ct-stack">
            <h2 className="ct-h" style={{ fontSize: 34 }}>Paste a link from any recipe site.</h2>
            <p className="ct-muted">Or start from what is in your kitchen. Each recipe keeps its ingredients and its steps, and gets a plate drawn from what is in it.</p>
            <div className="ct-row">
              <button type="button" className="ct-btn-go" onClick={() => setImporting(true)}>Import a recipe</button>
              <button type="button" className="ct-btn" onClick={() => onGo('pantry')}>Add what is in my pantry</button>
              <button type="button" className="ct-btn" disabled={starting} onClick={addStarters}>Add three starter recipes</button>
            </div>
          </div>
        </div>
      )}
      {box.loaded && box.recipes.length > 0 && list.length === 0 && <p className="ct-muted">Nothing matches{q ? ` “${q}”` : ' those filters'}.</p>}
      <ul className="ct-plates">
        {list.map((r) => {
          const m = matchById.get(r.id);
          return (
            <li key={r.id}>
              <button type="button" className="ct-dish" onClick={() => onOpen(r.id)} aria-label={`Open ${r.title}`}>
                <Plate recipe={r} photo={photos.cover(r.id)} size={150} decorative />
                <span className="ct-dish-title">{r.title}</span>
                <span className="ct-dish-meta">
                  {minutes(r) > 0 && <span className="ct-mono">{minutes(r)} min</span>}
                  <span className="ct-mono">serves {r.servings}</span>
                  {r.avgRating > 0 && <Stars value={r.avgRating} label="Rated" />}
                  <CookTally recipe={r} />
                </span>
                {m && m.total > 0 && <span className={`ct-chip ${m.matchPct === 100 ? 'ct-chip-have' : ''}`}>You have {m.have.length} of {m.total}</span>}
                {flags[r.id]?.length ? <span className="ct-chip ct-chip-alert">Contains {flags[r.id].join(', ')}</span> : null}
              </button>
            </li>
          );
        })}
      </ul>
      {form && <RecipeForm onSave={async (i) => { const r = await box.add(i); onOpen(r.id); }} onClose={() => setForm(false)} />}
    </section>
  );
}
