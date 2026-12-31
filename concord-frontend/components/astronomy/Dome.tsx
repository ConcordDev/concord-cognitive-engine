'use client';

/**
 * Sky — The Dome (approved look 2026-12-22 08:57 ET).
 * Circular dome/sky hero: dial rotates to server azimuth, slit
 * opens to altitude, below-horizon/Sun refusal keeps slit shut
 * with reason. Rooms once: Tonight · Targets · Log ·
 * Passes/Launches · Planner. Dome-white enamel, galvanised grey,
 * teak, copper sole action; night dim-red is a function toggle.
 * No invented location/weather/equipment/hardware: observer
 * location is yours (device-stored), positions computed, forecast
 * and passes sourced or plainly unavailable.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import './dome.css';

const TABS = ['Tonight', 'Targets', 'Log', 'Passes/Launches', 'Planner'] as const;
type Tab = (typeof TABS)[number];
const COPPER = 'var(--dm-copper)';
const OBSERVER_KEY = 'astronomy:observer';

function humaniseDomeError(raw: unknown): string {
  const msg = String((raw as any)?.message || raw || 'That did not work.');
  if (/^[a-z][a-z0-9_]*$/.test(msg)) return 'That did not work — nothing was saved. Check the form and try again.';
  if (/unreachable|ECONN|fetch failed|status \d{3}/i.test(msg)) return 'That source is unavailable right now — nothing was estimated in its place.';
  return msg;
}
async function run(domain: string, action: string, input: Record<string, unknown> = {}) {
  // inlineError always: errors render inline in human words, the shell
  // toast never echoes raw codes or upstream errors.
  const r: any = await lensRun({ domain, action, input, inlineError: true });
  const d = r?.data;
  if (!d || d.ok === false) throw new Error(humaniseDomeError(d?.message || d?.error));
  const payload = d.result ?? d;
  if (payload?.ok === false) throw new Error(humaniseDomeError(payload.message || payload.error));
  return payload;
}
const fmtLocal = (iso: string | null) => iso
  ? new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  : '— does not occur';

function DomeSvg({ board, night }: { board: any; night: boolean }) {
  const cx = 260, cy = 245, R = 205;
  const sel = board.selected;
  const polar = (alt: number, az: number) => {
    const r = ((90 - Math.max(0, alt)) / 90) * (R - 30);
    const a = (az - 90) * Math.PI / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as const;
  };
  const slitWidth = sel?.slitOpen
    ? 16 + (Math.min(90, Math.max(0, sel.altitude)) / 90) * 38
    : 5;
  const ink = 'var(--dm-chart-ink)';
  const domeFill = 'var(--dm-dome)';
  const skyFill = 'var(--dm-sky)';
  const labelFill = 'var(--dm-chart-label)';
  return (
    <svg viewBox="0 0 520 520" role="img" className="mx-auto w-full max-w-[640px]"
      aria-label={sel ? `Dome dial at azimuth ${sel.azimuth} degrees, ${sel.name} altitude ${sel.altitude} degrees, slit ${sel.slitOpen ? 'open' : 'shut'}` : 'Dome, no location set'}>
      <defs>
        <clipPath id="dome-sky-clip"><circle cx={cx} cy={cy} r={R} /></clipPath>
        <radialGradient id="dome-sky-grad" cx="50%" cy="42%" r="72%">
          <stop offset="0%" stopColor="var(--dm-sky-top)" />
          <stop offset="100%" stopColor={skyFill} />
        </radialGradient>
      </defs>
      <circle cx={cx} cy={cy} r={R + 16} fill={domeFill} stroke="var(--dm-rim)" strokeWidth="12" />
      <circle cx={cx} cy={cy} r={R} fill="url(#dome-sky-grad)" />
      <g clipPath="url(#dome-sky-clip)">
        {[30, 60].map((alt) => (
          <circle key={alt} cx={cx} cy={cy} r={((90 - alt) / 90) * (R - 30)} fill="none"
            stroke="var(--dm-grid)" strokeDasharray="3 5" />
        ))}
        <text x={cx + 6} y={cy - ((90 - 60) / 90) * (R - 30) - 4} fontSize="10" fill={labelFill} opacity="0.75">ALT 60°</text>
        <text x={cx + 6} y={cy - ((90 - 30) / 90) * (R - 30) - 4} fontSize="10" fill={labelFill} opacity="0.75">ALT 30°</text>
        {sel && (
          <g transform={`rotate(${sel.azimuth} ${cx} ${cy})`}>
            <rect x={cx - slitWidth / 2} y={cy - R} width={slitWidth} height={R * 2}
              fill={sel.slitOpen ? 'var(--dm-slit-open)' : 'var(--dm-slit-shut)'}
              stroke={COPPER} strokeWidth="2.5" />
            <line x1={cx} y1={cy} x2={cx} y2={cy - R} stroke={COPPER} strokeWidth="1.6" strokeDasharray="5 5" />
          </g>
        )}
        {board.objects.filter((o: any) => o.altitude > 0).map((o: any) => {
          const [x, y] = polar(o.altitude, o.azimuth);
          const isSel = sel?.name === o.name;
          const anchor = x > cx + 55 ? 'end' : 'start';
          const dx = anchor === 'end' ? -9 : 9;
          return (
            <g key={o.name}>
              <circle cx={x} cy={y} r={isSel ? 6.5 : o.kind === 'planet' || o.kind === 'moon' ? 4.2 : 2.2}
                fill={isSel ? COPPER : labelFill} stroke={isSel ? '#FFF' : 'none'} strokeWidth="1.6" />
              {(isSel || o.kind === 'planet' || o.kind === 'moon') && (
                <text x={x + dx} y={y + 4} fontSize="12" fontWeight={isSel ? '900' : '600'}
                  textAnchor={anchor} fill={labelFill}
                  stroke={skyFill} strokeWidth="3.5" paintOrder="stroke">{o.name}</text>
              )}
            </g>
          );
        })}
      </g>
      {Array.from({ length: 36 }, (_, i) => i * 10).map((az) => {
        const a = (az - 90) * Math.PI / 180;
        const long = az % 30 === 0;
        return <line key={az} x1={cx + (R - (long ? 13 : 7)) * Math.cos(a)} y1={cy + (R - (long ? 13 : 7)) * Math.sin(a)}
          x2={cx + R * Math.cos(a)} y2={cy + R * Math.sin(a)} stroke={ink} strokeWidth={long ? 1.8 : 1} opacity="0.8" />;
      })}
      {Array.from({ length: 12 }, (_, i) => i * 30).map((az) => {
        const a = (az - 90) * Math.PI / 180;
        return (
          <text key={az} x={cx + (R + 9) * Math.cos(a)} y={cy + (R + 9) * Math.sin(a) + 3.5}
            fontSize="9.5" fontWeight="700" textAnchor="middle" fill={ink}>{az}</text>
        );
      })}
      {([['N', 0], ['E', 90], ['S', 180], ['W', 270]] as const).map(([label, az]) => {
        const a = (az - 90) * Math.PI / 180;
        return (
          <text key={label} x={cx + (R - 27) * Math.cos(a)} y={cy + (R - 27) * Math.sin(a) + 5}
            fontSize="15" fontWeight="900" textAnchor="middle" fill={labelFill}
            stroke={skyFill} strokeWidth="3.5" paintOrder="stroke">{label}</text>
        );
      })}
      <circle cx={cx} cy={cy} r="7" fill={COPPER} stroke="#FFF" strokeWidth="1.5" />
      <text x={cx} y={cy + R + 50} fontSize="14" fontWeight="800" textAnchor="middle" fill={ink}>
        {sel ? `Dial ${sel.azimuth}° az · ${sel.name} ${sel.altitude}° alt · slit ${sel.slitOpen ? 'open' : 'SHUT'}` : 'Set observer location to turn the dial'}
      </text>
    </svg>
  );
}

function NightTimeline({ board, night }: { board: any; night: boolean }) {
  const n = board.night;
  if (!n) return null;
  const marks = [
    ['sunset', n.sunset], ['astroDusk', n.astroDusk],
    ['astroDawn', n.astroDawn], ['sunrise', n.sunrise],
  ].filter(([, v]) => v) as [string, string][];
  const times = marks.map(([, v]) => new Date(v).getTime());
  const lo = Math.min(...times), hi = Math.max(...times);
  const pct = (iso: string) => hi > lo ? ((new Date(iso).getTime() - lo) / (hi - lo)) * 100 : 50;
  return (
    <div className="mt-3">
      <div className="relative h-4 rounded-full" role="img"
        aria-label={`Night timeline: sunset ${fmtLocal(n.sunset)}, astronomical dark ${fmtLocal(n.astroDusk)} to ${fmtLocal(n.astroDawn)}, sunrise ${fmtLocal(n.sunrise)}`}
        style={{ background: 'linear-gradient(90deg,var(--dm-dusk),var(--dm-sky) 32%,var(--dm-deep-night) 55%,var(--dm-sky) 76%,var(--dm-dawn))' }}>
        {marks.map(([key, iso]) => (
          <span key={key} title={`${key} ${fmtLocal(iso)}`}
            className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[color:var(--dm-mark-ring)]"
            style={{ left: `${pct(iso)}%`, backgroundColor: COPPER }} />
        ))}
      </div>
      <p className="mt-2 text-[13.5px] leading-relaxed">
        <strong>Tonight (your timezone):</strong> sunset {fmtLocal(n.sunset)} ·
        astronomical dark {fmtLocal(n.astroDusk)} → {fmtLocal(n.astroDawn)} ·
        sunrise {fmtLocal(n.sunrise)} · moonrise {fmtLocal(n.moonrise)} · moonset {fmtLocal(n.moonset)}
      </p>
      <p className="text-[11.5px] opacity-60">{n.basis}</p>
    </div>
  );
}

export function Dome() {
  const [board, setBoard] = useState<any>(null);
  const [loadError, setLoadError] = useState('');
  const [tab, setTab] = useState<Tab>('Tonight');
  const [busy, setBusy] = useState(false);
  const [confirmKey, setConfirmKey] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [night, setNight] = useState(false);
  const [observer, setObserver] = useState<{ latitude: number; longitude: number } | null>(null);
  const [latInput, setLatInput] = useState('');
  const [lonInput, setLonInput] = useState('');
  const [targetForm, setTargetForm] = useState({ name: '', type: 'nebula', constellation: '', magnitude: '', ra: '', dec: '' });
  const [obsForm, setObsForm] = useState({ targetId: '', date: '', notes: '', rating: '4' });
  const [sessionForm, setSessionForm] = useState({ date: '', location: '', bortle: '5', seeing: 'good', transparency: 'average', notes: '' });
  const [mountForm, setMountForm] = useState({ name: '', protocol: 'indi', host: 'localhost', port: '7624' });
  const [planForm, setPlanForm] = useState({ date: '', title: '' });
  const [wishForm, setWishForm] = useState({ name: '', priority: 'medium' });
  const [equipmentForm, setEquipmentForm] = useState({ name: '', kind: 'telescope', specs: '' });
  const [eventForm, setEventForm] = useState({ name: '', date: '', kind: 'meteor_shower', notes: '' });
  const [passes, setPasses] = useState<any>(null);
  const [launches, setLaunches] = useState<any>(null);
  const [forecast, setForecast] = useState<any>(null);
  const [ephemeris, setEphemeris] = useState<any>(null);
  const [fetching, setFetching] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const mountSeededFor = useRef('');
  useEffect(() => {
    const m = board?.mount;
    const key = m ? `${m.name}|${m.protocol}|${m.host}|${m.port}` : '';
    if (!key || mountSeededFor.current === key) return;
    mountSeededFor.current = key;
    setMountForm({ name: m.name, protocol: m.protocol, host: m.host, port: String(m.port) });
  }, [board?.mount]);
  const dirty = Boolean(
    targetForm.name || targetForm.constellation || targetForm.magnitude || targetForm.ra || targetForm.dec
    || obsForm.date || obsForm.notes || obsForm.rating !== '4'
    || sessionForm.date || sessionForm.location || sessionForm.bortle !== '5' || sessionForm.notes
    || planForm.date || planForm.title || wishForm.name
    || equipmentForm.name || equipmentForm.specs
    || eventForm.name || eventForm.date || eventForm.notes
    || (board?.mount
      ? mountForm.name !== board.mount.name || mountForm.protocol !== board.mount.protocol
        || mountForm.host !== board.mount.host || mountForm.port !== String(board.mount.port)
      : mountForm.name)
    || (observer
      ? latInput !== String(observer.latitude) || lonInput !== String(observer.longitude)
      : latInput || lonInput));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const load = useCallback(async (obs: { latitude: number; longitude: number } | null, targetName?: string) => {
    try {
      const b = await run('astronomy', 'dome-board', { ...(obs || {}), ...(targetName ? { targetName } : {}) });
      setBoard(b); return b;
    } catch (e: any) { setLoadError(humaniseDomeError(e)); return null; }
  }, []);
  useEffect(() => {
    let obs: { latitude: number; longitude: number } | null = null;
    try {
      const raw = localStorage.getItem(OBSERVER_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        if (Number.isFinite(p.latitude) && Number.isFinite(p.longitude)) {
          obs = p; setObserver(p); setLatInput(String(p.latitude)); setLonInput(String(p.longitude));
        }
      }
    } catch { /* no stored location */ }
    void load(obs);
  }, [load]);

  const act = async (fn: () => Promise<any>, note?: string) => {
    setBusy(true); setError('');
    try {
      const r = await fn();
      if (r?.note) setNotice(r.note); else if (note) setNotice(note);
      if (r?.board && !(observer && r.board.needsLocation)) setBoard(r.board);
      else await load(observer, board?.selected?.name);
      return r;
    } catch (e: any) { setError(humaniseDomeError(e)); return null; }
    finally { setBusy(false); }
  };
  const commitObserver = async (lat: number, lon: number) => {
    const o = { latitude: lat, longitude: lon };
    setObserver(o);
    try { localStorage.setItem(OBSERVER_KEY, JSON.stringify(o)); } catch { /* storage off */ }
    setNotice(`Observer location set (${lat}, ${lon}) — stored on this device only, shared by every Sky room.`);
    await load(o);
  };

  if (!board) return <p role={loadError ? 'alert' : 'status'} className="p-4 text-sm">{loadError || 'Opening the dome…'}</p>;
  const sel = board.selected;

  const panel = 'rounded-2xl border border-[color:var(--dm-line)] bg-[color:var(--dm-card)] p-4 text-[color:var(--dm-text)] shadow-[var(--dm-shadow)]';
  const input = 'w-full min-h-11 rounded-xl border border-[color:var(--dm-field-line)] bg-[color:var(--dm-field)] px-3 py-2 text-sm text-[color:var(--dm-text)] placeholder:text-[color:color-mix(in_srgb,var(--dm-text)_40%,transparent)]';
  const primary = 'min-h-11 rounded-full px-5 py-2.5 text-[15px] font-extrabold text-[color:var(--dm-on-copper)] disabled:opacity-50';
  const ghost = `min-h-11 rounded-full border-2 px-4 py-2 text-sm font-extrabold disabled:opacity-50 border-[color:var(--dm-ghost-line)] text-[color:var(--dm-text)]`;

  const locationForm = (
    <form className={panel} onSubmit={async (e) => {
      e.preventDefault();
      const lat = parseFloat(latInput), lon = parseFloat(lonInput);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90) { setError('Latitude must be between -90 and 90.'); return; }
      if (!Number.isFinite(lon) || lon < -180 || lon > 180) { setError('Longitude must be between -180 and 180.'); return; }
      setError('');
      await commitObserver(lat, lon);
    }}>
      <h3 className="text-[17px] font-black">Observer location</h3>
      <p className="text-[12.5px] opacity-75">
        {observer ? `Set: ${observer.latitude}, ${observer.longitude} (this device only).` : 'Not set — the dome computes nothing and invents no place.'}
      </p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="text-[13px] font-extrabold">Latitude<input aria-label="Latitude" type="number" step="any" required className={`${input} mt-1`} value={latInput} onChange={(e) => setLatInput(e.target.value)} placeholder="41.7" /></label>
        <label className="text-[13px] font-extrabold">Longitude<input aria-label="Longitude" type="number" step="any" required className={`${input} mt-1`} value={lonInput} onChange={(e) => setLonInput(e.target.value)} placeholder="-73.9" /></label>
      </div>
      <p className="mt-3 flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primary} style={{ backgroundColor: COPPER }}>Set location</button>
        <button type="button" disabled={busy} className={ghost}
          onClick={() => {
            if (!navigator.geolocation) { setError('Geolocation is not available on this device — enter coordinates.'); return; }
            navigator.geolocation.getCurrentPosition(
              (pos) => { setLatInput(String(Math.round(pos.coords.latitude * 10000) / 10000)); setLonInput(String(Math.round(pos.coords.longitude * 10000) / 10000)); void commitObserver(Math.round(pos.coords.latitude * 10000) / 10000, Math.round(pos.coords.longitude * 10000) / 10000); },
              () => setError('Location permission refused — enter coordinates instead. Nothing was recorded.'),
            );
          }}>
          Use my location
        </button>
        {observer && (
          <button type="button" disabled={busy} className={ghost}
            onClick={async () => {
              setObserver(null); setLatInput(''); setLonInput('');
              try { localStorage.removeItem(OBSERVER_KEY); } catch { /* storage off */ }
              await load(null);
            }}>
            Clear
          </button>
        )}
      </p>
    </form>
  );

  return (
    <section aria-label="Sky The Dome"
      data-red={night ? 'true' : undefined}
      className="dm-root rounded-[24px] bg-[color:var(--dm-bg)] p-3 text-[color:var(--dm-text)] sm:p-5"
      style={{ backgroundImage: 'repeating-linear-gradient(0deg, var(--dm-rule) 0 1px, transparent 1px 26px)' }}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label="Dome rooms" className="no-scrollbar flex max-w-full flex-nowrap gap-1 overflow-x-auto pb-1">
          {TABS.map((t) => (
            <button key={t} type="button" onClick={() => setTab(t)} aria-current={tab === t ? 'page' : undefined}
              className={`relative inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full px-4 py-2 text-[14.5px] font-extrabold transition-colors ${tab === t ? 'text-[color:var(--dm-on-tab)]' : 'text-[color:var(--dm-text)] opacity-75 hover:opacity-100'}`}>
              {/* The dome slit turns to the chosen room. */}
              {tab === t && (
                <motion.span layoutId="dm-room-pill" aria-hidden className="absolute inset-0 rounded-full bg-[color:var(--dm-tab)]"
                  transition={{ type: 'spring', stiffness: 480, damping: 40 }} />
              )}
              <span className="relative">{t}</span>
            </button>
          ))}
        </nav>
        <span className="ml-auto flex items-center gap-3 text-[13px] font-bold">
          <span className="opacity-80">
            {board.needsLocation ? 'no location set' : `${board.skyState} sky · ${board.visibleCount} objects up · Moon ${Math.round(board.moon.illumination * 100)}% lit`}
          </span>
          <button type="button" aria-pressed={night} onClick={() => setNight(!night)} className={ghost}>
            {night ? '● Red light on' : '○ Red light'}
          </button>
        </span>
      </div>
      {board.legacyReconciled?.length > 0 && (
        <p role="status" className={`mt-3 rounded-xl border px-4 py-2.5 text-sm font-semibold border-[color:var(--dm-line)] bg-[color:var(--dm-card)]`}>
          {board.legacyReconciled.length} older record issue(s) reconciled for display and named here; stored records were not rewritten: {board.legacyReconciled.slice(0, 3).join('; ')}
        </p>
      )}
      {notice && !error && <p role="status" className={`mt-3 rounded-xl border px-4 py-2.5 text-sm font-semibold border-[color:var(--dm-line)] bg-[color:var(--dm-card)]`}>{notice}</p>}
      {error && <p role="alert" className={`mt-3 rounded-xl border-2 px-4 py-2.5 text-sm font-semibold border-[color:var(--dm-err-line)] bg-[color:var(--dm-card)]`}>{error}</p>}

      <AnimatePresence mode="wait" initial={false}>
      <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
        transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
      {tab === 'Tonight' && (
        <div className="mt-4 grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
          <div className={panel}>
            <DomeSvg board={board} night={night} />
            {sel?.refusal && <p role="alert" className="mt-2 rounded-xl border-2 px-4 py-2.5 text-sm font-extrabold" style={{ borderColor: COPPER }}>{sel.refusal}</p>}
            <NightTimeline board={board} night={night} />
            <p className="mt-1 text-[12px] opacity-65">{board.basis}</p>
          </div>
          <div className="space-y-4">
            {locationForm}
            <div className={panel}>
              <h3 className="text-[17px] font-black">{sel ? `${sel.name} — ${sel.kind}` : 'Nothing selected'}</h3>
              {sel ? (
                <>
                  <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                    {([['Azimuth', `${sel.azimuth}°`], ['Altitude', `${sel.altitude}°`], ['From Sun', `${sel.sunSeparationDeg}°`]] as const).map(([label, value]) => (
                      <p key={label} className={`rounded-xl px-2 py-2 bg-[color:var(--dm-row)]`}>
                        <span className="block text-[10.5px] font-extrabold uppercase tracking-wider opacity-65">{label}</span>
                        <span className="block text-[24px] font-black leading-tight">{value}</span>
                      </p>
                    ))}
                  </div>
                  <p className="text-[12.5px] opacity-75">
                    {sel.constellation ? `${sel.constellation} · ` : ''}{sel.magnitude != null ? `mag ${sel.magnitude} · ` : ''}
                    {sel.phase ? `${sel.phase} · ` : ''}slit {sel.slitOpen ? 'open to its altitude' : 'shut'}.
                  </p>
                  <button type="button" disabled={busy || !sel.slitOpen} className={`${primary} mt-3`} style={{ backgroundColor: COPPER }}
                    onClick={() => void act(() => run('astronomy', 'dome-slew', { ...(observer || {}), targetName: sel.name }))}>
                    Queue slew to {sel.name}
                  </button>
                  {!board.mount && <p className="mt-2 text-[12.5px] font-bold">No mount profile saved — slew will refuse until you save one below. A profile is not a connected mount.</p>}
                  {board.mount && <p className="mt-2 text-[12.5px] opacity-75">Mount profile: {board.mount.name} ({board.mount.protocol}, {board.mount.host}:{board.mount.port}) — profile only, driver connection not verified. {board.counts.queuedCommands} queued.</p>}
                </>
              ) : board.targetRefusal
                ? <p role="alert" className="text-sm font-bold">{board.targetRefusal}</p>
                : <p className="text-sm opacity-75">Set a location and the best-placed object turns the dial.</p>}
              <form className="mt-4 border-t border-current/20 pt-3" onSubmit={async (e) => {
                e.preventDefault();
                await act(async () => {
                  const res = await run('astronomy', 'goto-mount-set', {
                    name: mountForm.name || 'My Mount', protocol: mountForm.protocol,
                    host: mountForm.host, port: Number(mountForm.port) || 7624,
                  });
                  return { ...res, note: `Mount profile “${res.mount.name}” saved (${res.mount.protocol}). Profile only — no hardware was contacted or verified.` };
                });
              }}>
                <p className="text-sm font-extrabold">Mount profile (INDI/ASCOM)</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <input aria-label="Mount name" className={input} value={mountForm.name} onChange={(e) => setMountForm({ ...mountForm, name: e.target.value })} placeholder="Mount name" />
                  <select aria-label="Mount protocol" className={input} value={mountForm.protocol} onChange={(e) => setMountForm({ ...mountForm, protocol: e.target.value })}>
                    {['indi', 'ascom', 'lx200', 'stellarium'].map((x) => <option key={x} value={x}>{x}</option>)}
                  </select>
                  <input aria-label="Mount host" className={input} value={mountForm.host} onChange={(e) => setMountForm({ ...mountForm, host: e.target.value })} placeholder="Host" />
                  <input aria-label="Mount port" type="number" className={input} value={mountForm.port} onChange={(e) => setMountForm({ ...mountForm, port: e.target.value })} placeholder="Port" />
                </div>
                <button type="submit" disabled={busy} className={`${ghost} mt-2`}>Save mount profile</button>
              </form>
            </div>
            <div className={panel}>
              <h3 className="text-[16px] font-black">Up now, ranked by altitude</h3>
              {board.needsLocation && <p className="mt-1 text-sm opacity-75">Set a location to rank tonight's objects.</p>}
              <ul className="mt-2 space-y-1">
                {board.objects.slice(0, 12).map((o: any) => (
                  <li key={o.name}>
                    <button type="button" disabled={busy} onClick={() => void load(observer, o.name)}
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13.5px]"
                      style={sel?.name === o.name ? { backgroundColor: 'var(--dm-pick)', fontWeight: 800 } : undefined}>
                      <span className="font-bold">{o.name}</span>
                      <span className="opacity-65">{o.kind}{o.constellation ? ` · ${o.constellation}` : ''}</span>
                      <span className="ml-auto font-mono">{o.altitude}° alt · {o.azimuth}° az</span>
                    </button>
                  </li>
                ))}
              </ul>
              {board.objects.length > 12 && <p className="mt-1 text-[12px] opacity-65">Top 12 of {board.objects.length} computed objects by altitude.</p>}
              {board.objects.some((o: any) => o.altitude <= 0) && (
                <>
                  <h4 className="mt-4 text-[14px] font-black">Below horizon now — slit stays shut</h4>
                  <ul className="mt-1 space-y-1">
                    {board.objects.filter((o: any) => o.altitude <= 0).slice(0, 6).map((o: any) => (
                      <li key={o.name}>
                        <button type="button" disabled={busy} onClick={() => void load(observer, o.name)}
                          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13.5px] opacity-75"
                          style={sel?.name === o.name ? { backgroundColor: 'var(--dm-pick)', fontWeight: 800, opacity: 1 } : undefined}>
                          <span className="font-bold">{o.name}</span>
                          <span className="opacity-65">{o.kind}{o.constellation ? ` · ${o.constellation}` : ''}</span>
                          <span className="ml-auto font-mono">{o.altitude}° alt · {o.azimuth}° az</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {observer && (
                <button type="button" disabled={busy} className={`${ghost} mt-3`} onClick={() => void load(observer, 'Sun')}>
                  Check Sun guard
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'Targets' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[18px] font-black">Your targets ({board.counts.targets})</h3>
            {board.counts.targets === 0 && <p className="mt-2 text-sm opacity-75">No targets yet. Add one, or import from the Messier catalogue below.</p>}
            {board.targets.map((t: any) => (
              <p key={t.id} className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[color:var(--dm-row)] px-3 py-2 text-[13.5px]">
                <strong>{t.name}</strong>
                <span className="opacity-70">{t.type}{t.constellation ? ` · ${t.constellation}` : ''}{t.magnitude != null ? ` · mag ${t.magnitude}` : ''}</span>
                <span className="font-bold">{t.observed ? `✓ observed ${t.observationCount}×` : 'not observed yet'}</span>
                <span className="opacity-65">{t.ra || t.dec ? `RA ${t.ra || '—'} · Dec ${t.dec || '—'} (recorded)` : 'no coordinates recorded — no position claimed'}</span>
                {confirmKey === `target:${t.id}` ? (
                  <span role="alertdialog" aria-label={`Delete target ${t.name}?`} className="ml-auto flex flex-wrap items-center gap-2 text-[12.5px] font-semibold">
                    Delete “{t.name}”? Its observations stay in the log, unassigned.
                    <button type="button" disabled={busy} className="min-h-11 px-2 font-extrabold underline"
                      onClick={() => { setConfirmKey(''); void act(() => run('astronomy', 'target-delete', { id: t.id }), `Target “${t.name}” deleted. Observations of it stay in the log, unassigned.`); }}>
                      Delete target
                    </button>
                    <button type="button" className="min-h-11 px-2 font-extrabold underline" onClick={() => setConfirmKey('')}>Keep</button>
                  </span>
                ) : (
                  <button type="button" disabled={busy} className="ml-auto min-h-11 px-2 text-[12.5px] font-extrabold underline"
                    onClick={() => setConfirmKey(`target:${t.id}`)}>
                    Delete
                  </button>
                )}
              </p>
            ))}
            <form className="mt-4 border-t border-current/20 pt-3" onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => {
                const res = await run('astronomy', 'target-add', {
                  name: targetForm.name, type: targetForm.type, constellation: targetForm.constellation,
                  magnitude: targetForm.magnitude === '' ? undefined : Number(targetForm.magnitude),
                  ra: targetForm.ra || undefined, dec: targetForm.dec || undefined,
                });
                return { ...res, note: `Target “${res.target.name}” recorded.` };
              });
              if (r) setTargetForm({ name: '', type: 'nebula', constellation: '', magnitude: '', ra: '', dec: '' });
            }}>
              <div className="grid grid-cols-2 gap-2">
                <input aria-label="Target name" required className={`${input} col-span-2`} value={targetForm.name} onChange={(e) => setTargetForm({ ...targetForm, name: e.target.value })} placeholder="Target name" />
                <select aria-label="Target type" className={input} value={targetForm.type} onChange={(e) => setTargetForm({ ...targetForm, type: e.target.value })}>
                  {['planet', 'moon', 'star', 'double_star', 'galaxy', 'nebula', 'cluster', 'comet', 'asteroid', 'other'].map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
                </select>
                <input aria-label="Target constellation" className={input} value={targetForm.constellation} onChange={(e) => setTargetForm({ ...targetForm, constellation: e.target.value })} placeholder="Constellation" />
                <input aria-label="Target magnitude" type="number" step="any" className={input} value={targetForm.magnitude} onChange={(e) => setTargetForm({ ...targetForm, magnitude: e.target.value })} placeholder="Magnitude" />
                <input aria-label="Target RA" className={input} value={targetForm.ra} onChange={(e) => setTargetForm({ ...targetForm, ra: e.target.value })} placeholder="RA as recorded (optional)" />
                <input aria-label="Target Dec" className={input} value={targetForm.dec} onChange={(e) => setTargetForm({ ...targetForm, dec: e.target.value })} placeholder="Dec as recorded (optional)" />
                <p className="col-span-2 text-[12px] opacity-65">RA/Dec are stored as your record. The dome dial is driven only by computed Sun/Moon/planets/bright stars; a user target does not move the slit unless its body is computed above.</p>
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: COPPER }}>Add target</button>
            </form>
          </div>
          <div className={panel}>
            <h3 className="text-[18px] font-black">Messier catalogue</h3>
            <p className="text-[12.5px] opacity-70">{board.catalogNote}</p>
            <ul className="mt-3 space-y-1.5">
              {board.catalog.map((c: any) => (
                <li key={c.id} className="flex items-center gap-2 rounded-lg bg-[color:var(--dm-row)] px-3 py-1.5 text-[13.5px]">
                  <strong>{c.id} — {c.name}</strong>
                  <span className="opacity-70">{c.type} · {c.constellation} · mag {c.magnitude}</span>
                  <button type="button" disabled={busy} className="ml-auto min-h-11 px-2 text-[12.5px] font-extrabold underline"
                    onClick={() => void act(async () => {
                      const res = await run('astronomy', 'catalog-import', { catalogId: c.id });
                      return { ...res, note: `“${res.target.name}” added to your targets from the catalogue.` };
                    })}>
                    Add
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {tab === 'Log' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[18px] font-black">Observation log ({board.counts.observations})</h3>
            {board.observations.length === 0 && <p className="mt-2 text-sm opacity-75">Nothing logged yet. Log what you actually saw — the log never back-fills a sighting.</p>}
            {board.observations.slice(0, 12).map((o: any) => (
              <p key={o.id} className="mt-2 rounded-xl bg-[color:var(--dm-row)] px-3 py-2 text-[13.5px]">
                <strong>{o.targetName}</strong> · {o.date} · {'★'.repeat(o.rating)}{'☆'.repeat(5 - o.rating)}
                {o.conditions ? ` · ${o.conditions}` : ''}{o.notes ? ` — ${o.notes}` : ''}
              </p>
            ))}
            <form className="mt-4 border-t border-current/20 pt-3" onSubmit={async (e) => {
              e.preventDefault();
              const targetId = obsForm.targetId || board.targets[0]?.id;
              if (!targetId) { setError('Add a target first in Targets.'); return; }
              const r = await act(async () => {
                const res = await run('astronomy', 'observation-log', {
                  targetId, date: obsForm.date || undefined, notes: obsForm.notes, rating: Number(obsForm.rating),
                });
                return { ...res, note: `Observation of ${res.observation.targetName} logged for ${res.observation.date}.` };
              });
              if (r) setObsForm({ targetId: '', date: '', notes: '', rating: '4' });
            }}>
              <div className="grid grid-cols-2 gap-2">
                <select aria-label="Observation target" className={input} value={obsForm.targetId} onChange={(e) => setObsForm({ ...obsForm, targetId: e.target.value })}>
                  <option value="">First target</option>
                  {board.targets.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
                <input aria-label="Observation date" type="date" className={input} value={obsForm.date} onChange={(e) => setObsForm({ ...obsForm, date: e.target.value })} />
                <input aria-label="Observation notes" className={`${input} col-span-2`} value={obsForm.notes} onChange={(e) => setObsForm({ ...obsForm, notes: e.target.value })} placeholder="What you saw" />
                <label className="text-[13px] font-extrabold">Rating 0–5<input aria-label="Observation rating" type="number" min="0" max="5" className={`${input} mt-1`} value={obsForm.rating} onChange={(e) => setObsForm({ ...obsForm, rating: e.target.value })} /></label>
              </div>
              <button type="submit" disabled={busy} className={`${primary} mt-3`} style={{ backgroundColor: COPPER }}>Log observation</button>
            </form>
            <div className="mt-5 border-t border-current/20 pt-3">
              <h4 className="text-[15px] font-extrabold">Export / import the log</h4>
              <p className="mt-1 text-[12.5px] opacity-75">The export carries your targets, observations and sessions — session locations and notes travel in the file, so share it carefully. Observer coordinates, mount profile and co-observing rooms do not travel.</p>
              <p className="mt-2 flex gap-2">
                <button type="button" disabled={busy} className={ghost}
                  onClick={async () => {
                    const r = await act(() => run('astronomy', 'dome-export', {}));
                    if (r) {
                      const blob = new Blob([r.content], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a'); a.href = url; a.download = r.filename; a.click();
                      URL.revokeObjectURL(url);
                    }
                  }}>
                  Export log JSON
                </button>
                <button type="button" disabled={busy} className={ghost} onClick={() => fileRef.current?.click()}>Import log JSON</button>
                <input ref={fileRef} type="file" accept="application/json" aria-label="Import log JSON file" className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0]; if (!file) return;
                    await act(async () => run('astronomy', 'dome-import', { content: await file.text() }));
                    e.target.value = '';
                  }} />
              </p>
            </div>
          </div>
          <div className={panel}>
            <h3 className="text-[18px] font-black">Sessions ({board.counts.sessions})</h3>
            {board.sessions.slice(0, 8).map((x: any) => (
              <p key={x.id} className="mt-2 rounded-xl bg-[color:var(--dm-row)] px-3 py-2 text-[13.5px]">
                <strong>{x.date}</strong>{x.location ? ` · ${x.location}` : ''} · Bortle {x.bortle} · seeing {x.seeing} · transparency {x.transparency}
                {x.notes ? ` — ${x.notes}` : ''}
              </p>
            ))}
            {board.sessions.length === 0 && <p className="mt-2 text-sm opacity-75">No sessions recorded. Bortle/seeing are your own assessment, recorded as entered.</p>}
            <form className="mt-4 border-t border-current/20 pt-3" onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => {
                const res = await run('astronomy', 'session-create', {
                  date: sessionForm.date || undefined, location: sessionForm.location,
                  bortle: Number(sessionForm.bortle), seeing: sessionForm.seeing, transparency: sessionForm.transparency, notes: sessionForm.notes || undefined,
                });
                return { ...res, note: `Session recorded for ${res.session.date}.` };
              });
              if (r) setSessionForm({ date: '', location: '', bortle: '5', seeing: 'good', transparency: 'average', notes: '' });
            }}>
              <div className="grid grid-cols-2 gap-2">
                <input aria-label="Session date" type="date" className={input} value={sessionForm.date} onChange={(e) => setSessionForm({ ...sessionForm, date: e.target.value })} />
                <input aria-label="Session location" className={input} value={sessionForm.location} onChange={(e) => setSessionForm({ ...sessionForm, location: e.target.value })} placeholder="Where (your words)" />
                <label className="text-[13px] font-extrabold">Bortle 1–9<input aria-label="Bortle class" type="number" min="1" max="9" className={`${input} mt-1`} value={sessionForm.bortle} onChange={(e) => setSessionForm({ ...sessionForm, bortle: e.target.value })} /></label>
                <label className="text-[13px] font-extrabold">Seeing
                  <select aria-label="Seeing" className={`${input} mt-1`} value={sessionForm.seeing} onChange={(e) => setSessionForm({ ...sessionForm, seeing: e.target.value })}>
                    {['excellent', 'good', 'average', 'poor'].map((x) => <option key={x} value={x}>{x}</option>)}
                  </select>
                </label>
                <label className="text-[13px] font-extrabold">Transparency
                  <select aria-label="Transparency" className={`${input} mt-1`} value={sessionForm.transparency} onChange={(e) => setSessionForm({ ...sessionForm, transparency: e.target.value })}>
                    {['excellent', 'good', 'average', 'poor'].map((x) => <option key={x} value={x}>{x}</option>)}
                  </select>
                </label>
                <input aria-label="Session notes" className={`${input} col-span-2`} value={sessionForm.notes} onChange={(e) => setSessionForm({ ...sessionForm, notes: e.target.value })} placeholder="Session notes (your words)" />
              </div>
              <button type="submit" disabled={busy} className={`${ghost} mt-3`}>Record session</button>
            </form>
          </div>
        </div>
      )}

      {tab === 'Passes/Launches' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[18px] font-black">ISS passes + observing forecast</h3>
            <p className="text-[12.5px] opacity-70">
              ISS passes sampled from wheretheiss.at live positions for your location (next ~95 min);
              forecast from Open-Meteo (cloud/visibility/humidity, score formula stated). Fetched only when you ask;
              unavailable is said plainly, never filled in.
            </p>
            <p className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={busy || !observer} className={primary} style={{ backgroundColor: COPPER }}
                onClick={async () => {
                  setBusy(true); setError(''); setFetching('ISS passes from wheretheiss.at');
                  try {
                    const r = await run('space', 'iss-passes', { ...(observer || {}), minElevationDeg: 10 });
                    setPasses(r);
                  } catch { setPasses({ unavailable: 'wheretheiss.at unreachable from this server' }); }
                  finally { setBusy(false); setFetching(''); }
                }}>
                Fetch ISS passes
              </button>
              <button type="button" disabled={busy || !observer} className={ghost}
                onClick={async () => {
                  setBusy(true); setError(''); setFetching('forecast from Open-Meteo');
                  try {
                    const r = await run('astronomy', 'observing-forecast', { ...(observer || {}) });
                    setForecast(r);
                  } catch { setForecast({ unavailable: 'Open-Meteo unreachable from this server' }); }
                  finally { setBusy(false); setFetching(''); }
                }}>
                Fetch forecast
              </button>
            </p>
            {!observer && <p className="mt-2 text-sm font-bold">Set observer location in Tonight first — passes are for your sky.</p>}
            {fetching && !fetching.startsWith('launches') && <p role="status" className="mt-3 text-sm font-bold">Fetching {fetching}…</p>}
            {passes?.unavailable && <p className="mt-3 text-sm font-bold">ISS passes unavailable: {passes.unavailable}. Nothing estimated in its place.</p>}
            {passes && !passes.unavailable && (
              <div className="mt-3 text-[13.5px]">
                <p><strong>{passes.passes?.length ?? passes.count ?? 0} pass(es)</strong> above 10° in the sampled window{passes.source ? ` · source ${passes.source}` : ''}.</p>
                {(passes.passes || []).slice(0, 5).map((p: any, i: number) => (
                  <p key={i} className="mt-1 rounded-lg bg-[color:var(--dm-row)] px-3 py-1.5 font-mono text-[12.5px]">
                    {fmtLocal(p.startUtc)} → {fmtLocal(p.endUtc)} · peak {fmtLocal(p.peakUtc)}
                    {p.peakElevationDeg != null ? ` · max ${p.peakElevationDeg}°` : ''}{p.quality ? ` · ${p.quality}` : ''}{p.durationSeconds != null ? ` · ${Math.round(p.durationSeconds / 60)} min sampled` : ''}
                  </p>
                ))}
              </div>
            )}
            {forecast?.unavailable && <p className="mt-3 text-sm font-bold">Forecast unavailable: {forecast.unavailable}. No weather invented.</p>}
            {forecast && !forecast.unavailable && (
              <div className="mt-3 text-[13.5px]">
                <p><strong>Open-Meteo forecast</strong> · best 21:00–04:00 UTC sampled hour {forecast.bestWindow ? `${forecast.bestWindow.time} UTC · score ${forecast.bestWindow.observingScore} (${forecast.bestWindow.rating}) · cloud ${forecast.bestWindow.cloudCover}% · visibility ${forecast.bestWindow.visibilityM} m · humidity ${forecast.bestWindow.humidity}%` : '—'}</p>
                <p className="text-[12px] opacity-65">Score = 60% clear sky + 30% visibility + 10% humidity closeness to 50%, computed from forecast values. The 21:00–04:00 window is UTC as returned, not a claim about your local night; use Tonight for Sun-altitude darkness.</p>
              </div>
            )}
          </div>
          <div className={panel}>
            <h3 className="text-[18px] font-black">Upcoming launches</h3>
            <p className="text-[12.5px] opacity-70">Launch Library 2, fetched on request. NET = no earlier than; slips are normal and shown as returned.</p>
            <button type="button" disabled={busy} className={`${ghost} mt-3`}
              onClick={async () => {
                setBusy(true); setError(''); setFetching('launches from Launch Library 2');
                try { setLaunches(await run('space', 'launch-library-upcoming', { limit: 8 })); }
                catch (e: any) {
                  setLaunches({ unavailable: /rate limit/i.test(String(e.message || e))
                    ? 'Launch Library rate limit — try again in an hour'
                    : 'Launch Library unreachable from this server' });
                }
                finally { setBusy(false); setFetching(''); }
              }}>
              Fetch launches
            </button>
            {fetching.startsWith('launches') && <p role="status" className="mt-3 text-sm font-bold">Fetching {fetching}…</p>}
            {launches?.unavailable && <p className="mt-3 text-sm font-bold">Launches unavailable: {launches.unavailable}.</p>}
            {launches && !launches.unavailable && <p className="mt-3 text-[12.5px] opacity-70">{launches.count} launches · source {launches.source}</p>}
            {(launches?.launches || []).map((l: any) => (
              <p key={l.id} className="mt-2 rounded-xl bg-[color:var(--dm-row)] px-3 py-2 text-[13.5px]">
                <strong>{l.name}</strong><br />
                <span className="opacity-75">NET {l.net ? fmtLocal(l.net) : 'TBD'}{l.provider ? ` · ${l.provider}` : ''}{l.pad || l.location ? ` · ${l.pad || l.location}` : ''}</span>
              </p>
            ))}
          </div>
        </div>
      )}

      {tab === 'Planner' && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <div className={panel}>
            <h3 className="text-[18px] font-black">Ephemeris — next 7 days</h3>
            <p className="text-[12.5px] opacity-70">Moon phase/illumination and Sun/Moon rise-set computed for your location; times shown in your timezone.</p>
            <button type="button" disabled={busy || !observer} className={`${primary} mt-3`} style={{ backgroundColor: COPPER }}
              onClick={async () => {
                setBusy(true); setError('');
                try { setEphemeris(await run('astronomy', 'ephemeris-calendar', { ...(observer || {}), days: 7 })); }
                catch (e: any) { setError(humaniseDomeError(e)); }
                finally { setBusy(false); }
              }}>
              Compute ephemeris
            </button>
            {!observer && <p className="mt-2 text-sm font-bold">Set observer location in Tonight first.</p>}
            {(ephemeris?.calendar || []).map((d: any) => (
              <p key={d.date} className="mt-2 rounded-xl bg-[color:var(--dm-row)] px-3 py-2 text-[13.5px]">
                <strong>{d.date}</strong> · {d.moonPhase} {Math.round(d.moonIllumination * 100)}% lit ·
                sunrise {fmtLocal(d.sunrise)} · sunset {fmtLocal(d.sunset)} · moonrise {fmtLocal(d.moonrise)}
              </p>
            ))}
            <form className="mt-5 border-t border-current/20 pt-3" onSubmit={async (e) => {
              e.preventDefault();
              await act(() => run('astronomy', 'dome-calendar', { date: planForm.date, title: planForm.title || 'Observing session' }));
            }}>
              <p className="text-sm font-extrabold">Calendar observing plan</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input aria-label="Plan date" type="date" required className={input} value={planForm.date} onChange={(e) => setPlanForm({ ...planForm, date: e.target.value })} />
                <input aria-label="Plan title" className={input} value={planForm.title} onChange={(e) => setPlanForm({ ...planForm, title: e.target.value })} placeholder="Observe M42" />
              </div>
              <button type="submit" disabled={busy} className={`${ghost} mt-2`}>Add Calendar plan</button>
            </form>
          </div>
          <div className={panel}>
            <h3 className="text-[18px] font-black">Wishlist + events</h3>
            <p className="text-[13px] opacity-75">{board.counts.wishlist} wishlist · {board.counts.events} events · {board.counts.equipment} equipment recorded.</p>
            {board.wishlist.map((w: any) => (
              <p key={w.id} className="mt-2 rounded-xl bg-[color:var(--dm-row)] px-3 py-2 text-[13.5px]">
                <strong>{w.name}</strong> · {w.priority} priority{w.constellation ? ` · ${w.constellation}` : ''}
              </p>
            ))}
            {board.events.map((ev: any) => (
              <p key={ev.id} className="mt-2 rounded-xl bg-[color:var(--dm-row)] px-3 py-2 text-[13.5px]">
                <strong>{ev.name}</strong> · {ev.date} · {String(ev.kind).replace(/_/g, ' ')}{ev.notes ? ` — ${ev.notes}` : ''}
              </p>
            ))}
            <form className="mt-4 border-t border-current/20 pt-3" onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => {
                const res = await run('astronomy', 'wishlist-add', { name: wishForm.name, priority: wishForm.priority });
                return { ...res, note: `“${res.entry.name}” on the wishlist (${res.entry.priority}).` };
              });
              if (r) setWishForm({ name: '', priority: 'medium' });
            }}>
              <div className="grid grid-cols-2 gap-2">
                <input aria-label="Wishlist name" required className={input} value={wishForm.name} onChange={(e) => setWishForm({ ...wishForm, name: e.target.value })} placeholder="Want to see…" />
                <select aria-label="Wishlist priority" className={input} value={wishForm.priority} onChange={(e) => setWishForm({ ...wishForm, priority: e.target.value })}>
                  {['high', 'medium', 'low'].map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </div>
              <button type="submit" disabled={busy} className={`${ghost} mt-2`}>Add to wishlist</button>
            </form>
            <div className="mt-4 border-t border-current/20 pt-3">
              <p className="text-sm font-extrabold">Equipment recorded</p>
              {board.equipment.length === 0 && <p className="mt-1 text-[13px] opacity-70">No equipment recorded. Add only gear you actually have; nothing here claims a connected device.</p>}
              {board.equipment.map((eq: any) => (
                <p key={eq.id} className="mt-1 text-[13.5px]">{eq.name} · {eq.kind}{eq.specs ? ` · ${eq.specs}` : ''}{eq.aperture ? ` · aperture ${eq.aperture}` : ''}{eq.focalLength ? ` · focal ${eq.focalLength}` : ''}</p>
              ))}
              <form className="mt-3" onSubmit={async (e) => {
                e.preventDefault();
                const r = await act(async () => {
                  const res = await run('astronomy', 'equipment-add', { name: equipmentForm.name, kind: equipmentForm.kind, specs: equipmentForm.specs });
                  return { ...res, note: `Equipment “${res.equipment.name}” recorded (${res.equipment.kind}). Record only — no device contacted.` };
                });
                if (r) setEquipmentForm({ name: '', kind: 'telescope', specs: '' });
              }}>
                <div className="grid grid-cols-2 gap-2">
                  <input aria-label="Equipment name" required className={input} value={equipmentForm.name} onChange={(e) => setEquipmentForm({ ...equipmentForm, name: e.target.value })} placeholder="Equipment name" />
                  <select aria-label="Equipment kind" className={input} value={equipmentForm.kind} onChange={(e) => setEquipmentForm({ ...equipmentForm, kind: e.target.value })}>
                    {['telescope', 'eyepiece', 'camera', 'binoculars', 'mount', 'filter', 'other'].map((x) => <option key={x} value={x}>{x}</option>)}
                  </select>
                  <input aria-label="Equipment specs" className={`${input} col-span-2`} value={equipmentForm.specs} onChange={(e) => setEquipmentForm({ ...equipmentForm, specs: e.target.value })} placeholder="Specs as recorded" />
                </div>
                <button type="submit" disabled={busy} className={`${ghost} mt-2`}>Record equipment</button>
              </form>
            </div>
            <form className="mt-4 border-t border-current/20 pt-3" onSubmit={async (e) => {
              e.preventDefault();
              const r = await act(async () => {
                const res = await run('astronomy', 'event-add', { name: eventForm.name, date: eventForm.date, kind: eventForm.kind, notes: eventForm.notes });
                return { ...res, note: `Event “${res.event.name}” recorded for ${res.event.date}. Your record, not a sourced prediction.` };
              });
              if (r) setEventForm({ name: '', date: '', kind: 'meteor_shower', notes: '' });
            }}>
              <p className="text-sm font-extrabold">Record an event</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <input aria-label="Event name" required className={input} value={eventForm.name} onChange={(e) => setEventForm({ ...eventForm, name: e.target.value })} placeholder="Event name" />
                <input aria-label="Event date" type="date" required className={input} value={eventForm.date} onChange={(e) => setEventForm({ ...eventForm, date: e.target.value })} />
                <select aria-label="Event kind" className={input} value={eventForm.kind} onChange={(e) => setEventForm({ ...eventForm, kind: e.target.value })}>
                  {['eclipse', 'meteor_shower', 'conjunction', 'opposition', 'transit', 'comet', 'other'].map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
                </select>
                <input aria-label="Event notes" className={input} value={eventForm.notes} onChange={(e) => setEventForm({ ...eventForm, notes: e.target.value })} placeholder="Notes / source" />
              </div>
              <button type="submit" disabled={busy} className={`${ghost} mt-2`}>Record event</button>
            </form>
          </div>
        </div>
      )}

      </motion.div>
      </AnimatePresence>

      <footer className={`mt-4 flex flex-wrap justify-between gap-2 border-t pt-3 text-[12.5px] font-semibold opacity-85 border-[color:var(--dm-line)]`}>
        <span>Calendar plan in Planner · Files via log export · Darkroom/Local/Marketplace link-only, not counted</span>
        <span>{board.note}</span>
      </footer>
      <p className="mt-1 text-[12px] opacity-65">
        Not here, named: co-observing rooms, NASA explorer/APOD feed, calculators, AR pointing, sky-chart
        workbench (old panels unmounted, records preserved); Messier catalogue carries no coordinates so no
        catalogue position is claimed; manifest label held for the Home pass.
      </p>
    </section>
  );
}
