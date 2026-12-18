'use client';

import { useId, useMemo, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Bottle } from './Bottle';
import './cabinet-hero.css';

/**
 * The Cabinet: the Healthcare lens's own surface. A walnut cabinet holding the
 * person's real medicines as bottles (fill level = days of supply from the
 * pharmacy record, cap lights up when a dose is waiting), a day dial with each
 * dose where it falls in the day, the dose cards you act on, and a thirty-day
 * rail built from the dose log. Nothing here is decorative data: every mark is a
 * pharmacy.* result. A dose only counts after the server says so.
 */

export interface CMed { id: string; name: string; strength?: string | null; quantity: number; refillsRemaining: number; hasSchedule?: boolean }
export interface CDose { medId: string; medName: string; time: string; doseAmount: string; status: string }
export interface CDue { medId: string; name: string; daysOfSupply: number; urgency: string }
export interface CRefill { id: string; medId: string; status: string }
export interface CCell { date: string; scheduled: number; taken: number; status: string }
export interface CStreak { currentStreak: number; bestStreak: number }

export function parseTimes(text: string): string[] {
  return text.split(/[\s,;]+/).map((t) => t.trim()).filter((t) => /^\d{1,2}:\d{2}$/.test(t))
    .map((t) => { const [h, m] = t.split(':'); return `${h.padStart(2, '0')}:${m}`; })
    .filter((t) => +t.slice(0, 2) < 24 && +t.slice(3) < 60);
}
const mins = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);

/** A point on the day arc: 00:00 at the left foot, noon at the crown, 24:00 at the right foot. */
function arcPoint(minutes: number) {
  const f = Math.min(1, Math.max(0, minutes / 1440));
  return { x: 160 - 140 * Math.cos(Math.PI * f), y: 104 - 86 * Math.sin(Math.PI * f) };
}

export interface CabinetHeroProps {
  personName: string; isSelf: boolean;
  meds: CMed[]; doses: CDose[]; due: CDue[]; refills: CRefill[];
  cal: CCell[]; streak: CStreak | null;
  tookKey: string | null; failKey: string | null; undoKey: string | null;
  checking: boolean;
  onLog: (d: CDose, status: 'taken' | 'skipped') => void;
  onUndo: () => void;
  onAddMed: (name: string, strength: string, timesText: string, quantity: number) => Promise<boolean>;
  onSetTimes: (medId: string, times: string[]) => Promise<boolean>;
  onRefill: (m: CMed) => void;
  onCancelRefill: (refillId: string) => void;
  onCheckList: () => void;
  onNotice: (text: string) => void;
}

function MedBottle({ med, supplyDays, dosesToday, selected, onPick }: {
  med: CMed; supplyDays: number | null; dosesToday: CDose[]; selected: boolean; onPick: () => void;
}) {
  const uid = useId().replace(/:/g, '');
  const waiting = dosesToday.some((d) => d.status === 'pending');
  const allTaken = dosesToday.length > 0 && dosesToday.every((d) => d.status === 'taken');
  const fill = supplyDays == null ? (med.quantity > 0 ? 0.5 : 0.08) : Math.max(0.06, Math.min(1, supplyDays / 30)); // level = days of supply (30 d = full); half when the count has no schedule to divide by
  const low = supplyDays != null && supplyDays < 7;
  const name = med.name.length > 13 ? `${med.name.slice(0, 12)}…` : med.name;
  const bodyTop = 34, bodyH = 106;
  const fillH = bodyH * fill;
  return (
    <button type="button" onClick={onPick} aria-pressed={selected} aria-label={`${med.name}${med.strength ? ` ${med.strength}` : ''}: ${med.quantity <= 0 ? 'count not set' : supplyDays == null ? `${med.quantity} on hand` : `about ${supplyDays} days left`}${waiting ? ', a dose is waiting' : allTaken ? ', taken today' : ''}`}
      className="cbh-bottle" data-selected={selected} data-waiting={waiting} data-low={low}>
      <svg viewBox="0 0 96 150" width="96" height="150" aria-hidden="true">
        <defs>
          <linearGradient id={`g${uid}`} x1="0" x2="1"><stop offset="0" stopColor="#8a4b10" /><stop offset="0.35" stopColor="#c47a1c" /><stop offset="1" stopColor="#6b3a0c" /></linearGradient>
          <clipPath id={`c${uid}`}><rect x="14" y={bodyTop} width="68" height={bodyH} rx="14" /></clipPath>
          <pattern id={`p${uid}`} width="10" height="8" patternUnits="userSpaceOnUse"><ellipse cx="3" cy="3" rx="2.6" ry="1.5" fill="#f4e9d4" opacity="0.9" /><ellipse cx="8" cy="7" rx="2.6" ry="1.5" fill="#e8d9bb" opacity="0.8" /></pattern>
        </defs>
        <rect className="cbh-cap" x="28" y="4" width="40" height="20" rx="4" />
        <path className="cbh-cap-rib" d="M34 8v12M40 8v12M46 8v12M52 8v12M58 8v12" />
        <rect x="34" y="24" width="28" height="10" fill="#6b3a0c" />
        <rect x="14" y={bodyTop} width="68" height={bodyH} rx="14" fill={`url(#g${uid})`} />
        <g clipPath={`url(#c${uid})`}>
          <rect x="14" y={bodyTop + bodyH - fillH} width="68" height={fillH} fill={`url(#p${uid})`} />
          <rect x="14" y={bodyTop + bodyH - fillH} width="68" height="2" fill="#f4e9d4" opacity="0.55" />
        </g>
        <rect className="cbh-label" x="14" y="62" width="68" height="54" />
        <rect x="14" y="62" width="68" height="5" fill="#c47a1c" />
        <text x="48" y="84" textAnchor="middle" className="cbh-label-name">{name}</text>
        <text x="48" y="97" textAnchor="middle" className="cbh-label-sub">{med.strength || (med.quantity > 0 ? `${med.quantity} on hand` : '')}</text>
        <text x="48" y="109" textAnchor="middle" className="cbh-label-sub">{med.quantity <= 0 ? 'count not set' : supplyDays == null ? `${med.quantity} on hand` : `${supplyDays} d left`}</text>
        <path d="M22 40c-2 20-2 60 0 90" stroke="#fff" strokeOpacity="0.22" strokeWidth="4" strokeLinecap="round" fill="none" />
        {allTaken && <g><circle cx="74" cy="64" r="9" fill="#2f7d52" /><path d="M69.5 64l3 3 5-6" stroke="#fff" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" /></g>}
      </svg>
    </button>
  );
}

export function CabinetHero(p: CabinetHeroProps) {
  const [pick, setPick] = useState<string | 'new' | null>(null);
  const [timesText, setTimesText] = useState('');
  const [nName, setNName] = useState(''); const [nStrength, setNStrength] = useState(''); const [nTimes, setNTimes] = useState(''); const [nQty, setNQty] = useState('');
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const hour = now.getHours();
  const greeting = hour < 5 ? 'Still up' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const taken = p.doses.filter((d) => d.status === 'taken').length;
  const empty = p.meds.length === 0;
  const selected = pick === 'new' || (pick === null && empty) ? 'new' : pick;
  const selMed = selected && selected !== 'new' ? p.meds.find((m) => m.id === selected) || null : null;
  const dosesByMed = useMemo(() => { const m = new Map<string, CDose[]>(); for (const d of p.doses) m.set(d.medId, [...(m.get(d.medId) || []), d]); return m; }, [p.doses]);
  // Days of supply: the pharmacy record when it has one, else the count divided by today's doses. Never invented.
  const supplyOf = (id: string, qty = 0) => {
    const fromDue = p.due.find((x) => x.medId === id)?.daysOfSupply;
    if (fromDue != null) return fromDue;
    const per = (dosesByMed.get(id) || []).length;
    return qty > 0 && per > 0 ? Math.floor(qty / per) : null;
  };
  const openRefill = (id: string) => p.refills.find((r) => r.medId === id && ['requested', 'processing'].includes(r.status));
  const scored = p.cal.filter((c) => c.scheduled > 0);
  const perfect = p.cal.filter((c) => c.status === 'perfect').length;
  const shownDoses = selMed ? p.doses.filter((d) => d.medId === selMed.id) : p.doses;

  async function add() {
    if (!nName.trim()) { p.onNotice('Add the medicine name.'); return; }
    if (nTimes.trim() && !parseTimes(nTimes).length) { p.onNotice('Write times like 08:00, 20:00.'); return; }
    if (await p.onAddMed(nName, nStrength, nTimes, Math.max(0, Math.floor(+nQty || 0)))) { setNName(''); setNStrength(''); setNTimes(''); setNQty(''); setPick(null); }
  }

  return (
    <section className="cbh" aria-label="Medicine cabinet">
      <header className="cbh-top">
        <div>
          <p className="cbh-kicker">{p.isSelf ? 'Your cabinet' : `${p.personName}'s cabinet`}</p>
          <h3 className="cbh-hello">{greeting}.</h3>
          <p className="cbh-sub">
            {p.doses.length === 0 ? (empty ? 'The shelf is empty.' : 'No doses set for today.') : `${taken} of ${p.doses.length} doses taken today.`}
            {p.streak && p.streak.currentStreak > 0 ? <span className="cbh-streak"> {p.streak.currentStreak}-day streak</span> : null}
          </p>
        </div>
        <div className="cbh-dial" role="img" aria-label={`Today's doses on the day: ${taken} of ${p.doses.length} taken`}>
          <svg viewBox="0 0 320 124">
            <path d="M20 104A140 86 0 0 1 300 104" className="cbh-arc" />
            {[6, 12, 18].map((h) => { const a = arcPoint(h * 60); return <text key={h} x={a.x} y={a.y + 22} textAnchor="middle" className="cbh-tick">{h === 12 ? 'noon' : `${h}:00`}</text>; })}
            <circle className="cbh-sun" cx={arcPoint(nowMin).x} cy={arcPoint(nowMin).y} r="5" />
            {p.doses.map((d) => {
              const a = arcPoint(mins(d.time)); const late = d.status === 'pending' && mins(d.time) < nowMin;
              return <circle key={`${d.medId}-${d.time}`} cx={a.x} cy={a.y} r="7" className="cbh-dot" data-status={d.status} data-late={late} />;
            })}
          </svg>
        </div>
      </header>

      <div className="cbh-shelfwrap">
        <div className="cbh-plate"><span>Medicines</span>
          <button type="button" onClick={p.onCheckList} disabled={p.meds.length < 2 || p.checking} className="cbh-tag"><ShieldAlert className="h-3 w-3" />{p.checking ? 'Reading labels…' : 'Check my list'}</button>
        </div>
        <ul className="cbh-shelf">
          {p.meds.map((m) => (
            <li key={m.id}><MedBottle med={m} supplyDays={supplyOf(m.id, m.quantity)} dosesToday={dosesByMed.get(m.id) || []} selected={selected === m.id} onPick={() => setPick(selected === m.id ? null : m.id)} /></li>
          ))}
          <li><button type="button" className="cbh-ghost" data-selected={selected === 'new'} onClick={() => setPick(selected === 'new' && !empty ? null : 'new')} aria-label="Add a medicine"><span>+</span><small>Add a medicine</small></button></li>
        </ul>
        <div className="cbh-plank" aria-hidden="true" />
      </div>

      <div className="cbh-drawers">
        <div className="cbh-drawer">
          <div className="cbh-plate"><span>Today{selMed ? ` · ${selMed.name}` : ''}</span></div>
          {shownDoses.length === 0 ? <p className="cbh-note">{p.doses.length === 0 ? 'Nothing set for today. Pick a bottle and give it times, and its doses land here.' : 'This medicine has no dose today.'}</p> : (
            <ul className="cbh-doses">
              {shownDoses.map((d) => {
                const key = `${d.medId}-${d.time}`; const late = d.status === 'pending' && mins(d.time) < nowMin;
                return (
                  <li key={key} className={`cbh-dose ${p.failKey === key ? 'cb-shake' : ''}`} data-status={d.status} data-late={late}>
                    <span className="cbh-time">{d.time}</span>
                    <span className="cbh-dname">{d.medName}<small>{d.doseAmount}{late ? ' · was due earlier' : ''}</small></span>
                    {d.status === 'pending' ? (
                      <span className="cbh-acts">
                        <button type="button" onClick={() => p.onLog(d, 'skipped')} className="cbh-skip">Skip</button>
                        <button type="button" onClick={() => p.onLog(d, 'taken')} className="cbh-take">Take</button>
                      </span>
                    ) : (
                      <span className="cbh-done">
                        {d.status === 'taken' && <Bottle play={p.tookKey === key} />}
                        <span className={d.status === 'taken' ? 'cbh-ok' : ''}>{d.status === 'taken' ? 'Taken' : d.status === 'skipped' ? 'Skipped' : d.status}</span>
                        {p.undoKey === key && <button type="button" onClick={p.onUndo} className="cbh-undo">Undo</button>}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="cbh-drawer cbh-tray" key={selected || 'none'}>
          {selected === 'new' && (
            <>
              <div className="cbh-plate"><span>{empty ? 'Fill the first bottle' : 'New bottle'}</span></div>
              <div className="cbh-form">
                <input aria-label="Medicine name" value={nName} onChange={(e) => setNName(e.target.value)} placeholder="Medicine name" />
                <input aria-label="Strength" value={nStrength} onChange={(e) => setNStrength(e.target.value)} placeholder="Strength (500 mg)" />
                <input aria-label="Pills on hand" inputMode="numeric" value={nQty} onChange={(e) => setNQty(e.target.value.replace(/[^0-9]/g, ''))} placeholder="Pills on hand (30)" />
                <input aria-label="Times a day" value={nTimes} onChange={(e) => setNTimes(e.target.value)} placeholder="Times (08:00, 20:00)" />
                <button type="button" onClick={add} className="cbh-take">Add medicine</button>
              </div>
              <p className="cbh-note">Give it times and its doses show up on the day dial. The bottle level is days of supply (a full bottle is 30 days or more). Each new medicine is checked against the rest of the list by reading the FDA labels.</p>
            </>
          )}
          {selMed && (() => {
            const rf = openRefill(selMed.id); const sd = supplyOf(selMed.id, selMed.quantity);
            return (
              <>
                <div className="cbh-plate"><span>{selMed.name}</span></div>
                <p className="cbh-facts">
                  <b>{selMed.strength || 'No strength recorded'}</b><br />
                  {selMed.quantity > 0 ? `${selMed.quantity} on hand${sd != null ? ` · about ${sd} day${sd === 1 ? '' : 's'}` : ''}` : 'Pill count not set'} · {selMed.refillsRemaining} refill{selMed.refillsRemaining === 1 ? '' : 's'} left
                </p>
                <div className="cbh-form">
                  <input aria-label={`Times for ${selMed.name}`} value={timesText} onChange={(e) => setTimesText(e.target.value)} placeholder={selMed.hasSchedule ? 'Change times: 08:00, 20:00' : 'Set times: 08:00, 20:00'} />
                  <button type="button" className="cbh-pill" onClick={async () => { const t = parseTimes(timesText); if (!t.length) { p.onNotice('Write times like 08:00, 20:00.'); return; } if (await p.onSetTimes(selMed.id, t)) setTimesText(''); }}>{selMed.hasSchedule ? 'Change times' : 'Set times'}</button>
                  {rf
                    ? <span className="cbh-note">Refill requested <button type="button" className="cbh-undo" onClick={() => p.onCancelRefill(rf.id)}>Cancel request</button></span>
                    : <button type="button" className="cbh-pill" onClick={() => p.onRefill(selMed)}>Request refill</button>}
                </div>
              </>
            );
          })()}
          {!selected && <p className="cbh-note cbh-hint">Tap a bottle to see its supply, set its times or ask for a refill.</p>}
        </div>
      </div>

      <div className="cbh-rail" role="img" aria-label={scored.length ? `Last ${p.cal.length} days: ${perfect} days with every dose taken` : 'No dose history yet'}>
        <div className="cbh-plate"><span>Thirty days</span><em>{scored.length ? `${perfect} full day${perfect === 1 ? '' : 's'}${p.streak && p.streak.bestStreak > 1 ? ` · best run ${p.streak.bestStreak}` : ''}` : 'fills in as you log doses'}</em></div>
        <div className="cbh-cells">
          {(p.cal.length ? p.cal : Array.from({ length: 30 }, (_, i) => ({ date: String(i), scheduled: 0, taken: 0, status: 'none' }))).map((c) => (
            <i key={c.date} data-status={c.status} title={c.scheduled ? `${c.date}: ${c.taken} of ${c.scheduled} taken` : c.date} />
          ))}
        </div>
      </div>
    </section>
  );
}

export default CabinetHero;
