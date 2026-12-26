'use client';

/**
 * WorldPhysicsPanel — "Put it in the world" (wild sweep F6).
 *
 * Pick a load (people standing / a cart crossing / wind), press Check,
 * and the server runs real engineering checks on your own design under
 * that stated load. Holds shows how close the closest check came;
 * fails names the part that failed first and the animation starts
 * there. The animation shows the engineering result — it is not a
 * physics simulation, and the game-load model keeps its own separate
 * badge. Not checked / couldn't check plays neither state.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Play, RotateCcw, Wrench } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { useClientConfig } from '@/hooks/useClientConfig';
import { cn } from '@/lib/utils';

export interface WorldPhysicsResult {
  id: string;
  status: 'holds' | 'fails' | 'couldnt' | 'not_checked';
  scenario: 'people' | 'cart' | 'wind';
  headline?: string;
  reason?: string;
  stated?: Record<string, unknown> | null;
  closeness?: { utilization: number; pct: number; pctLabel?: string; check: string; partName: string | null;
    demand: number; capacity: number; unit: string | null } | null;
  failing?: { partId: string | null; partName: string | null; check: string;
    demand: number | null; capacity: number | null; unit: string | null;
    utilization: number; adjacentPartIds: string[] } | null;
  animation?: { startPartId: string; startPartName: string; adjacentPartIds: string[];
    timeline: Array<{ at: number; phase: string; partId: string | null }>;
    deterministic: boolean; note: string } | null;
  parts?: Array<{ id: string; name: string }>;
  envelopeM?: { widthM: number; depthM: number; heightM: number } | null;
  gameLoad?: { label: string; note: string; status: string | null };
  representation?: { glb: boolean; note: string };
  buildingId?: string | null;
  checkedAt?: number;
  superseded?: boolean;
}
interface ReadState { state: 'current' | 'superseded' | 'not_checked'; result: WorldPhysicsResult | null;
  history: WorldPhysicsResult[]; historyTotal?: number; historyTruncated?: boolean; message?: string;
  worlds?: Array<{ id: string; name: string }> | null }

type LensResult<T> = { data: { ok?: boolean; result?: T; error?: string; message?: string } };
async function act<T>(name: string, params: Record<string, unknown>):
  Promise<{ ok: boolean; result?: T; message?: string; error?: string; confirmed?: boolean }> {
  try {
    const { data } = (await lensRun('conkay_design', name, params)) as LensResult<T>;
    // A server response is a confirmed outcome; a thrown fetch is not
    // (the press may have landed), so only confirmed outcomes clear
    // the idempotency key.
    return data.ok ? { ok: true, result: data.result, confirmed: true }
      : { ok: false, error: data.error, confirmed: true, message: data.message || data.error || 'That did not work.' };
  } catch (e) {
    return { ok: false, confirmed: false, message: e instanceof Error ? e.message : String(e) };
  }
}

const SCENARIOS = [
  { id: 'people', label: 'People standing on it' },
  { id: 'cart', label: 'A cart crossing' },
  { id: 'wind', label: 'Wind' },
] as const;
type Scenario = typeof SCENARIOS[number]['id'];

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v)
  ? v.toLocaleString('en-US', { maximumFractionDigits: 1 }) : null);
const metres = (v: number) => (Math.abs(v) < 0.1 ? `${Math.round(v * 1000)} mm` : `${num(v)} m`);

function statedLines(r: WorldPhysicsResult): string[] {
  const s = r.stated || {};
  const lines: string[] = [];
  if (r.scenario === 'people') {
    lines.push(`${num(s.people)} people x 80 kg (labelled assumption) = ${num(s.totalWeightN)} N of weight`);
    if (s.udlNPerM != null) lines.push(`Spread as ${num(s.udlNPerM)} N/m over the ${num(s.spanM)} m span`);
  } else if (r.scenario === 'cart') {
    lines.push(`Cart + load 500 kg (labelled assumption) = ${num(s.totalWeightN)} N at midspan, the worst position`);
  } else {
    lines.push(`Wind 20 m/s, air 1.225 kg/m3: pressure q = 1/2 rho v^2 = ${num(s.pressurePa)} Pa`);
    if (s.exposedAreaM2 != null) lines.push(`Exposed area ${num(s.exposedAreaM2)} m2 (${typeof s.exposedAreaBasis === 'string' ? s.exposedAreaBasis : 'envelope width x height'}) = ${num(s.totalForceN)} N`);
  }
  if (typeof s.appliedAs === 'string') lines.push(s.appliedAs);
  lines.push("The design's own load cases stay; this load is additional.");
  return lines;
}

/** Deterministic collapse illustration: failed part first, then its
 *  neighbours, then the fall. Reduced motion gets the final state. */
const reducedMotion = () => typeof window !== 'undefined'
  && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

function CollapseScene({ result }: { result: WorldPhysicsResult }) {
  const allParts = result.parts?.length ? result.parts : [{ id: 'part', name: 'design' }];
  const failingId0 = result.failing?.partId;
  const ordered = failingId0
    ? [...allParts.filter((p) => p.id === failingId0), ...allParts.filter((p) => p.id !== failingId0)]
    : allParts;
  const parts = ordered.slice(0, 8);
  const notDrawn = ordered.length - parts.length;
  const [phase, setPhase] = useState(() => (result.status === 'fails' && !reducedMotion() ? 0 : 2));
  useEffect(() => {
    if (result.status !== 'fails' || reducedMotion()) return;
    // Replays the finished result; drawn frame by frame, never a progress clock.
    let frame = 0;
    let began: number | null = null;
    const step = (now: number) => {
      began ??= now;
      const at = now - began;
      setPhase(at >= 1400 ? 2 : at >= 700 ? 1 : 0);
      if (at < 1400) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [result.status]);

  const failingId = result.failing?.partId;
  const adjacent = new Set(result.failing?.adjacentPartIds || []);
  return (
    <svg viewBox="0 0 640 190" className="w-full" role="img"
      aria-label={result.status === 'fails'
        ? `Illustration: ${result.failing?.partName || 'a part'} failed first, then the design falls`
        : 'Illustration: the design stands under this load'}>
      <line x1="20" y1="160" x2="620" y2="160" stroke="currentColor" strokeOpacity="0.35" strokeWidth="2" />
      {parts.map((p, i) => {
        const w = Math.max(24, Math.min(150, 560 / parts.length - 12));
        const x = 40 + i * (560 / parts.length);
        const isFailing = p.id === failingId;
        const isAdjacent = adjacent.has(p.id);
        const fallen = result.status === 'fails' && phase === 2;
        const dropping = result.status === 'fails' && phase >= 1 && (isFailing || isAdjacent);
        const y = fallen ? 132 : dropping ? 96 : 70;
        const fill = result.status === 'holds' ? '#2f7d4f'
          : isFailing ? '#b3352b' : isAdjacent ? '#d98a2b' : '#6b7280';
        return (
          <g key={p.id} style={{ transition: 'transform 650ms ease-in' }}
            transform={`translate(0 ${y - 70}) rotate(${fallen ? (isFailing ? -7 : 5) : 0} ${x + w / 2} 140)`}>
            <rect x={x} y="70" width={w} height="26" rx="4" fill={fill} fillOpacity="0.85" />
            <rect x={x + 6} y="96" width="8" height="64" fill={fill} fillOpacity="0.55" />
            <rect x={x + w - 14} y="96" width="8" height="64" fill={fill} fillOpacity="0.55" />
            <text x={x + w / 2} y="60" textAnchor="middle" fontSize="14" fill="currentColor">{p.name.length > 12 ? `${p.name.slice(0, 11)}…` : p.name}</text>
            {isFailing && result.status === 'fails' && (
              <text x={x + w / 2} y="118" textAnchor="middle" fontSize="14" fontWeight="700" fill="#b3352b">failed first</text>
            )}
          </g>
        );
      })}
      {result.status === 'holds' && (
        <text x="320" y="40" textAnchor="middle" fontSize="14" fill="currentColor">standing under this load</text>
      )}
      {notDrawn > 0 && (
        <text x="320" y="184" textAnchor="middle" fontSize="14" fill="currentColor">+{notDrawn} more parts not drawn</text>
      )}
    </svg>
  );
}

export function WorldPhysicsPanel({ buildId, onImprove }: { buildId: string; onImprove?: () => void }) {
  const cfg = useClientConfig();
  const [scenario, setScenario] = useState<Scenario>('people');
  const [people, setPeople] = useState('10');
  const [worldId, setWorldId] = useState('concordia-hub');
  const [worlds, setWorlds] = useState<Array<{ id: string; name: string }>>([]);
  const [pos, setPos] = useState({ x: '0', y: '0', z: '0' });
  const [read, setRead] = useState<ReadState | null>(null);
  const [readFor, setReadFor] = useState<string | null>(null);
  const [readError, setReadError] = useState<{ key: string; message: string } | null>(null);
  const [busy, setBusy] = useState<'check' | 'place' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ key: string; message: string } | null>(null);
  const [replayKey, setReplayKey] = useState(0);
  const keyRef = useRef<string | null>(null);
  const readSeq = useRef(0);

  const readKey = `${buildId}|${worldId}`;
  const refresh = useCallback(async () => {
    const seq = ++readSeq.current;
    const key = `${buildId}|${worldId}`;
    const r = await act<ReadState>('inhabit.physics-result', { buildId, worldId });
    if (seq !== readSeq.current) return;
    if (r.ok && r.result) { setRead(r.result); if (r.result.worlds?.length) setWorlds(r.result.worlds); setReadError(null); }
    else { setRead(null); setReadError({ key, message: r.message || 'The stored result could not be read.' }); }
    setReadFor(key);
  }, [buildId, worldId]);
  useEffect(() => {
    if (!cfg.flags.worldRealPhysics) return;
    void refresh();
  }, [cfg.flags.worldRealPhysics, refresh]);
  // World/build change: the previous result is stale immediately —
  // keyed reads mean it is never shown (or placeable) for a new key
  // while that key's read is in flight.
  const loading = readFor !== readKey && readError?.key !== readKey;
  const currentReadError = readError?.key === readKey ? readError.message : null;
  const currentRead = readFor === readKey ? read : null;

  if (!cfg.flags.worldRealPhysics) return null;

  const result = loading || currentReadError ? null : currentRead?.result ?? null;
  const check = async () => {
    if (scenario === 'people') {
      const n = Number(people);
      if (!Number.isInteger(n) || n < 1 || n > 200 || people.trim() === '') {
        setError('How many people must be a whole number from 1 to 200.'); return;
      }
    }
    setBusy('check'); setError(null); setPlaced(null);
    keyRef.current = keyRef.current || (crypto.randomUUID ? crypto.randomUUID() : `press-${Date.now()}`);
    const r = await act<{ result: WorldPhysicsResult }>('inhabit.physics-check', {
      buildId, worldId, scenario,
      ...(scenario === 'people' ? { people: Number(people) } : {}),
      idempotencyKey: keyRef.current,
    });
    if (r.confirmed) keyRef.current = null;
    setBusy(null);
    if (!r.ok) { setError(r.message || 'The check did not run.'); return; }
    await refresh();
  };
  const place = async () => {
    const position = { x: 0, y: 0, z: 0 };
    for (const axis of ['x', 'y', 'z'] as const) {
      const raw = pos[axis].trim();
      if (raw === '' || !Number.isFinite(Number(raw))) {
        setError(`Position ${axis} is required — a number in metres, never invented.`); return;
      }
      if (Math.abs(Number(raw)) > 100000) {
        setError(`Position ${axis} must be within 100000 m of the world origin.`); return;
      }
      position[axis] = Number(raw);
    }
    setBusy('place'); setError(null);
    const r = await act<{ buildingId: string; state: string; moved?: boolean;
      position?: { x: number; y: number; z: number } }>('inhabit.physics-place', {
      buildId, worldId, position,
    });
    setBusy(null);
    if (!r.ok) { setError(r.message || 'It was not placed.'); return; }
    const at = r.result?.position || position;
    setPlaced({ key: readKey, message: `${r.result?.moved ? 'Moved in' : 'Placed in'} ${worlds.find((w) => w.id === worldId)?.name ?? worldId} at real size (${at.x}, ${at.y}, ${at.z} m) — `
      + `${r.result?.state === 'damaged' ? 'damaged, because it failed the check' : 'standing'}. `
      + 'The building shown is the true-size envelope; no mesh (GLB) is carried for this check.' });
    await refresh();
  };
  const improve = () => {
    if (onImprove) { onImprove(); return; }
    // Same design, already open in the workshop: open its edit
    // controls (loads/settings or size section) and focus them.
    const section = document.querySelector('[data-testid="build-settings"], [data-testid="build-size-section"]');
    if (section) {
      const toggle = section.querySelector('button[aria-expanded="false"]') as HTMLButtonElement | null;
      if (toggle) toggle.click();
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const field = section.querySelector('input, select, textarea') as HTMLElement | null;
      if (field) field.focus();
      return;
    }
    setError('Open this design in ConKay to edit it — improving edits the same design.');
  };

  const badge = loading
    ? { text: 'Reading the stored result…', cls: 'text-zinc-600 dark:text-zinc-300' }
    : currentReadError
    ? { text: "Couldn't read the stored result", cls: 'text-red-700 dark:text-red-300' }
    : !result
    ? { text: currentRead?.state === 'superseded' ? 'Not checked — design changed' : 'Not checked yet', cls: 'text-zinc-600 dark:text-zinc-300' }
    : result.status === 'holds' ? { text: 'Holds — passed the checks we ran', cls: 'text-emerald-700 dark:text-emerald-300' }
    : result.status === 'fails' ? { text: 'Fails — failed the checks we ran', cls: 'text-red-700 dark:text-red-300' }
    : { text: "Couldn't check", cls: 'text-zinc-600 dark:text-zinc-300' };
  const hatched = !result || result.status === 'couldnt';

  return (
    <section aria-label="Put it in the world" className="space-y-3 text-sm">
      <p className="text-zinc-600 dark:text-zinc-300">
        Place this design in the web world at real size, under a load you pick.
        Engineering checks decide whether it holds — game physics is never evidence.
      </p>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Load">
        {SCENARIOS.map((s) => (
          <button key={s.id} type="button" role="radio" aria-checked={scenario === s.id}
            onClick={() => setScenario(s.id)}
            className={cn('min-h-10 rounded-full border px-3 py-1.5',
              scenario === s.id ? 'border-current font-semibold' : 'border-zinc-300 dark:border-zinc-700')}>
            {s.label}
          </button>
        ))}
        {scenario === 'people' && (
          <label className="flex items-center gap-2">
            How many
            <input aria-label="How many people" inputMode="numeric" value={people}
              onChange={(e) => setPeople(e.target.value)}
              className="min-h-10 w-20 rounded-md border border-zinc-300 bg-transparent px-2 dark:border-zinc-700" />
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1">World
          {worlds.length > 0 ? (
            <select aria-label="World" value={worldId} onChange={(e) => setWorldId(e.target.value)}
              className="min-h-10 w-44 rounded-md border border-zinc-300 bg-transparent px-2 dark:border-zinc-700 dark:bg-zinc-900">
              {worlds.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          ) : (
            <input aria-label="World" value={worldId} onChange={(e) => setWorldId(e.target.value)}
              className="min-h-10 w-36 rounded-md border border-zinc-300 bg-transparent px-2 dark:border-zinc-700" />
          )}
        </label>
        {(['x', 'y', 'z'] as const).map((axis) => (
          <label key={axis} className="flex flex-col gap-1">{axis} (m)
            <input aria-label={`Position ${axis} in metres`} inputMode="decimal" value={pos[axis]}
              onChange={(e) => setPos({ ...pos, [axis]: e.target.value })}
              className="min-h-10 w-20 rounded-md border border-zinc-300 bg-transparent px-2 dark:border-zinc-700" />
          </label>
        ))}
        <button type="button" onClick={check} disabled={busy != null || loading || !!currentReadError}
          className="flex min-h-10 items-center gap-2 rounded-full border-2 border-current px-4 py-2 font-semibold disabled:opacity-50">
          {busy === 'check' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          Check
        </button>
      </div>

      <div className={cn('rounded-xl border p-3', hatched && 'border-dashed border-zinc-400 dark:border-zinc-600')}
        style={hatched ? { backgroundImage: 'repeating-linear-gradient(45deg, transparent 0 10px, rgba(127,127,127,0.08) 10px 20px)' } : undefined}>
        <p className={cn('font-semibold', badge.cls)}>{badge.text}</p>
        {loading && <p className="mt-1 text-zinc-600 dark:text-zinc-300">Reading the stored result for this world…</p>}
        {currentReadError && <p role="alert" className="mt-1 text-red-700 dark:text-red-300">{currentReadError}</p>}
        {!result && !loading && !currentReadError && (
          <p className="mt-1 text-zinc-600 dark:text-zinc-300">
            {currentRead?.state === 'superseded'
              ? 'The design changed since the last check, so that result is history only. Press Check for this version — an unchecked design is not placed wearing an old result.'
              : 'No result yet, and no collapse or standing animation is shown without one. Press Check first; placement waits for a checked result.'}
          </p>
        )}
        {result?.headline && <p className="mt-1">{result.headline}</p>}
        {result?.reason && <p className="mt-1">{result.reason}</p>}
        {result && (
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-zinc-600 dark:text-zinc-300">
            {statedLines(result).map((l) => <li key={l}>{l}</li>)}
            {result.envelopeM && (
              <li>Real size: {metres(result.envelopeM.widthM)} x {metres(result.envelopeM.depthM)} x {metres(result.envelopeM.heightM)}</li>
            )}
            {result.representation && <li>{result.representation.note}</li>}
            {result.closeness && result.status === 'holds' && (
              <li>Closest check: {result.closeness.check} used {result.closeness.pctLabel ?? result.closeness.pct}% of capacity
                ({num(result.closeness.demand)} of {num(result.closeness.capacity)} {result.closeness.unit || ''})</li>
            )}
          </ul>
        )}
        {result && (result.status === 'holds' || result.status === 'fails') && (
          <div className="mt-2 text-zinc-700 dark:text-zinc-200">
            <CollapseScene key={`${result.id}-${replayKey}`} result={result} />
            {result.status === 'fails' && (
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={() => setReplayKey((k) => k + 1)}
                  className="flex min-h-10 items-center gap-2 rounded-full border border-zinc-300 px-3 py-1.5 dark:border-zinc-700">
                  <RotateCcw className="h-4 w-4" /> Replay
                </button>
                <span className="text-zinc-600 dark:text-zinc-300">
                  Animation shows the engineering result; it is not a physics simulation.
                </span>
              </div>
            )}
          </div>
        )}
        {result?.gameLoad && (
          <p className="mt-3 rounded-md border border-dashed border-zinc-400 px-2 py-1 text-sm text-zinc-600 dark:border-zinc-600 dark:text-zinc-300">
            {result.gameLoad.label}. {result.gameLoad.note}
          </p>
        )}
      </div>

      {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
      {placed?.key === readKey && <p className="text-emerald-700 dark:text-emerald-300">{placed.message}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={place}
          disabled={busy != null || !result || (result.status !== 'holds' && result.status !== 'fails')}
          className="min-h-10 rounded-full border border-current px-4 py-2 font-semibold disabled:opacity-40">
          {busy === 'place' ? 'Placing…' : 'Place in the world'}
        </button>
        <button type="button" onClick={improve}
          className="flex min-h-10 items-center gap-2 rounded-full border border-zinc-300 px-4 py-2 dark:border-zinc-700">
          <Wrench className="h-4 w-4" /> Improve this design
        </button>
      </div>
      <p className="text-sm text-zinc-500 dark:text-zinc-400">
        Improving edits this same design in ConKay; the new version replaces the placed
        building and clears the old result until you check again. Passed/failed means
        the checks we ran — never a guarantee about every load.
      </p>
      {(() => {
        const earlier = (currentRead?.history || []).filter((h) => h.id !== currentRead?.result?.id);
        if (!earlier.length && !currentRead?.historyTruncated) return null;
        const totalEarlier = Math.max(earlier.length,
          (currentRead?.historyTotal ?? earlier.length) - (currentRead?.result ? 1 : 0));
        return (
          <details>
            <summary className="cursor-pointer text-zinc-600 dark:text-zinc-300">
              Earlier checks ({currentRead?.historyTruncated ? `showing ${earlier.length} of ${totalEarlier}` : earlier.length})
            </summary>
            <ul className="mt-1 space-y-1 text-zinc-600 dark:text-zinc-300">
              {earlier.map((h) => (
                <li key={h.id}>{h.scenario}: {h.status}{h.superseded ? ' (superseded — design changed)' : ''}</li>
              ))}
            </ul>
            {currentRead?.historyTruncated && (
              <p className="mt-1 text-zinc-600 dark:text-zinc-300">
                Only the {currentRead.history.length} most recent checks are shown; {currentRead.historyTotal} are stored.
              </p>
            )}
          </details>
        );
      })()}
    </section>
  );
}
