'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Plus, Pill, Calendar, ShieldAlert, UserPlus, FileText, Printer, Download, Upload, Syringe, AlertTriangle } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { allergyHits } from '@/lib/health/allergy-match';
import { cn } from '@/lib/utils';
import { InlineNotice, type Notice } from './InlineNotice';
import { ageLabel } from './age';
import './cabinet/record-book.css';
import { CabinetHero, parseTimes, type CCell, type CStreak } from './cabinet/CabinetHero';
import AppointmentScheduler from './AppointmentScheduler';
import { summaryHtml, printHtml, downloadText } from './healthSummary';

/**
 * My Health — the default view. Answers "who are you keeping track of?",
 * then shows that person's day: Today's doses, what is Due soon, and their
 * Medicines. One household store: people live in healthcare, medicines in
 * pharmacy, both keyed by the same personId.
 */

export interface Person { id: string; kind: 'self' | 'dependent' | 'pet'; displayName: string; dob?: string; species?: string }
interface Dose { medId: string; medName: string; time: string; doseAmount: string; status: string }
interface Med { id: string; name: string; strength?: string | null; quantity: number; refillsRemaining: number; hasSchedule?: boolean; childWarning?: { sentence: string; source: string; advice: string } | null }
interface Refill { id: string; medId: string; medName: string; status: string; requestedAt: string }
interface Due { medId: string; name: string; daysOfSupply: number; urgency: string }
interface Appt { id: string; title: string; date: string; time: string; place?: string; status: string }
interface Allergy { id: string; allergen: string; reaction?: string; severity?: string }
interface LabelPair { drug1: string; drug2: string; sentence: string; labelName: string; labelDate: string | null }
interface LabelNoMatch { drug1: string; drug2: string; reason: string }
interface Imm { id: string; vaccine: string; administeredAt: string }
interface DueItem { id: string; name: string; status: 'due' | 'coming_up' | 'complete' | 'past_age'; note?: string; dose?: number | null; of?: number; recommendedAtMonths?: number }
interface DueResult { supported: boolean; message?: string; items: DueItem[]; source: string; scheduleYear: number; caveat: string }
interface CheckResult { interactions: LabelPair[]; noMatch: LabelNoMatch[]; disclaimer?: string }

const KIND_LABEL: Record<Person['kind'], string> = { self: 'Me', dependent: 'Someone I care for', pet: 'A pet' };

export interface MyHealthProps { onOpenChart: (personId: string) => void }

export function MyHealth({ onOpenChart }: MyHealthProps) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [personId, setPersonId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [adding, setAdding] = useState<Person['kind'] | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftDob, setDraftDob] = useState('');
  const [draftSpecies, setDraftSpecies] = useState('');

  const loadPeople = useCallback(async () => {
    try {
      const r = await lensRun<{ people: Person[] }>({ domain: 'healthcare', action: 'people-list', input: {} });
      const list = r.data?.result?.people || [];
      setPeople(list);
      setPersonId((cur) => (cur && list.some((p) => p.id === cur) ? cur : list[0]?.id ?? null));
    } catch { setNotice({ text: 'Could not load your list. Try again.', tone: 'error' }); setPeople([]); }
  }, []);
  useEffect(() => { void loadPeople(); }, [loadPeople]);

  async function addPerson(kind: Person['kind']) {
    if (kind !== 'self' && !draftName.trim()) { setNotice({ text: 'Add a name.', tone: 'error' }); return; }
    try {
      const r = await lensRun({ domain: 'healthcare', action: 'people-add', input: { kind, name: draftName, dob: draftDob || undefined, species: draftSpecies || undefined } });
      const d = r.data as { ok?: boolean; message?: string; result?: { person: Person } };
      if (d.ok === false || !d.result) { setNotice({ text: d.message || 'Could not add. Try again.', tone: 'error' }); return; }
      setAdding(null); setDraftName(''); setDraftDob(''); setDraftSpecies('');
      await loadPeople();
      setPersonId(d.result.person.id);
    } catch { setNotice({ text: 'Could not add. Try again.', tone: 'error' }); }
  }

  async function importFile(file: File) {
    try {
      if (file.size > 5_000_000) { setNotice({ text: 'That file is too large to import (5 MB at most).', tone: 'error' }); return; }
      const bundle = JSON.parse(await file.text());
      const r = await lensRun({ domain: 'healthcare', action: 'fhir-import', input: { bundle } });
      const d = r.data as { ok?: boolean; message?: string; result?: { person: Person; imported: { allergies: number; immunizations: number; medications: number; skipped: number } } };
      if (d.ok === false || !d.result) { setNotice({ text: d.message || 'Could not import that file.', tone: 'error' }); return; }
      const i = d.result.imported;
      await loadPeople(); setPersonId(d.result.person.id);
      setNotice({ text: `Added ${d.result.person.displayName}: ${i.medications} medicine${i.medications === 1 ? '' : 's'}, ${i.allergies} allerg${i.allergies === 1 ? 'y' : 'ies'}, ${i.immunizations} vaccine${i.immunizations === 1 ? '' : 's'}.${i.skipped ? ` ${i.skipped} item${i.skipped === 1 ? '' : 's'} in the file could not be read and were left out.` : ''}`, tone: 'ok' });
    } catch { setNotice({ text: 'That file is not valid JSON, so it could not be imported.', tone: 'error' }); }
  }

  if (people === null) return <div className="flex justify-center py-16 text-gray-400"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" /></div>;

  const form = adding && (
    <div className="mt-3 grid grid-cols-1 gap-2 rounded border border-white/10 p-3 sm:grid-cols-2">
      {adding !== 'self' && <input aria-label="Name" value={draftName} onChange={(e) => setDraftName(e.target.value)} placeholder={adding === 'pet' ? "Pet's name" : 'Name'} className="rounded border border-lattice-border bg-lattice-deep px-2 py-1.5 text-xs text-white sm:col-span-2" />}
      {adding !== 'self' && <input aria-label="Date of birth" type="date" value={draftDob} onChange={(e) => setDraftDob(e.target.value)} className="rounded border border-lattice-border bg-lattice-deep px-2 py-1.5 text-xs text-white" />}
      {adding === 'pet' && <input aria-label="Species" value={draftSpecies} onChange={(e) => setDraftSpecies(e.target.value)} placeholder="Species (dog, cat…)" className="rounded border border-lattice-border bg-lattice-deep px-2 py-1.5 text-xs text-white" />}
      <div className="flex justify-end gap-2 sm:col-span-2">
        <button onClick={() => setAdding(null)} className="px-3 py-1.5 text-xs text-gray-300 hover:text-white">Cancel</button>
        <button onClick={() => addPerson(adding)} className="rounded bg-cyan-500 px-3 py-1.5 text-xs font-bold text-black hover:bg-cyan-400">Save</button>
      </div>
    </div>
  );

  if (people.length === 0) {
    return (
      <section className="mx-auto max-w-xl space-y-3 py-8 text-center" aria-labelledby="mh-who">
        <InlineNotice notice={notice} onClose={() => setNotice(null)} />
        <h2 id="mh-who" className="text-xl font-semibold text-white">Who are you keeping track of?</h2>
        <p className="text-xs text-gray-400">Medicines, doses, appointments and vaccines are kept for one person at a time. You can add more later.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <button onClick={() => addPerson('self')} className="rounded border border-white/15 px-4 py-2 text-sm text-white hover:bg-white/5">Me</button>
          <button onClick={() => setAdding('dependent')} className="rounded border border-white/15 px-4 py-2 text-sm text-white hover:bg-white/5">Someone I care for</button>
          <button onClick={() => setAdding('pet')} className="rounded border border-white/15 px-4 py-2 text-sm text-white hover:bg-white/5">A pet</button>
        </div>
        {form}
      </section>
    );
  }

  const person = people.find((p) => p.id === personId) || people[0];
  return (
    <div className="space-y-4">
      <InlineNotice notice={notice} onClose={() => setNotice(null)} />
      <nav aria-label="People" className="flex items-center gap-2 overflow-x-auto pb-1 max-md:flex-nowrap md:flex-wrap [&>*]:shrink-0">
        {people.map((p) => (
          <button key={p.id} onClick={() => setPersonId(p.id)} aria-pressed={p.id === person.id}
            className={cn('rounded-full border px-3 py-1 text-xs', p.id === person.id ? 'cb-chip-on border-amber-600 bg-amber-100 text-stone-900 font-semibold' : 'border-white/15 text-gray-300 hover:text-white')}>
            {p.displayName}{p.kind === 'pet' && p.species ? ` · ${p.species}` : ''}
          </button>
        ))}
        {!people.some((p) => p.kind === 'self') && <button onClick={() => addPerson('self')} className="rounded-full border border-dashed border-white/20 px-3 py-1 text-xs text-gray-300 hover:text-white">+ Me</button>}
        <button onClick={() => setAdding('dependent')} className="inline-flex items-center gap-1 rounded-full border border-dashed border-white/20 px-3 py-1 text-xs text-gray-300 hover:text-white"><UserPlus className="h-3 w-3" />Someone I care for</button>
        <button onClick={() => setAdding('pet')} className="inline-flex items-center gap-1 rounded-full border border-dashed border-white/20 px-3 py-1 text-xs text-gray-300 hover:text-white"><Plus className="h-3 w-3" />A pet</button>
        <label className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed border-white/20 px-3 py-1 text-xs text-gray-300 hover:text-white">
          <Upload className="h-3 w-3" />Import a FHIR file
          <input type="file" accept=".json,application/json,application/fhir+json" className="sr-only" aria-label="Import a FHIR file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f); }} />
        </label>
      </nav>
      {form}
      <PersonDay key={person.id} person={person} onOpenChart={onOpenChart} onNotice={setNotice} onRemoved={() => { setPersonId(null); void loadPeople(); }} />
    </div>
  );
}

function PersonDay({ person, onOpenChart, onNotice, onRemoved }: { person: Person; onOpenChart: (id: string) => void; onNotice: (n: Notice) => void; onRemoved?: () => void }) {
  const [confirmRemove, setConfirmRemove] = useState(false);
  const removePerson = async () => {
    setConfirmRemove(false);
    try {
      const r = await lensRun({ domain: 'healthcare', action: 'people-delete', input: { id: person.id } });
      const d = r.data as { ok?: boolean; message?: string; error?: string; result?: { ok?: boolean; message?: string; error?: string } } | undefined;
      if (!d?.ok || d.result?.ok === false) { onNotice({ text: d?.result?.message || d?.message || `${person.displayName} was not removed. Try again.`, tone: 'error' }); return; }
      onNotice({ text: `Removed ${person.displayName} and their records.`, tone: 'ok' });
      onRemoved?.();
    } catch { onNotice({ text: `${person.displayName} was not removed. Try again.`, tone: 'error' }); }
  };
  const [doses, setDoses] = useState<Dose[]>([]);
  const [meds, setMeds] = useState<Med[]>([]);
  const [refills, setRefills] = useState<Refill[]>([]);
  const [due, setDue] = useState<Due[]>([]);
  const [appts, setAppts] = useState<Appt[]>([]);
  const [loading, setLoading] = useState(true);
  const [cal, setCal] = useState<CCell[]>([]);
  const [streak, setStreak] = useState<CStreak | null>(null);
  const [imms, setImms] = useState<Imm[]>([]);
  const [vdue, setVdue] = useState<DueResult | null>(null);
  const [vName, setVName] = useState('');
  const [vDate, setVDate] = useState('');
  const [editVac, setEditVac] = useState<{ id: string; date: string } | null>(null);
  const [delVac, setDelVac] = useState<string | null>(null);
  const [tookKey, setTookKey] = useState<string | null>(null);
  const [failKey, setFailKey] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ key: string; medId: string; doseId: string } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (undoTimer.current) clearTimeout(undoTimer.current); }, []);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  // Allergies live on the person's own page: a parent records them where the
  // child's medicines are, and every medicine is checked against them.
  const [allergies, setAllergies] = useState<Allergy[]>([]);
  const [nkdaAt, setNkdaAt] = useState<string | null>(null);
  // A list that didn't load must not read as "none recorded": the medicines weren't checked.
  const [allergiesFailed, setAllergiesFailed] = useState(false);
  const [aForm, setAForm] = useState({ allergen: '', reaction: '', severity: 'moderate' });
  const pid = person.id;

  const load = useCallback(async () => {
    try {
      const [t, m, r, d, a, vi, vd, ca, st] = await Promise.all([
        lensRun<{ doses: Dose[] }>('pharmacy', 'today-doses', { personId: pid }),
        lensRun<{ medications: Med[] }>('pharmacy', 'med-list', { personId: pid }),
        lensRun<{ refills: Refill[] }>('pharmacy', 'refill-list', { personId: pid }),
        lensRun<{ due: Due[] }>('pharmacy', 'refills-due', { personId: pid }),
        lensRun<{ appointments: Appt[] }>({ domain: 'healthcare', action: 'appointment-list', input: { status: 'upcoming', personId: pid } }),
        lensRun<{ immunizations: Imm[] }>({ domain: 'healthcare', action: 'immunizations-list', input: { patientId: pid } }),
        lensRun<DueResult>({ domain: 'healthcare', action: 'vaccines-due', input: { patientId: pid } }),
        lensRun<{ cells: CCell[] }>('pharmacy', 'adherence-calendar', { personId: pid, days: 30 }),
        lensRun<CStreak>('pharmacy', 'adherence-streak', { personId: pid }),
      ]);
      const al = await lensRun<{ allergies: Allergy[]; nkda: { at: string } | null }>({ domain: 'healthcare', action: 'allergies-list', input: { patientId: pid } }).catch(() => null);
      const alOk = Array.isArray(al?.data?.result?.allergies);
      setAllergiesFailed(!alOk);
      setAllergies(al?.data?.result?.allergies || []); setNkdaAt(al?.data?.result?.nkda?.at || null);
      setCal(ca.data?.result?.cells || []); setStreak(st.data?.result || null);
      setImms(vi.data?.result?.immunizations || []); setVdue(vd.data?.result || null);
      setDoses(t.data?.result?.doses || []); setMeds(m.data?.result?.medications || []);
      setRefills(r.data?.result?.refills || []); setDue(d.data?.result?.due || []);
      setAppts(a.data?.result?.appointments || []);
    } catch { onNotice({ text: 'Could not load this person. Try again.', tone: 'error' }); }
    finally { setLoading(false); }
  }, [pid, onNotice]);
  useEffect(() => { void load(); }, [load]);

  async function run(domain: string, action: string, input: Record<string, unknown>, okText?: string) {
    try {
      const r = await lensRun(domain, action, input);
      const d = r.data as { ok?: boolean; error?: string; message?: string };
      if (d?.ok === false) { onNotice({ text: d.message || d.error || 'That did not work.', tone: 'error' }); return false; }
      if (okText) onNotice({ text: okText, tone: 'ok' });
      await load();
      return true;
    } catch { onNotice({ text: 'That did not work. Try again.', tone: 'error' }); return false; }
  }

  // A dose counts only once the server says so: the bottle moves after ok, a failure shakes the row.
  async function logDose(d: Dose, status: 'taken' | 'skipped') {
    const key = `${d.medId}-${d.time}`;
    setFailKey(null);
    try {
      const r = await lensRun('pharmacy', 'dose-log', { medId: d.medId, scheduledTime: d.time, status });
      const res = r.data as { ok?: boolean; error?: string; result?: { dose: { id: string } } };
      if (res?.ok === false || !res.result) { setFailKey(key); onNotice({ text: res?.error || 'That dose was not saved. Try again.', tone: 'error' }); return; }
      if (status === 'taken') setTookKey(key);
      setUndo({ key, medId: d.medId, doseId: res.result.dose.id });
      if (undoTimer.current) clearTimeout(undoTimer.current);
      undoTimer.current = setTimeout(() => setUndo(null), 10_000);
      await load();
    } catch { setFailKey(key); onNotice({ text: 'That dose was not saved. Try again.', tone: 'error' }); }
  }
  async function undoDose() {
    if (!undo) return;
    const u = undo; setUndo(null); setTookKey(null);
    await run('pharmacy', 'dose-undo', { medId: u.medId, id: u.doseId });
  }

  async function addMed(name: string, strength: string, timesText: string, quantity = 0): Promise<boolean> {
    const names = [...meds.map((m) => m.name), name.trim()];
    const times = parseTimes(timesText);
    let newId: string | null = null;
    try {
      const r = await lensRun('pharmacy', 'med-add', { name, strength, quantity, personId: pid });
      const d = r.data as { ok?: boolean; error?: string; message?: string; result?: { medication?: { id?: string } } };
      if (d?.ok === false) { onNotice({ text: d.message || d.error || 'That did not work.', tone: 'error' }); return false; }
      newId = d?.result?.medication?.id || null;
    } catch { onNotice({ text: 'That did not work. Try again.', tone: 'error' }); return false; }
    if (newId && times.length) {
      const ok = await run('pharmacy', 'schedule-set', { medId: newId, times });
      if (!ok) onNotice({ text: 'Medicine added, but the times were not saved. Pick the bottle and set them.', tone: 'error' });
    } else await load();
    setCheck(null);
    const clash = allergyHits([name.trim()], allergies);
    if (clash.length) onNotice({ text: `Review with a pharmacist before giving it: ${clash[0].why}`, tone: 'error' });
    if (names.length >= 2) void checkList(names); // every new medicine is checked against the rest of the list
    return true;
  }

  const checkRef = useRef<HTMLDivElement | null>(null);
  async function checkList(names: string[] = meds.map((m) => m.name)) {
    setChecking(true); setCheck(null);
    try {
      const r = await lensRun('pharmacy', 'drugInteractionCheck', { medications: names });
      const d = r.data as { ok?: boolean; error?: string; result?: CheckResult };
      if (d?.ok === false || !d.result) onNotice({ text: d?.error || 'Could not read the FDA labels. Try again.', tone: 'error' });
      else { setCheck(d.result); requestAnimationFrame(() => { checkRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); checkRef.current?.focus({ preventScroll: true }); }); }
    } catch { onNotice({ text: 'Could not read the FDA labels. Try again.', tone: 'error' }); }
    finally { setChecking(false); }
  }

  async function printSummary() {
    try {
      const [al, im] = await Promise.all([
        lensRun<{ allergies: Array<{ allergen: string; severity?: string; reaction?: string }>; nkda: { at: string } | null }>({ domain: 'healthcare', action: 'allergies-list', input: { patientId: pid } }),
        lensRun<{ immunizations: Array<{ vaccine: string; administeredAt?: string }> }>({ domain: 'healthcare', action: 'immunizations-list', input: { patientId: pid } }),
      ]);
      printHtml(summaryHtml({
        name: person.displayName, kindLabel: KIND_LABEL[person.kind], dob: person.dob,
        allergies: al.data?.result?.allergies || [], nkdaAt: al.data?.result?.nkda?.at || null,
        medicines: meds, vaccines: im.data?.result?.immunizations || [], appointments: appts,
        printedOn: new Date().toLocaleDateString(),
      }));
    } catch { onNotice({ text: 'Could not build the summary. Try again.', tone: 'error' }); }
  }

  async function downloadFhir() {
    try {
      const r = await lensRun({ domain: 'healthcare', action: 'fhir-export', input: { patientId: pid } });
      const d = r.data as { ok?: boolean; result?: { bundle: unknown } };
      if (d.ok === false || !d.result) { onNotice({ text: 'Could not build the file. Try again.', tone: 'error' }); return; }
      downloadText(`${person.displayName.replace(/[^A-Za-z0-9]+/g, '-')}-health.fhir.json`, JSON.stringify(d.result.bundle, null, 2), 'application/fhir+json');
    } catch { onNotice({ text: 'Could not build the file. Try again.', tone: 'error' }); }
  }

  if (loading) return <div className="flex justify-center py-10 text-gray-400"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading" /></div>;
  const open = (medId: string) => refills.find((r) => r.medId === medId && ['requested', 'processing'].includes(r.status));
  const sec = 'cbr';
  const h = '';

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <header id="mh-person" className="flex scroll-mt-4 flex-wrap items-center gap-3 lg:col-span-2">
        <h2 className="text-[1.75rem] leading-tight font-semibold text-white">{person.displayName}</h2>
        <span className="text-xs text-gray-400">{KIND_LABEL[person.kind]}{person.dob ? ` · ${ageLabel(person.dob)}` : ''}</span>
        <div className="ml-auto flex flex-wrap gap-2">
          <button onClick={printSummary} className="inline-flex items-center gap-1 rounded border border-white/15 px-2.5 py-1 text-xs text-gray-200 hover:text-white"><Printer className="h-3 w-3" />Print summary</button>
          <button onClick={downloadFhir} className="inline-flex items-center gap-1 rounded border border-white/15 px-2.5 py-1 text-xs text-gray-200 hover:text-white"><Download className="h-3 w-3" />Download FHIR file</button>
          <button onClick={() => onOpenChart(pid)} className="inline-flex items-center gap-1 rounded border border-white/15 px-2.5 py-1 text-xs text-gray-200 hover:text-white"><FileText className="h-3 w-3" />Open chart</button>
          {person.kind !== 'self' && (!confirmRemove
            ? <button onClick={() => setConfirmRemove(true)} className="rounded border border-white/15 px-2.5 py-1 text-xs text-gray-300 hover:text-red-300">Remove {person.displayName}</button>
            : <span role="group" aria-label={`Remove ${person.displayName}?`} className="inline-flex items-center gap-2 text-xs text-gray-300">Remove {person.displayName} and all their medicines, vaccines and records?
                <button onClick={() => void removePerson()} className="rounded bg-red-700/40 px-2 py-1 text-red-100 hover:bg-red-700/60">Remove</button>
                <button onClick={() => setConfirmRemove(false)} className="text-gray-300 hover:text-white">Keep</button>
              </span>)}
        </div>
      </header>

      <div className="lg:col-span-2">
        <CabinetHero personName={person.displayName} isSelf={person.kind === 'self'} meds={meds} doses={doses} due={due} refills={refills}
          cal={cal} streak={streak} tookKey={tookKey} failKey={failKey} undoKey={undo?.key ?? null} checking={checking}
          onLog={logDose} onUndo={undoDose} onAddMed={addMed}
          onSetTimes={(medId, times) => run('pharmacy', 'schedule-set', { medId, times }, 'Times saved.')}
          onRefill={(m) => run('pharmacy', 'refill-request', { medId: m.id }, `Refill requested for ${m.name}. Call your pharmacy to confirm; this app does not send it.`)}
          onCancelRefill={(id) => run('pharmacy', 'refill-update', { id, status: 'cancelled' }, 'Refill request cancelled.')}
          onCheckList={() => checkList()} onNotice={(text) => onNotice({ text, tone: 'error' })} />
        {meds.filter((m) => m.childWarning).map((m) => (
          <div key={m.id} role="alert" className="mt-3 rounded border border-amber-700/50 bg-amber-950/30 p-2 text-xs text-amber-100">
            <strong>{m.name} and {person.displayName}&apos;s age:</strong> The label says: &ldquo;{m.childWarning?.sentence}&rdquo; {m.childWarning?.advice}
            <span className="mt-1 block text-[11px] opacity-80">{m.childWarning?.source}</span>
          </div>
        ))}
        {allergyHits(meds.map((m) => m.name), allergies).map((hit, i) => (
          <div key={`al-${i}`} role="alert" data-testid="mh-allergy-hit" className="mt-3 rounded border border-amber-700/50 bg-amber-950/30 p-2 text-xs text-amber-100">
            <strong>Review with a pharmacist:</strong> {hit.why} A name check can miss a reaction, so ask before giving it.
          </div>
        ))}
        {check && (
          <div ref={checkRef} tabIndex={-1} className="mt-3 space-y-2 outline-none" aria-live="polite" aria-label="What the labels say about your list">
            <p className="text-sm font-semibold">{check.interactions.length ? `${check.interactions.length} ${check.interactions.length === 1 ? 'pair' : 'pairs'} to review with a pharmacist` : 'No interactions found on the labels for this list'}</p>
            {check.interactions.map((ix, i) => (
              <div key={i} className="rounded border border-amber-700/50 bg-amber-950/30 p-2 text-xs text-amber-100">
                <strong>Review with a pharmacist:</strong> {ix.drug1} + {ix.drug2}. The {ix.labelName} label says: &ldquo;{ix.sentence}&rdquo;{ix.labelDate ? ` (label dated ${ix.labelDate})` : ''}
              </div>
            ))}
            {check.noMatch.map((n, i) => <p key={i} className="text-xs text-gray-400">{n.drug1} + {n.drug2}: no match found in the label text. That is not proof they are safe together.</p>)}
            <p className="text-[10px] italic text-gray-400">{check.disclaimer || 'Not medical advice. Ask a pharmacist or doctor.'}</p>
          </div>
        )}
      </div>

      <section className={cn(sec, 'cbr-due')} aria-labelledby="mh-due">
        <h3 id="mh-due" className={h}><Calendar className="h-3.5 w-3.5" />Due soon</h3>
        {due.length === 0 && appts.length === 0 ? <p className="text-xs text-gray-400">No refills running low and no appointments on your list.</p> : (
          <ul className="space-y-1.5 text-sm">
            {due.map((x) => <li key={x.medId} className="text-gray-200">{x.name}: about {x.daysOfSupply} day{x.daysOfSupply === 1 ? '' : 's'} left{x.urgency === 'critical' ? ' — order a refill now' : ''}</li>)}
            {appts.slice(0, 5).map((a) => <li key={a.id} className="text-gray-200">{a.title} · {a.date} at {a.time}{a.place ? ` · ${a.place}` : ''}</li>)}
          </ul>
        )}
      </section>

      <section id="mh-allergies" className={cn(sec, 'scroll-mt-4')} aria-labelledby="mh-allergies-h">
        <h3 id="mh-allergies-h" className={h}><AlertTriangle className="h-3.5 w-3.5" />Allergies</h3>
        {allergiesFailed ? (
          <p role="alert" className="text-xs text-amber-200">Allergies could not be loaded, so medicines have not been checked against them. <button onClick={() => void load()} className="underline hover:text-white">Try again</button></p>
        ) : allergies.length === 0 ? (
          nkdaAt
            ? <p className="text-xs text-gray-300">No known allergies, recorded {nkdaAt.slice(0, 10)}. <button onClick={() => run('healthcare', 'allergies-nkda-clear', { patientId: pid })} className="text-gray-400 underline hover:text-white">Undo</button></p>
            : <p className="text-xs text-gray-400">Allergies not recorded yet. That does not mean there are none.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {allergies.map((a) => (
              <li key={a.id} className="flex items-center gap-2 text-gray-100">
                <span className="flex-1">{a.allergen}{a.reaction ? ` — ${a.reaction}` : ''}{a.severity ? <span className="ml-1 text-xs text-amber-200">({a.severity.replace('_', '-')})</span> : null}</span>
                <button onClick={() => run('healthcare', 'allergies-delete', { id: a.id }, 'Allergy removed.')} className="text-xs text-gray-400 hover:text-red-300" aria-label={`Remove allergy to ${a.allergen}`}>Remove</button>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <input aria-label="Allergic to" value={aForm.allergen} onChange={(e) => setAForm({ ...aForm, allergen: e.target.value })} placeholder="Allergic to (penicillin, peanuts…)" className="min-w-0 flex-1 rounded border border-lattice-border bg-lattice-deep px-2 py-1.5 text-xs text-white" />
          <input aria-label="Reaction" value={aForm.reaction} onChange={(e) => setAForm({ ...aForm, reaction: e.target.value })} placeholder="Reaction (hives…)" className="min-w-0 flex-1 rounded border border-lattice-border bg-lattice-deep px-2 py-1.5 text-xs text-white" />
          <select aria-label="Severity" value={aForm.severity} onChange={(e) => setAForm({ ...aForm, severity: e.target.value })} className="rounded border border-lattice-border bg-lattice-deep px-2 py-1.5 text-xs text-white">
            <option value="mild">Mild</option><option value="moderate">Moderate</option><option value="severe">Severe</option><option value="life_threatening">Life-threatening</option>
          </select>
          <button onClick={async () => { if (!aForm.allergen.trim()) { onNotice({ text: 'Say what the allergy is to.', tone: 'error' }); return; } if (await run('healthcare', 'allergies-add', { patientId: pid, allergen: aForm.allergen.trim(), reaction: aForm.reaction.trim(), severity: aForm.severity }, 'Allergy recorded.')) setAForm({ allergen: '', reaction: '', severity: 'moderate' }); }} className="rounded bg-cyan-500 px-3 py-1.5 text-xs font-bold text-black hover:bg-cyan-400">Record allergy</button>
          {!allergiesFailed && allergies.length === 0 && !nkdaAt && (
            <button onClick={() => run('healthcare', 'allergies-nkda-set', { patientId: pid }, 'Recorded: no known allergies.')} className="rounded border border-white/15 px-3 py-1.5 text-xs text-gray-200 hover:text-white">No known allergies</button>
          )}
        </div>
      </section>

      <section id="mh-vax" className={cn(sec, 'cbr-vax lg:col-span-2 scroll-mt-4')} aria-labelledby="mh-vax-h">
        <h3 id="mh-vax-h" className={h}><Syringe className="h-3.5 w-3.5" />Vaccines</h3>
        {vdue && !vdue.supported && <p className="mb-2 text-xs text-gray-400">{vdue.message}</p>}
        {vdue?.supported && (
          <div className="mb-3">
            {vdue.items.filter((i) => i.status !== 'complete').length === 0
              ? <p className="text-xs text-gray-300">Nothing on the routine schedule looks due from what is recorded.</p>
              : <ul className="space-y-1 text-sm">
                  {vdue.items.filter((i) => i.status !== 'complete').map((i) => (
                    <li key={i.id} className="text-gray-100">
                      <span className="mr-2 rounded border border-amber-700/50 bg-amber-950/30 px-1.5 py-0.5 text-[10px] uppercase text-amber-200">{i.status === 'due' ? 'Due' : i.status === 'past_age' ? 'Past the routine age' : 'Coming up'}</span>
                      {i.name}{i.dose && i.of ? ` — dose ${i.dose} of ${i.of}` : ''}
                      {i.note && <span className="block text-xs text-gray-400">{i.note}</span>}
                    </li>
                  ))}
                </ul>}
            <p className="mt-2 text-[10px] italic text-gray-400">Source: {vdue.source}, {vdue.scheduleYear} schedule. A missing record is not proof a dose was never given. {vdue.caveat}</p>
          </div>
        )}
        {imms.length === 0 ? <p className="text-xs text-gray-400">No vaccines recorded yet.</p> : (
          <ul className="divide-y divide-white/5 text-sm">
            {imms.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center gap-3 py-1.5">
                <span className="cbr-seal" aria-hidden="true">{"\u2019" + (v.administeredAt || "").slice(2, 4)}</span><span className="flex-1 text-white">{v.vaccine}</span>
                {editVac?.id === v.id ? (
                  <span className="inline-flex items-center gap-2">
                    <input aria-label="Date given" type="date" value={editVac.date} onChange={(e) => setEditVac({ id: v.id, date: e.target.value })} className="rounded border border-lattice-border bg-lattice-deep px-2 py-1 text-xs text-white" />
                    <button onClick={async () => { if (await run('healthcare', 'immunizations-update', { id: v.id, administeredAt: editVac.date }, 'Vaccine date updated.')) setEditVac(null); }} className="text-xs text-cyan-200 hover:text-white">Save</button>
                    <button onClick={() => setEditVac(null)} className="text-xs text-gray-400 hover:text-white">Cancel</button>
                  </span>
                ) : delVac === v.id ? (
                  <span className="inline-flex items-center gap-2 text-xs"><span className="text-gray-300">Delete this record?</span>
                    <button onClick={async () => { await run('healthcare', 'immunizations-delete', { id: v.id }); setDelVac(null); }} className="text-red-300 hover:text-red-200">Yes, delete</button>
                    <button onClick={() => setDelVac(null)} className="text-gray-400 hover:text-white">Keep</button></span>
                ) : (
                  <span className="inline-flex items-center gap-3 text-xs"><span className="text-gray-400">{v.administeredAt}</span>
                    <button onClick={() => setEditVac({ id: v.id, date: v.administeredAt })} className="text-gray-300 hover:text-white">Edit</button>
                    <button onClick={() => setDelVac(v.id)} className="text-gray-300 hover:text-red-300">Delete</button></span>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <input aria-label="Vaccine name" value={vName} onChange={(e) => setVName(e.target.value)} placeholder="Vaccine (MMR, Tdap…)" className="min-w-0 flex-1 rounded border border-lattice-border bg-lattice-deep px-2 py-1.5 text-xs text-white" />
          <input aria-label="Vaccine date" type="date" value={vDate} onChange={(e) => setVDate(e.target.value)} className="rounded border border-lattice-border bg-lattice-deep px-2 py-1.5 text-xs text-white" />
          <button onClick={async () => { if (!vName.trim() || !vDate) { onNotice({ text: 'Add the vaccine and the date it was given.', tone: 'error' }); return; } if (await run('healthcare', 'immunizations-add', { patientId: pid, vaccine: vName, administeredAt: vDate })) { setVName(''); setVDate(''); } }} className="rounded bg-cyan-500 px-3 py-1.5 text-xs font-bold text-black hover:bg-cyan-400">Record vaccine</button>
        </div>
      </section>
      <section id="mh-appts" className="cbr scroll-mt-4 lg:col-span-2" aria-label="Appointments">
        <AppointmentScheduler personId={pid} />
      </section>
    </div>
  );
}

export default MyHealth;
