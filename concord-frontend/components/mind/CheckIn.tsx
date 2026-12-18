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

interface Face { value: number; label: string }
interface Factor { name: string; custom: boolean }

const FACE_GLYPH: Record<number, string> = { 1: '😣', 2: '🙁', 3: '😐', 4: '🙂', 5: '😄' };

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

  const chip = (on: boolean) => `min-h-[44px] px-3 rounded-full border text-sm ${on ? 'bg-white/20 border-white/60' : 'border-white/20'}`;

  return (
    <section aria-label="Check in" className="space-y-4">
      <div role="radiogroup" aria-label="How are you?" className="flex gap-2">
        {faces.map((f) => (
          <button
            key={f.value}
            role="radio"
            aria-checked={mood === f.value}
            aria-label={f.label}
            onClick={() => { setMood(f.value); setError(null); }}
            className={`flex-1 min-h-[64px] flex flex-col items-center justify-center rounded-xl border ${mood === f.value ? 'bg-white/20 border-white/60' : 'border-white/20'}`}
          >
            <span aria-hidden className="text-2xl">{FACE_GLYPH[f.value]}</span>
            <span className="text-xs">{f.label}</span>
          </button>
        ))}
      </div>

      <div>
        <p className="text-sm mb-2">What fits? (optional)</p>
        <div className="flex flex-wrap gap-2">
          {feelings.map((f) => (
            <button key={f} aria-pressed={pickedFeelings.includes(f)} onClick={() => toggle(pickedFeelings, setPickedFeelings, f)} className={chip(pickedFeelings.includes(f))}>{f}</button>
          ))}
        </div>
      </div>

      <div>
        <p className="text-sm mb-2">What was part of today? (optional)</p>
        <div className="flex flex-wrap gap-2">
          {factors.map((f) => (
            <button key={f.name} aria-pressed={pickedFactors.includes(f.name)} onClick={() => toggle(pickedFactors, setPickedFactors, f.name)} className={chip(pickedFactors.includes(f.name))}>{f.name}</button>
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
        <button onClick={save} disabled={saving} className="min-h-[44px] px-5 rounded-lg border border-white/60 text-sm font-medium disabled:opacity-50">
          {saving ? 'Saving…' : 'Save'}
        </button>
        {saved && <span role="status" className="text-sm">Saved</span>}
        {error && <span role="alert" className="text-sm">{error}</span>}
      </div>
      {risk && <CrisisCard onDismiss={() => setRisk(false)} />}
    </section>
  );
}
