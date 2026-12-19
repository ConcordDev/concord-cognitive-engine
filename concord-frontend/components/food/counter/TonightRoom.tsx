'use client';

// Tonight: the room the lens opens on. Tonight's planned dinner on a big plate with Start cooking;
// when nothing is planned, the recipes your pantry can already make (pantry-match), led by the
// ones that use up food going off. Then the week at a glance, what to use soon, and your last cooks.
import { useEffect, useMemo, useState } from 'react';
import { daysAhead, food, isoDay } from './kitchenApi';
import type { Recipe } from './lib';
import type { useRecipes } from './useRecipes';
import type { usePantry, usePhotos, useWeek } from './useKitchen';
import { Plate, CookTally } from './Plate';
import type { CounterRoom } from './CounterApp';

type Box = ReturnType<typeof useRecipes>;

interface CookEvent { id: string; recipeId: string; recipeTitle: string; cookedAt: string; servings: number }
const SLOT_ORDER = ['Dinner', 'Lunch', 'Breakfast', 'Snack'];
const weekday = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' });

export function TonightRoom({ box, pantry, week, photos, flags, onOpen, onCook, onGo, onImport }: {
  box: Box; pantry: ReturnType<typeof usePantry>; week: ReturnType<typeof useWeek>; photos: ReturnType<typeof usePhotos>;
  flags: Record<string, string[]>; onOpen: (id: string) => void; onCook: (r: Recipe, servings: number) => void; onGo: (r: CounterRoom) => void; onImport: () => void;
}) {
  const today = isoDay(new Date());
  const [recent, setRecent] = useState<CookEvent[]>([]);
  const [toBuy, setToBuy] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    food<{ history: CookEvent[] }>('recipe-cook-history').then((r) => { if (live) setRecent((r.history || []).slice(0, 4)); }).catch(() => { /* history is extra */ });
    food<{ totalToBuy: number }>('shopping-list-grouped', (() => { const a = daysAhead(new Date(`${week.startIso}T12:00:00`)); return { startDate: a.startIso, days: a.days }; })()).then((r) => { if (live) setToBuy(r.totalToBuy); }).catch(() => { if (live) setToBuy(null); });
    return () => { live = false; };
  }, [week.startIso, week.week]);

  const todays = useMemo(() => (week.week?.cells ?? []).filter((c) => c.date === today && !c.missing)
    .sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot)), [week.week, today]);
  const tonight = todays[0];
  const tonightRecipe = tonight ? box.recipes.find((r) => r.id === tonight.recipeId) : undefined;
  const soon = pantry.items.filter((p) => p.state !== 'ok').sort((a, b) => (a.state === 'expired' ? -1 : 1) - (b.state === 'expired' ? -1 : 1));
  const ideas = pantry.matches.filter((m) => m.have.length > 0).slice(0, 4);

  if (box.loaded && box.recipes.length === 0) {
    return (
      <section className="ct-card ct-hero" aria-label="Start here">
        <Plate recipe={{ id: 'empty', title: 'An empty plate', ingredients: [], cookCount: 0 }} size={200} decorative />
        <div className="ct-stack">
          <p className="ct-eyebrow">Your kitchen is empty</p>
          <h2 className="ct-h">Paste a recipe link, or start from what is in your kitchen.</h2>
          <p className="ct-muted">Keep recipes, plan the week, shop once from a list that knows your pantry, then cook from a screen you can read with flour on your hands. No calorie goal is set, and none is asked for.</p>
          <div className="ct-row">
            <button type="button" className="ct-btn-go" onClick={onImport}>Import a recipe</button>
            <button type="button" className="ct-btn" onClick={() => onGo('pantry')}>Add what is in my pantry</button>
            <button type="button" className="ct-btn" onClick={() => onGo('recipes')}>Open the recipe box</button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="ct-tonight">
      <div className="ct-stack" style={{ gap: 20 }}>
        {tonight && tonightRecipe ? (
          <section className="ct-card ct-hero" aria-label="Tonight">
            <Plate recipe={tonightRecipe} photo={photos.cover(tonightRecipe.id)} size={220} />
            <div className="ct-stack" style={{ minWidth: 0 }}>
              <p className="ct-eyebrow">{tonight.slot === 'Dinner' ? 'Tonight' : `Today · ${tonight.slot}`}</p>
              <h2 className="ct-h">{tonightRecipe.title}</h2>
              <div className="ct-hero-meta">
                <span className="ct-chip ct-mono">{tonight.servings} {tonight.servings === 1 ? 'serving' : 'servings'}</span>
                {(tonightRecipe.prepMin + tonightRecipe.cookMin) > 0 && <span className="ct-chip ct-mono">{tonightRecipe.prepMin + tonightRecipe.cookMin} min</span>}
                <CookTally recipe={tonightRecipe} />
                {flags[tonightRecipe.id]?.length ? <span className="ct-chip ct-chip-alert">Contains {flags[tonightRecipe.id].join(', ')}</span> : null}
              </div>
              <div className="ct-row">
                {tonightRecipe.steps.length > 0 && <button type="button" className="ct-btn-go" onClick={() => onCook(tonightRecipe, tonight.servings)}>Start cooking</button>}
                <button type="button" className="ct-btn" onClick={() => onOpen(tonightRecipe.id)}>Open the recipe</button>
              </div>
              {todays.length > 1 && <p className="ct-muted ct-small">Also today: {todays.slice(1).map((c) => `${c.title} (${c.slot.toLowerCase()})`).join(', ')}.</p>}
            </div>
          </section>
        ) : (
          <section className="ct-card ct-pad ct-stack" aria-label="Tonight">
            <p className="ct-eyebrow">Tonight</p>
            <h2 className="ct-h" style={{ fontSize: 32 }}>Nothing planned yet.</h2>
            {ideas.length > 0 ? (
              <>
                <p className="ct-muted">These you can make from what you already have, best match first.</p>
                <div>
                  {ideas.map((m) => {
                    const r = box.recipes.find((x) => x.id === m.recipeId);
                    if (!r) return null;
                    return (
                      <div key={m.recipeId} className="ct-suggest">
                        <Plate recipe={r} photo={photos.cover(r.id)} size={64} decorative />
                        <div style={{ minWidth: 0 }}>
                          <button type="button" className="ct-btn-quiet" style={{ padding: 0, fontWeight: 700 }} onClick={() => onOpen(r.id)}>{r.title}</button>
                          <div className="ct-meter" role="meter" aria-label={`You have ${m.have.length} of ${m.total} ingredients`} aria-valuenow={m.matchPct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${m.matchPct}%` }} /></div>
                          <p className="ct-muted ct-small">{m.missing.length ? `Missing ${m.missing.slice(0, 3).join(', ')}${m.missing.length > 3 ? ` and ${m.missing.length - 3} more` : ''}` : 'You have everything.'}{m.useSoon.length ? ` · uses up ${m.useSoon.join(', ')}` : ''}</p>
                        </div>
                        {r.steps.length > 0 && <button type="button" className="ct-btn" onClick={() => onCook(r, r.servings)}>Cook</button>}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="ct-muted">Plan a dinner in Week, or add what is in your kitchen to Pantry and this will suggest what you can make from it.</p>
            )}
            <div className="ct-row">
              <button type="button" className="ct-btn-go" onClick={() => onGo('week')}>Plan the week</button>
              <button type="button" className="ct-btn" onClick={() => onGo('recipes')}>Browse recipes</button>
            </div>
          </section>
        )}

        <section className="ct-card ct-pad ct-stack" aria-label="This week">
          <div className="ct-section-h"><h2 className="ct-h">This week</h2><button type="button" className="ct-btn-quiet" onClick={() => onGo('week')}>Open the week</button></div>
          {week.error && <p role="alert" className="ct-alert">{week.error}</p>}
          <div className="ct-mini-week">
            {(week.week?.dates ?? []).map((d) => {
              const c = (week.week?.cells ?? []).filter((x) => x.date === d && !x.missing).sort((a, b) => SLOT_ORDER.indexOf(a.slot) - SLOT_ORDER.indexOf(b.slot))[0];
              const r = c ? box.recipes.find((x) => x.id === c.recipeId) : undefined;
              return (
                <button key={d} type="button" className="ct-mini-day" data-today={d === today} onClick={() => (r ? onOpen(r.id) : onGo('week'))}
                  aria-label={`${weekday(d)}: ${c ? c.title : 'nothing planned'}`}>
                  {weekday(d)}
                  {r ? <Plate recipe={r} photo={photos.cover(r.id)} size={44} decorative /> : <span className="ct-empty-plate" aria-hidden="true" />}
                  <span>{c ? c.title : '—'}</span>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      <div className="ct-stack" style={{ gap: 20 }}>
        <section className="ct-card ct-pad ct-stack" aria-label="Shopping">
          <div className="ct-section-h"><h2 className="ct-h">The list</h2></div>
          <p style={{ fontSize: 18 }}>{toBuy == null ? <span className="ct-muted">Not built yet.</span> : toBuy === 0 ? 'Nothing to buy for this week.' : <><strong className="ct-mono">{toBuy}</strong> {toBuy === 1 ? 'thing' : 'things'} to buy for this week’s plan.</>}</p>
          <div><button type="button" className="ct-btn" onClick={() => onGo('list')}>Open the list</button></div>
        </section>

        <section className="ct-card ct-pad ct-stack" aria-label="Use soon">
          <div className="ct-section-h"><h2 className="ct-h">Use soon</h2><button type="button" className="ct-btn-quiet" onClick={() => onGo('pantry')}>Pantry</button></div>
          {pantry.error && <p role="alert" className="ct-alert">{pantry.error}</p>}
          {soon.length === 0 ? <p className="ct-muted">Nothing in your pantry is close to its date{pantry.items.length === 0 ? ' (the pantry is empty)' : ''}.</p> : (
            <div className="ct-filters">
              {soon.map((p) => <span key={p.id} className={`ct-chip ${p.state === 'expired' ? 'ct-chip-alert' : 'ct-chip-soon'}`}>{p.itemName}{p.expirationDate ? ` · ${p.state === 'expired' ? 'past' : 'by'} ${new Date(`${p.expirationDate}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}</span>)}
            </div>
          )}
        </section>

        <section className="ct-card ct-pad ct-stack" aria-label="Recently cooked">
          <h2 className="ct-h" style={{ fontSize: 24 }}>Recently cooked</h2>
          {recent.length === 0 ? <p className="ct-muted">Nothing yet. Finishing a recipe in Cook Mode adds it here.</p> : (
            <ul className="ct-history">
              {recent.map((h) => (
                <li key={h.id} className="ct-row" style={{ justifyContent: 'space-between' }}>
                  {box.recipes.some((r) => r.id === h.recipeId)
                    ? <button type="button" className="ct-btn-quiet" style={{ padding: 0 }} onClick={() => onOpen(h.recipeId)}>{h.recipeTitle}</button>
                    : <span>{h.recipeTitle}</span>}
                  <span className="ct-mono ct-muted">{new Date(h.cookedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
