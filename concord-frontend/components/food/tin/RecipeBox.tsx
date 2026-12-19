'use client';

// The recipe box: index cards you can search, a read view that opens first, and an edit form that
// keeps ingredients AND steps. Import a link, review it, then save it into the same box.
import { STARTER_RECIPES } from './starters';
import { useEffect, useMemo, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { formatQty, ingredientToLine, parseIngredientLine, scaleIngredient, type TinRecipe } from './lib';
import { useRecipes, type RecipeInput } from './useRecipes';

type Box = ReturnType<typeof useRecipes>;

function fmtDate(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function CookedStamp({ recipe, fresh }: { recipe: TinRecipe; fresh?: boolean }) {
  if (!recipe.cookCount) return null;
  return (
    <span className={`tin-stamp ${fresh ? 'tin-stamp-new' : ''}`} data-testid="cooked-stamp" aria-label={`Cooked ${recipe.cookCount} ${recipe.cookCount === 1 ? 'time' : 'times'}, last on ${fmtDate(recipe.lastCookedAt)}`}>
      <strong>{recipe.cookCount}×</strong><time dateTime={recipe.lastCookedAt || undefined}>{fmtDate(recipe.lastCookedAt)}</time>
    </span>
  );
}

function RecipeForm({ initial, onSave, onClose }: { initial?: TinRecipe; onSave: (i: RecipeInput) => Promise<void>; onClose: () => void }) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [servings, setServings] = useState(String(initial?.servings ?? 4));
  const [prep, setPrep] = useState(String(initial?.prepMin || ''));
  const [cook, setCook] = useState(String(initial?.cookMin || ''));
  const [ing, setIng] = useState((initial?.ingredients ?? []).map(ingredientToLine).join('\n'));
  const [steps, setSteps] = useState((initial?.steps ?? []).join('\n'));
  const [tags, setTags] = useState((initial?.tags ?? []).join(', '));
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [source, setSource] = useState(initial?.sourceUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => { titleRef.current?.focus(); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const save = async () => {
    if (!title.trim()) { setErr('Give the recipe a name.'); titleRef.current?.focus(); return; }
    setBusy(true); setErr('');
    try {
      await onSave({
        title: title.trim(), servings: Number(servings) || 1, prepMin: Number(prep) || 0, cookMin: Number(cook) || 0,
        ingredients: ing.split('\n').map((l) => l.trim()).filter(Boolean).map(parseIngredientLine),
        steps: steps.split('\n').map((l) => l.trim()).filter(Boolean),
        tags: tags.split(',').map((t) => t.trim()).filter(Boolean), notes, sourceUrl: source,
      });
      onClose();
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };

  return (
    <div className="tin-modal-back" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="tin-card tin-modal" role="dialog" aria-modal="true" aria-labelledby="rf-h" style={{ display: 'grid', gap: 12 }}>
        <h2 id="rf-h" style={{ fontSize: 26 }}>{initial ? 'Edit recipe' : 'New recipe'}</h2>
        <label>Recipe name<input ref={titleRef} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
          <label>Serves<input inputMode="numeric" value={servings} onChange={(e) => setServings(e.target.value)} /></label>
          <label>Prep (min)<input inputMode="numeric" value={prep} onChange={(e) => setPrep(e.target.value)} /></label>
          <label>Cook (min)<input inputMode="numeric" value={cook} onChange={(e) => setCook(e.target.value)} /></label>
        </div>
        <label>Ingredients, one per line<textarea rows={6} value={ing} placeholder={'2 cups flour\n1½ cups milk\na pinch of salt'} onChange={(e) => setIng(e.target.value)} /></label>
        <label>Steps, one per line<textarea rows={6} value={steps} placeholder={'Whisk the flour and milk.\nHeat a pan.\nCook 2 minutes each side.'} onChange={(e) => setSteps(e.target.value)} /></label>
        <label>Tags, separated by commas<input value={tags} onChange={(e) => setTags(e.target.value)} /></label>
        <label>Where it came from (a link, if you have one)<input value={source} onChange={(e) => setSource(e.target.value)} /></label>
        <label>Notes<textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
        {err && <p role="alert" className="tin-flag-red">{err}</p>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="tin-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="tin-btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save recipe'}</button>
        </div>
      </div>
    </div>
  );
}

interface Imported { title: string; servings: number; totalTimeMin: number; ingredients: { qty: number; unit: string; item: string }[]; steps: { order: number; instruction: string }[]; sourceUrl: string; nutrition?: { calories?: number } }

function ImportPanel({ add, onSaved, onClose }: { add: Box['add']; onSaved: (r: TinRecipe) => void; onClose: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [prev, setPrev] = useState<Imported | null>(null);
  const preview = async () => {
    setBusy(true); setErr(''); setPrev(null);
    try {
      const { data } = await lensRun<{ recipe: Imported }>('food', 'recipe-import-url', { url: url.trim() });
      if (!data.ok || !data.result) {
        const why = data.error || data.message || 'could not read that page';
        setErr(/url not allowed/.test(why) ? 'That address cannot be fetched.' : `That page could not be read (${why}). Some sites block this. You can type the recipe in yourself.`);
      } else setPrev(data.result.recipe);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Import failed.'); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!prev) return;
    setBusy(true);
    try {
      const r = await add({
        title: prev.title, servings: prev.servings, cookMin: prev.totalTimeMin, sourceUrl: prev.sourceUrl || url,
        ingredients: prev.ingredients.map((i) => (i.qty ? { item: i.item, qty: i.qty, unit: i.unit } : { item: i.item, qty: null, unit: '', raw: i.item })),
        steps: prev.steps.map((s) => s.instruction),
        calories: prev.nutrition?.calories,
      });
      onSaved(r);
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  return (
    <section className="tin-card" style={{ padding: 16, display: 'grid', gap: 10 }} aria-labelledby="imp-h">
      <h2 id="imp-h" style={{ fontSize: 22 }}>Import a recipe</h2>
      <label>Recipe link<input type="url" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && url.trim()) void preview(); }} /></label>
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="tin-btn-primary" disabled={busy || !url.trim()} onClick={preview}>{busy && !prev ? 'Reading…' : 'Read the page'}</button>
        <button type="button" className="tin-btn" onClick={onClose}>Close</button>
      </div>
      {err && <p role="alert" className="tin-flag-red">{err}</p>}
      {prev && (
        <div data-testid="import-preview" style={{ display: 'grid', gap: 8 }}>
          <h3 style={{ fontSize: 20 }}>{prev.title}</h3>
          <p className="tin-muted">Serves {prev.servings} · {prev.totalTimeMin} min · {prev.ingredients.length} ingredients · {prev.steps.length} steps</p>
          <ul>{prev.ingredients.map((i, k) => <li key={k}>{[i.qty ? formatQty(i.qty) : '', i.unit, i.item].filter(Boolean).join(' ')}</li>)}</ul>
          <ol className="tin-steps">{prev.steps.map((s) => <li key={s.order}>{s.instruction}</li>)}</ol>
          <button type="button" className="tin-btn-primary" disabled={busy} onClick={save}>Save to my recipes</button>
        </div>
      )}
    </section>
  );
}

function RecipeView({ recipe, flags, onBack, onEdit, onDelete, onCooked, onCook }: {
  recipe: TinRecipe; flags?: string[]; onBack: () => void; onEdit: () => void; onDelete: () => void; onCooked: () => Promise<void>; onCook?: (r: TinRecipe, servings: number) => void;
}) {
  const [servings, setServings] = useState(recipe.servings || 1);
  const [ticked, setTicked] = useState<Record<number, boolean>>({});
  const [confirm, setConfirm] = useState(false);
  const [fresh, setFresh] = useState(false);
  const factor = servings / (recipe.servings || 1);
  return (
    <article className="tin-card tin-clip" style={{ padding: 20, maxWidth: 900, margin: '0 auto' }} aria-labelledby="rv-h">
      <button type="button" className="tin-btn" onClick={onBack}>← All recipes</button>
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', justifyContent: 'space-between', marginTop: 12 }}>
        <div>
          <h2 id="rv-h" style={{ fontSize: 30, lineHeight: '36px' }}>{recipe.title}</h2>
          <p className="tin-muted tin-mono">
            {recipe.prepMin ? `prep ${recipe.prepMin} min · ` : ''}{recipe.cookMin ? `cook ${recipe.cookMin} min · ` : ''}serves {recipe.servings}
          </p>
          {flags && flags.length > 0 && <p className="tin-flag-red" data-testid="allergen-flag">Contains {flags.join(', ')}, which you have marked as an allergen.</p>}
          {recipe.sourceDomain && <p className="tin-clip-label">Clipped from <a href={recipe.sourceUrl} target="_blank" rel="noreferrer noopener" style={{ textDecoration: 'underline' }}>{recipe.sourceDomain}</a></p>}
        </div>
        <CookedStamp recipe={recipe} fresh={fresh} />
      </div>
      <hr className="tin-rule" style={{ margin: '12px 0' }} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 280px) 1fr', gap: 24 }} className="tin-read">
        <section aria-labelledby="ing-h">
          <h3 id="ing-h" style={{ fontSize: 20 }}>Ingredients</h3>
          <label className="tin-muted" style={{ display: 'block', margin: '8px 0' }}>Serves
            <input type="number" min={1} max={500} value={servings} aria-label="Servings to cook" style={{ width: 90, marginLeft: 8 }} onChange={(e) => setServings(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
          </label>
          <ul className="tin-ing" style={{ listStyle: 'none', padding: 0 }}>
            {recipe.ingredients.map((i, k) => {
              const s = scaleIngredient(i, factor);
              return (
                <li key={k}>
                  <input type="checkbox" aria-label={`Got ${s.text}`} checked={!!ticked[k]} style={{ width: 24, minHeight: 24, flex: 'none' }} onChange={(e) => setTicked({ ...ticked, [k]: e.target.checked })} />
                  <span data-qty style={ticked[k] ? { textDecoration: 'line-through', opacity: 0.6 } : undefined}>{s.text}</span>
                </li>
              );
            })}
          </ul>
          {recipe.ingredients.length === 0 && <p className="tin-muted">No ingredients yet. Edit the recipe to add them.</p>}
        </section>
        <section aria-labelledby="st-h">
          <h3 id="st-h" style={{ fontSize: 20 }}>Steps</h3>
          {recipe.steps.length ? <ol className="tin-steps">{recipe.steps.map((s, k) => <li key={k}>{s}</li>)}</ol> : <p className="tin-muted">No steps yet. Edit the recipe to add them.</p>}
          {recipe.notes && <p className="tin-muted" style={{ marginTop: 12 }}>Notes: {recipe.notes}</p>}
        </section>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
        {onCook && recipe.steps.length > 0 && <button type="button" className="tin-btn-primary" onClick={() => onCook(recipe, servings)}>Cook this</button>}
        <button type="button" className="tin-btn" onClick={async () => { await onCooked(); setFresh(true); }}>I cooked this</button>
        <button type="button" className="tin-btn" onClick={onEdit}>Edit</button>
        {!confirm ? <button type="button" className="tin-btn" onClick={() => setConfirm(true)}>Delete</button> : (
          <span role="alert" style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>Delete this recipe?
            <button type="button" className="tin-btn-primary" onClick={onDelete}>Yes, delete</button>
            <button type="button" className="tin-btn" onClick={() => setConfirm(false)}>Keep it</button>
          </span>
        )}
      </div>
    </article>
  );
}

export function RecipeBox({ box, onCook, startImport, flags, onGo }: { box: Box; onCook?: (r: TinRecipe, servings: number) => void; startImport?: boolean; flags?: Record<string, string[]>; onGo?: (room: 'pantry') => void }) {
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<'new' | 'edit' | null>(null);
  const [importing, setImporting] = useState(!!startImport);
  const [starting, setStarting] = useState(false);
  const [divider, setDivider] = useState<string>('All');
  async function addStarters() {
    setStarting(true);
    try { for (const r of STARTER_RECIPES) await box.add(r); } catch { /* the box shows its own error */ } finally { setStarting(false); }
  }
  const open = box.recipes.find((r) => r.id === openId) || null;
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const byDivider = divider === 'All' ? box.recipes : box.recipes.filter((r) => (r.slot || 'Other') === divider);
    return t ? byDivider.filter((r) => `${r.title} ${r.tags.join(' ')} ${r.ingredients.map((i) => i.item).join(' ')}`.toLowerCase().includes(t)) : byDivider;
  }, [box.recipes, q, divider]);

  if (open) {
    return (
      <>
        <RecipeView recipe={open} flags={flags?.[open.id]} onBack={() => setOpenId(null)} onEdit={() => setForm('edit')}
          onDelete={async () => { await box.remove(open.id); setOpenId(null); }}
          onCooked={async () => { await box.markCooked(open.id, open.servings); }} onCook={onCook} />
        {form === 'edit' && <RecipeForm initial={open} onSave={async (i) => { await box.update(open.id, i); }} onClose={() => setForm(null)} />}
      </>
    );
  }
  return (
    <section aria-label="Recipe box" style={{ display: 'grid', gap: 16 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
        <label style={{ flex: '1 1 220px' }}>Search recipes<input type="search" value={q} placeholder="Name, tag or ingredient" onChange={(e) => setQ(e.target.value)} /></label>
        <button type="button" className="tin-btn" onClick={() => setImporting((v) => !v)}>Import a recipe</button>
        <button type="button" className="tin-btn-primary" onClick={() => setForm('new')}>New recipe</button>
      </div>
      {importing && <ImportPanel add={box.add} onClose={() => setImporting(false)} onSaved={async (r) => { await box.reload(); setImporting(false); setOpenId(r.id); }} />}
      {box.error && <p role="alert" className="tin-flag-red">{box.error}</p>}
      {box.loaded && box.recipes.length === 0 && !importing && (
        <div className="tin-card" style={{ padding: 24, textAlign: 'center' }} data-testid="recipe-empty">
          <h2 style={{ fontSize: 24 }}>Paste a link from any recipe site.</h2>
          <p className="tin-muted">Or start from what is in your kitchen. Each recipe keeps its ingredients and its steps.</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap', marginTop: 12 }}>
            <button type="button" className="tin-btn-primary" onClick={() => setImporting(true)}>Import a recipe</button>
            {onGo && <button type="button" className="tin-btn" onClick={() => onGo('pantry')}>Add what is in my pantry</button>}
            <button type="button" className="tin-btn" disabled={starting} onClick={addStarters}>Add three starter recipes</button>
          </div>
        </div>
      )}
      {box.recipes.length > 0 && (
        <div className="tin-dividers" role="group" aria-label="Card file sections">
          {['All', 'Breakfast', 'Lunch', 'Dinner', 'Snack', 'Other'].filter((d) => d === 'All' || box.recipes.some((r) => (r.slot || 'Other') === d)).map((d) => (
            <button key={d} type="button" className="tin-divider" aria-pressed={divider === d} onClick={() => setDivider(d)}>{d}</button>
          ))}
        </div>
      )}
      {box.loaded && box.recipes.length > 0 && list.length === 0 && <p className="tin-muted">Nothing matches “{q}”.</p>}
      <ul className="tin-grid" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {list.map((r, n) => (
          <li key={r.id} className="tin-tilt" style={{ ['--tilt' as string]: `${[-1.4, 0.9, -0.5, 1.5, -1.0, 0.4][n % 6]}deg` }}>
            <button type="button" className={`tin-card tin-index-card tin-ruled ${r.sourceDomain ? 'tin-clip' : ''}`} onClick={() => setOpenId(r.id)} aria-label={`Open ${r.title}`}>
              <span className="tin-title" style={{ fontSize: 18, lineHeight: '24px', display: 'block' }}>{r.title}</span>
              <span className="tin-muted tin-mono" style={{ fontSize: 13, display: 'block', marginTop: 4 }}>
                serves {r.servings}{r.prepMin + r.cookMin ? ` · ${r.prepMin + r.cookMin} min` : ''}
              </span>
              <span className="tin-muted" style={{ fontSize: 14, display: 'block', marginTop: 4 }}>{r.ingredients.length} ingredients · {r.steps.length} steps</span>
              {flags?.[r.id]?.length ? <span className="tin-flag-red" style={{ display: 'block', marginTop: 6, fontSize: 14 }}>Contains {flags[r.id].join(', ')}</span> : null}
              {r.sourceDomain && <span className="tin-clip-label" style={{ display: 'block', marginTop: 6 }}>{r.sourceDomain}</span>}
              <span style={{ display: 'block', marginTop: 8 }}><CookedStamp recipe={r} /></span>
            </button>
          </li>
        ))}
      </ul>
      {form === 'new' && <RecipeForm onSave={async (i) => { const r = await box.add(i); setOpenId(r.id); }} onClose={() => setForm(null)} />}
    </section>
  );
}
