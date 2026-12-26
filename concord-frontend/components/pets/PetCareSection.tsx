'use client';

/**
 * PetCareSection — pet-care 2026-shape workbench (PetNoter / Petfetti
 * health management + Rover-shape caregiver booking). Owns the pet
 * picker and tab nav; pet-scoped panels receive the selected petId.
 */

import { useCallback, useEffect, useState } from 'react';
import { PawPrint, Plus, HeartPulse, Activity, BellRing, CalendarHeart, ShieldCheck, Loader2, Sparkles, Compass, Zap } from 'lucide-react';
import { AnimatePresence } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/ui';
import { PetHealthPanel } from './PetHealthPanel';
import { PetWellnessPanel } from './PetWellnessPanel';
import { PetRemindersPanel } from './PetRemindersPanel';
import { PetServicesPanel } from './PetServicesPanel';
import { PetRecordsPanel } from './PetRecordsPanel';
import { ActivityWeightDashboard } from './ActivityWeightDashboard';
import { PetCarePlanner } from './PetCarePlanner';
import { BreedExplorer } from './BreedExplorer';
import { CatFactsPanel } from './CatFactsPanel';
import { DogPanel } from './DogPanel';
import { PetActionDrawer } from './PetActionDrawer';
import { PetProfileCard } from './PetProfileCard';

interface Pet {
  id: string; name: string; species: string; breed: string | null;
  weightKg?: number; microchipId?: string | null;
  age?: { years: number; months: number; totalMonths: number } | null;
}
interface Dash { pets: number; overdueVaccines: number; openReminders: number; overdueReminders: number; monthSpend: number; activeBookings: number }

type TabId = 'health' | 'wellness' | 'reminders' | 'services' | 'records' | 'insights' | 'discover';
const TABS: { id: TabId; label: string; icon: typeof HeartPulse }[] = [
  { id: 'health', label: 'Health', icon: HeartPulse },
  { id: 'wellness', label: 'Weight & Care', icon: Activity },
  { id: 'reminders', label: 'Reminders', icon: BellRing },
  { id: 'services', label: 'Care Services', icon: CalendarHeart },
  { id: 'records', label: 'Records & ID', icon: ShieldCheck },
  { id: 'insights', label: 'Insights', icon: Sparkles },
  { id: 'discover', label: 'Discover', icon: Compass },
];

export function PetCareSection() {
  const [pets, setPets] = useState<Pet[]>([]);
  const [dash, setDash] = useState<Dash | null>(null);
  const [selected, setSelected] = useState<string>('');
  const [tab, setTab] = useState<TabId>('health');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showDrawer, setShowDrawer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recordTick, setRecordTick] = useState(0);
  const [petQuery, setPetQuery] = useState('');
  const [form, setForm] = useState({ name: '', species: 'dog', breed: '', birthdate: '', weightKg: '' });

  const refresh = useCallback(async () => {
    const [p, d] = await Promise.all([
      lensRun('pets', 'pet-list', {}),
      lensRun('pets', 'pets-dashboard', {}),
    ]);
    if (p.data?.ok === false || d.data?.ok === false) {
      setLoadError(p.data?.error || d.data?.error || 'Could not load your pets.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    const list: Pet[] = p.data?.result?.pets || [];
    setPets(list);
    setDash((d.data?.result as Dash | null) || null);
    setSelected((cur) => (cur && list.some((x) => x.id === cur)) ? cur : (list[0]?.id || ''));
    setLoading(false);
    setRecordTick((n) => n + 1);
  }, []);

  useEffect(() => { void Promise.resolve().then(refresh); }, [refresh]);

  // pets-005: Escape dismisses the Add pet form.
  useEffect(() => {
    if (!showAdd) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAdd(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showAdd]);

  const addPet = async () => {
    if (!form.name.trim()) { setError('Pet name is required.'); return; }
    if (form.weightKg.trim()) {
      const kg = Number(form.weightKg);
      if (!Number.isFinite(kg) || kg <= 0) { setError('Weight must be a number greater than 0.'); return; }
    }
    const r = await lensRun('pets', 'pet-add', {
      name: form.name.trim(), species: form.species, breed: form.breed.trim(),
      birthdate: form.birthdate, weightKg: form.weightKg.trim() ? Number(form.weightKg) : undefined,
    });
    if (r.data?.ok === false) { setError(r.data?.message || r.data?.error || 'Could not add pet'); return; }
    setForm({ name: '', species: 'dog', breed: '', birthdate: '', weightKg: '' });
    setShowAdd(false);
    setError(null);
    setSelected(r.data?.result?.pet?.id || '');
    await refresh();
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 flex items-center justify-center py-12">
        <Loader2 className="w-5 h-5 animate-spin text-zinc-400" />
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-4">
        <ErrorState message={loadError} onRetry={refresh} />
      </div>
    );
  }

  const pq = petQuery.trim().toLowerCase();
  const visiblePets = pq
    ? pets.filter((p) => p.name.toLowerCase().includes(pq) || p.species.toLowerCase().includes(pq) || (p.breed || '').toLowerCase().includes(pq))
    : pets;

  return (
    <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
      <header className="flex items-center gap-2 px-4 py-3 border-b border-zinc-800 bg-gradient-to-r from-teal-600/15 to-transparent">
        <PawPrint className="w-5 h-5 text-teal-400" />
        <h2 className="text-sm font-bold text-zinc-100">Pet Care</h2>
        <span className="text-[11px] text-zinc-400">Health records, reminders &amp; sitter booking</span>
      </header>

      {/* Dashboard strip */}
      {dash && (
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 px-4 py-3 border-b border-zinc-800">
          <Stat label="Pets" value={dash.pets} />
          <Stat label="Overdue shots" value={dash.overdueVaccines} alert={dash.overdueVaccines > 0} />
          <Stat label="Open reminders" value={dash.openReminders} alert={dash.overdueReminders > 0} />
          <Stat label="Month spend" value={`$${dash.monthSpend}`} />
          <Stat label="Bookings" value={dash.activeBookings} />
        </div>
      )}

      {/* Pet picker */}
      {pets.length > 1 && (
        <div className="px-4 pt-2.5">
          <input value={petQuery} onChange={(e) => setPetQuery(e.target.value)} placeholder="Search pets…"
            aria-label="Search pets"
            className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1.5 text-xs text-zinc-200" />
        </div>
      )}
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-zinc-800 overflow-x-auto">
        {pets.length > 0 && visiblePets.length === 0 && (
          <span className="text-xs text-zinc-400 italic">No pets match &ldquo;{petQuery.trim()}&rdquo;.</span>
        )}
        {visiblePets.map((p) => (
          <button
            key={p.id} type="button" onClick={() => setSelected(p.id)}
            className={cn('flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-full border whitespace-nowrap',
              selected === p.id ? 'border-teal-600/60 bg-teal-950/40 text-teal-200' : 'border-zinc-700 text-zinc-400')}
          >
            <PawPrint className="w-3 h-3" /> {p.name}
          </button>
        ))}
        <button type="button" onClick={() => setShowAdd((v) => !v)}
          className="flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-teal-700 hover:bg-teal-500 text-white rounded-full whitespace-nowrap">
          <Plus className="w-3 h-3" /> Add pet
        </button>
        {selected && (
          <button type="button" onClick={() => setShowDrawer(true)}
            className="ml-auto flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 rounded-full whitespace-nowrap"
            aria-label="Quick actions for the selected pet">
            <Zap className="w-3 h-3" /> Quick actions
          </button>
        )}
      </div>

      {showAdd && (
        <div className="grid grid-cols-2 gap-2 px-4 py-3 border-b border-zinc-800 bg-zinc-900/50">
          <input placeholder="Pet name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          <select value={form.species} onChange={(e) => setForm({ ...form, species: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100">
            {['dog', 'cat', 'bird', 'rabbit', 'reptile', 'other'].map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <input placeholder="Breed" value={form.breed} onChange={(e) => setForm({ ...form, breed: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          <input type="date" max={new Date().toISOString().slice(0, 10)} value={form.birthdate} onChange={(e) => setForm({ ...form, birthdate: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          <input placeholder="Weight (kg)" inputMode="decimal" value={form.weightKg} onChange={(e) => setForm({ ...form, weightKg: e.target.value })}
            className="bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100" />
          <button type="button" onClick={addPet}
            className="bg-teal-700 hover:bg-teal-500 text-white text-xs font-medium rounded-lg px-2 py-1.5">Save pet</button>
        </div>
      )}

      {error && <div className="mx-4 mt-3 text-xs text-rose-400 bg-rose-950/40 border border-rose-900/50 rounded-lg px-3 py-2">{error}</div>}

      {pets.length === 0 ? (
        <div className="p-8 text-center text-zinc-400 text-sm italic">
          No pets yet. Add your first pet to start tracking health records.
        </div>
      ) : (
        <>
          {selected && <PetProfileCard key={selected} petId={selected} recordTick={recordTick} onChange={refresh} />}
          <nav className="flex gap-1 px-2 pt-2 border-b border-zinc-800 overflow-x-auto">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button key={t.id} type="button" onClick={() => setTab(t.id)}
                  className={cn('flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap',
                    active ? 'bg-zinc-900 text-teal-300 border-x border-t border-zinc-800' : 'text-zinc-400 hover:text-zinc-200')}>
                  <Icon className="w-3.5 h-3.5" /> {t.label}
                </button>
              );
            })}
          </nav>
          <div className="p-4">
            {tab === 'health' && <PetHealthPanel petId={selected} onChange={refresh} />}
            {tab === 'wellness' && <PetWellnessPanel petId={selected} onChange={refresh} />}
            {tab === 'reminders' && <PetRemindersPanel petId={selected} onChange={refresh} />}
            {tab === 'services' && <PetServicesPanel petId={selected} onChange={refresh} />}
            {tab === 'records' && (() => {
              const sel = pets.find((p) => p.id === selected);
              return (
                <PetRecordsPanel
                  petId={selected}
                  petName={sel?.name || 'this pet'}
                  species={sel?.species || 'dog'}
                  breed={sel?.breed || null}
                  onChange={refresh}
                />
              );
            })()}
            {tab === 'insights' && (() => {
              const sel = pets.find((p) => p.id === selected);
              if (!sel) return null;
              return (
                <div className="space-y-4">
                  <ActivityWeightDashboard
                    petId={sel.id} petName={sel.name} species={sel.species}
                    ageYears={sel.age?.years ?? null} weightKg={sel.weightKg}
                  />
                  <PetCarePlanner
                    petId={sel.id} petName={sel.name} species={sel.species}
                    weightKg={sel.weightKg} ageYears={sel.age?.years ?? null}
                  />
                </div>
              );
            })()}
            {tab === 'discover' && (
              <div className="space-y-4">
                <BreedExplorer />
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <CatFactsPanel />
                  <DogPanel />
                </div>
              </div>
            )}
          </div>
        </>
      )}

      <AnimatePresence>
        {showDrawer && selected && (() => {
          const sel = pets.find((p) => p.id === selected);
          if (!sel) return null;
          return (
            <PetActionDrawer
              pet={{
                id: sel.id, name: sel.name, species: sel.species, breed: sel.breed,
                weightKg: sel.weightKg || 0, microchipId: sel.microchipId || null, age: sel.age,
              }}
              onClose={() => setShowDrawer(false)}
              onChange={refresh}
            />
          );
        })()}
      </AnimatePresence>
    </div>
  );
}

function Stat({ label, value, alert }: { label: string; value: string | number; alert?: boolean }) {
  return (
    <div className="text-center">
      <p className={cn('text-lg font-bold', alert ? 'text-rose-400' : 'text-zinc-100')}>{value}</p>
      <p className="text-[10px] text-zinc-400 uppercase tracking-wide">{label}</p>
    </div>
  );
}
