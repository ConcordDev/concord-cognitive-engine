'use client';

// First run ("Who lives here?"), the move checklist, and the household export/import box.
import { useRef, useState } from 'react';
import { buildMoveChecklist, type Tenure } from './moveChecklist';
import { buildHouseholdExport, parseHouseholdExport, planImport, EXPORT_TYPES, type ExportType, type HouseJobRecord } from './householdExport';

type Creator = (input: { title: string; data: Record<string, unknown>; meta?: { status?: string } }) => Promise<unknown>;
const field = 'w-full min-h-[44px] rounded-lg border px-3 py-2 text-base';
const primary = 'min-h-[44px] rounded-lg bg-[#C8321F] px-4 py-2 font-medium text-white';
const quiet = 'min-h-[44px] rounded-lg border border-[#A9C9BA] bg-white px-4 py-2 text-[#1C1C1A]';

export function WhoLivesHere({ onCreatePerson, onStarterJobs, onDone }: {
  onCreatePerson: (name: string) => Promise<unknown>; onStarterJobs: (tenure: Tenure) => Promise<unknown>; onDone: () => void;
}) {
  const [names, setNames] = useState(['', '']);
  const [tenure, setTenure] = useState<Tenure>('renting');
  const [starter, setStarter] = useState(true);
  const [busy, setBusy] = useState(false);
  const filled = names.map((n) => n.trim()).filter(Boolean);
  const go = async () => {
    setBusy(true);
    try {
      for (const n of filled) await onCreatePerson(n);
      if (starter) await onStarterJobs(tenure);
      onDone();
    } finally { setBusy(false); }
  };
  return (
    <section aria-labelledby="wlh" className="rounded-xl border border-[#A9C9BA] bg-[#FBF6EA] p-4 space-y-3" data-testid="who-lives-here">
      <h3 id="wlh">Who lives here?</h3>
      <p className="text-[#4F5A54]">Add everyone who shares the place. You can change any of it later.</p>
      {names.map((n, i) => (
        <input key={i} aria-label={`Person ${i + 1} name`} className={field} value={n} placeholder="Name" maxLength={80}
          onChange={(e) => setNames((p) => p.map((x, j) => (j === i ? e.target.value : x)))} />
      ))}
      <button type="button" className={quiet} onClick={() => setNames((p) => (p.length < 10 ? [...p, ''] : p))}>Add another person</button>
      <fieldset className="space-y-1">
        <legend className="font-medium">Do you rent or own?</legend>
        <label className="mr-4"><input type="radio" name="tenure" checked={tenure === 'renting'} onChange={() => setTenure('renting')} /> Rent</label>
        <label><input type="radio" name="tenure" checked={tenure === 'owning'} onChange={() => setTenure('owning')} /> Own</label>
      </fieldset>
      <label className="block"><input type="checkbox" checked={starter} onChange={(e) => setStarter(e.target.checked)} /> Start my house jobs list with the usual checks (smoke alarms, filters, and so on)</label>
      <div className="flex gap-2">
        <button type="button" className={primary} disabled={busy || filled.length === 0} onClick={go}>{busy ? 'Setting up…' : 'Set up my household'}</button>
        <button type="button" className={quiet} onClick={onDone}>Skip for now</button>
      </div>
    </section>
  );
}

export function starterJobsFor(tenure: Tenure, today: string): HouseJobRecord[] {
  const base: HouseJobRecord[] = [
    { task: 'Test the smoke alarms', intervalDays: 30, dueDate: today, area: 'Whole house' },
    { task: 'Replace the heating and cooling filter', intervalDays: 90, dueDate: today, area: 'Whole house' },
    { task: 'Check the fire extinguisher', intervalDays: 365, dueDate: today, area: 'Kitchen' },
  ];
  if (tenure === 'owning') base.push({ task: 'Clear the gutters', intervalDays: 180, dueDate: today, area: 'Outside', season: 'fall' }, { task: 'Service the furnace or boiler', intervalDays: 365, dueDate: today, area: 'Utility', season: 'fall' });
  return base;
}

export function MoveChecklistCard({ onCreateEvents }: { onCreateEvents: (items: { title: string; date: string; note: string }[]) => Promise<number> }) {
  const [date, setDate] = useState('');
  const [tenure, setTenure] = useState<Tenure>('renting');
  const [msg, setMsg] = useState('');
  const items = buildMoveChecklist(date, tenure);
  return (
    <section aria-labelledby="mvc" className="rounded-xl border border-[#A9C9BA] bg-[#FBF6EA] p-4 space-y-3" data-testid="move-checklist">
      <h3 id="mvc">Moving?</h3>
      <p className="text-[#4F5A54]">Pick the day you get the keys. Each step lands on your calendar on the day it is due.</p>
      <label className="block">Move day <input type="date" className={field} value={date} onChange={(e) => setDate(e.target.value)} /></label>
      <label className="block">I am <select className={field} value={tenure} onChange={(e) => setTenure(e.target.value as Tenure)}>
        <option value="renting">renting</option><option value="owning">owning</option></select></label>
      {items.length > 0 && <ul className="space-y-1">{items.map((i) => <li key={i.title}><time className="font-mono">{i.date}</time> {i.title}</li>)}</ul>}
      <button type="button" className={primary} disabled={items.length === 0}
        onClick={async () => { const n = await onCreateEvents(items); setMsg(`Added ${n} steps to your calendar.`); }}>Add to my calendar</button>
      <p role="status" className="text-[#1E6B45]">{msg}</p>
    </section>
  );
}

export function ExportBox({ byType, houseJobs, creators, onImportJobs }: {
  byType: Partial<Record<ExportType, { title: string; data: unknown; meta?: { status?: string } }[]>>;
  houseJobs: HouseJobRecord[]; creators: Partial<Record<ExportType, Creator>>;
  onImportJobs: (jobs: HouseJobRecord[]) => Promise<unknown>;
}) {
  const [msg, setMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const doExport = () => {
    const out = buildHouseholdExport(byType, houseJobs);
    const url = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `household-${out.exportedAt.slice(0, 10)}.json`; a.click();
    URL.revokeObjectURL(url);
    setMsg('Saved your household to a file.');
  };
  const doImport = async (f: File) => {
    const parsed = parseHouseholdExport(await f.text());
    if (!parsed.ok) { setMsg(parsed.error); return; }
    const plan = planImport(parsed.value, byType);
    let made = 0;
    for (const { type, record } of plan.toCreate) {
      const c = creators[type]; if (!c) continue;
      await c({ title: record.title, data: record.data, meta: record.status ? { status: record.status } : undefined }); made += 1;
    }
    if (parsed.value.houseJobs.length) await onImportJobs(parsed.value.houseJobs);
    setMsg(`Added ${made} things. Skipped ${plan.skipped} that were already here.`);
  };
  return (
    <section aria-labelledby="exp" className="rounded-xl border border-[#A9C9BA] bg-[#FBF6EA] p-4 space-y-3" data-testid="household-export">
      <h3 id="exp">Take your household with you</h3>
      <p className="text-[#4F5A54]">One file with {EXPORT_TYPES.length} kinds of things: people, pets, chores, meals, events, bills, contacts and house jobs.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quiet} onClick={doExport}>Export household</button>
        <button type="button" className={quiet} onClick={() => file.current?.click()}>Import household</button>
        <input ref={file} type="file" accept="application/json" className="hidden" aria-label="Household file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void doImport(f); e.target.value = ''; }} />
      </div>
      <p role="status">{msg}</p>
    </section>
  );
}
