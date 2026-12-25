'use client';

import type { DAWClip, DAWProject, DAWTrack, EffectInstance, TrackRole, MasteringChain, TransportConfig } from '@/lib/daw/types';
import { TRACK_COLORS, trackKind } from '@/lib/daw/project';
import { crossfadeOverlaps, followTempoStretch } from '@/lib/daw/clip-edit';
import { cn } from '@/lib/utils';
import { useState } from 'react';
import { AudioLines, AudioWaveform, Loader2, Plus, ShieldCheck, Split } from 'lucide-react';
import { DeviceCard, DEVICE_SPECS, newDevice } from './DevicePanel';
import { MultibandCard } from './MultibandCard';
import { masterOrder, moveItem, moveMasterSlot } from '@/lib/daw/master-chain';
import { RecordPanel } from './RecordPanel';
import type { InputRecorderApi } from './useInputRecorder';

const ROLES: TrackRole[] = ['vocal', 'drums', 'kick', 'bass', 'keys', 'guitar', 'synth', 'pad', 'fx', 'other'];

function Num({ label, value, min, max, step, onChange, unit }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-2 text-[10px] text-zinc-400">
      <span className="w-16">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-1 flex-1 accent-violet-400" />
      <span className="w-12 text-right tabular-nums">{value.toFixed(step < 1 ? 2 : 0)}{unit}</span>
    </label>
  );
}

export interface InspectorProps {
  project: DAWProject;
  track: DAWTrack | null;
  clip: DAWClip | null;
  recorder: InputRecorderApi;
  onTrack: (patch: Partial<DAWTrack>, key?: string) => void;
  onClip: (patch: Partial<DAWClip>, key?: string) => void;
  onDeleteTrack: () => void;
  onDuplicateTrack: () => void;
  onTransport: (patch: Partial<TransportConfig>) => void;
  onProject?: (project: DAWProject) => void;
  /** Split the selected audio clip's song into vocals, drums, bass and other tracks. */
  onSplitStems?: () => void;
  /** On a vocal track: go to the vocal desk in the Write room. */
  onFinishVocal?: () => void;
  /** Open what was read out of this clip's song. */
  onBreakdown?: () => void;
  /** What a split under way is doing, or null. */
  splitting?: string | null;
  /** Keep the selected clip's song, its stems and this session as private DTUs (shown once the song is split). */
  onKeep?: () => void;
  /** What a keep under way is doing, or null. */
  keeping?: string | null;
  /** True once this song and its stems are kept as DTUs. */
  kept?: boolean;
}

export function Inspector({ project, track, clip, recorder, onTrack, onClip, onDeleteTrack, onDuplicateTrack, onTransport, onProject, onSplitStems, onFinishVocal, onBreakdown, splitting, onKeep, keeping, kept }: InspectorProps) {
  const sec = 'space-y-2 border-b border-white/5 p-3';
  return (
    <div className="w-full flex-shrink-0 overflow-y-auto border-t border-white/5 bg-[var(--bo-console)] sm:h-full sm:w-64 sm:border-l sm:border-t-0" data-testid="studio-inspector">
      {track && trackKind(track) === 'audio' && (track.role !== 'fx' || track.armed) && <div className={sec}><RecordPanel api={recorder} transport={project.transport} onTransport={onTransport} /></div>}
      {track ? (
        <div className={sec}>
          <div className="text-[11px] font-medium text-zinc-200">Track</div>
          <input value={track.name} onChange={(e) => onTrack({ name: e.target.value }, `name-${track.id}`)} className="w-full rounded bg-black/40 px-2 py-1 text-xs" />
          <div className="flex flex-wrap gap-1">
            {TRACK_COLORS.map((c) => <button key={c} onClick={() => onTrack({ color: c })} className={cn('h-4 w-4 rounded', track.color === c && 'ring-2 ring-white')} style={{ background: c }} aria-label={`Color ${c}`} />)}
          </div>
          <label className="flex items-center gap-2 text-[10px] text-zinc-400">
            <span className="w-16">Role</span>
            <select value={track.role || ''} onChange={(e) => onTrack({ role: (e.target.value || undefined) as TrackRole | undefined })} className="flex-1 rounded bg-black/40 px-1 py-0.5 text-xs text-zinc-200">
              <option value="">Auto</option>
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <Num label="Volume" value={Number.isFinite(track.volume) ? track.volume : -60} min={-60} max={6} step={0.5} unit=" dB" onChange={(v) => onTrack({ volume: v <= -60 ? -Infinity : v }, `vol-${track.id}`)} />
          <Num label="Pan" value={track.pan} min={-1} max={1} step={0.05} onChange={(v) => onTrack({ pan: v }, `pan-${track.id}`)} />
          <Num label="Input trim" value={track.trimDb ?? 0} min={-24} max={24} step={0.5} unit=" dB" onChange={(v) => onTrack({ trimDb: v }, `trim-${track.id}`)} />
          <label className="flex items-center gap-2 text-[10px] text-zinc-400">
            <span className="w-16">Duck from</span>
            <select
              value={track.duck?.sourceTrackId || ''}
              onChange={(e) => onTrack({ duck: e.target.value ? { sourceTrackId: e.target.value, depthDb: track.duck?.depthDb ?? 6, releaseMs: track.duck?.releaseMs ?? 120 } : undefined })}
              className="flex-1 rounded bg-black/40 px-1 py-0.5 text-xs text-zinc-200"
            >
              <option value="">Off</option>
              {project.tracks.filter((t) => t.id !== track.id && t.type !== 'master' && t.type !== 'audio').map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          {track.duck && <Num label="Duck depth" value={track.duck.depthDb} min={1} max={18} step={0.5} unit=" dB" onChange={(v) => onTrack({ duck: { ...track.duck!, depthDb: v } }, `duck-${track.id}`)} />}
          <div className="flex gap-1 pt-1">
            <button onClick={onDuplicateTrack} className="flex-1 rounded bg-white/5 py-1 text-[11px] hover:bg-white/10">Duplicate</button>
            <button onClick={onDeleteTrack} className="flex-1 rounded bg-red-500/10 py-1 text-[11px] text-red-300 hover:bg-red-500/20">Delete track</button>
          </div>
        </div>
      ) : (
        <div className="p-3 text-xs text-zinc-600">Select a track or clip.</div>
      )}
      {clip && (
        <div className={sec}>
          <div className="text-[11px] font-medium text-zinc-200">Clip</div>
          <input value={clip.name} onChange={(e) => onClip({ name: e.target.value }, `cname-${clip.id}`)} className="w-full rounded bg-black/40 px-2 py-1 text-xs" />
          {clip.type === 'audio' && onFinishVocal && (
            <button type="button" onClick={onFinishVocal} className="flex w-full items-center justify-center gap-1.5 rounded bg-[var(--bo-amber-soft)] py-1.5 text-[11px] text-[var(--bo-cream)] hover:brightness-125" data-testid="studio-finish-vocal" title="Clean it up, tune it, and give it a finished sound.">
              <AudioWaveform className="h-3.5 w-3.5" aria-hidden />Finish this vocal
            </button>
          )}
          {clip.type === 'audio' && (onSplitStems || splitting) && (
            splitting ? (
              <div role="status" className="flex items-center gap-2 rounded bg-violet-500/10 px-2 py-1.5 text-[11px] text-violet-200" data-testid="studio-split-status">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />{splitting}…
              </div>
            ) : (
              <button type="button" onClick={onSplitStems} className="flex w-full items-center justify-center gap-1.5 rounded bg-violet-500/15 py-1.5 text-[11px] text-violet-100 hover:bg-violet-500/25" data-testid="studio-split-stems" title="Make vocals, drums, bass and other tracks from this clip. The original stays, muted.">
                <Split className="h-3.5 w-3.5" aria-hidden />Split into stems
              </button>
            )
          )}
          {clip.type === 'audio' && onBreakdown && !splitting && (
            <button type="button" onClick={onBreakdown} className="flex w-full items-center justify-center gap-1.5 rounded bg-violet-500/15 py-1.5 text-[11px] text-violet-100 hover:bg-violet-500/25" data-testid="studio-open-breakdown" title="Sections, chords, loops, pads and downloads from this song.">
              <AudioLines className="h-3.5 w-3.5" aria-hidden />Open the breakdown
            </button>
          )}
          {clip.type === 'audio' && (onKeep || keeping) && (
            keeping ? (
              <div role="status" className="flex items-center gap-2 rounded bg-emerald-500/10 px-2 py-1.5 text-[11px] text-emerald-200" data-testid="studio-keep-status">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />{keeping}…
              </div>
            ) : (
              <button type="button" onClick={onKeep} className="flex w-full items-center justify-center gap-1.5 rounded bg-emerald-500/15 py-1.5 text-[11px] text-emerald-100 hover:bg-emerald-500/25" data-testid="studio-keep-breakdown" title="Save the song, each stem and this session as private DTUs you own. Nothing is published.">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden />{kept ? 'Keep this version of the session' : 'Keep song and stems as DTUs'}
              </button>
            )
          )}
          <Num label="Gain" value={clip.gain || 0} min={-24} max={12} step={0.5} unit=" dB" onChange={(v) => onClip({ gain: v }, `cgain-${clip.id}`)} />
          {(clip.slot === undefined || clip.slot === null) && <Num label="Start" value={clip.startBeat} min={0} max={Math.max(64, clip.startBeat + 16)} step={0.25} unit=" b" onChange={(v) => onClip({ startBeat: v }, `cstart-${clip.id}`)} />}
          <Num label="Length" value={clip.lengthBeats} min={0.25} max={Math.max(64, clip.lengthBeats * 2)} step={0.25} unit=" b" onChange={(v) => onClip({ lengthBeats: v }, `clen-${clip.id}`)} />
          {clip.type === 'audio' && (
            <>
              <Num label="Fade in" value={clip.fadeIn || 0} min={0} max={8} step={0.05} unit=" b" onChange={(v) => onClip({ fadeIn: v }, `cfi-${clip.id}`)} />
              <Num label="Fade out" value={clip.fadeOut || 0} min={0} max={8} step={0.05} unit=" b" onChange={(v) => onClip({ fadeOut: v }, `cfo-${clip.id}`)} />
              <label className="flex items-center gap-2 text-[10px] text-zinc-400">Fade
                <select aria-label="Fade shape" value={clip.fadeShape === 'equalPower' ? 'equalPower' : 'linear'} onChange={(e) => onClip({ fadeShape: e.target.value === 'equalPower' ? 'equalPower' : 'linear' })} className="rounded bg-black/40 px-1 py-0.5 text-zinc-100">
                  <option value="linear">Linear</option>
                  <option value="equalPower">Equal power</option>
                </select>
              </label>
              <Num label="Pitch" value={clip.pitch || 0} min={-12} max={12} step={1} unit=" st" onChange={(v) => onClip({ pitch: v }, `cpitch-${clip.id}`)} />
              <Num label="Stretch" value={clip.timeStretch || 1} min={0.25} max={4} step={0.01} onChange={(v) => onClip({ timeStretch: v }, `cstretch-${clip.id}`)} />
              <label className="flex items-center gap-2 text-[10px] text-zinc-400"><input type="checkbox" checked={!!clip.reversed} onChange={(e) => onClip({ reversed: e.target.checked })} aria-label="Reverse clip" />Reverse</label>
              <Num label="Offset" value={clip.offset || 0} min={0} max={Math.max(1, project.audioAssets?.[clip.audioBufferId || '']?.duration || 10)} step={0.01} unit=" s" onChange={(v) => onClip({ offset: v }, `coff-${clip.id}`)} />
              <button type="button" className="w-full rounded bg-white/5 py-1 text-[10px] text-zinc-200" onClick={() => {
                const dur = project.audioAssets?.[clip.audioBufferId || '']?.duration || 0;
                if (dur > 0) onClip({ timeStretch: followTempoStretch(dur, clip.lengthBeats, project.bpm || 120) }, `cfollow-${clip.id}`);
              }}>Follow tempo</button>
              {onProject && <button type="button" className="w-full rounded bg-white/5 py-1 text-[10px] text-zinc-200" onClick={() => onProject(crossfadeOverlaps(project, clip.trackId))}>Crossfade overlaps</button>}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function MasterPanel({ project, onMastering, onInserts }: {
  project: DAWProject;
  onMastering: (m: MasteringChain, key?: string) => void;
  onInserts: (fx: EffectInstance[], key?: string) => void;
}) {
  const m = project.masteringChain;
  const inserts = project.masterBus.inserts;
  const order = masterOrder(m);
  const [menu, setMenu] = useState(false);
  const card = (fx: EffectInstance, onChange: (n: EffectInstance, key?: string) => void, onMove: (d: -1 | 1) => void, onRemove?: () => void, key?: string) =>
    fx.type === 'multibandCompressor'
      ? <MultibandCard key={key ?? fx.id} fx={fx} onChange={onChange} onMove={onMove} onRemove={onRemove} />
      : <DeviceCard key={key ?? fx.id} fx={fx} onChange={onChange} onMove={onMove} onRemove={onRemove} />;
  return (
    <div className="flex h-full gap-2 overflow-x-auto p-2" data-testid="studio-master-devices">
      <div className="flex w-36 flex-shrink-0 flex-col gap-2 rounded-lg border border-white/10 bg-[var(--bo-panel)] p-2 text-xs">
        <div className="font-medium">Master</div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={m.enabled} onChange={(e) => onMastering({ ...m, enabled: e.target.checked })} /> Mastering chain</label>
        <p className="text-[10px] leading-relaxed text-zinc-500">Inserts run first, then the mastering chain in the order shown. Export adds an exact true-peak limiter and loudness target on top.</p>
      </div>
      <div className="flex flex-shrink-0 gap-2" data-testid="studio-master-inserts" aria-label="Master inserts">
        {inserts.map((fx, i) => card(
          fx,
          (n, key) => onInserts(inserts.map((x, j) => (j === i ? n : x)), key),
          (d) => onInserts(moveItem(inserts, i, d)),
          () => onInserts(inserts.filter((_, j) => j !== i)),
        ))}
        <div className="relative w-28 flex-shrink-0">
          <button type="button" onClick={() => setMenu((v) => !v)} className="flex h-full max-h-40 w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-white/15 text-xs text-zinc-400 hover:text-white" data-testid="studio-master-add">
            <Plus className="h-4 w-4" /> Add to master
          </button>
          {menu && (
            <div className="absolute left-0 top-0 z-20 w-40 rounded-lg border border-white/10 bg-[var(--bo-panel-hi)] p-1 shadow-xl" role="menu" aria-label="Add a device to the master">
              {DEVICE_SPECS.map((d) => (
                <button key={d.type} type="button" role="menuitem" onClick={() => { onInserts([...inserts, newDevice(d.type)]); setMenu(false); }} className="block w-full rounded px-2 py-1 text-left text-xs text-zinc-200 hover:bg-white/10">{d.name}</button>
              ))}
            </div>
          )}
        </div>
      </div>
      {m.enabled && (
        <div className="flex flex-shrink-0 gap-2 border-l border-white/10 pl-2" data-testid="studio-mastering-chain" aria-label="Mastering chain">
          {order.map((k) => m[k] && card(
            m[k],
            (n, key) => onMastering({ ...m, [k]: n }, key),
            (d) => onMastering(moveMasterSlot(m, k, d)),
            undefined,
            k,
          ))}
        </div>
      )}
    </div>
  );
}
