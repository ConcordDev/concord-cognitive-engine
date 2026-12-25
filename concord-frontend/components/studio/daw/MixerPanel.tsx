'use client';

import { useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import type { AutomationCurve, DAWProject, DAWTrack, EffectType } from '@/lib/daw/types';
import { automationTargets, writeLanePoint } from '@/lib/daw/automation-targets';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import { useBeatFrame } from './engine-hooks';
import { meterZone } from '../booth/tokens';
import { NEW_GROUP, groupMembers, isGroupBus, wouldLoop } from '@/lib/daw/groups';
import { TRIM_MAX, TRIM_MIN, insertSlots, toggleInsert, trimLabel } from '@/lib/daw/channel-strip';
import { DEVICE_SPECS, newDevice } from './DevicePanel';
import { useCompact } from './useCompact';

export const MASTER_ID = '__master__';

export type AutomationMode = 'read' | 'off' | 'touch' | 'latch';
const MODES: AutomationMode[] = ['read', 'touch', 'latch', 'off'];

export interface MixerPanelProps {
  project: DAWProject;
  selectedTrackId: string | null;
  onSelectTrack: (id: string) => void;
  onTrack: (id: string, patch: Partial<DAWTrack>, key?: string) => void;
  onMasterVolume: (db: number) => void;
  onToggleMastering: () => void;
  /** 'group' adds a group bus; with `routeTrackId` that track's Output goes into it. */
  onAddReturn: (kind: 'reverb' | 'delay' | 'vca' | 'group', routeTrackId?: string) => void;
  onAutomation: (mode: AutomationMode) => void;
  /** 'console' is the Mix room's full-height desk; 'compact' fits a bottom pane. */
  size?: 'compact' | 'console';
}

const dbLabel = (v: number) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(1)}` : '-∞');

export function MixerPanel(p: MixerPanelProps) {
  const tracks = p.project.tracks.filter((t) => t.type !== 'master');
  const buses = tracks.filter((t) => t.type === 'bus' && !t.vca);
  const vcas = tracks.filter((t) => t.vca);
  const meters = useRef<Map<string, HTMLDivElement>>(new Map());
  const peaks = useRef<Map<string, HTMLSpanElement>>(new Map());
  const rms = useRef<Map<string, HTMLSpanElement>>(new Map());
  const corr = useRef<Map<string, HTMLSpanElement>>(new Map());
  const lufs = useRef<HTMLSpanElement>(null);
  const tp = useRef<HTMLSpanElement>(null);
  const hold = useRef<Map<string, { db: number; at: number }>>(new Map());
  useBeatFrame(() => {
    const eng = getStudioEngine();
    const now = performance.now();
    for (const [id, el] of meters.current) {
      const meter = id === MASTER_ID ? null : eng.trackMeter(id);
      const db = id === MASTER_ID ? eng.masterPeakDb() : meter!.peak;
      el.style.height = `${Math.max(0, Math.min(100, ((db + 60) / 66) * 100))}%`;
      el.dataset.zone = meterZone(db, -6, -0.3);
      const h = hold.current.get(id);
      if (!h || db > h.db || now - h.at > 1500) hold.current.set(id, { db, at: now });
      const lab = peaks.current.get(id);
      const hv = hold.current.get(id)!.db;
      if (lab) { lab.textContent = hv <= -60 ? '' : hv.toFixed(1); lab.dataset.zone = meterZone(hv, -6, -0.3); }
      const rmsEl = rms.current.get(id);
      if (rmsEl) rmsEl.textContent = meter && meter.rms > -60 ? meter.rms.toFixed(0) : '';
      const corrEl = corr.current.get(id);
      if (corrEl) corrEl.textContent = meter ? meter.correlation.toFixed(2) : '';
    }
    const loud = eng.masterLoudness();
    if (lufs.current) lufs.current.textContent = Number.isFinite(loud.integratedLufs) ? `${loud.integratedLufs.toFixed(1)} LUFS` : '';
    if (tp.current) tp.current.textContent = Number.isFinite(loud.truePeakDbtp) ? `${loud.truePeakDbtp.toFixed(1)} dBTP` : '';
  });
  const selected = tracks.find((t) => t.id === p.selectedTrackId) || null;
  const big = p.size === 'console';
  // On a phone the Inserts pane does this job, so the faders get the height.
  const small = useCompact();
  // Every strip reserves the longest strip's insert slots, so all the faders line up.
  const slots = Math.max(0, ...tracks.map((t) => { const s = insertSlots(t.effectChain); return s.shown.length + (s.more ? 1 : 0); }));
  const anyGroup = tracks.some(isGroupBus);
  const strip = (id: string, name: string, color: string, vol: number, onVol: (v: number) => void, extra?: ReactNode, t?: DAWTrack) => (
    <div key={id} className={cn('bo-metal flex flex-shrink-0 flex-col items-center gap-1 rounded-md border p-1.5', big ? 'w-24' : 'w-20', p.selectedTrackId === id && 'ring-1 ring-[var(--bo-amber)]')} data-testid="studio-mixer-strip">
      <div className="h-1 w-full rounded" style={{ background: color }} />
      <button type="button" onClick={() => p.onSelectTrack(id)} aria-pressed={p.selectedTrackId === id} aria-label={`Select ${name}`} className="bo-scribble w-full truncate px-1 text-center text-sm leading-5" title={`${name}: select to edit its inserts`}>{name}</button>
      {!small && t && !t.vca && <StripInput track={t} name={name} onTrack={p.onTrack} />}
      {!small && t && !t.vca && <StripInserts track={t} name={name} slots={slots} onTrack={p.onTrack} onSelect={() => p.onSelectTrack(t.id)} />}
      {t && !t.vca && (
        <input type="range" min={-1} max={1} step={0.01} value={t.pan} onChange={(e) => p.onTrack(t.id, { pan: Number(e.target.value) }, `pan-${t.id}`)} onDoubleClick={() => p.onTrack(t.id, { pan: 0 })} className="mb-1.5 mt-0.5 h-1 w-full accent-zinc-300" aria-label={`${name} pan`} />
      )}
      <div className={cn('flex w-full flex-1 items-stretch justify-center gap-1.5', big ? 'min-h-36' : 'min-h-28')}>
        {big && <FaderScale />}
        <input
          type="range" min={-60} max={6} step={0.1}
          value={Number.isFinite(vol) ? Math.max(-60, vol) : -60}
          onChange={(e) => { const v = Number(e.target.value); onVol(v <= -60 ? -Infinity : v); }}
          onDoubleClick={() => onVol(0)}
          className="bo-fader"
          aria-label={`${name} volume`}
        />
        <div className={cn('bo-well relative overflow-hidden rounded-sm', big ? 'w-2.5' : 'w-2')}>
          <div ref={(el) => { if (el) meters.current.set(id, el); else meters.current.delete(id); }} className="bo-meter-fill absolute bottom-0 w-full" />
        </div>
      </div>
      <div className="flex w-full justify-between text-[9px] tabular-nums text-zinc-400">
        <span>{dbLabel(vol)}</span>
        <span className="bo-peak" ref={(el) => { if (el) peaks.current.set(id, el); else peaks.current.delete(id); }} />
      </div>
      <div className="flex h-3 w-full justify-between text-[8px] tabular-nums text-zinc-500">
        {t && !t.vca && <span ref={(el) => { if (el) rms.current.set(id, el); else rms.current.delete(id); }} title="RMS" />}
        {t && !t.vca && <span ref={(el) => { if (el) corr.current.set(id, el); else corr.current.delete(id); }} title="Correlation" />}
      </div>
      <div className={cn('flex w-full flex-shrink-0 flex-col items-center justify-end', anyGroup ? 'min-h-[52px]' : 'min-h-[42px]')}>{extra}</div>
    </div>
  );
  return (
    <div className="bo-tight flex h-full flex-col" data-testid="studio-mixer">
      <div className="flex min-h-0 flex-1 gap-1.5 overflow-x-auto p-2">
        {tracks.map((t) => strip(t.id, t.name, t.color, t.volume, (v) => p.onTrack(t.id, { volume: v }, `vol-${t.id}`), t.vca ? undefined : (
          <div className="flex flex-col items-center gap-0.5">
          {isGroupBus(t) && (() => {
            const n = groupMembers(p.project, t.id).length;
            return <span className="text-[9px] text-zinc-400" title={n ? `${n} ${n === 1 ? 'track plays' : 'tracks play'} through this group` : 'Route tracks here with their Output'} data-testid="studio-group-tag">Group · {n} in</span>;
          })()}
          <div className="flex gap-1">
            <button type="button" onClick={(e) => { e.stopPropagation(); p.onTrack(t.id, { mute: !t.mute }); }} className={cn('h-5 w-6 rounded text-[10px] font-bold', t.mute ? 'bg-amber-500 text-black' : 'bg-white/5 text-zinc-400')} aria-label={`${t.name} mute`}>M</button>
            <button type="button" onClick={(e) => { e.stopPropagation(); p.onTrack(t.id, { solo: !t.solo }); }} className={cn('h-5 w-6 rounded text-[10px] font-bold', t.solo ? 'bg-sky-400 text-black' : 'bg-white/5 text-zinc-400')} aria-label={`${t.name} solo`}>S</button>
          </div>
          </div>
        ), t))}
        <div className="mx-1 w-px bg-white/10" />
        {strip(MASTER_ID, 'Master', 'var(--bo-cream)', p.project.masterBus.volume, p.onMasterVolume, (
          <div className="flex w-full flex-col items-center gap-0.5">
            <button type="button" onClick={(e) => { e.stopPropagation(); p.onToggleMastering(); }} className={cn('w-full rounded px-1 py-0.5 text-[9px]', p.project.masteringChain.enabled ? 'bg-violet-500/30 text-violet-100' : 'bg-white/5 text-zinc-500')} title="Mastering chain on/off">
              {p.project.masteringChain.enabled ? 'Mastering on' : 'Mastering off'}
            </button>
            <span ref={lufs} className="text-[8px] tabular-nums text-zinc-400" data-testid="studio-master-lufs" />
            <span ref={tp} className="text-[8px] tabular-nums text-zinc-500" data-testid="studio-master-truepeak" />
          </div>
        ))}
      </div>
      <MixRoute project={p.project} track={selected} buses={buses} vcas={vcas} onTrack={p.onTrack} onAddReturn={p.onAddReturn} onAutomation={p.onAutomation} />
    </div>
  );
}

function MixRoute({ project, track, buses, vcas, onTrack, onAddReturn, onAutomation }: {
  project: DAWProject;
  track: DAWTrack | null;
  buses: DAWTrack[];
  vcas: DAWTrack[];
  onTrack: MixerPanelProps['onTrack'];
  onAddReturn: MixerPanelProps['onAddReturn'];
  onAutomation: MixerPanelProps['onAutomation'];
}) {
  // A bus can't feed one that already feeds it.
  const reachable = track ? buses.filter((b) => !wouldLoop(project, track.id, b.id)) : [];
  const groups = reachable.filter((b) => isGroupBus(b));
  const returns = reachable.filter((b) => !isGroupBus(b));
  const mode: AutomationMode = MODES.includes(project.transport.automation as AutomationMode) ? project.transport.automation as AutomationMode : 'read';
  const sends = track ? Object.entries(track.sendLevels || {}) : [];
  const targets = track ? automationTargets(project, track) : [];
  const [lanePath, setLanePath] = useState('volume');
  const target = targets.find((t) => t.path === lanePath) || targets[0];
  const lane = target ? track?.automationLanes.find((l) => l.parameterPath === target.path) : undefined;
  const setSend = (busId: string, level: number | null, pre?: boolean) => {
    if (!track) return;
    const sendLevels = { ...track.sendLevels };
    const sendPre = { ...(track.sendPre || {}) };
    if (level == null) { delete sendLevels[busId]; delete sendPre[busId]; }
    else { sendLevels[busId] = level; if (pre != null) sendPre[busId] = pre; }
    onTrack(track.id, { sendLevels, sendPre }, `send-${track.id}`);
  };
  const addPoint = () => {
    if (!track || !target) return;
    const beat = Math.round(Math.max(0, getStudioEngine().getBeat()) * 100) / 100;
    onTrack(track.id, { automationLanes: writeLanePoint(track, target, beat, target.value) }, `lane-${track.id}-${target.path}`);
  };
  const setPoints = (points: NonNullable<typeof lane>['points'], key: string) => {
    if (!track || !lane) return;
    onTrack(track.id, { automationLanes: track.automationLanes.map((l) => (l.id === lane.id ? { ...l, points } : l)) }, key);
  };
  return (
    <div className="flex items-center gap-2 overflow-x-auto whitespace-nowrap border-t border-white/10 px-2 py-1.5 text-[10px] text-zinc-400 sm:flex-wrap" data-testid="studio-mix-route">
      <button type="button" onClick={() => onAddReturn('reverb')} className="rounded bg-white/5 px-2 py-1 text-zinc-200 hover:bg-white/10">Add return (Reverb)</button>
      <button type="button" onClick={() => onAddReturn('delay')} className="rounded bg-white/5 px-2 py-1 text-zinc-200 hover:bg-white/10">Add return (Delay)</button>
      <button type="button" onClick={() => onAddReturn('group')} className="rounded bg-white/5 px-2 py-1 text-zinc-200 hover:bg-white/10" title="A group (sub) bus: route drums or vocals into it with their Output to mix them together" data-testid="studio-add-group">Add group bus</button>
      <button type="button" onClick={() => onAddReturn('vca')} className="rounded bg-white/5 px-2 py-1 text-zinc-200 hover:bg-white/10">Add VCA</button>
      <label className="flex items-center gap-1">
        Automation
        <select aria-label="Automation mode" value={mode} onChange={(e) => onAutomation(MODES.includes(e.target.value as AutomationMode) ? e.target.value as AutomationMode : 'read')} className="rounded bg-black/40 px-1 py-0.5 text-zinc-100" title="Read plays lanes. Touch writes the knobs you move while the song plays. Latch also holds the last value until you stop.">
          <option value="read">Read</option>
          <option value="touch">Touch</option>
          <option value="latch">Latch</option>
          <option value="off">Off</option>
        </select>
      </label>
      {track && !track.vca && (
        <label className="flex items-center gap-1">
          Output
          <select
            aria-label={`${track.name} output`}
            value={reachable.some((b) => b.id === track.outputTarget) ? track.outputTarget : 'master'}
            onChange={(e) => {
              if (e.target.value === NEW_GROUP) onAddReturn('group', track.id);
              else onTrack(track.id, { outputTarget: e.target.value }, `out-${track.id}`);
            }}
            className="rounded bg-black/40 px-1 py-0.5 text-zinc-100"
          >
            <option value="master">Master</option>
            {groups.length > 0 && (
              <optgroup label="Groups">
                {groups.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </optgroup>
            )}
            {returns.length > 0 && (
              <optgroup label="Returns">
                {returns.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </optgroup>
            )}
            <option value={NEW_GROUP}>New group bus…</option>
          </select>
        </label>
      )}
      {track && !track.vca && vcas.length > 0 && (
        <label className="flex items-center gap-1">
          VCA
          <select aria-label={`${track.name} VCA`} value={track.vcaId || ''} onChange={(e) => onTrack(track.id, { vcaId: e.target.value || null }, `vca-${track.id}`)} className="rounded bg-black/40 px-1 py-0.5 text-zinc-100">
            <option value="">None</option>
            {vcas.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
        </label>
      )}
      {track && !track.vca && returns.length > 0 && (
        <label className="flex items-center gap-1">
          Send
          <select aria-label={`${track.name} add send`} value="" onChange={(e) => { if (e.target.value) setSend(e.target.value, track.sendLevels[e.target.value] ?? 0, false); }} className="rounded bg-black/40 px-1 py-0.5 text-zinc-100">
            <option value="">Add…</option>
            {returns.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
      )}
      {track && sends.map(([busId, level]) => {
        const bus = buses.find((b) => b.id === busId);
        if (!bus) return null;
        const pre = track.sendPre?.[busId] === true;
        return (
          <span key={busId} className="flex items-center gap-1">
            <span className="max-w-16 truncate">{bus.name}</span>
            <input aria-label={`${bus.name} send level`} type="range" min={-60} max={6} step={0.5} value={Math.max(-60, level)} onChange={(e) => setSend(busId, Number(e.target.value), pre)} className="h-1 w-16 accent-violet-400" />
            <label className="flex items-center gap-0.5"><input type="checkbox" checked={pre} onChange={(e) => setSend(busId, level, e.target.checked)} aria-label={`${bus.name} pre-fader`} />pre</label>
            <button type="button" onClick={() => setSend(busId, null)} className="text-zinc-500 hover:text-red-400" aria-label={`Remove ${bus.name} send`}>×</button>
          </span>
        );
      })}
      {track && target && (
        <span className="flex flex-wrap items-center gap-1" data-testid="studio-mix-lane">
          <select aria-label={`${track.name} automation lane`} value={target.path} onChange={(e) => setLanePath(e.target.value)} className="max-w-40 rounded bg-black/40 px-1 py-0.5 text-zinc-100">
            {targets.map((t) => <option key={t.path} value={t.path}>{t.name}</option>)}
          </select>
          <button type="button" onClick={addPoint} className="rounded bg-white/5 px-1.5 py-0.5 text-zinc-200" title="Add a point at the playhead with the knob's value">Add point</button>
          {(lane?.points || []).slice().sort((a, b) => a.beat - b.beat).map((pt) => (
            <span key={pt.id} className="flex items-center gap-0.5">
              <span className="tabular-nums">{pt.beat}</span>
              <input aria-label={`${target.name} at beat ${pt.beat}`} type="number" step={target.max - target.min > 4 ? 0.1 : 0.01} min={target.min} max={target.max} value={pt.value} onChange={(e) => {
                const v = Math.max(target.min, Math.min(target.max, Number(e.target.value)));
                setPoints(lane!.points.map((x) => (x.id === pt.id ? { ...x, value: v } : x)), `lane-pt-${pt.id}`);
              }} className="w-14 rounded bg-black/40 px-0.5 text-zinc-100" />
              <select aria-label={`Curve at beat ${pt.beat}`} value={pt.curve === 'step' ? 'step' : 'linear'} onChange={(e) => {
                const curve: AutomationCurve = e.target.value === 'step' ? 'step' : 'linear';
                setPoints(lane!.points.map((x) => (x.id === pt.id ? { ...x, curve } : x)), `lane-curve-${pt.id}`);
              }} className="rounded bg-black/40 text-zinc-100">
                <option value="linear">linear</option>
                <option value="step">step</option>
              </select>
              <button type="button" aria-label={`Delete ${target.name} point at ${pt.beat}`} onClick={() => setPoints(lane!.points.filter((x) => x.id !== pt.id), `lane-del-${pt.id}`)}>×</button>
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

const MARKS = [6, 0, -6, -12, -24, -40, -60];

/** Decibel marks beside a fader, spaced the way its cap travels. */
function FaderScale() {
  return (
    <div className="relative w-4 text-[8px] tabular-nums text-zinc-500" aria-hidden>
      {MARKS.map((db) => <span key={db} className="absolute right-0 -translate-y-1/2 leading-none" style={{ top: `calc(${CAP / 2}px + (100% - ${CAP}px) * ${(6 - db) / 66})` }}>{db === -60 ? '∞' : Math.abs(db)}</span>)}
    </div>
  );
}
/** Height of the fader cap in booth.css, in px. */
const CAP = 30;

/** Top of a strip: input trim and polarity flip, before the inserts. */
function StripInput({ track, name, onTrack }: { track: DAWTrack; name: string; onTrack: MixerPanelProps['onTrack'] }) {
  const trim = Number.isFinite(track.trimDb) ? (track.trimDb as number) : 0;
  return (
    <div className="flex w-full items-center gap-1" data-testid="studio-strip-input">
      <input
        type="range" min={TRIM_MIN} max={TRIM_MAX} step={0.5}
        value={Math.max(TRIM_MIN, Math.min(TRIM_MAX, trim))}
        onChange={(e) => onTrack(track.id, { trimDb: Number(e.target.value) }, `trim-${track.id}`)}
        onDoubleClick={() => onTrack(track.id, { trimDb: 0 })}
        className="h-1 min-w-0 flex-1 accent-amber-300"
        aria-label={`${name} input trim`}
        aria-valuetext={trimLabel(trim)}
        title={`Input trim ${trimLabel(trim)} (double-click for 0)`}
      />
      <button
        type="button"
        onClick={() => onTrack(track.id, { phaseInvert: !track.phaseInvert })}
        aria-pressed={!!track.phaseInvert}
        aria-label={`${name} phase invert`}
        title="Flip polarity (phase)"
        className={cn('h-4 w-5 flex-shrink-0 rounded text-[10px] leading-4', track.phaseInvert ? 'bg-amber-400 text-black' : 'bg-white/5 text-zinc-400')}
      >
        Ø
      </button>
    </div>
  );
}

/** The strip's insert slots: each device with an on/off light, and a menu to add one. */
function StripInserts({ track, name, slots, onTrack, onSelect }: { track: DAWTrack; name: string; slots: number; onTrack: MixerPanelProps['onTrack']; onSelect: () => void }) {
  const chain = track.effectChain || [];
  const { shown, more } = insertSlots(chain);
  return (
    <div className="flex w-full flex-col gap-0.5" style={{ minHeight: slots * 16 + 18 }} data-testid="studio-strip-inserts">
      {shown.map((fx) => {
        const on = fx.enabled !== false;
        return (
          <div key={fx.id} className="flex w-full items-center gap-1 rounded bg-black/30 px-0.5" data-testid="studio-strip-insert">
            <button
              type="button"
              onClick={() => onTrack(track.id, { effectChain: toggleInsert(chain, fx.id) })}
              aria-pressed={on}
              aria-label={`${name} ${fx.name} on`}
              title={on ? `Bypass ${fx.name}` : `Turn ${fx.name} on`}
              className={cn('h-2 w-2 flex-shrink-0 rounded-full', on ? 'bg-emerald-400' : 'bg-zinc-600')}
            />
            <button type="button" onClick={onSelect} className={cn('min-w-0 flex-1 truncate text-left text-[9px]', on ? 'text-zinc-200' : 'text-zinc-500 line-through')} title={`Edit ${fx.name}`}>
              {fx.name}
            </button>
          </div>
        );
      })}
      {more > 0 && <button type="button" onClick={onSelect} className="text-left text-[9px] text-zinc-500 hover:text-zinc-300">+{more} more</button>}
      <select
        value=""
        onChange={(e) => {
          const type = e.target.value as EffectType;
          if (!type) return;
          onTrack(track.id, { effectChain: [...chain, newDevice(type)] });
          onSelect();
        }}
        aria-label={`${name} add insert`}
        className="w-full rounded bg-black/30 px-0.5 text-[9px] text-zinc-400"
      >
        <option value="">+ Insert</option>
        {DEVICE_SPECS.map((d) => <option key={d.type} value={d.type}>{d.name}</option>)}
      </select>
    </div>
  );
}
