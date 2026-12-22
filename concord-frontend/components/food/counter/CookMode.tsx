'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatClock, parseTimers, safeTempFor, scaleIngredient, stepIngredients, type Recipe } from './lib';
import { counterFontVars } from './counterFonts';

interface Running { key: string; label: string; endsAt: number; total: number }

/** Keeps the screen on while cooking. Says so when the browser will not. */
function useWakeLock(): 'on' | 'off' | 'unsupported' {
  const [state, setState] = useState<'on' | 'off' | 'unsupported'>('off');
  useEffect(() => {
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void>; addEventListener: (e: string, f: () => void) => void }> } };
    if (!nav.wakeLock) { setState('unsupported'); return; }
    let lock: { release: () => Promise<void> } | null = null;
    let live = true;
    const grab = async () => {
      try {
        const l = await nav.wakeLock!.request('screen');
        if (!live) { void l.release(); return; }
        lock = l; setState('on');
        l.addEventListener('release', () => { if (live) setState('off'); });
      } catch { if (live) setState('unsupported'); }
    };
    void grab();
    const vis = () => { if (document.visibilityState === 'visible') void grab(); };
    document.addEventListener('visibilitychange', vis);
    return () => { live = false; document.removeEventListener('visibilitychange', vis); void lock?.release(); };
  }, []);
  return state;
}

/** Current time, refreshed only while a timer is running — timers read their end time, not a count. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

export function CookMode({ recipe, servings, onClose, onDone }: {
  recipe: Recipe; servings: number; onClose: () => void; onDone: () => Promise<{ item: string; used: number; left: number; unit: string }[] | void> | void;
}) {
  const steps = recipe.steps;
  const [i, setI] = useState(0);
  const [timers, setTimers] = useState<Running[]>([]);
  const [showIng, setShowIng] = useState(false);
  const [done, setDone] = useState(false);
  const [used, setUsed] = useState<{ item: string; used: number; left: number; unit: string }[]>([]);
  const [err, setErr] = useState('');
  const wake = useWakeLock();
  const now = useNow(timers.length > 0);
  const closeRef = useRef<HTMLButtonElement>(null);
  const factor = recipe.servings > 0 ? servings / recipe.servings : 1;
  const step = steps[i] ?? '';
  const stepTimers = parseTimers(step);
  const temp = safeTempFor(step);
  const forStep = stepIngredients(step, recipe.ingredients);
  const upNext = steps[i + 1] ?? '';

  useEffect(() => { closeRef.current?.focus(); }, []);
  const startTimer = useCallback((sec: number, n: number) => {
    const key = `${i}-${n}`;
    setTimers((t) => (t.some((x) => x.key === key) ? t : [...t, { key, label: `Step ${i + 1}`, endsAt: Date.now() + sec * 1000, total: sec }]));
  }, [i]);
  const next = useCallback(() => setI((v) => Math.min(steps.length - 1, v + 1)), [steps.length]);
  const back = useCallback(() => setI((v) => Math.max(0, v - 1)), []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') back();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [next, back, onClose]);

  const finished = timers.filter((t) => t.endsAt <= now);
  useEffect(() => { if (finished.length && 'vibrate' in navigator) navigator.vibrate?.([200, 100, 200]); }, [finished.length]);

  async function finish() {
    setErr('');
    try { const r = await onDone(); setUsed(Array.isArray(r) ? r : []); setDone(true); } catch (e) { setErr(e instanceof Error ? e.message : 'Could not record the cook.'); }
  }

  const [prepped, setPrepped] = useState<Record<number, boolean>>({});
  const body = (
    <div className={`ct ct-cook ${counterFontVars}`} role="dialog" aria-modal="true" aria-label={`Cooking ${recipe.title}`}>
      <header className="ct-cook-top">
        <button ref={closeRef} type="button" className="ct-btn" onClick={onClose}>Close</button>
        <div className="ct-cook-head">
          <h2 className="ct-h">{recipe.title}</h2>
          <span className="ct-muted ct-mono" data-qty>Step {i + 1} of {steps.length}</span>
          <div className="ct-cook-progress" aria-hidden="true">{steps.map((_, n) => <span key={n} data-done={n <= i} />)}</div>
        </div>
        <button type="button" className="ct-btn" aria-expanded={showIng} onClick={() => setShowIng((v) => !v)}>Ingredients</button>
      </header>

      {showIng ? (
        <ul className="ct-mise" aria-label="Ingredients">
          {recipe.ingredients.map((g, n) => {
            const s = scaleIngredient(g, factor);
            return <li key={n}><button type="button" className="ct-bowl" aria-pressed={!!prepped[n]} onClick={() => setPrepped((p) => ({ ...p, [n]: !p[n] }))}>{s.text}</button></li>;
          })}
        </ul>
      ) : <div aria-hidden="true" />}

      {done ? (
        <main className="ct-cook-main" aria-live="polite">
          <p className="ct-cook-num">Done.</p>
          <h3 className="ct-h" style={{ fontSize: 36 }}>Done. Enjoy it.</h3>
          <p className="ct-muted">A notch is cut in this recipe&apos;s plate for today.</p>
          {used.length > 0 && <p className="ct-note" data-testid="pantry-used">Used from your pantry: {used.map((u) => `${u.used} ${u.unit} ${u.item} (${u.left} left)`).join(', ')}.</p>}
          <div><button type="button" className="ct-btn-go ct-cook-big" onClick={onClose}>Back to the kitchen</button></div>
        </main>
      ) : (
        <main className="ct-cook-main" aria-live="polite">
          {wake === 'unsupported' && <p className="ct-muted ct-small">This browser cannot keep the screen on. Your screen may dim while you cook.</p>}
          <p className="ct-cook-num" aria-hidden="true">{i + 1}</p>
          <p className="ct-cook-step">{step}</p>
          {temp && (
            <p className="ct-temp" data-testid="safe-temp">
              Safe to eat at <span className="ct-mono" data-qty>{temp.f}°F / {temp.c}°C</span> inside ({temp.label}){temp.restMin ? `, then rest ${temp.restMin} minutes` : ''}.
            </p>
          )}
          {stepTimers.length > 0 && (
            <div className="ct-timer-chips">
              {stepTimers.map((sec, n) => {
                const running = timers.find((t) => t.key === `${i}-${n}`);
                return (
                  <button key={n} type="button" className="ct-btn" disabled={!!running} onClick={() => startTimer(sec, n)}>
                    {running ? 'On the burner' : 'Start'} <span className="ct-mono" data-qty>{formatClock(sec)}</span>
                  </button>
                );
              })}
            </div>
          )}
          {forStep.length > 0 && (
            <div className="ct-step-ings">
              <p className="ct-eyebrow">For this step</p>
              <ul aria-label="For this step">
                {forStep.map((n) => <li key={n} className="ct-mono" data-qty>{scaleIngredient(recipe.ingredients[n], factor).text}</li>)}
              </ul>
            </div>
          )}
          {upNext && <p className="ct-up-next"><span className="ct-eyebrow">Coming up</span> {upNext}</p>}
          {err && <p role="alert" className="ct-alert">{err}</p>}
        </main>
      )}

      {timers.length > 0 ? (
        <ul className="ct-stove" aria-label="Timers" style={{ listStyle: 'none', margin: 0 }}>
          {timers.map((t) => {
            const left = Math.max(0, Math.ceil((t.endsAt - now) / 1000));
            const frac = Math.min(1, left / Math.max(1, t.total));
            return (
              <li key={t.key} className="ct-burner" data-done={left === 0}>
                <svg className="ct-burner-ring" viewBox="0 0 100 100" aria-hidden="true">
                  <circle cx="50" cy="50" r="44" className="ct-grate" />
                  <line x1="50" y1="2" x2="50" y2="24" className="ct-grate" /><line x1="50" y1="76" x2="50" y2="98" className="ct-grate" />
                  <line x1="2" y1="50" x2="24" y2="50" className="ct-grate" /><line x1="76" y1="50" x2="98" y2="50" className="ct-grate" />
                  <circle cx="50" cy="50" r="30" className="ct-flame-bg" />
                  <circle cx="50" cy="50" r="30" className="ct-flame" strokeDasharray={188.5} strokeDashoffset={left === 0 ? 0 : 188.5 * (1 - frac)} />
                </svg>
                <span>{t.label}</span>
                <span className="ct-mono ct-timer" data-qty role="timer" aria-label={left === 0 ? `${t.label} timer finished` : `${t.label} timer`}>{left === 0 ? "Time's up" : formatClock(left)}</span>
                <button type="button" className="ct-btn" onClick={() => setTimers((all) => all.filter((x) => x.key !== t.key))}>{left === 0 ? 'Dismiss' : 'Cancel'}</button>
              </li>
            );
          })}
        </ul>
      ) : <div aria-hidden="true" />}

      {!done ? (
        <footer className="ct-cook-nav">
          <button type="button" className="ct-btn ct-cook-big" onClick={back} disabled={i === 0}>Back</button>
          {i < steps.length - 1
            ? <button type="button" className="ct-btn-go ct-cook-big" onClick={next}>Next</button>
            : <button type="button" className="ct-btn-go ct-cook-big" onClick={finish}>Finish, I cooked it</button>}
        </footer>
      ) : <div aria-hidden="true" />}
    </div>
  );
  return typeof document === 'undefined' ? null : createPortal(body, document.body);
}
