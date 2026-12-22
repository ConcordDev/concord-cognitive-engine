'use client';

import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { Heart, Plus, Trash2, Loader2, Stethoscope, Syringe, ChevronRight, Download } from 'lucide-react';
import { downloadFile } from '@/lib/utils';
import {
  VetPatient,
  VetPrescription,
  SPECIES_OPTIONS,
  SPECIES_EMOJI,
  VISIT_KINDS,
  recordedMeasure,
} from './vet-types';

export function PatientsPanel({ onChanged }: { onChanged?: () => void }) {
  const [patients, setPatients] = useState<VetPatient[]>([]);
  const [patientQuery, setPatientQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);

  const [pName, setPName] = useState('');
  const [pSpecies, setPSpecies] = useState('dog');
  const [pBreed, setPBreed] = useState('');
  const [pOwner, setPOwner] = useState('');
  const [pAge, setPAge] = useState('');
  const [pWeight, setPWeight] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await lensRun('veterinary', 'patient-list', {});
    if (r.data.ok && r.data.result) {
      setPatients((r.data.result as { patients: VetPatient[] }).patients || []);
      setError(null);
    } else {
      setError(r.data.error || 'failed to load patients');
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addPatient = async () => {
    if (!pName.trim()) return;
    const input: Record<string, unknown> = {
      name: pName,
      species: pSpecies,
      breed: pBreed,
      owner: pOwner,
    };
    if (pAge.trim() !== '') {
      const n = Number(pAge);
      if (!Number.isFinite(n) || n < 0) {
        setError('Age must be a number, 0 or more.');
        return;
      }
      input.ageYears = n;
    }
    if (pWeight.trim() !== '') {
      const n = Number(pWeight);
      if (!Number.isFinite(n) || n < 0) {
        setError('Weight must be a number, 0 or more.');
        return;
      }
      input.weightLbs = n;
    }
    setBusy(true);
    const r = await lensRun('veterinary', 'patient-add', input);
    setBusy(false);
    if (r.data.ok) {
      setPName('');
      setPBreed('');
      setPOwner('');
      setPAge('');
      setPWeight('');
      await load();
      onChanged?.();
    } else {
      setError(r.data.error || 'failed to add patient');
    }
  };

  const removePatient = async (id: string) => {
    await lensRun('veterinary', 'patient-delete', { id });
    await load();
    onChanged?.();
  };

  const patientNeedle = patientQuery.trim().toLowerCase();
  const visiblePatients = patients.filter((p) =>
    !patientNeedle
    || `${p.name} ${p.breed} ${p.species} ${p.owner}`.toLowerCase().includes(patientNeedle));

  return (
    <div className="space-y-4">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          addPatient();
        }}
        className="grid grid-cols-2 md:grid-cols-4 gap-2 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3"
      >
        <input
          value={pName}
          onChange={(e) => setPName(e.target.value)}
          placeholder="Patient name *"
          className="col-span-2 rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-white"
        />
        <select
          value={pSpecies}
          onChange={(e) => setPSpecies(e.target.value)}
          className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-white"
        >
          {SPECIES_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {SPECIES_EMOJI[s]} {s}
            </option>
          ))}
        </select>
        <input
          value={pBreed}
          onChange={(e) => setPBreed(e.target.value)}
          placeholder="Breed"
          className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-white"
        />
        <input
          value={pOwner}
          onChange={(e) => setPOwner(e.target.value)}
          placeholder="Owner"
          className="col-span-2 rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-white"
        />
        <input
          value={pAge}
          onChange={(e) => setPAge(e.target.value)}
          placeholder="Age (yr)"
          type="number"
          className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-white"
        />
        <input
          value={pWeight}
          onChange={(e) => setPWeight(e.target.value)}
          placeholder="Weight (lb)"
          type="number"
          className="rounded border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-sm text-white"
        />
        <button
          type="submit"
          disabled={busy || !pName.trim()}
          className="col-span-2 md:col-span-4 flex items-center justify-center gap-2 rounded bg-pink-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-pink-500 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Register patient
        </button>
      </form>

      {error && (
        <div className="rounded border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}

      {!loading && patients.length > 0 && (
        <input
          type="text"
          value={patientQuery}
          onChange={(e) => setPatientQuery(e.target.value)}
          placeholder="Search patients by name, breed, species, or owner…"
          aria-label="Search patients"
          className="w-full min-h-[40px] rounded border border-zinc-700 bg-zinc-950 px-3 py-1.5 text-xs text-zinc-100"
        />
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-zinc-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading patients…
        </div>
      ) : patients.length === 0 ? (
        <div className="rounded border border-dashed border-zinc-800 py-8 text-center text-sm text-zinc-400">
          <Heart className="mx-auto mb-2 h-8 w-8 opacity-30" />
          No patients registered yet.
        </div>
      ) : visiblePatients.length === 0 ? (
        <div className="rounded border border-dashed border-zinc-800 py-8 text-center text-sm text-zinc-400">
          No patients match your search.
        </div>
      ) : (
        <div className="space-y-2">
          {visiblePatients.map((p) => (
            <div key={p.id} className="rounded-lg border border-zinc-800 bg-zinc-900">
              <div className="flex items-center justify-between p-3">
                <button
                  onClick={() => setExpanded(expanded === p.id ? null : p.id)}
                  className="flex flex-1 items-center gap-3 text-left"
                >
                  <ChevronRight
                    className={`h-4 w-4 text-zinc-400 transition-transform ${expanded === p.id ? 'rotate-90' : ''}`}
                  />
                  <span className="text-lg">{SPECIES_EMOJI[p.species] || '🐾'}</span>
                  <div>
                    <p className="text-sm font-semibold text-white">{p.name}</p>
                    <p className="text-xs text-zinc-400">
                      {p.breed} · {p.species} · {p.owner || 'no owner'} · age {recordedMeasure(p.ageYears, 'yr')} · weight {recordedMeasure(p.weightLbs, 'lb')}
                    </p>
                  </div>
                </button>
                <div className="flex items-center gap-3">
                  <span className="flex items-center gap-1 text-xs text-zinc-400">
                    <Stethoscope className="h-3.5 w-3.5" /> {p.visitCount ?? p.visits.length}
                  </span>
                  <span className="flex items-center gap-1 text-xs text-zinc-400">
                    <Syringe className="h-3.5 w-3.5" /> {p.vaccinationCount ?? p.vaccinations.length}
                  </span>
                  <StickyDeleteConfirm
                    onConfirm={() => removePatient(p.id)}
                    armLabel={<Trash2 className="h-4 w-4" />}
                    armAriaLabel="Delete patient"
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
                  />
                </div>
              </div>
              {expanded === p.id && (
                <PatientDetail patient={p} onChanged={async () => { await load(); onChanged?.(); }} />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PatientDetail({ patient, onChanged }: { patient: VetPatient; onChanged: () => void }) {
  const [name, setName] = useState(patient.name);
  const [species, setSpecies] = useState(patient.species);
  const [breed, setBreed] = useState(patient.breed);
  const [owner, setOwner] = useState(patient.owner);
  const [age, setAge] = useState(patient.ageYears == null ? '' : String(patient.ageYears));
  const [weight, setWeight] = useState(patient.weightLbs == null ? '' : String(patient.weightLbs));
  const [vKind, setVKind] = useState('checkup');
  const [vDiagnosis, setVDiagnosis] = useState('');
  const [vCost, setVCost] = useState('');
  const [vacName, setVacName] = useState('');
  const [vacGiven, setVacGiven] = useState('');
  const [vacEvery, setVacEvery] = useState('');
  const [vacUnit, setVacUnit] = useState<'day' | 'month' | 'year'>('year');
  const [vacError, setVacError] = useState<string | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  useEffect(() => {
    setName(patient.name);
    setSpecies(patient.species);
    setBreed(patient.breed);
    setOwner(patient.owner);
    setAge(patient.ageYears == null ? '' : String(patient.ageYears));
    setWeight(patient.weightLbs == null ? '' : String(patient.weightLbs));
  }, [patient]);

  const [meds, setMeds] = useState<VetPrescription[] | null>(null);
  const [medError, setMedError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const r = await lensRun('veterinary', 'prescription-list', { patientId: patient.id });
      if (cancelled) return;
      if (r.data.ok && r.data.result) {
        const list = (r.data.result as { prescriptions?: VetPrescription[] }).prescriptions;
        setMeds(Array.isArray(list) ? list : []);
        setMedError(null);
      } else {
        setMeds(null);
        setMedError(r.data.error || 'Medications unavailable');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [patient.id]);

  const logVisit = async () => {
    setBusy(true);
    await lensRun('veterinary', 'visit-log', {
      patientId: patient.id,
      kind: vKind,
      diagnosis: vDiagnosis,
      cost: Number(vCost) || 0,
    });
    setBusy(false);
    setVDiagnosis('');
    setVCost('');
    onChanged();
  };

  const addVaccine = async () => {
    if (!vacName.trim()) return;
    if (!vacGiven) {
      setVacError('Given date is required.');
      return;
    }
    const every = Number(vacEvery);
    if (!Number.isInteger(every) || every < 1) {
      setVacError('Interval must be a whole number, 1 or more.');
      return;
    }
    setBusy(true);
    const r = await lensRun('veterinary', 'vaccine-record', {
      patientId: patient.id,
      vaccine: vacName,
      date: vacGiven,
      intervalCount: every,
      intervalUnit: vacUnit,
    });
    setBusy(false);
    if (r.data?.ok) {
      setVacName('');
      setVacGiven('');
      setVacEvery('');
      setVacError(null);
      onChanged();
    } else {
      setVacError(r.data?.error || 'failed to record vaccination');
    }
  };

  const saveChart = async () => {
    if (!name.trim()) {
      setEditError('Patient name is required.');
      return;
    }
    const input: Record<string, unknown> = {
      id: patient.id,
      name: name.trim(),
      species,
      breed,
      owner,
    };
    if (age.trim() !== '') {
      const n = Number(age);
      if (!Number.isFinite(n) || n < 0) {
        setEditError('Age must be a number, 0 or more.');
        return;
      }
      input.ageYears = n;
    }
    if (weight.trim() !== '') {
      const n = Number(weight);
      if (!Number.isFinite(n) || n < 0) {
        setEditError('Weight must be a number, 0 or more.');
        return;
      }
      input.weightLbs = n;
    }
    setBusy(true);
    const r = await lensRun('veterinary', 'patient-update', input);
    setBusy(false);
    if (r.data?.ok) {
      setEditError(null);
      onChanged();
    } else {
      setEditError(r.data?.error || 'failed to update patient');
    }
  };

  // FIX-veterinary-002: the chart had no per-patient export — the shared
  // Export menu exports the whole lens only. This downloads this patient's
  // own record (fields, visits, vaccinations, medications) as one JSON
  // file, via the lib/utils downloadFile blob path (the in-panel pattern
  // the DTUExportButton uses), with a visible confirmation so a failed
  // download is not silent.
  const exportChart = () => {
    const record = {
      id: patient.id,
      name: patient.name,
      species: patient.species,
      breed: patient.breed,
      owner: patient.owner,
      ageYears: patient.ageYears,
      weightLbs: patient.weightLbs,
      notes: patient.notes,
      visits: patient.visits,
      vaccinations: patient.vaccinations,
      medications: meds ?? [],
      createdAt: patient.createdAt,
    };
    const stamp = new Date().toISOString().slice(0, 10);
    const slug = patient.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'patient';
    const filename = `veterinary-patient-${slug}-${stamp}.json`;
    downloadFile(JSON.stringify(record, null, 2), filename, 'application/json');
    setExportNotice(`Chart exported as ${filename} — check your downloads.`);
  };

  const removeVisit = async (id: string) => {
    const r = await lensRun('veterinary', 'visit-delete', { patientId: patient.id, id });
    if (r.data?.ok) onChanged();
    else setEditError(r.data?.error || 'failed to delete visit');
  };

  const removeVaccine = async (id: string) => {
    const r = await lensRun('veterinary', 'vaccine-delete', { patientId: patient.id, id });
    if (r.data?.ok) onChanged();
    else setEditError(r.data?.error || 'failed to delete vaccination');
  };

  return (
    <div className="space-y-3 border-t border-zinc-800 p-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          saveChart();
        }}
        className="grid grid-cols-2 md:grid-cols-4 gap-2"
      >
        <p className="col-span-2 md:col-span-4 text-xs font-semibold uppercase tracking-wide text-zinc-400">Chart</p>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label={`Name for ${patient.name}`}
          className="col-span-2 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white"
        />
        <select
          value={species}
          onChange={(e) => setSpecies(e.target.value)}
          aria-label={`Species for ${patient.name}`}
          className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white"
        >
          {SPECIES_OPTIONS.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <input
          value={breed}
          onChange={(e) => setBreed(e.target.value)}
          aria-label={`Breed for ${patient.name}`}
          placeholder="Breed"
          className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white"
        />
        <input
          value={owner}
          onChange={(e) => setOwner(e.target.value)}
          aria-label={`Owner for ${patient.name}`}
          placeholder="Owner"
          className="col-span-2 rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white"
        />
        <input
          value={age}
          onChange={(e) => setAge(e.target.value)}
          aria-label={`Age for ${patient.name}`}
          placeholder="Age (yr)"
          inputMode="decimal"
          className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white"
        />
        <input
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
          aria-label={`Weight for ${patient.name}`}
          placeholder="Weight (lb)"
          inputMode="decimal"
          className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-white"
        />
        <button
          type="submit"
          disabled={busy}
          className="col-span-2 md:col-span-4 rounded bg-zinc-700 px-2 py-1 text-xs text-white hover:bg-zinc-600 disabled:opacity-50"
        >
          Save chart
        </button>
        <button
          type="button"
          onClick={exportChart}
          aria-label={`Export chart for ${patient.name}`}
          title="Download this patient's chart as JSON"
          className="col-span-2 md:col-span-4 rounded bg-zinc-800 px-2 py-1 text-xs text-zinc-200 hover:bg-zinc-700"
        >
          <Download className="mr-1 inline h-3.5 w-3.5" /> Export chart
        </button>
        {exportNotice && <p className="col-span-2 md:col-span-4 text-xs text-emerald-300">{exportNotice}</p>}
        {editError && <p className="col-span-2 md:col-span-4 text-xs text-red-300">{editError}</p>}
      </form>
    <div className="grid gap-3 md:grid-cols-2">
      <p className="text-xs text-zinc-300 md:col-span-2">
        Age {recordedMeasure(patient.ageYears, 'yr')} · Weight {recordedMeasure(patient.weightLbs, 'lb')}
      </p>
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Visit history</p>
        <div className="max-h-32 space-y-1 overflow-y-auto">
          {patient.visits.length === 0 && <p className="text-xs text-zinc-400">No visits.</p>}
          {patient.visits.map((v) => (
            <div key={v.id} className="flex items-center justify-between gap-2 rounded bg-zinc-950 px-2 py-1 text-xs text-zinc-300">
              <span>
                <span className="text-pink-400">{v.kind}</span> · {v.date} · ${v.cost}
                {v.diagnosis && <span className="text-zinc-400"> — {v.diagnosis}</span>}
              </span>
              {/* FIX-veterinary-001: visit delete used to fire on one click
                  with no confirmation step. It now uses the same shared
                  StickyDeleteConfirm two-step control as patient delete. */}
              <StickyDeleteConfirm
                onConfirm={() => removeVisit(v.id)}
                armLabel={<Trash2 className="h-3.5 w-3.5" />}
                armAriaLabel={`Delete visit ${v.kind} ${v.date}`}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
              />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          <select
            value={vKind}
            onChange={(e) => setVKind(e.target.value)}
            className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 text-xs text-white"
          >
            {VISIT_KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
          <input
            value={vDiagnosis}
            onChange={(e) => setVDiagnosis(e.target.value)}
            placeholder="Diagnosis"
            className="flex-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 text-xs text-white"
          />
          <input
            value={vCost}
            onChange={(e) => setVCost(e.target.value)}
            placeholder="$"
            type="number"
            className="w-16 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 text-xs text-white"
          />
          <button
            onClick={logVisit}
            disabled={busy}
            className="rounded bg-zinc-700 px-2 py-1 text-xs text-white hover:bg-zinc-600 disabled:opacity-50"
          >
            Log visit
          </button>
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Vaccinations</p>
        <div className="max-h-32 space-y-1 overflow-y-auto">
          {patient.vaccinations.length === 0 && <p className="text-xs text-zinc-400">No vaccinations.</p>}
          {patient.vaccinations.map((v) => (
            <div key={v.id} className="flex items-center justify-between gap-2 rounded bg-zinc-950 px-2 py-1 text-xs text-zinc-300">
              <span>
                <span className="text-emerald-400">{v.vaccine}</span>
                {v.date && <span> · given {v.date}</span>}
                {v.intervalCount != null && v.intervalUnit && (
                  <span className="text-zinc-400">
                    {' '}· every {v.intervalCount} {v.intervalCount === 1 ? v.intervalUnit : `${v.intervalUnit}s`}
                  </span>
                )}
                {v.nextDue && <span className="text-zinc-400"> → due {v.nextDue}</span>}
              </span>
              {/* FIX-veterinary-001: same unconfirmed one-click path as visit
                  delete — the vaccine delete now uses StickyDeleteConfirm. */}
              <StickyDeleteConfirm
                onConfirm={() => removeVaccine(v.id)}
                armLabel={<Trash2 className="h-3.5 w-3.5" />}
                armAriaLabel={`Delete vaccination ${v.vaccine}`}
                className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
              />
            </div>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          <input
            value={vacName}
            onChange={(e) => setVacName(e.target.value)}
            placeholder="Vaccine"
            className="flex-1 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 text-xs text-white"
          />
          <input
            value={vacGiven}
            onChange={(e) => setVacGiven(e.target.value)}
            aria-label="Given date"
            type="date"
            className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 text-xs text-white"
          />
          <input
            value={vacEvery}
            onChange={(e) => setVacEvery(e.target.value)}
            aria-label="Interval"
            placeholder="Every"
            inputMode="numeric"
            className="w-16 rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 text-xs text-white"
          />
          <select
            value={vacUnit}
            onChange={(e) => setVacUnit(e.target.value as 'day' | 'month' | 'year')}
            aria-label="Interval unit"
            className="rounded border border-zinc-800 bg-zinc-900 px-1.5 py-1 text-xs text-white"
          >
            <option value="year">years</option>
            <option value="month">months</option>
            <option value="day">days</option>
          </select>
          <button
            onClick={addVaccine}
            disabled={busy || !vacName.trim()}
            className="rounded bg-zinc-700 px-2 py-1 text-xs text-white hover:bg-zinc-600 disabled:opacity-50"
          >
            Add
          </button>
          {vacError && <p className="w-full text-xs text-red-300">{vacError}</p>}
        </div>
      </div>
      <div className="space-y-1 md:col-span-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-zinc-400">Medications</p>
        {medError ? <p className="text-xs text-zinc-400">{medError}</p> : null}
        {meds && meds.length === 0 ? <p className="text-xs text-zinc-400">No medications on this chart.</p> : null}
        {meds?.map((rx) => (
          <div key={rx.id} className="rounded bg-zinc-950 px-2 py-1 text-xs text-zinc-300">
            <span className="text-violet-300">{rx.drug}</span>
            {rx.dosage ? ` · ${rx.dosage}` : ''} · {rx.status}
          </div>
        ))}
      </div>
    </div>
    </div>
  );
}
