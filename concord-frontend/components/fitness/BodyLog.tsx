'use client';

/**
 * BodyLog — body measurements (weight, body fat, blood pressure, resting
 * heart rate, HRV, steps, water, calories). They used to live in the
 * Wellness lens next to mood; mood and sleep belong to Mind, the body
 * numbers belong here. Uses the same stored readings, so nothing logged
 * before is lost. Wearable file import sits under the log.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { WearableImportPanel } from '@/components/wellness/WearableImportPanel';

const TYPES: { id: string; label: string; unit: string }[] = [
  { id: 'weight_kg', label: 'Weight', unit: 'kg' },
  { id: 'body_fat_pct', label: 'Body fat', unit: '%' },
  { id: 'systolic', label: 'Blood pressure, top number', unit: 'mmHg' },
  { id: 'diastolic', label: 'Blood pressure, bottom number', unit: 'mmHg' },
  { id: 'resting_hr', label: 'Resting heart rate', unit: 'bpm' },
  { id: 'hrv_ms', label: 'HRV', unit: 'ms' },
  { id: 'steps', label: 'Steps', unit: '' },
  { id: 'water_ml', label: 'Water', unit: 'ml' },
  { id: 'calories', label: 'Calories', unit: 'kcal' },
];

interface Reading { id: string; type: string; value: number; date: string }
const today = () => new Date().toISOString().slice(0, 10);

export function BodyLog() {
  const [type, setType] = useState('weight_kg');
  const [value, setValue] = useState('');
  const [date, setDate] = useState(today());
  const [list, setList] = useState<Reading[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    const r = await lensRun('wellness', 'metrics-list', { days: 90 });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not load your readings.'); setLoading(false); return; }
    setList(((r.data?.result as { metrics: Reading[] }).metrics || []).slice().reverse());
    setLoading(false);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    const n = Number(value);
    if (value.trim() === '' || !Number.isFinite(n)) { setError('Enter a number.'); return; }
    setBusy(true); setError(null); setSaved(false);
    const r = await lensRun('wellness', 'metrics-log', { type, value: n, date });
    setBusy(false);
    if (r.data?.ok === false) { setError(r.data?.message || r.data?.error || 'Could not save.'); return; }
    setValue(''); setSaved(true);
    await load();
  }
  async function remove(id: string) {
    const r = await lensRun('wellness', 'metrics-delete', { id });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not delete.'); return; }
    await load();
  }

  const t = TYPES.find((x) => x.id === type)!;
  const field = 'min-h-[44px] rounded-lg bg-transparent border border-white/20 px-3 text-sm';
  return (
    <section aria-label="Body measurements" className="space-y-4">
      <h3 className="text-lg font-semibold">Body measurements</h3>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-xs space-y-1">Measurement
          <select aria-label="Measurement" value={type} onChange={(e) => setType(e.target.value)} className={`${field} block`}>
            {TYPES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
        <label className="text-xs space-y-1">Value{t.unit ? ` (${t.unit})` : ''}
          <input aria-label="Value" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} className={`${field} block w-28`} />
        </label>
        <label className="text-xs space-y-1">Date
          <input aria-label="Date" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className={`${field} block`} />
        </label>
        <button onClick={save} disabled={busy} className="min-h-[44px] px-5 rounded-lg border border-white/50 text-sm disabled:opacity-40">{busy ? 'Saving…' : 'Save'}</button>
        {saved && <span role="status" className="text-sm">Saved</span>}
      </div>
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {loading ? <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>
        : list.length === 0 ? <p className="text-sm opacity-80">No readings yet. Pick a measurement above and save your first.</p>
        : (
          <ul className="divide-y divide-white/10">
            {list.slice(0, 40).map((m) => {
              const meta = TYPES.find((x) => x.id === m.type);
              return (
                <li key={m.id} className="flex items-center justify-between py-2 text-sm">
                  <span>{meta?.label ?? m.type}: <strong>{m.value}</strong> {meta?.unit} <span className="opacity-60">· {m.date}</span></span>
                  <button aria-label={`Delete ${meta?.label ?? m.type} reading from ${m.date}`} onClick={() => remove(m.id)} className="min-w-[44px] min-h-[44px] grid place-items-center"><Trash2 className="w-4 h-4" /></button>
                </li>
              );
            })}
          </ul>
        )}
      <WearableImportPanel />
    </section>
  );
}
