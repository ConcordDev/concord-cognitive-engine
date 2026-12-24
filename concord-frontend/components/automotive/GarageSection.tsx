'use client';

/**
 * GarageSection — Drivvo + Fuelly + CARFAX Car Care 2026 parity.
 * Multi-vehicle garage, fuel log + MPG, service log + schedule
 * reminders, expense breakdown, trips, documents, per-vehicle stats.
 * Wired to the automotive.* macros.
 */

import { GuestWelcome, useGuestBlocked } from '@/components/auth/GuestWelcome';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Car, Loader2, Plus, Trash2, Fuel, Wrench, Receipt, Route, FileText,
  AlertTriangle, Gauge, Bell, Pencil,
} from 'lucide-react';
import { Icon as SvgIcon } from '@/components/icons/Icon';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';
import { lensRun } from '@/lib/api/client';
import { StickyDeleteConfirm } from '@/components/common/StickyDeleteConfirm';
import { cn } from '@/lib/utils';

type Tab = 'overview' | 'fuel' | 'service' | 'expenses' | 'trips' | 'documents';

interface Vehicle { id: string; number: string; name: string; make: string; model: string; year: number | null; odometer: number; odometerUnit: string; fuelUnit: string; licensePlate: string }
interface FuelEntry { id: string; date: string; odometer: number; volume: number; totalCost: number; pricePerUnit: number; fuelGrade: string; mpg: number | null; station: string }
interface ServiceEntry { id: string; serviceType: string; date: string; odometer: number; cost: number; shop: string; notes: string }
interface Reminder { scheduleId: string; serviceType: string; status: 'overdue' | 'due_soon' | 'ok'; milesStatus: { milesRemaining: number } | null; dateStatus: { daysRemaining: number } | null }
interface Expense { id: string; category: string; amount: number; date: string; note: string }
interface Trip { id: string; number: string; date: string; distance: number; purpose: string; from: string; to: string }
interface VehicleDoc { id: string; kind: string; title: string; provider: string; expiryDate: string | null; expired: boolean; expiringSoon: boolean }
interface Stats { lifetimeMpg: number | null; totalSpend: number; fuelSpend: number; fillCount: number; serviceCount: number; milesTracked: number; costPerMile: number | null }

const CAT_COLOURS: Record<string, string> = {
  fuel: '#f59e0b', repair: '#ef4444', maintenance: '#3b82f6', insurance: '#8b5cf6',
  registration: '#06b6d4', tax: '#84cc16', parking: '#ec4899', toll: '#f97316', cleaning: '#14b8a6', other: '#6b7280',
};

export function GarageSection({ onDataChanged, openAddSignal = 0 }: { onDataChanged?: () => void; openAddSignal?: number } = {}) {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [garageQuery, setGarageQuery] = useState('');
  const [garageSort, setGarageSort] = useState<'name' | 'miles'>('name');
  // FIX-automotive-012: the child-record tabs (Fuel, Service, Expenses,
  // Trips, Docs) had no search/filter/sort — the Garage vehicle list's
  // Search + Sort were the only controls in the lens. One query + one
  // sort apply to whichever child tab is active; switching tabs resets
  // them, so a query for one list never silently filters another.
  const [listQuery, setListQuery] = useState('');
  const [listSort, setListSort] = useState<'newest' | 'oldest'>('newest');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('overview');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const visitor = useGuestBlocked(loadError);
  const [fuel, setFuel] = useState<FuelEntry[]>([]);
  const [service, setService] = useState<ServiceEntry[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [expenses, setExpenses] = useState<{ expenses: Expense[]; total: number; byCategory: Record<string, number> } | null>(null);
  const [trips, setTrips] = useState<{ trips: Trip[]; totalMiles: number; businessMiles: number } | null>(null);
  const [documents, setDocuments] = useState<VehicleDoc[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  // Inline vehicle form (create + edit). S1 cure: the create controls
  // previously funnelled into a window.prompt chain — a native dialog
  // that automation/walker contexts suppress, so every control read as
  // dead. The form is real DOM: visible, fillable, and error-surfacing.
  const [vehicleForm, setVehicleForm] = useState<{ mode: 'create' | 'edit'; id?: string; name: string; make: string; model: string; year: string; odometer: string } | null>(null);
  const [vehicleFormError, setVehicleFormError] = useState<string | null>(null);
  const [serviceForm, setServiceForm] = useState<{ mode: 'create' | 'edit'; id?: string; serviceType: string; cost: string; odometer: string; shop: string } | null>(null);
  const [serviceFormError, setServiceFormError] = useState<string | null>(null);
  // FIX-automotive-007: fuel and trip creates/edits previously funnelled
  // into window.prompt chains — native dialogs that automation/walker
  // contexts suppress, so "Log fill-up" and "Log trip" opened no form.
  // Both now use real inline forms, same pattern as the service form.
  const [fuelForm, setFuelForm] = useState<{ mode: 'create' | 'edit'; id?: string; volume: string; totalCost: string; odometer: string; station: string } | null>(null);
  const [fuelFormError, setFuelFormError] = useState<string | null>(null);
  const [tripForm, setTripForm] = useState<{ mode: 'create' | 'edit'; id?: string; distance: string; purpose: string; from: string; to: string } | null>(null);
  const [tripFormError, setTripFormError] = useState<string | null>(null);
  // FIX-automotive-006: the document editor was a window.prompt() chain
  // — native dialogs automation/walker contexts suppress, so Add made a
  // blank document and Edit did nothing, and the expiry field never
  // existed in the DOM. Real inline form, same pattern as fuel/service/
  // trip. Note: documents-update does not clear an expiry once set
  // (server skips an empty expiry), so clearing the field keeps the
  // stored date — the form sets and changes it, which is the defect.
  const [docForm, setDocForm] = useState<{ mode: 'create' | 'edit'; id?: string; kind: string; title: string; provider: string; expiryDate: string } | null>(null);
  const [docFormError, setDocFormError] = useState<string | null>(null);

  useEffect(() => {
    if (openAddSignal > 0) {
      setVehicleForm({ mode: 'create', name: '', make: '', model: '', year: '', odometer: '' });
      setVehicleFormError(null);
    }
  }, [openAddSignal]);

  const refreshVehicles = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const r = await lensRun({ domain: 'automotive', action: 'vehicles-list', input: {} });
      // lensRun never throws — an HTTP/macro failure surfaces as data.ok=false.
      // Surface it instead of silently rendering an empty garage.
      if (!r.data?.ok) { setLoadError(r.data?.error || 'Failed to load garage'); return; }
      const list = (r.data?.result?.vehicles || []) as Vehicle[];
      setVehicles(list);
      if (list.length > 0 && !activeId) setActiveId(list[0].id);
      if (list.length === 0) setActiveId(null);
    } catch (e) { console.error('[Garage] vehicles', e); setLoadError(e instanceof Error ? e.message : 'Failed to load garage'); }
    finally { setLoading(false); }
  }, [activeId]);

  useEffect(() => { refreshVehicles(); }, [refreshVehicles]);

  const refreshVehicleData = useCallback(async (id: string) => {
    try {
      const [f, sv, rem, ex, tr, doc, st] = await Promise.all([
        lensRun({ domain: 'automotive', action: 'fuel-list', input: { vehicleId: id } }),
        lensRun({ domain: 'automotive', action: 'service-list', input: { vehicleId: id } }),
        lensRun({ domain: 'automotive', action: 'service-reminders', input: { vehicleId: id } }),
        lensRun({ domain: 'automotive', action: 'expenses-list', input: { vehicleId: id } }),
        lensRun({ domain: 'automotive', action: 'trips-list', input: { vehicleId: id } }),
        lensRun({ domain: 'automotive', action: 'documents-list', input: { vehicleId: id } }),
        lensRun({ domain: 'automotive', action: 'vehicle-stats', input: { vehicleId: id } }),
      ]);
      setFuel((f.data?.result?.fuel || []) as FuelEntry[]);
      setService((sv.data?.result?.service || []) as ServiceEntry[]);
      setReminders((rem.data?.result?.reminders || []) as Reminder[]);
      setExpenses(ex.data?.result || null);
      setTrips(tr.data?.result || null);
      setDocuments((doc.data?.result?.documents || []) as VehicleDoc[]);
      setStats(st.data?.result || null);
    } catch (e) { console.error('[Garage] vehicleData', e); }
  }, []);

  useEffect(() => { if (activeId) refreshVehicleData(activeId); }, [activeId, refreshVehicleData]);

  const activeVehicle = useMemo(() => vehicles.find(v => v.id === activeId) || null, [vehicles, activeId]);

  async function reloadAll() {
    await refreshVehicles();
    if (activeId) await refreshVehicleData(activeId);
    // The page-level summary strip / renewals widget read the same data —
    // tell the page to refetch so they never sit stale after a mutation.
    onDataChanged?.();
  }

  function addVehicle() {
    setVehicleForm({ mode: 'create', name: '', make: '', model: '', year: '', odometer: '' });
    setVehicleFormError(null);
  }
  async function submitVehicleForm() {
    if (!vehicleForm) return;
    if (!vehicleForm.name.trim()) { setVehicleFormError('Give the vehicle a name.'); return; }
    try {
      const input = {
        name: vehicleForm.name.trim(), make: vehicleForm.make, model: vehicleForm.model,
        year: vehicleForm.year.trim() || undefined, odometer: vehicleForm.odometer.trim() || '0',
      };
      const r = vehicleForm.mode === 'create'
        ? await lensRun({ domain: 'automotive', action: 'vehicles-create', input })
        : await lensRun({ domain: 'automotive', action: 'vehicles-update', input: { id: vehicleForm.id, ...input } });
      if (r.data?.ok === false) { setVehicleFormError(r.data?.message || r.data?.error || 'Could not save the vehicle.'); return; }
      setVehicleForm(null);
      setVehicleFormError(null);
      await refreshVehicles();
      onDataChanged?.();
      if (r.data?.result?.vehicle) setActiveId(r.data.result.vehicle.id);
      else if (vehicleForm.id) await refreshVehicleData(vehicleForm.id);
    } catch (e) { console.error('[Garage] submitVehicleForm', e); setVehicleFormError('Could not save the vehicle.'); }
  }
  async function delVehicle(id: string) {
    try { await lensRun({ domain: 'automotive', action: 'vehicles-delete', input: { id } }); setActiveId(null); await refreshVehicles(); onDataChanged?.(); }
    catch (e) { console.error('[Garage] delVehicle', e); }
  }
  function editVehicle(v: Vehicle) {
    setVehicleForm({
      mode: 'edit', id: v.id, name: v.name, make: v.make, model: v.model,
      year: v.year != null ? String(v.year) : '', odometer: String(v.odometer),
    });
    setVehicleFormError(null);
  }
  async function delSchedule(scheduleId: string) {
    if (!confirm('Remove this scheduled service? You will stop getting reminders for it.')) return;
    try { await lensRun({ domain: 'automotive', action: 'schedule-delete', input: { id: scheduleId } }); await reloadAll(); }
    catch (e) { console.error('[Garage] delSchedule', e); }
  }

  function logFuel() {
    if (!activeId) return;
    setFuelForm({ mode: 'create', volume: '', totalCost: '', odometer: String(activeVehicle?.odometer || ''), station: '' });
    setFuelFormError(null);
  }
  async function submitFuelForm() {
    if (!fuelForm) return;
    const volume = Number(fuelForm.volume);
    const totalCost = Number(fuelForm.totalCost);
    const odometer = Number(fuelForm.odometer);
    if (!Number.isFinite(volume) || volume <= 0) { setFuelFormError('Enter a volume greater than 0.'); return; }
    if (!Number.isFinite(totalCost) || totalCost < 0) { setFuelFormError('Enter a total cost.'); return; }
    if (!Number.isFinite(odometer) || odometer < 0) { setFuelFormError('Enter the odometer reading.'); return; }
    try {
      const r = fuelForm.mode === 'create'
        ? await lensRun({ domain: 'automotive', action: 'fuel-log', input: { vehicleId: activeId, volume, totalCost, odometer, station: fuelForm.station } })
        : await lensRun({ domain: 'automotive', action: 'fuel-update', input: { id: fuelForm.id, volume, totalCost, odometer, station: fuelForm.station } });
      if (r.data?.ok === false) { setFuelFormError(r.data?.message || r.data?.error || 'Could not save that fill-up.'); return; }
      setFuelForm(null);
      setFuelFormError(null);
      await reloadAll();
    } catch (e) { console.error('[Garage] submitFuelForm', e); setFuelFormError('Could not save that fill-up.'); }
  }
  async function delFuel(id: string) {
    try { await lensRun({ domain: 'automotive', action: 'fuel-delete', input: { id } }); await reloadAll(); }
    catch (e) { console.error('[Garage] delFuel', e); }
  }
  function editFuel(f: { id: string; volume: number; totalCost: number; odometer: number; station?: string }) {
    setFuelForm({ mode: 'edit', id: f.id, volume: String(f.volume), totalCost: String(f.totalCost), odometer: String(f.odometer), station: f.station || '' });
    setFuelFormError(null);
  }

  function logService() {
    if (!activeId) return;
    setServiceForm({ mode: 'create', serviceType: '', cost: '', odometer: String(activeVehicle?.odometer || ''), shop: '' });
    setServiceFormError(null);
  }
  function editService(sv: { id: string; serviceType: string; cost: number; odometer: number; shop: string }) {
    setServiceForm({ mode: 'edit', id: sv.id, serviceType: sv.serviceType, cost: String(sv.cost), odometer: String(sv.odometer), shop: sv.shop || '' });
    setServiceFormError(null);
  }
  async function submitServiceForm() {
    if (!serviceForm) return;
    if (!serviceForm.serviceType.trim()) { setServiceFormError('Name the service (e.g. Oil change).'); return; }
    try {
      const r = serviceForm.mode === 'create'
        ? await lensRun({ domain: 'automotive', action: 'service-log', input: { vehicleId: activeId, serviceType: serviceForm.serviceType.trim(), cost: Number(serviceForm.cost) || 0, odometer: Number(serviceForm.odometer) || undefined, shop: serviceForm.shop } })
        : await lensRun({ domain: 'automotive', action: 'service-update', input: { id: serviceForm.id, serviceType: serviceForm.serviceType.trim(), cost: Number(serviceForm.cost), odometer: Number(serviceForm.odometer), shop: serviceForm.shop } });
      if (r.data?.ok === false) { setServiceFormError(r.data?.message || r.data?.error || 'Could not save that service.'); return; }
      setServiceForm(null);
      setServiceFormError(null);
      await reloadAll();
    } catch (e) { console.error('[Garage] submitServiceForm', e); setServiceFormError('Could not save that service.'); }
  }
  async function delService(id: string) {
    try { await lensRun({ domain: 'automotive', action: 'service-delete', input: { id } }); await reloadAll(); }
    catch (e) { console.error('[Garage] delService', e); }
  }
  async function addSchedule() {
    if (!activeId) return;
    const serviceType = prompt('Recurring service (e.g. Oil change)?'); if (!serviceType?.trim()) return;
    const intervalMiles = prompt('Every how many miles? (blank to skip)') || '';
    const intervalMonths = prompt('Every how many months? (blank to skip)') || '';
    const lastDoneOdometer = prompt('Odometer when last done?') || '';
    try {
      const r = await lensRun({ domain: 'automotive', action: 'schedule-create', input: {
        vehicleId: activeId, serviceType: serviceType.trim(),
        intervalMiles: Number(intervalMiles) || undefined,
        intervalMonths: Number(intervalMonths) || undefined,
        lastDoneOdometer: Number(lastDoneOdometer) || undefined,
      } });
      if (r.data?.ok === false) { alert(r.data?.error); return; }
      await reloadAll();
    } catch (e) { console.error('[Garage] addSchedule', e); }
  }

  async function logExpense() {
    if (!activeId) return;
    const category = prompt('Category (fuel/repair/maintenance/insurance/registration/tax/parking/toll/cleaning/other)?') || 'other';
    const amount = prompt('Amount ($)?'); if (!amount) return;
    const note = prompt('Note?') || '';
    try {
      await lensRun({ domain: 'automotive', action: 'expenses-log', input: { vehicleId: activeId, category: category.trim(), amount: Number(amount), note } });
      await reloadAll();
    } catch (e) { console.error('[Garage] logExpense', e); }
  }
  async function editExpense(e: { id: string; amount: number; note: string; category: string }) {
    const amount = prompt('Amount ($)?', String(e.amount)); if (amount === null) return;
    const note = prompt('Note?', e.note || '') ?? (e.note || '');
    const r = await lensRun({ domain: 'automotive', action: 'expenses-update', input: { id: e.id, amount: Number(amount), note, category: e.category } });
    if (r.data?.ok === false) { alert(r.data?.message || r.data?.error || 'Could not update that expense.'); return; }
    await reloadAll();
  }
  async function delExpense(id: string) {
    try { await lensRun({ domain: 'automotive', action: 'expenses-delete', input: { id } }); await reloadAll(); }
    catch (e) { console.error('[Garage] delExpense', e); }
  }

  function logTrip() {
    if (!activeId) return;
    setTripForm({ mode: 'create', distance: '', purpose: 'personal', from: '', to: '' });
    setTripFormError(null);
  }
  async function submitTripForm() {
    if (!tripForm) return;
    const distance = Number(tripForm.distance);
    if (!Number.isFinite(distance) || distance <= 0) { setTripFormError('Enter a distance greater than 0.'); return; }
    try {
      const r = tripForm.mode === 'create'
        ? await lensRun({ domain: 'automotive', action: 'trips-log', input: { vehicleId: activeId, distance, purpose: tripForm.purpose.trim() || 'personal', from: tripForm.from, to: tripForm.to } })
        : await lensRun({ domain: 'automotive', action: 'trips-update', input: { id: tripForm.id, distance, from: tripForm.from, to: tripForm.to, purpose: tripForm.purpose.trim() || 'personal' } });
      if (r.data?.ok === false) { setTripFormError(r.data?.message || r.data?.error || 'Could not save that trip.'); return; }
      setTripForm(null);
      setTripFormError(null);
      await reloadAll();
    } catch (e) { console.error('[Garage] submitTripForm', e); setTripFormError('Could not save that trip.'); }
  }
  function editTrip(t: { id: string; distance: number; from: string; to: string; purpose: string }) {
    setTripForm({ mode: 'edit', id: t.id, distance: String(t.distance), purpose: t.purpose, from: t.from || '', to: t.to || '' });
    setTripFormError(null);
  }
  async function delTrip(id: string) {
    try { await lensRun({ domain: 'automotive', action: 'trips-delete', input: { id } }); await reloadAll(); }
    catch (e) { console.error('[Garage] delTrip', e); }
  }

  // FIX-automotive-006: Add / Edit open the real inline form (docForm),
  // not window.prompt() — native dialogs are suppressed in automation /
  // walker contexts, so the old Add made a blank document and the old
  // Edit bailed out early and did nothing.
  function addDoc() {
    if (!activeId) return;
    setDocForm({ mode: 'create', kind: 'other', title: '', provider: '', expiryDate: '' });
    setDocFormError(null);
  }
  function editDoc(d: { id: string; kind: string; title: string; provider: string; expiryDate?: string | null }) {
    setDocForm({ mode: 'edit', id: d.id, kind: d.kind, title: d.title, provider: d.provider || '', expiryDate: d.expiryDate || '' });
    setDocFormError(null);
  }
  async function submitDocForm() {
    if (!docForm || !activeId) return;
    const title = docForm.title.trim();
    if (!title) { setDocFormError('Title is required.'); return; }
    const expiryDate = docForm.expiryDate.trim();
    if (expiryDate && !/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) { setDocFormError('Expiry must be a real date as YYYY-MM-DD.'); return; }
    try {
      if (docForm.mode === 'create') {
        const r = await lensRun({ domain: 'automotive', action: 'documents-create', input: { vehicleId: activeId, kind: docForm.kind, title, provider: docForm.provider.trim(), expiryDate: expiryDate || undefined } });
        if (r.data?.ok === false) { setDocFormError(r.data?.message || r.data?.error || 'Could not save that document.'); return; }
      } else {
        // documents-update takes title / provider / expiry only (no kind).
        const r = await lensRun({ domain: 'automotive', action: 'documents-update', input: { id: docForm.id, title, provider: docForm.provider.trim(), expiryDate: expiryDate || undefined } });
        if (r.data?.ok === false) { setDocFormError(r.data?.message || r.data?.error || 'Could not update that document.'); return; }
      }
      setDocForm(null); setDocFormError(null);
      await reloadAll();
    } catch (e) { console.error('[Garage] submitDocForm', e); setDocFormError('Could not save that document.'); }
  }
  async function delDoc(id: string) {
    try { await lensRun({ domain: 'automotive', action: 'documents-delete', input: { id } }); await reloadAll(); }
    catch (e) { console.error('[Garage] delDoc', e); }
  }

  const pieData = expenses ? Object.entries(expenses.byCategory).map(([cat, amt]) => ({ name: cat, value: amt, fill: CAT_COLOURS[cat] || '#6b7280' })) : [];
  const shownVehicles = vehicles
    .filter((v) => `${v.name} ${v.make} ${v.model} ${v.year || ''}`.toLowerCase().includes(garageQuery.trim().toLowerCase()))
    .slice()
    .sort((a, b) => garageSort === 'miles' ? b.odometer - a.odometer : a.name.localeCompare(b.name));

  // FIX-automotive-012: the child-record tabs get the same treatment as
  // the Garage list — a text filter over the row's fields, then a date
  // sort. Documents sort by expiry date (nulls last). The lists are
  // computed once per render; the active tab renders its own.
  const listMatches = (haystack: string) => haystack.toLowerCase().includes(listQuery.trim().toLowerCase());
  const sortByDate = <T,>(rows: T[], key: (r: T) => string | null) =>
    rows.slice().sort((a, b) => {
      const ka = key(a) || ''; const kb = key(b) || '';
      if (!ka && kb) return 1; if (ka && !kb) return -1;
      return listSort === 'newest' ? kb.localeCompare(ka) : ka.localeCompare(kb);
    });
  const shownFuel = sortByDate(fuel.filter(f => listMatches(`${f.date} ${f.station} ${f.fuelGrade} ${f.volume} ${f.totalCost}`)), f => f.date);
  const shownService = sortByDate(service.filter(sv => listMatches(`${sv.serviceType} ${sv.date} ${sv.shop} ${sv.notes} ${sv.cost}`)), sv => sv.date);
  const shownExpenses = sortByDate((expenses?.expenses || []).filter(e => listMatches(`${e.category} ${e.date} ${e.note} ${e.amount}`)), e => e.date);
  const shownTrips = sortByDate((trips?.trips || []).filter(t => listMatches(`${t.purpose} ${t.date} ${t.from} ${t.to} ${t.distance}`)), t => t.date);
  const shownDocuments = sortByDate(documents.filter(d => listMatches(`${d.kind} ${d.title} ${d.provider} ${d.expiryDate || ''}`)), d => d.expiryDate);

  // The search + sort row each child-record tab renders, in the Garage
  // list's own control style (Search garage / Sort garage).
  const listControls = (label: string) => (
    <div className="flex gap-2">
      <input value={listQuery} onChange={(e) => setListQuery(e.target.value)} placeholder={`Search ${label}`} aria-label={`Search ${label}`} className="w-full px-2 py-1 text-[11px] bg-black/40 border border-white/10 rounded text-white" />
      <select value={listSort} onChange={(e) => setListSort(e.target.value as 'newest' | 'oldest')} aria-label={`Sort ${label}`} className="px-2 py-1 text-[11px] bg-black/40 border border-white/10 rounded text-white">
        <option value="newest">Newest first</option>
        <option value="oldest">Oldest first</option>
      </select>
    </div>
  );

  return (
    <div className="flex flex-col md:h-[calc(100vh-180px)] md:min-h-[600px] md:flex-row bg-[#0d1117] border border-sky-500/15 rounded-lg overflow-hidden">
      {/* Garage rail */}
      <aside className="flex max-h-72 w-full flex-shrink-0 flex-col border-r border-white/5 bg-[#0a0c10] md:max-h-none md:w-52">
        <header className="px-3 py-2.5 border-b border-white/5 flex items-center gap-2">
          <Car className="w-4 h-4 text-sky-400" />
          <span className="text-xs font-semibold text-gray-200 flex-1">Garage</span>
          <button aria-label="Add" onClick={addVehicle} className="p-0.5 text-sky-300 hover:text-sky-200"><Plus className="w-3.5 h-3.5" /></button>
        </header>
        <div className="px-2 py-2 border-b border-white/5 space-y-1">
          <input value={garageQuery} onChange={(e) => setGarageQuery(e.target.value)} placeholder="Search garage" aria-label="Search garage" className="w-full px-2 py-1 text-[11px] bg-black/40 border border-white/10 rounded text-white" />
          <select value={garageSort} onChange={(e) => setGarageSort(e.target.value as 'name' | 'miles')} aria-label="Sort garage" className="w-full px-2 py-1 text-[11px] bg-black/40 border border-white/10 rounded text-white">
            <option value="name">Sort by name</option>
            <option value="miles">Sort by odometer</option>
          </select>
        </div>
        <ul className="flex-1 overflow-y-auto" aria-label="Garage vehicles">
          {loading ? (
            <li role="status" aria-live="polite" className="px-3 py-3 text-xs text-gray-400"><Loader2 className="w-3 h-3 animate-spin inline mr-1" />Loading garage…</li>
          ) : loadError && !visitor ? (
            <li role="alert" className="px-3 py-4 text-xs text-rose-300 text-center">
              <AlertTriangle className="w-4 h-4 mx-auto mb-1" />
              <div className="mb-2">{loadError}</div>
              <button onClick={() => refreshVehicles()} className="text-sky-300 underline">Retry</button>
            </li>
          ) : vehicles.length === 0 ? (
            <li className="px-3 py-6 text-xs text-gray-400 text-center italic">
              <SvgIcon name="car-silhouette" size={40} className="mx-auto mb-2 not-italic text-gray-600" />
              No vehicles yet. <button onClick={addVehicle} className="text-sky-300 underline">Add your first vehicle</button>
            </li>
          ) : shownVehicles.length === 0 ? (
            <li className="px-3 py-6 text-xs text-gray-400 text-center">No vehicles match that search.</li>
          ) : shownVehicles.map(v => (
            <li key={v.id} onClick={() => setActiveId(v.id)} className={cn('group px-3 py-2 cursor-pointer flex items-center gap-2 hover:bg-white/[0.04]', activeId === v.id && 'bg-sky-500/10 border-l-2 border-sky-400')}>
              <Car className={cn('w-4 h-4', activeId === v.id ? 'text-sky-300' : 'text-gray-400')} />
              <div className="flex-1 min-w-0">
                <div className="text-xs text-white truncate">{v.name}</div>
                <div className="text-[10px] text-gray-400 truncate">{[v.year, v.make, v.model].filter(Boolean).join(' ') || 'no details'} · {v.odometer.toLocaleString()} {v.odometerUnit}</div>
              </div>
              <span onClick={(e) => e.stopPropagation()}>
                <StickyDeleteConfirm onConfirm={() => delVehicle(v.id)} armAriaLabel="Delete vehicle" confirmAriaLabel="Confirm delete vehicle" confirmLabel={`Delete "${v.name}" and its records?`} className="p-0.5 text-rose-300" armLabel={<Trash2 className="w-3 h-3" />} />
              </span>
            </li>
          ))}
        </ul>
      </aside>

      {/* Main */}
      <main className="flex-1 flex flex-col overflow-hidden max-md:min-h-[320px]">
        {vehicleForm ? (
          <div className="flex-1 overflow-y-auto p-4">
            <form
              aria-label={vehicleForm.mode === 'create' ? 'Add a vehicle' : 'Edit vehicle'}
              className="max-w-md space-y-3"
              onSubmit={(e) => { e.preventDefault(); submitVehicleForm(); }}
            >
              <h3 className="text-sm font-semibold text-gray-100">{vehicleForm.mode === 'create' ? 'Add a vehicle' : 'Edit vehicle'}</h3>
              {vehicleFormError && <p role="alert" className="text-xs text-rose-300">{vehicleFormError}</p>}
              <label className="block text-xs text-gray-300">Vehicle name
                <input aria-label="Vehicle name" placeholder='e.g. "Daily driver"' value={vehicleForm.name} onChange={(e) => setVehicleForm({ ...vehicleForm, name: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
              </label>
              <label className="block text-xs text-gray-300">Make
                <input aria-label="Make" value={vehicleForm.make} onChange={(e) => setVehicleForm({ ...vehicleForm, make: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
              </label>
              <label className="block text-xs text-gray-300">Model
                <input aria-label="Model" value={vehicleForm.model} onChange={(e) => setVehicleForm({ ...vehicleForm, model: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
              </label>
              <label className="block text-xs text-gray-300">Year
                <input aria-label="Year" inputMode="numeric" value={vehicleForm.year} onChange={(e) => setVehicleForm({ ...vehicleForm, year: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
              </label>
              <label className="block text-xs text-gray-300">Current odometer
                <input aria-label="Current odometer" inputMode="numeric" value={vehicleForm.odometer} onChange={(e) => setVehicleForm({ ...vehicleForm, odometer: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
              </label>
              <div className="flex gap-2">
                <button type="submit" className="px-3 py-1.5 text-xs rounded bg-sky-500 text-white font-semibold hover:bg-sky-400">{vehicleForm.mode === 'create' ? 'Add vehicle' : 'Save vehicle'}</button>
                <button type="button" onClick={() => { setVehicleForm(null); setVehicleFormError(null); }} className="px-3 py-1.5 text-xs rounded border border-white/15 text-gray-300 hover:bg-white/5">Cancel</button>
              </div>
            </form>
          </div>
        ) : visitor ? (
          <GuestWelcome className="self-start" />
        ) : !activeVehicle ? (
          <div className="flex-1 flex items-center justify-center text-xs text-gray-400">Add a vehicle to start tracking.</div>
        ) : (
          <>
            <header className="px-4 py-2 border-b border-white/10 flex items-center gap-2">
              <span className="text-sm font-semibold text-gray-200">{activeVehicle.name}</span>
              <span className="text-[10px] text-gray-400">{activeVehicle.odometer.toLocaleString()} {activeVehicle.odometerUnit}</span>
              <button
                onClick={() => editVehicle(activeVehicle)}
                aria-label={`Edit ${activeVehicle.name}`}
                title="Edit vehicle details"
                className="p-0.5 text-gray-500 hover:text-sky-300"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <nav className="ml-3 flex items-center gap-1">
                {([['overview','Overview',Gauge],['fuel','Fuel',Fuel],['service','Service',Wrench],['expenses','Expenses',Receipt],['trips','Trips',Route],['documents','Docs',FileText]] as const).map(([id,label,Icon]) => (
                  <button key={id} onClick={() => { setTab(id); setListQuery(''); setListSort('newest'); }} className={cn('inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded', tab === id ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30' : 'text-gray-400 hover:text-white border border-transparent')}>
                    <Icon className="w-3 h-3" />{label}
                  </button>
                ))}
              </nav>
            </header>

            <div className="flex-1 overflow-y-auto p-4">
              {/* OVERVIEW */}
              {tab === 'overview' && (
                <div className="space-y-3">
                  {stats && (
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                      <Stat label="Lifetime MPG" value={stats.lifetimeMpg !== null ? String(stats.lifetimeMpg) : '—'} />
                      <Stat label="Total spend" value={`$${stats.totalSpend.toLocaleString()}`} />
                      <Stat label="Cost / mile" value={stats.costPerMile !== null ? `$${stats.costPerMile}` : '—'} />
                      <Stat label="Fill-ups" value={String(stats.fillCount)} sub={`${stats.serviceCount} services`} />
                    </div>
                  )}
                  {/* Reminders */}
                  <div className="rounded border border-white/10 bg-black/30 p-3">
                    <div className="flex items-center gap-2 mb-2">
                      <Bell className="w-3.5 h-3.5 text-amber-400" />
                      <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold flex-1">Service reminders</span>
                      <button onClick={addSchedule} className="px-2 py-0.5 text-[11px] rounded bg-sky-500 text-white font-bold hover:bg-sky-400 inline-flex items-center gap-1"><Plus className="w-3 h-3" />Schedule</button>
                    </div>
                    {reminders.length === 0 ? (
                      <div className="text-[11px] text-gray-400 italic py-1">No scheduled services. Add one to get mileage/date reminders.</div>
                    ) : (
                      <ul className="space-y-1">
                        {reminders.map(r => (
                          <li key={r.scheduleId} className="group flex items-center gap-2 text-xs">
                            {r.status === 'overdue' ? <AlertTriangle className="w-3.5 h-3.5 text-rose-400" /> : r.status === 'due_soon' ? <Bell className="w-3.5 h-3.5 text-amber-400" /> : <Wrench className="w-3.5 h-3.5 text-emerald-400" />}
                            <span className="text-white flex-1">{r.serviceType}</span>
                            <span className={cn('text-[10px] font-mono', r.status === 'overdue' ? 'text-rose-300' : r.status === 'due_soon' ? 'text-amber-300' : 'text-gray-400')}>
                              {r.milesStatus ? (r.milesStatus.milesRemaining < 0 ? `${Math.abs(r.milesStatus.milesRemaining).toLocaleString()} mi overdue` : `${r.milesStatus.milesRemaining.toLocaleString()} mi left`) :
                               r.dateStatus ? (r.dateStatus.daysRemaining < 0 ? `${Math.abs(r.dateStatus.daysRemaining)} days overdue` : `${r.dateStatus.daysRemaining} days left`) : '—'}
                            </span>
                            <button
                              onClick={() => delSchedule(r.scheduleId)}
                              aria-label={`Remove ${r.serviceType} schedule`}
                              title="Remove this scheduled service"
                              className="opacity-0 group-hover:opacity-100 p-0.5 text-rose-300"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {/* Expense pie */}
                  {pieData.length > 0 && (
                    <div className="rounded border border-white/10 bg-black/30 p-3">
                      <div className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold mb-1">Spend by category · ${expenses?.total.toLocaleString()}</div>
                      <div className="h-44">
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={pieData} dataKey="value" nameKey="name" innerRadius={36} outerRadius={66} paddingAngle={1} stroke="#0d1117" strokeWidth={1.5}>
                              {pieData.map(d => <Cell key={d.name} fill={d.fill} />)}
                            </Pie>
                            <Tooltip contentStyle={{ background: '#0d1117', border: '1px solid #ffffff20', fontSize: 11 }} formatter={(v) => `$${Number(v).toLocaleString()}`} />
                          </PieChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* FUEL */}
              {tab === 'fuel' && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">{fuel.length} fill-up(s)</span>
                    <button onClick={logFuel} className="ml-auto px-2.5 py-1 text-xs rounded bg-sky-500 text-white font-semibold hover:bg-sky-400 inline-flex items-center gap-1"><Plus className="w-3 h-3" />Log fill-up</button>
                  </div>
                  {listControls('fuel')}
                  {fuelForm && (
                    <form
                      aria-label={fuelForm.mode === 'create' ? 'Log fill-up' : 'Edit fill-up'}
                      className="max-w-md space-y-3 rounded border border-white/10 p-3"
                      onSubmit={(e) => { e.preventDefault(); submitFuelForm(); }}
                    >
                      <h3 className="text-sm font-semibold text-gray-100">{fuelForm.mode === 'create' ? 'Log fill-up' : 'Edit fill-up'}</h3>
                      {fuelFormError && <p role="alert" className="text-xs text-rose-300">{fuelFormError}</p>}
                      <label className="block text-xs text-gray-300">Volume ({activeVehicle?.fuelUnit || 'gal'})
                        <input aria-label="Volume" inputMode="decimal" value={fuelForm.volume} onChange={(e) => setFuelForm({ ...fuelForm, volume: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <label className="block text-xs text-gray-300">Total cost ($)
                        <input aria-label="Total cost ($)" inputMode="decimal" value={fuelForm.totalCost} onChange={(e) => setFuelForm({ ...fuelForm, totalCost: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <label className="block text-xs text-gray-300">Odometer
                        <input aria-label="Odometer" inputMode="numeric" value={fuelForm.odometer} onChange={(e) => setFuelForm({ ...fuelForm, odometer: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <label className="block text-xs text-gray-300">Station
                        <input aria-label="Station" value={fuelForm.station} onChange={(e) => setFuelForm({ ...fuelForm, station: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <div className="flex gap-2">
                        <button type="submit" className="px-3 py-1.5 text-xs rounded bg-sky-500 text-white font-semibold hover:bg-sky-400">{fuelForm.mode === 'create' ? 'Save fill-up' : 'Save changes'}</button>
                        <button type="button" onClick={() => { setFuelForm(null); setFuelFormError(null); }} className="px-3 py-1.5 text-xs rounded border border-white/15 text-gray-300 hover:bg-white/5">Cancel</button>
                      </div>
                    </form>
                  )}
                  {fuel.length === 0 ? <Empty icon={Fuel} label="No fill-ups logged." /> : shownFuel.length === 0 ? <p className="text-xs text-gray-400">No fill-ups match your search.</p> : (
                    <table className="w-full text-xs">
                      <thead className="text-[10px] uppercase text-gray-400 border-b border-white/5">
                        <tr><th className="text-left py-1.5">Date</th><th className="text-right">Odometer</th><th className="text-right">Volume</th><th className="text-right">Cost</th><th className="text-right">$/unit</th><th className="text-right">MPG</th><th></th></tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {shownFuel.map(f => (
                          <tr key={f.id} className="hover:bg-white/[0.03] group">
                            <td className="py-1.5 text-gray-400 font-mono">{f.date}</td>
                            <td className="text-right font-mono text-gray-300">{f.odometer.toLocaleString()}</td>
                            <td className="text-right font-mono text-gray-300">{f.volume}</td>
                            <td className="text-right font-mono text-white">${f.totalCost.toFixed(2)}</td>
                            <td className="text-right font-mono text-gray-400">{f.pricePerUnit}</td>
                            <td className="text-right font-mono text-sky-300">{f.mpg !== null ? f.mpg : '—'}</td>
                            <td className="text-right whitespace-nowrap"><button type="button" className="mr-2 text-[10px] text-sky-300" onClick={() => editFuel(f)}>Edit</button><StickyDeleteConfirm onConfirm={() => delFuel(f.id)} armAriaLabel="Delete fuel entry" confirmAriaLabel="Confirm delete fuel entry" className="text-rose-300" armLabel={<Trash2 className="w-3 h-3" />} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}

              {/* SERVICE */}
              {tab === 'service' && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">{service.length} service record(s)</span>
                    <button onClick={addSchedule} className="ml-auto px-2.5 py-1 text-xs rounded border border-sky-500/30 text-sky-300 hover:bg-sky-500/10 inline-flex items-center gap-1"><Bell className="w-3 h-3" />Add schedule</button>
                    <button onClick={logService} className="px-2.5 py-1 text-xs rounded bg-sky-500 text-white font-semibold hover:bg-sky-400 inline-flex items-center gap-1"><Plus className="w-3 h-3" />Log service</button>
                  </div>
                  {listControls('service')}
                  {serviceForm && (
                    <form
                      aria-label={serviceForm.mode === 'create' ? 'Log service' : 'Edit service'}
                      className="max-w-md space-y-3 rounded border border-white/10 p-3"
                      onSubmit={(e) => { e.preventDefault(); submitServiceForm(); }}
                    >
                      <h3 className="text-sm font-semibold text-gray-100">{serviceForm.mode === 'create' ? 'Log service' : 'Edit service'}</h3>
                      {serviceFormError && <p role="alert" className="text-xs text-rose-300">{serviceFormError}</p>}
                      <label className="block text-xs text-gray-300">Service type
                        <input aria-label="Service type" placeholder="e.g. Oil change" value={serviceForm.serviceType} onChange={(e) => setServiceForm({ ...serviceForm, serviceType: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <label className="block text-xs text-gray-300">Cost ($)
                        <input aria-label="Cost ($)" inputMode="decimal" value={serviceForm.cost} onChange={(e) => setServiceForm({ ...serviceForm, cost: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <label className="block text-xs text-gray-300">Odometer
                        <input aria-label="Odometer" inputMode="numeric" value={serviceForm.odometer} onChange={(e) => setServiceForm({ ...serviceForm, odometer: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <label className="block text-xs text-gray-300">Shop
                        <input aria-label="Shop" value={serviceForm.shop} onChange={(e) => setServiceForm({ ...serviceForm, shop: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <div className="flex gap-2">
                        <button type="submit" className="px-3 py-1.5 text-xs rounded bg-sky-500 text-white font-semibold hover:bg-sky-400">{serviceForm.mode === 'create' ? 'Save service' : 'Save changes'}</button>
                        <button type="button" onClick={() => { setServiceForm(null); setServiceFormError(null); }} className="px-3 py-1.5 text-xs rounded border border-white/15 text-gray-300 hover:bg-white/5">Cancel</button>
                      </div>
                    </form>
                  )}
                  {service.length === 0 ? <Empty icon={Wrench} label="No service records." /> : shownService.length === 0 ? <p className="text-xs text-gray-400">No service records match your search.</p> : (
                    <ul className="divide-y divide-white/5">
                      {shownService.map(sv => (
                        <li key={sv.id} className="py-2 flex items-center gap-3 group">
                          <Wrench className="w-3.5 h-3.5 text-sky-400" />
                          <div className="flex-1 min-w-0">
                            <div className="text-xs text-white">{sv.serviceType}</div>
                            <div className="text-[10px] text-gray-400">{sv.date} · {sv.odometer.toLocaleString()} mi{sv.shop && ` · ${sv.shop}`}</div>
                          </div>
                          <span className="text-xs font-mono text-white">{sv.cost > 0 ? `$${sv.cost.toFixed(2)}` : '—'}</span>
                          <button type="button" className="text-[10px] text-sky-300" onClick={() => editService(sv)}>Edit</button>
                          <StickyDeleteConfirm onConfirm={() => delService(sv.id)} armAriaLabel="Delete service" confirmAriaLabel="Confirm delete service" className="text-rose-300" armLabel={<Trash2 className="w-3 h-3" />} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* EXPENSES */}
              {tab === 'expenses' && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">${expenses?.total.toLocaleString() || 0} total</span>
                    <button onClick={logExpense} className="ml-auto px-2.5 py-1 text-xs rounded bg-sky-500 text-white font-semibold hover:bg-sky-400 inline-flex items-center gap-1"><Plus className="w-3 h-3" />Log expense</button>
                  </div>
                  {listControls('expenses')}
                  {!expenses || expenses.expenses.length === 0 ? <Empty icon={Receipt} label="No expenses logged." /> : shownExpenses.length === 0 ? <p className="text-xs text-gray-400">No expenses match your search.</p> : (
                    <ul className="divide-y divide-white/5">
                      {shownExpenses.map(e => (
                        <li key={e.id} className="py-2 flex items-center gap-3 group">
                          <span className="w-2 h-2 rounded-full" style={{ background: CAT_COLOURS[e.category] || '#6b7280' }} />
                          <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-white/5 text-gray-400 w-20 text-center">{e.category}</span>
                          <span className="text-[10px] text-gray-400 font-mono w-20">{e.date}</span>
                          <span className="flex-1 text-xs text-gray-300 truncate">{e.note}</span>
                          <span className="text-xs font-mono text-white">${e.amount.toFixed(2)}</span>
                          <button type="button" className="text-[10px] text-sky-300" onClick={() => editExpense(e)}>Edit</button>
                          <StickyDeleteConfirm onConfirm={() => delExpense(e.id)} armAriaLabel="Delete expense" confirmAriaLabel="Confirm delete expense" className="text-rose-300" armLabel={<Trash2 className="w-3 h-3" />} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* TRIPS */}
              {tab === 'trips' && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">{trips?.totalMiles || 0} mi · {trips?.businessMiles || 0} business</span>
                    <button onClick={logTrip} className="ml-auto px-2.5 py-1 text-xs rounded bg-sky-500 text-white font-semibold hover:bg-sky-400 inline-flex items-center gap-1"><Plus className="w-3 h-3" />Log trip</button>
                  </div>
                  {listControls('trips')}
                  {tripForm && (
                    <form
                      aria-label={tripForm.mode === 'create' ? 'Log trip' : 'Edit trip'}
                      className="max-w-md space-y-3 rounded border border-white/10 p-3"
                      onSubmit={(e) => { e.preventDefault(); submitTripForm(); }}
                    >
                      <h3 className="text-sm font-semibold text-gray-100">{tripForm.mode === 'create' ? 'Log trip' : 'Edit trip'}</h3>
                      {tripFormError && <p role="alert" className="text-xs text-rose-300">{tripFormError}</p>}
                      <label className="block text-xs text-gray-300">Distance (mi)
                        <input aria-label="Distance (mi)" inputMode="decimal" value={tripForm.distance} onChange={(e) => setTripForm({ ...tripForm, distance: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <label className="block text-xs text-gray-300">Purpose
                        <select aria-label="Purpose" value={tripForm.purpose} onChange={(e) => setTripForm({ ...tripForm, purpose: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white">
                          <option value="personal">personal</option>
                          <option value="business">business</option>
                          <option value="commute">commute</option>
                          <option value="other">other</option>
                        </select>
                      </label>
                      <label className="block text-xs text-gray-300">From
                        <input aria-label="From" value={tripForm.from} onChange={(e) => setTripForm({ ...tripForm, from: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <label className="block text-xs text-gray-300">To
                        <input aria-label="To" value={tripForm.to} onChange={(e) => setTripForm({ ...tripForm, to: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <div className="flex gap-2">
                        <button type="submit" className="px-3 py-1.5 text-xs rounded bg-sky-500 text-white font-semibold hover:bg-sky-400">{tripForm.mode === 'create' ? 'Save trip' : 'Save changes'}</button>
                        <button type="button" onClick={() => { setTripForm(null); setTripFormError(null); }} className="px-3 py-1.5 text-xs rounded border border-white/15 text-gray-300 hover:bg-white/5">Cancel</button>
                      </div>
                    </form>
                  )}
                  {!trips || trips.trips.length === 0 ? <Empty icon={Route} label="No trips logged." /> : shownTrips.length === 0 ? <p className="text-xs text-gray-400">No trips match your search.</p> : (
                    <ul className="divide-y divide-white/5">
                      {shownTrips.map(t => (
                        <li key={t.id} className="py-2 flex items-center gap-3 group">
                          <Route className="w-3.5 h-3.5 text-sky-400" />
                          <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-white/5 text-gray-400 w-16 text-center">{t.purpose}</span>
                          <span className="text-[10px] text-gray-400 font-mono w-20">{t.date}</span>
                          <span className="flex-1 text-xs text-gray-300 truncate">{[t.from, t.to].filter(Boolean).join(' → ') || '—'}</span>
                          <span className="text-xs font-mono text-white">{t.distance} mi</span>
                          <button type="button" className="text-[10px] text-sky-300" onClick={() => editTrip(t)}>Edit</button>
                          <StickyDeleteConfirm onConfirm={() => delTrip(t.id)} armAriaLabel="Delete trip" confirmAriaLabel="Confirm delete trip" className="text-rose-300" armLabel={<Trash2 className="w-3 h-3" />} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {/* DOCUMENTS */}
              {tab === 'documents' && (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold">{documents.length} document(s)</span>
                    <button onClick={addDoc} className="ml-auto px-2.5 py-1 text-xs rounded bg-sky-500 text-white font-semibold hover:bg-sky-400 inline-flex items-center gap-1"><Plus className="w-3 h-3" />Add document</button>
                  </div>
                  {listControls('documents')}
                  {docForm && (
                    <form
                      aria-label={docForm.mode === 'create' ? 'Add document' : 'Edit document'}
                      className="max-w-md space-y-3 rounded border border-white/10 p-3"
                      onSubmit={(e) => { e.preventDefault(); submitDocForm(); }}
                    >
                      <h3 className="text-sm font-semibold text-gray-100">{docForm.mode === 'create' ? 'Add document' : 'Edit document'}</h3>
                      {docFormError && <p role="alert" className="text-xs text-rose-300">{docFormError}</p>}
                      <label className="block text-xs text-gray-300">Kind
                        <select aria-label="Kind" value={docForm.kind} onChange={(e) => setDocForm({ ...docForm, kind: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white">
                          <option value="insurance">insurance</option>
                          <option value="registration">registration</option>
                          <option value="inspection">inspection</option>
                          <option value="warranty">warranty</option>
                          <option value="title">title</option>
                          <option value="other">other</option>
                        </select>
                      </label>
                      <label className="block text-xs text-gray-300">Title
                        <input aria-label="Title" value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <label className="block text-xs text-gray-300">Provider
                        <input aria-label="Provider" value={docForm.provider} onChange={(e) => setDocForm({ ...docForm, provider: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <label className="block text-xs text-gray-300">Expiry date
                        <input aria-label="Expiry date" type="date" value={docForm.expiryDate} onChange={(e) => setDocForm({ ...docForm, expiryDate: e.target.value })} className="mt-1 w-full px-2 py-1.5 text-sm bg-black/40 border border-white/10 rounded text-white" />
                      </label>
                      <div className="flex gap-2">
                        <button type="submit" className="px-3 py-1.5 text-xs rounded bg-sky-500 text-white font-semibold hover:bg-sky-400">{docForm.mode === 'create' ? 'Save document' : 'Save changes'}</button>
                        <button type="button" onClick={() => { setDocForm(null); setDocFormError(null); }} className="px-3 py-1.5 text-xs rounded border border-white/15 text-gray-300 hover:bg-white/5">Cancel</button>
                      </div>
                    </form>
                  )}
                  {documents.length === 0 ? <Empty icon={FileText} label="No documents." /> : shownDocuments.length === 0 ? <p className="text-xs text-gray-400">No documents match your search.</p> : (
                    <ul className="divide-y divide-white/5">
                      {shownDocuments.map(d => (
                        <li key={d.id} className="py-2 flex items-center gap-3 group">
                          <FileText className={cn('w-3.5 h-3.5', d.expired ? 'text-rose-400' : d.expiringSoon ? 'text-amber-400' : 'text-sky-400')} />
                          <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-white/5 text-gray-400 w-20 text-center">{d.kind}</span>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs text-white truncate">{d.title}</div>
                            <div className="text-[10px] text-gray-400">{d.provider}{d.expiryDate && ` · expires ${d.expiryDate}`}</div>
                          </div>
                          {d.expired && <span className="text-[9px] uppercase text-rose-300">expired</span>}
                          {d.expiringSoon && <span className="text-[9px] uppercase text-amber-300">expiring</span>}
                          <button type="button" className="text-[10px] text-sky-300" onClick={() => editDoc(d)}>Edit</button>
                          <StickyDeleteConfirm onConfirm={() => delDoc(d.id)} armAriaLabel="Delete document" confirmAriaLabel="Confirm delete document" className="text-rose-300" armLabel={<Trash2 className="w-3 h-3" />} />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded border border-white/10 bg-black/30 p-2.5">
      <div className="text-[10px] uppercase tracking-wider text-gray-400">{label}</div>
      <div className="text-lg font-mono text-white">{value}</div>
      {sub && <div className="text-[10px] text-gray-400">{sub}</div>}
    </div>
  );
}
function Empty({ icon: Icon, label }: { icon: typeof Fuel; label: string }) {
  return <div className="py-10 text-center text-xs text-gray-400"><Icon className="w-6 h-6 mx-auto mb-2 opacity-30" />{label}</div>;
}

export default GarageSection;
