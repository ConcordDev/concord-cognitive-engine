'use client';

/**
 * OwnKeyPanel — "Use my own AI key", its own choice on every account
 * (server/lib/own-key.js). Separate from High Power, which spends Concord's
 * provider accounts. Saving a key alone never starts spending it: this does.
 */

import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

export type OwnKeyMode = 'off' | 'stop' | 'allowance';

const OPTIONS: Array<{ id: OwnKeyMode; label: string; detail: string }> = [
  { id: 'off', label: "Use Concord's free AI", detail: 'Any key you saved stays unused.' },
  { id: 'allowance', label: "Use my key. If it fails, use Concord's free AI", detail: 'You still get an answer, from your free daily amount.' },
  { id: 'stop', label: 'Use my key only', detail: 'If it fails, stop and tell me. Nothing else answers in its place.' },
];

export function OwnKeyPanel({ hasKey, onModeChange }: { hasKey: boolean; onModeChange?: (mode: OwnKeyMode) => void }) {
  const [mode, setMode] = useState<OwnKeyMode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await lensRun<{ ownKeyMode?: OwnKeyMode }>('byo_keys', 'get_brain_mode', {});
    const m = r.data?.ok ? r.data.result?.ownKeyMode : undefined;
    if (m) { setMode(m); onModeChange?.(m); setError(null); } else setError("Couldn't load this setting.");
    // Parents may pass an inline callback; it must not refetch every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const choose = async (next: OwnKeyMode) => {
    if (busy || next === mode) return;
    const was = mode;
    setMode(next);
    setBusy(true);
    setError(null);
    const r = await lensRun<{ ownKeyMode?: OwnKeyMode }>('byo_keys', 'set_own_key_mode', { mode: next });
    setBusy(false);
    if (r.data?.ok) onModeChange?.(next);
    else { setMode(was); setError("That didn't save. Try again."); }
  };

  return (
    <fieldset data-testid="own-key-panel" className="mb-6 rounded-xl bg-zinc-900/60 p-4 ring-1 ring-zinc-800 sm:p-6">
      <legend className="sr-only">Which AI answers you</legend>
      <h2 className="mb-1 text-sm font-semibold text-zinc-100">Which AI answers you</h2>
      <p className="mb-3 text-xs leading-relaxed text-zinc-400">
        Your key works everywhere on Concord that uses that brain, ConKay included. What you send goes to your
        provider, who bills you for it. It never spends your free AI.
      </p>
      <div className="space-y-2">
        {OPTIONS.map((o) => (
          <label
            key={o.id}
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${mode === o.id ? 'border-teal-500/60 bg-teal-500/10' : 'border-zinc-800 hover:border-zinc-600'}`}
          >
            <input type="radio" name="own-key-mode" className="mt-0.5 accent-teal-400" checked={mode === o.id} disabled={mode === null} onChange={() => void choose(o.id)} />
            <span>
              <span className="block text-sm text-zinc-100">{o.label}</span>
              <span className="block text-xs text-zinc-400">{o.detail}</span>
            </span>
          </label>
        ))}
      </div>
      {mode && mode !== 'off' && !hasKey && (
        <p role="status" className="mt-3 text-xs text-amber-200">Add a key below to start. Until then Concord&apos;s free AI answers.</p>
      )}
      {error && <p role="alert" className="mt-3 text-xs text-red-300">{error}</p>}
    </fieldset>
  );
}
