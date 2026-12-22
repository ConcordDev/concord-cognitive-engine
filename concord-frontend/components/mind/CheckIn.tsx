'use client';

/**
 * CheckIn — the one way to log how you are. Five faces with words (none
 * pre-selected), optional feelings, factors from a starter set (type + Enter
 * adds your own), an optional note, one Save. Everything lands in the single
 * mood store; "Saved" shows only after the server confirms.
 */

import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { CrisisCard } from '@/components/mental-health/CrisisCard';
import { stoneTone } from './cairn/CairnScene';

interface Face { value: number; label: string }
interface Factor { name: string; custom: boolean }

// A river stone for each answer: low days are wide, flat and cool; good days are small, round and warm.
const STONE_SHAPE: Record<number, { w: number; h: number }> = { 1: { w: 66, h: 28 }, 2: { w: 60, h: 31 }, 3: { w: 54, h: 34 }, 4: { w: 48, h: 37 }, 5: { w: 42, h: 40 } };
function MoodStone({ value }: { value: number }) {
  const { w, h } = STONE_SHAPE[value];
  const [a, b] = stoneTone(value);
  const id = `ms${value}`;
  return (
    <svg width="72" height="46" viewBox="0 0 72 46" aria-hidden="true">
      <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={a} /><stop offset="1" stopColor={b} /></linearGradient></defs>
      <rect x={36 - w / 2} y={44 - h} width={w} height={h} rx={Math.min(h / 2, 18)} fill={`url(#${id})`} />
      <rect x={36 - w / 2 + 8} y={44 - h + 4} width={w - 16} height="3" rx="1.5" fill="#fff" opacity="0.25" />
    </svg>
  );
}

export function CheckIn({ onSaved }: { onSaved?: () => void }) {
  const [faces, setFaces] = useState<Face[]>([]);
  const [feelings, setFeelings] = useState<string[]>([]);
  const [factors, setFactors] = useState<Factor[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mood, setMood] = useState<number | null>(null);
  const [pickedFeelings, setPickedFeelings] = useState<string[]>([]);
  const [pickedFactors, setPickedFactors] = useState<string[]>([]);
  const [custom, setCustom] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [risk, setRisk] = useState(false);

  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await lensRun('mental-health', 'checkin-options', {});
      if (!live) return;
      if (r.data?.ok === false) { setLoadError(r.data?.error || 'Could not load the check-in.'); return; }
      const res = r.data?.result as { faces: Face[]; feelings: string[]; factors: Factor[] };
      setFaces(res.faces); setFeelings(res.feelings); setFactors(res.factors);
    })();
    return () => { live = false; };
  }, []);

  const toggle = (list: string[], set: (v: string[]) => void, v: string) =>
    set(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  const addCustom = () => {
    const name = custom.trim();
    if (!name) return;
    if (!factors.some((f) => f.name.toLowerCase() === name.toLowerCase())) setFactors([...factors, { name, custom: true }]);
    const existing = factors.find((f) => f.name.toLowerCase() === name.toLowerCase())?.name ?? name;
    if (!pickedFactors.includes(existing)) setPickedFactors([...pickedFactors, existing]);
    setCustom('');
  };

  const save = async () => {
    if (mood == null) { setError('Pick how you are first.'); return; }
    setSaving(true); setError(null); setSaved(false);
    const r = await lensRun('mental-health', 'checkin-save', { mood, feelings: pickedFeelings, factors: pickedFactors, note });
    setSaving(false);
    if (r.data?.ok === false) { setError(r.data?.message || r.data?.error || 'Could not save. Try again.'); return; }
    setRisk(Boolean((r.data?.result as { riskFlag?: boolean } | undefined)?.riskFlag));
    setSaved(true);
    setMood(null); setPickedFeelings([]); setPickedFactors([]); setNote('');
    onSaved?.();
  };

  if (loadError) return <p role="alert" className="text-sm">{loadError}</p>;
  if (!faces.length) return <p className="text-sm flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>;

  const chip = () => 'ck-pebble';

  return (
    <section aria-label="Check in" className="space-y-4">
      <div role="radiogroup" aria-label="How are you?" className="ck-tray">
        {faces.map((f) => (
          <button
            key={f.value}
            role="radio"
            aria-checked={mood === f.value}
            aria-label={f.label}
            onClick={() => { setMood(f.value); setError(null); }}
            className="ck-stone"
          >
            <MoodStone value={f.value} />
            <span>{f.label}</span>
          </button>
        ))}
      </div>

      <div className="ck-sheet space-y-4">
      <div>
        <p className="text-sm mb-2">What fits? (optional)</p>
        <div className="flex flex-wrap gap-2">
          {feelings.map((f) => (
            <button key={f} aria-pressed={pickedFeelings.includes(f)} onClick={() => toggle(pickedFeelings, setPickedFeelings, f)} className={chip()}>{f}</button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-sm mb-2">What was part of today? (optional)</p>
        <div className="flex flex-wrap gap-2">
          {factors.map((f) => (
            <button key={f.name} aria-pressed={pickedFactors.includes(f.name)} onClick={() => toggle(pickedFactors, setPickedFactors, f.name)} className={chip()}>{f.name}</button>
          ))}
        </div>
        <input
          aria-label="Add your own factor"
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustom(); } }}
          placeholder="Add your own, press Enter"
          className="mt-2 w-full min-h-[44px] rounded-lg bg-transparent border border-white/20 px-3 text-sm"
        />
      </div>

      <textarea
        aria-label="Note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        placeholder="A line about it, if you like"
        className="w-full rounded-lg bg-transparent border border-white/20 px-3 py-2 text-sm"
      />

      <div className="flex items-center gap-3">
        <button onClick={save} disabled={saving} className="ck-set">
          {saving ? 'Saving…' : 'Save'}
        </button>
        {saved && <span role="status" className="text-sm">Saved</span>}
        {error && <span role="alert" className="text-sm">{error}</span>}
      </div>
      </div>
      {risk && <CrisisCard onDismiss={() => setRisk(false)} />}
    </section>
  );
}
