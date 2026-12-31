'use client';

/**
 * Mind Patterns — The Weather Inside (Affect room, approved look
 * 2026-12-22 12:22 ET). Ridge-and-valley landscape, mood map as a
 * soft two-axis field (energy × pleasant) with isobar contours and a
 * trail of recorded check-in markers, latest ringed apricot.
 * Rooms once: Mood Map · Triggers · Coping · Share. Stone grey,
 * mist, sage, dawn apricot sole action. Get help now top-right.
 *
 * Care rules: no counters or scores, no diagnosis
 * claims, no alarm red, "Mind is not therapy" footer. The marker
 * moves only on a recorded check-in; word, energy slider and marker
 * agree from that one recorded state (nothing pre-selected).
 * Missed days are a labelled gap — nothing broken. Triggers are
 * "often before" association with counts, never causal. Share
 * toggles off by default; summary aggregate-only, nothing sent.
 */
import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import { CrisisCard } from '@/components/mental-health/CrisisCard';
import './weatherinside.css';

type Tab = 'map' | 'triggers' | 'coping' | 'share';
const TABS: { id: Tab; label: string }[] = [
  { id: 'map', label: 'Mood Map' }, { id: 'triggers', label: 'Triggers' },
  { id: 'coping', label: 'Coping' }, { id: 'share', label: 'Share' },
];
const WORDS = ['Heavy', 'Flat', 'Steady', 'Bright'];
const STARTER_FACTORS = ['Sleep', 'Exercise', 'Caffeine', 'Alcohol', 'Work', 'Social', 'Family', 'Weather', 'Outdoors', 'Screen time'];
const APRICOT = '#F2B48C';
const SAGE = '#8FAF9A';
const todayLocal = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function weatherWords(message: string): string {
  if (/STATE unavailable/i.test(message)) return 'The weather inside could not reach its records just now — nothing was changed. Try again in a moment.';
  if (/coping card not found/i.test(message)) return 'That coping card is no longer here — nothing was changed.';
  return message;
}

async function run(action: string, input: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'mental-health', action, input, inlineError: true });
  const d = r?.data;
  if (!d || d.ok === false) throw new Error(weatherWords(d?.message || d?.error || 'That did not work.'));
  const payload = d.result ?? d;
  if (payload?.ok === false) throw new Error(weatherWords(payload.message || payload.error || 'That did not work.'));
  return payload;
}

function Landscape({ board }: { board: any }) {
  const markers: any[] = board.markers || [];
  const px = (m: any) => 6 + (m.energy / 10) * 88;
  const py = (m: any) => 92 - (m.pleasantPct / 100) * 84;
  const trail = markers.map((m) => `${px(m)},${py(m)}`).join(' ');
  return (
    <div className="relative overflow-hidden rounded-xl border border-white/10" role="img"
      aria-label={board.latest
        ? `Mood map. Latest recorded check-in ${board.latest.word}, energy ${board.latest.energy} of 10, on ${board.latest.date}. ${markers.length} recorded markers on the trail.`
        : markers.length
          ? `Mood map. ${markers.length} recorded markers on the trail. The latest check-in has no energy recorded, so it is not plotted and no marker is ringed as now.`
          : 'Mood map. No check-in recorded yet, so no marker — the landscape is waiting, nothing is broken.'}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="block h-[420px] w-full sm:h-[520px]" aria-hidden="true">
        <defs>
          <linearGradient id="wi-sky" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#3a4148" /><stop offset="0.45" stopColor="#6d6a5e" />
            <stop offset="0.75" stopColor="#c99a72" /><stop offset="1" stopColor="#e8bd93" />
          </linearGradient>
          <linearGradient id="wi-far" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#5c665f" /><stop offset="1" stopColor="#39413c" />
          </linearGradient>
          <linearGradient id="wi-mid" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#46524a" /><stop offset="1" stopColor="#252a28" />
          </linearGradient>
          <linearGradient id="wi-near" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#2e3833" /><stop offset="1" stopColor="#171b1a" />
          </linearGradient>
        </defs>
        <rect width="100" height="100" fill="url(#wi-sky)" />
        <circle cx="78" cy="26" r="13" fill="#F2B48C" opacity="0.35" />
        <circle cx="78" cy="26" r="6.5" fill="#F6C79E" opacity="0.55" />
        <path d="M0,46 Q25,41 50,45 T100,43 L100,50 Q75,54 50,51 T0,53 Z" fill="#E9EDEA" opacity="0.13" />
        <path d="M0,61 Q30,56 55,60 T100,58 L100,65 Q70,69 45,66 T0,68 Z" fill="#E9EDEA" opacity="0.10" />
        {[18, 30, 42, 54].map((r) => (
          <ellipse key={r} cx="72" cy="30" rx={r} ry={r * 0.32} fill="none" stroke="#E9EDEA" strokeOpacity="0.16" strokeWidth="0.25" />
        ))}
        {[14, 24, 34].map((r) => (
          <ellipse key={r} cx="18" cy="78" rx={r} ry={r * 0.3} fill="none" stroke="#E9EDEA" strokeOpacity="0.12" strokeWidth="0.25" />
        ))}
        <path d="M0,52 L14,40 L28,47 L42,34 L58,44 L72,32 L86,42 L100,36 L100,100 L0,100 Z" fill="url(#wi-far)" opacity="0.85" />
        <path d="M0,66 L16,54 L32,62 L48,50 L64,60 L80,50 L100,58 L100,100 L0,100 Z" fill="url(#wi-mid)" opacity="0.92" />
        <path d="M0,82 L20,70 L40,78 L60,68 L80,76 L100,70 L100,100 L0,100 Z" fill="url(#wi-near)" />
        {markers.length > 1 && (
          <polyline points={trail} fill="none" stroke="#E9EDEA" strokeOpacity="0.65" strokeWidth="0.35" strokeDasharray="1.2 1.2" vectorEffect="non-scaling-stroke" />
        )}
        {markers.map((m) => (
          <g key={m.id}>
            {m.isNow && <ellipse cx={px(m)} cy={py(m)} rx="2.1" ry="3.4" fill="none" stroke={APRICOT} strokeWidth="0.45" />}
            <ellipse cx={px(m)} cy={py(m)} rx={m.isNow ? 1.05 : 0.78} ry={m.isNow ? 1.7 : 1.25}
              fill={m.isNow ? APRICOT : '#cfd8cf'} fillOpacity={m.isNow ? 1 : 0.75} stroke="#1C1F1E" strokeWidth="0.25" />
          </g>
        ))}
      </svg>
      <span className="absolute left-3 top-3 text-[12.5px] text-[#E9EDEA]/90">↑ pleasant</span>
      <span className="absolute bottom-9 left-3 text-[12.5px] text-[#E9EDEA]/80">↓ unpleasant</span>
      <span className="absolute bottom-2.5 left-3 text-[12.5px] text-[#E9EDEA]/90">← low energy</span>
      <span className="absolute bottom-2.5 right-3 text-[12.5px] text-[#E9EDEA]/90">high energy →</span>
      {board.latest ? (
        <span className="absolute rounded-md bg-black/55 px-2 py-1 text-[12px] font-semibold text-[#E9EDEA]"
          style={{
            left: `${Math.min(78, Math.max(4, px(board.latest) - 6))}%`,
            top: `${Math.max(3, py(board.latest) - 15)}%`,
          }}>
          {board.latest.date === board.today ? 'now — recorded' : `latest — recorded ${board.latest.date}`}
          {' '}· {board.latest.word}
        </span>
      ) : markers.length ? (
        <span className="absolute left-1/2 top-[42%] -translate-x-1/2 rounded-md bg-black/50 px-3 py-2 text-center text-[13.5px] text-[#E9EDEA]">
          Latest check-in has no energy recorded,<br />so it is not plotted. Nothing is broken.
        </span>
      ) : (
        <span className="absolute left-1/2 top-[42%] -translate-x-1/2 rounded-md bg-black/50 px-3 py-2 text-center text-[13.5px] text-[#E9EDEA]">
          No check-in recorded yet — no marker.<br />The weather is waiting; nothing is broken.
        </span>
      )}
      {board.gaps.missedDays > 0 && markers.length > 0 && (
        <span className="absolute bottom-12 left-[38%] max-w-[220px] text-[12px] leading-snug text-[#E9EDEA]/85">
          gap — no check-in on {board.gaps.missedDays} of the last 14 days, nothing broken
        </span>
      )}
    </div>
  );
}

export function WeatherInside() {
  const [board, setBoard] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmKey, setConfirmKey] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('map');
  const [word, setWord] = useState('');
  const [energy, setEnergy] = useState(5);
  const [factors, setFactors] = useState<string[]>([]);
  const [customFactor, setCustomFactor] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayLocal());
  const [risk, setRisk] = useState(false);
  const [copingForm, setCopingForm] = useState({ title: '', note: '' });
  const [ideas, setIdeas] = useState<{ strategies: string[]; note?: string } | null>(null);
  const [ideaKinds, setIdeaKinds] = useState<string[]>([]);
  const [share, setShare] = useState({ weeklyPattern: false, copingList: false });
  const [summary, setSummary] = useState('');

  const load = useCallback(async () => {
    try {
      const b = await run('weather-board', { today: todayLocal() });
      if (!Array.isArray(b?.triggers) || !Array.isArray(b?.coping) || !b.gaps || !b.share) {
        throw new Error(weatherWords('STATE unavailable'));
      }
      setBoard(b);
      setShare(b.share);
      return b;
    } catch (e: any) { setLoadError(String(e.message || e)); return null; }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const act = async (fn: () => Promise<any>, reload = true) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (r?.note) setNotice(r.note);
      if (reload) await load();
      return r;
    } catch (e: any) { setError(String(e.message || e)); return null; }
    finally { setBusy(false); }
  };

  if (!board) {
    return <p role={loadError ? 'alert' : 'status'} className="text-sm">{loadError || 'Opening the weather…'}</p>;
  }

  const panel = 'rounded-xl border border-[color:color-mix(in_srgb,var(--wi-ink)_10%,transparent)] bg-[color:var(--wi-card)] p-4';
  const input = 'w-full min-h-11 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_20%,transparent)] bg-[color:var(--wi-bg)] px-3 py-2 text-sm text-[color:var(--wi-ink)] placeholder:text-[color:color-mix(in_srgb,var(--wi-ink)_40%,transparent)]';
  const triggerRows = (limit: number) => (
    <div>
      {board.triggers.slice(0, limit).map((t: any) => (
        <div key={t.name} className="border-b border-[color:color-mix(in_srgb,var(--wi-ink)_10%,transparent)] py-2.5 last:border-0">
          <p className="flex flex-wrap items-baseline gap-2 text-[14.5px]">
            <strong>{t.name}</strong>
            <span className="text-[12.5px] opacity-70">in {t.count} of {t.ofCheckins} check-ins</span>
          </p>
          <div className="mt-1.5 h-2 rounded-full bg-[color:color-mix(in_srgb,var(--wi-ink)_10%,transparent)]" role="img"
            aria-label={`Bar: ${t.name} in ${t.count} of ${t.ofCheckins} check-ins`}>
            <div className="h-2 rounded-full" style={{ width: `${t.ofCheckins ? (t.count / t.ofCheckins) * 100 : 0}%`, backgroundColor: SAGE }} />
          </div>
          <p className="mt-1 text-[13px] opacity-85">{t.wording}</p>
        </div>
      ))}
      {board.triggers.length === 0 && (
        <p className="text-[13.5px] opacity-80">No factors recorded yet. Tag a check-in with what was part of the day — sleep, work, outdoors — and rows appear here from your own check-ins, with counts.</p>
      )}
      <p className="mt-2 text-[12px] opacity-60">Bar length = share of your check-ins carrying that factor. “Often before” is association, never proof of cause.</p>
    </div>
  );
  const copingCards = (
    <div>
      {board.coping.map((c: any) => (
        <div key={c.id} className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_10%,transparent)] bg-[color:var(--wi-bg)] px-3 py-2.5">
          <span className="min-w-0 flex-1">
            <span className="block text-[14.5px] font-medium">{c.title}</span>
            <span className="block text-[12.5px] opacity-70">
              {c.note ? `${c.note} · ` : ''}helped {c.helpedCount}×{c.lastHelped ? ` · last ${c.lastHelped}` : ' · not marked yet'}
            </span>
          </span>
          <button type="button" disabled={busy || c.helpedToday}
            className="min-h-11 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_25%,transparent)] px-3 text-sm disabled:opacity-50"
            onClick={() => void act(() => run('weather-coping-helped', { id: c.id, date: todayLocal() }))}>
            {c.helpedToday ? 'Helped today ✓' : 'This helped today'}
          </button>
          {confirmKey === c.id ? (
            <span role="alertdialog" aria-label={`Remove ${c.title}?`} className="flex flex-wrap items-center gap-2 text-sm">
              Remove “{c.title}” from your coping cards?
              <button type="button" disabled={busy} className="min-h-11 px-2 font-semibold underline"
                onClick={() => { setConfirmKey(''); void act(() => run('weather-coping-delete', { id: c.id })); }}>Remove</button>
              <button type="button" className="min-h-11 px-2 underline" onClick={() => setConfirmKey('')}>Keep</button>
            </span>
          ) : (
            <button type="button" disabled={busy} className="min-h-11 px-2 text-sm underline opacity-70" onClick={() => setConfirmKey(c.id)}>
              Remove
            </button>
          )}
        </div>
      ))}
      {board.coping.length === 0 && (
        <p className="text-[13.5px] opacity-80">Nothing on your list yet. Add what has helped you before, in your own words — it only counts as helped when you tap that it did.</p>
      )}
    </div>
  );

  return (
    <section aria-label="The Weather Inside" className="wi-root rounded-xl bg-[color:var(--wi-bg)] p-3 text-[color:var(--wi-ink)] sm:p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[color:color-mix(in_srgb,var(--wi-ink)_10%,transparent)] pb-2">
        <nav aria-label="Weather Inside rooms" className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto">
          {TABS.map((t) => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined}
              className="relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap px-3 py-2 text-[15px]"
              style={tab === t.id ? { fontWeight: 800 } : { opacity: 0.75 }}>
              {t.label}
              {/* A soft line of dawn drifts to the chosen room. */}
              {tab === t.id && (
                <motion.span layoutId="wi-room-dawn" aria-hidden className="absolute inset-x-1 bottom-0 h-[3px] rounded-full"
                  style={{ backgroundColor: APRICOT }} transition={{ type: 'spring', stiffness: 260, damping: 32 }} />
              )}
            </button>
          ))}
        </nav>
        <span className="ml-auto flex items-center gap-3">
          <span className="hidden text-[12.5px] opacity-70 sm:inline">
            {board.lastCheckin ? `Last check-in · ${board.lastCheckin.date}` : 'No check-in yet'}
          </span>
        </span>
      </div>
      {notice && !error && <p role="status" className="mt-3 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_15%,transparent)] bg-[color:var(--wi-card)] px-3 py-2 text-sm">{notice}</p>}
      {error && <p role="alert" className="mt-3 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_25%,transparent)] bg-[color:var(--wi-card)] px-3 py-2 text-sm">{error}</p>}
      {risk && <div className="mt-3"><CrisisCard onDismiss={() => setRisk(false)} /></div>}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.24, ease: 'easeOut' }}>
      {tab === 'map' && (
        <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div>
            <Landscape board={board} />
            <p className="mt-2.5 flex flex-wrap justify-between gap-2 text-[13.5px] opacity-90">
              <span>Weather passes. A check-in only moves the marker — it never judges the day.</span>
              <span>{board.checkins} check-in{board.checkins === 1 ? '' : 's'} recorded
                {board.unplotted ? ` · ${board.unplotted} without energy, not plotted` : ''}</span>
            </p>
            <p className="mt-1 text-[12.5px] opacity-65">{board.gaps.wording}</p>
          </div>
          <div className="space-y-4">
            <form className={panel} onSubmit={async (e) => {
              e.preventDefault();
              if (!word) { setError('Pick a word first — Heavy, Flat, Steady or Bright. Nothing is pre-selected.'); return; }
              const res = await act(() => run('weather-checkin', {
                word, energy, factors, note, date, today: todayLocal(),
              }));
              if (res) {
                setRisk(Boolean(res.riskFlag));
                setWord(''); setFactors([]); setNote(''); setDate(todayLocal());
              }
            }}>
              <h3 className="text-[19px] font-semibold" style={{ fontFamily: "var(--cn-font-head, Georgia, serif)" }}>Check in</h3>
              <p className="text-[13px] opacity-75">How does it feel right now?</p>
              <div role="radiogroup" aria-label="How does it feel" className="mt-3 grid grid-cols-4 gap-2">
                {WORDS.map((w) => (
                  <button key={w} type="button" role="radio" aria-checked={word === w}
                    onClick={() => { setWord(w); setError(''); }}
                    className="min-h-11 rounded-lg border px-1 py-2.5 text-[14px] font-medium"
                    style={word === w
                      ? { backgroundColor: 'var(--wi-sage-deep)', borderColor: SAGE, color: 'var(--wi-ink)' }
                      : { borderColor: 'color-mix(in srgb, var(--wi-ink) 18%, transparent)', color: 'var(--wi-ink)' }}>
                    {w}
                  </button>
                ))}
              </div>
              <label className="mt-4 block text-[13px]">
                <span className="flex justify-between"><span>energy</span>
                  <span>{energy <= 3 ? 'low' : energy <= 6 ? 'mid' : 'high'} · {energy}/10</span></span>
                <input aria-label="Energy" type="range" min="0" max="10" step="1" value={energy}
                  onChange={(e) => setEnergy(Number(e.target.value))}
                  className="mt-1 w-full accent-[#8FAF9A]" />
              </label>
              <div className="mt-3">
                <p className="text-[13px] opacity-80">What was part of today? (optional)</p>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {STARTER_FACTORS.map((f) => (
                    <button key={f} type="button" aria-pressed={factors.includes(f)}
                      onClick={() => setFactors(factors.includes(f) ? factors.filter((x) => x !== f) : [...factors, f])}
                      className="min-h-11 rounded-full border px-3 text-[13px]"
                      style={factors.includes(f) ? { backgroundColor: 'var(--wi-sage-deep)', borderColor: SAGE } : { borderColor: 'color-mix(in srgb, var(--wi-ink) 20%, transparent)' }}>
                      {f}
                    </button>
                  ))}
                </div>
                <input aria-label="Add your own factor" className={`${input} mt-2`} value={customFactor}
                  onChange={(e) => setCustomFactor(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const name = customFactor.trim();
                      if (name && !factors.includes(name)) setFactors([...factors, name]);
                      setCustomFactor('');
                    }
                  }}
                  placeholder="Add your own, press Enter" />
              </div>
              <textarea aria-label="Note" className={`${input} mt-3`} rows={2} value={note}
                onChange={(e) => setNote(e.target.value)} placeholder="A line about it, if you like (private, never shared)" />
              <label className="mt-2 block text-[13px] opacity-80">Day
                <input aria-label="Check-in day" type="date" max={todayLocal()} className={`${input} mt-1`} value={date}
                  onChange={(e) => setDate(e.target.value)} />
                <span className="mt-1 block text-[12px] opacity-65">Today, or an earlier day you are recording late — it is labelled with that day.</span>
              </label>
              <button type="submit" disabled={busy || !word}
                className="mt-4 min-h-11 w-full rounded-lg px-4 py-2.5 text-[15px] font-bold text-[color:var(--wi-on-apricot)] disabled:opacity-50"
                style={{ backgroundColor: APRICOT }}>
                Record check-in
              </button>
              <p className="mt-1.5 text-center text-[12px] opacity-65">
                {word ? 'Saved only when you record.' : 'Pick a word first — nothing is pre-selected, and the marker has not moved.'}
              </p>
            </form>

            <div className={panel}>
              <p className="flex items-baseline justify-between gap-2">
                <h3 className="text-[17px] font-semibold" style={{ fontFamily: "var(--cn-font-head, Georgia, serif)" }}>What tends to come before</h3>
                <span className="rounded-full border border-[color:color-mix(in_srgb,var(--wi-ink)_20%,transparent)] px-2 py-0.5 text-[11px] opacity-80">from your check-ins</span>
              </p>
              <div className="mt-1">{triggerRows(3)}</div>
            </div>

            <div className={panel}>
              <h3 className="text-[17px] font-semibold" style={{ fontFamily: "var(--cn-font-head, Georgia, serif)" }}>Coping — what has helped you</h3>
              <div className="mt-2">{copingCards}</div>
            </div>

            <div className={panel}>
              <h3 className="text-[17px] font-semibold" style={{ fontFamily: "var(--cn-font-head, Georgia, serif)" }}>Share</h3>
              <p className="text-[13px] opacity-80">Share a summary, only if you want. Nothing is shared until you turn it on in the Share tab — you can stop sharing any time.</p>
              <p className="mt-1 text-[12.5px] opacity-65">
                Weekly pattern {board.share.weeklyPattern ? 'on' : 'off'} · Coping list {board.share.copingList ? 'on' : 'off'}
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'triggers' && (
        <div className={`${panel} mt-4`}>
          <h3 className="text-[19px] font-semibold" style={{ fontFamily: "var(--cn-font-head, Georgia, serif)" }}>What tends to come before</h3>
          <p className="text-[13px] opacity-75">From your check-ins only. A factor sitting beside heavier days is an association to notice, never a cause and never a judgement.</p>
          <div className="mt-2">{triggerRows(50)}</div>
        </div>
      )}

      {tab === 'coping' && (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[19px] font-semibold" style={{ fontFamily: "var(--cn-font-head, Georgia, serif)" }}>What has helped you</h3>
            <div className="mt-2">{copingCards}</div>
            <form className="mt-3" onSubmit={async (e) => {
              e.preventDefault();
              const res = await act(() => run('weather-coping-add', copingForm));
              if (res) setCopingForm({ title: '', note: '' });
            }}>
              <input aria-label="Coping card title" required className={input} value={copingForm.title}
                onChange={(e) => setCopingForm({ ...copingForm, title: e.target.value })}
                placeholder="e.g. Step outside for ten minutes" />
              <input aria-label="Coping card note" className={`${input} mt-2`} value={copingForm.note}
                onChange={(e) => setCopingForm({ ...copingForm, note: e.target.value })}
                placeholder="A note to yourself (optional)" />
              <button type="submit" disabled={busy} className="mt-3 min-h-11 rounded-lg px-4 py-2 text-[14.5px] font-bold text-[color:var(--wi-on-apricot)] disabled:opacity-50" style={{ backgroundColor: APRICOT }}>
                Add to my list
              </button>
            </form>
          </div>
          <div className={panel}>
            <h3 className="text-[19px] font-semibold" style={{ fontFamily: "var(--cn-font-head, Georgia, serif)" }}>General ideas</h3>
            <p className="text-[13px] opacity-75">Plain self-help suggestions, not clinical advice and not picked for you by any diagnosis. Add one to your list only if it has actually helped.</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {['anxiety', 'depression', 'stress', 'anger', 'grief'].map((k) => (
                <button key={k} type="button" aria-pressed={ideaKinds.includes(k)}
                  onClick={() => setIdeaKinds(ideaKinds.includes(k) ? ideaKinds.filter((x) => x !== k) : [...ideaKinds, k])}
                  className="min-h-11 rounded-full border px-3 text-[13px] capitalize"
                  style={ideaKinds.includes(k) ? { backgroundColor: 'var(--wi-sage-deep)', borderColor: SAGE } : { borderColor: 'color-mix(in srgb, var(--wi-ink) 20%, transparent)' }}>
                  {k}
                </button>
              ))}
            </div>
            <button type="button" disabled={busy || ideaKinds.length === 0}
              className="mt-3 min-h-11 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_25%,transparent)] px-4 text-sm disabled:opacity-50"
              onClick={async () => {
                const res = await act(() => run('copingStrategies', { triggers: ideaKinds }), false);
                if (res) setIdeas(res);
              }}>
              Show general ideas
            </button>
            {ideas && (
              <ul className="mt-3 space-y-1.5 text-[14px]">
                {ideas.note && <li className="opacity-75">{ideas.note}</li>}
                {ideas.strategies.map((s) => (
                  <li key={s} className="flex flex-wrap items-center gap-2 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_10%,transparent)] bg-[color:var(--wi-bg)] px-3 py-2">
                    <span className="flex-1">{s}</span>
                    <button type="button" disabled={busy} className="min-h-11 px-2 text-sm underline"
                      onClick={() => void act(() => run('weather-coping-add', { title: s }))}>
                      Add to my list
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {tab === 'share' && (
        <div className={`${panel} mt-4 max-w-3xl`}>
          <h3 className="text-[19px] font-semibold" style={{ fontFamily: "var(--cn-font-head, Georgia, serif)" }}>Share a summary, only if you want</h3>
          <p className="text-[13.5px] opacity-80">
            Toggles are off by default. The summary is aggregate only — counts and words, never your notes.
            Nothing is sent from here and nobody is searched or notified; you copy or download it and share it yourself.
          </p>
          {([
            ['weeklyPattern', 'Share weekly pattern'],
            ['copingList', 'Share coping list'],
          ] as const).map(([key, label]) => (
            <label key={key} className="mt-3 flex min-h-11 items-center justify-between gap-3 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_10%,transparent)] bg-[color:var(--wi-bg)] px-3 py-2 text-[14.5px]">
              <span>{label}</span>
              <input type="checkbox" aria-label={label} checked={share[key]} className="h-5 w-5 accent-[#8FAF9A]"
                onChange={(e) => setShare({ ...share, [key]: e.target.checked })} />
            </label>
          ))}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" disabled={busy} className="min-h-11 rounded-lg px-4 py-2 text-[14.5px] font-bold text-[color:var(--wi-on-apricot)] disabled:opacity-50" style={{ backgroundColor: APRICOT }}
              onClick={async () => {
                const saved = await act(() => run('weather-share-save', share));
                if (saved) {
                  const s = await act(() => run('weather-share-summary', { today: todayLocal() }), false);
                  if (s) setSummary(s.text);
                }
              }}>
              Save sharing choices
            </button>
            <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_25%,transparent)] px-4 text-sm"
              onClick={async () => {
                const s = await act(() => run('weather-share-summary', { today: todayLocal() }), false);
                if (s) setSummary(s.text);
              }}>
              Preview summary
            </button>
            <button type="button" disabled={busy} className="min-h-11 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_25%,transparent)] px-4 text-sm"
              onClick={() => {
                const tomorrow = new Date(Date.now() + 86400000);
                const d = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
                void act(() => run('weather-calendar', { title: 'Weather check-in', date: d }), false);
              }}>
              Calendar reminder tomorrow
            </button>
          </div>
          {summary && (
            <div className="mt-3">
              <pre className="whitespace-pre-wrap rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_10%,transparent)] bg-[color:var(--wi-bg)] p-3 text-[13.5px] leading-relaxed">{summary}</pre>
              <div className="mt-2 flex gap-2">
                <button type="button" className="min-h-11 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_25%,transparent)] px-4 text-sm"
                  onClick={async () => { await navigator.clipboard?.writeText(summary).catch(() => {}); setNotice('Summary copied. Sharing it is your choice, in your own words, wherever you paste it.'); }}>
                  Copy summary
                </button>
                <button type="button" className="min-h-11 rounded-lg border border-[color:color-mix(in_srgb,var(--wi-ink)_25%,transparent)] px-4 text-sm"
                  onClick={() => {
                    const blob = new Blob([summary], { type: 'text/plain' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url; a.download = 'weather-inside-summary.txt'; a.click();
                    URL.revokeObjectURL(url);
                    setNotice('Summary downloaded to your computer. Nothing was sent anywhere.');
                  }}>
                  Download summary
                </button>
              </div>
            </div>
          )}
          <p className="mt-3 text-[12.5px] opacity-65">Nothing is shared until you turn it on. You can stop sharing any time — turning both off returns the summary to empty.</p>
        </div>
      )}

      </motion.div>
      </AnimatePresence>

      <footer className="mt-4 flex flex-wrap justify-between gap-2 border-t border-[color:color-mix(in_srgb,var(--wi-ink)_10%,transparent)] pt-3 text-[12.5px] opacity-80">
        <span>Journal in Mind (Journal place) · Patterns in Calendar (reminder above) · Notes on your computer (summary download)</span>
        <span>Mind is not therapy. If things feel unsafe, use <strong>Get help now</strong> at the top of Mind.</span>
      </footer>
      <p className="mt-1 text-[12px] opacity-55">
        Not here, named: drafting/live presence (no such record), counters or scores, diagnosis or treatment claims,
        people search or sending a summary to anyone, manifest label held for the Home pass. The standalone Affect
        lens (ATS session state) is a different surface and is untouched.
      </p>
    </section>
  );
}
