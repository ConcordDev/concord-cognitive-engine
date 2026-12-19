'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatClock, parseTimers, safeTempFor, scaleIngredient, type TinRecipe } from './lib';
import { tinFontVars } from './tinFonts';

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
  recipe: TinRecipe; servings: number; onClose: () => void; onDone: () => Promise<{ item: string; used: number; left: number; unit: string }[] | void> | void;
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

  const body = (
    <div className={`tin tin-cook ${tinFontVars}`} role="dialog" aria-modal="true" aria-label={`Cooking ${recipe.title}`}>
      <header className="tin-cook-top">
        <button ref={closeRef} type="button" className="tin-btn" onClick={onClose}>Close</button>
        <div className="tin-cook-head">
          <h2 className="tin-title">{recipe.title}</h2>
          <span className="tin-muted tin-mono" data-qty>Step {i + 1} of {steps.length}</span>
        </div>
        <button type="button" className="tin-btn" aria-expanded={showIng} onClick={() => setShowIng((v) => !v)}>Ingredients</button>
      </header>

      {wake === 'unsupported' && <p className="tin-muted tin-cook-note">This browser cannot keep the screen on. Your screen may dim while you cook.</p>}

      {showIng && (
        <ul className="tin-cook-ing" aria-label="Ingredients">
          {recipe.ingredients.map((g, n) => {
            const s = scaleIngredient(g, factor);
            return <li key={n}>{s.text}</li>;
          })}
        </ul>
      )}

      {done ? (
        <main className="tin-cook-main" aria-live="polite">
          <h3 className="tin-title" style={{ fontSize: 32 }}>Done. Enjoy it.</h3>
          <p className="tin-muted">Stamped on the card with today's date.</p>
          {used.length > 0 && <p className="tin-muted" data-testid="pantry-used">Used from your pantry: {used.map((u) => `${u.used} ${u.unit} ${u.item} (${u.left} left)`).join(', ')}.</p>}
          <button type="button" className="tin-btn-primary tin-cook-big" onClick={onClose}>Back to the recipe</button>
        </main>
      ) : (
        <main className="tin-cook-main" aria-live="polite">
          <p className="tin-cook-step">{step}</p>
          {temp && (
            <p className="tin-chip" data-testid="safe-temp">
              Safe to eat at <span className="tin-mono" data-qty>{temp.f}°F / {temp.c}°C</span> inside ({temp.label}){temp.restMin ? `, then rest ${temp.restMin} minutes` : ''}.
            </p>
          )}
          {stepTimers.length > 0 && (
            <div className="tin-cook-timers">
              {stepTimers.map((sec, n) => {
                const running = timers.find((t) => t.key === `${i}-${n}`);
                return (
                  <button key={n} type="button" className="tin-btn tin-chip-btn" disabled={!!running} onClick={() => startTimer(sec, n)}>
                    {running ? 'Running' : 'Start'} <span className="tin-mono" data-qty>{formatClock(sec)}</span>
                  </button>
                );
              })}
            </div>
          )}
          {err && <p role="alert" className="tin-flag-red">{err}</p>}
        </main>
      )}

      {timers.length > 0 && (
        <ul className="tin-cook-running" aria-label="Timers">
          {timers.map((t) => {
            const left = Math.max(0, Math.ceil((t.endsAt - now) / 1000));
            return (
              <li key={t.key} className={left === 0 ? 'tin-timer-done' : ''}>
                <svg className="tin-ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19" className="tin-ring-bg" /><circle cx="22" cy="22" r="19" className="tin-ring-fg" strokeDasharray={119.4} strokeDashoffset={119.4 * (1 - Math.min(1, left / Math.max(1, t.total)))} /></svg>
                <span>{t.label}</span>
                <span className="tin-mono tin-timer" data-qty role="timer" aria-label={left === 0 ? `${t.label} timer finished` : `${t.label} timer`}>{left === 0 ? "Time's up" : formatClock(left)}</span>
                <button type="button" className="tin-btn" onClick={() => setTimers((all) => all.filter((x) => x.key !== t.key))}>{left === 0 ? 'Dismiss' : 'Cancel'}</button>
              </li>
            );
          })}
        </ul>
      )}

      {!done && (
        <footer className="tin-cook-nav">
          <button type="button" className="tin-btn tin-cook-big" onClick={back} disabled={i === 0}>Back</button>
          {i < steps.length - 1
            ? <button type="button" className="tin-btn-primary tin-cook-big" onClick={next}>Next</button>
            : <button type="button" className="tin-btn-primary tin-cook-big" onClick={finish}>Finish and stamp it</button>}
        </footer>
      )}
    </div>
  );
  return typeof document === 'undefined' ? null : createPortal(body, document.body);
}
