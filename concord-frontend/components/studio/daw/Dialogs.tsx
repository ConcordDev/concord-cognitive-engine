'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X, Loader2, Download, Wand2, History, Sparkles, RotateCcw, Check, Share2, Archive } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { DAWProject, DAWTrack } from '@/lib/daw/types';
import type { PcmAudio, ExportResult, ExportFormat } from '@/lib/daw/render';
import { exportProject, loopRange, rangeLabel, EXPORT_SAMPLE_RATES, MP3_SAMPLE_RATES } from '@/lib/daw/render';
import { downloadBlob, zipFiles, canShareFiles, shareFiles, type NamedBlob } from '@/lib/daw/export-share';
import { MP3_BITRATES, MP3_VBR_SUPPORTED, type Mp3Bitrate } from '@/lib/daw/mp3-encode';
import { LOUDNESS_TARGETS } from '@/lib/daw/dsp/limiter';
import { matchedTarget } from '@/lib/daw/master-chain';
import { SHORT_TERM_SECONDS, type LoudnessReport } from '@/lib/daw/dsp/loudness';
import { autoMixAndMaster, type AutoMixResult } from '@/lib/daw/automix';
import { studioTransport } from '@/lib/daw/studio-api';
import { fromServerRecord, type VersionMeta } from '@/lib/daw/persistence';
import { newId } from '@/lib/daw/project';
import { getStudioEngine } from '@/lib/daw/playback-engine';
import { api, lensRun } from '@/lib/api/client';
import { showToast } from '@/components/common/Toasts';

export function Modal({ title, icon, onClose, children, wide }: { title: string; icon?: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-label={title} className={cn('max-h-[90vh] w-full overflow-y-auto rounded-xl border border-white/10 bg-[var(--bo-panel)] p-4 text-zinc-200 shadow-2xl', wide ? 'max-w-2xl' : 'max-w-md')}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold">{icon}{title}</h2>
          <button onClick={onClose} className="rounded p-1 text-zinc-500 hover:bg-white/10 hover:text-white" aria-label="Close"><X className="h-4 w-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

const download = downloadBlob;

/** "48 kHz", "88.2 kHz". */
export function kHz(rate: number): string {
  return `${Number((rate / 1000).toFixed(1))} kHz`;
}

/** The sample rate an export actually uses: MP3 falls back to 44.1 or 48 kHz. */
export function effectiveExportRate(format: ExportFormat, rate: number): number {
  if (format !== 'mp3') return rate;
  return (MP3_SAMPLE_RATES as readonly number[]).includes(rate) ? rate : rate % 44100 === 0 ? 44100 : 48000;
}

/** Share files through the system share sheet, with a toast for the outcome. */
async function shareWithToast(files: NamedBlob[], title: string): Promise<void> {
  try {
    const r = await shareFiles(files, title);
    if (r === 'unsupported') showToast('info', 'This browser can’t share files. Download them instead.');
  } catch (e) {
    showToast('error', e instanceof Error ? `Share failed: ${e.message}` : 'Share failed');
  }
}

/** Share the rendered mix to another app or a phone, where the browser can hand over files. */
export function ShareMix({ mix, title }: { mix: NamedBlob; title: string }) {
  return (
    <button onClick={() => void shareWithToast([mix], title)} className="flex items-center gap-1 rounded bg-white/10 px-3 py-1.5 text-xs hover:bg-white/20" title="Send to your phone or another app" data-testid="studio-export-share">
      <Share2 className="h-3 w-3" /> Share mix
    </button>
  );
}

/**
 * Most desktop browsers can't hand files to other apps, so Share mix only shows
 * on phones and a few browsers. Say so, and give the way that works here.
 */
export function ShareMixNote() {
  return (
    <p className="flex items-start gap-1 text-[10px] leading-relaxed text-zinc-500" data-testid="studio-export-share-note">
      <Share2 className="mt-0.5 h-3 w-3 shrink-0" />
      <span>Share mix shows on phones and browsers that can send files to other apps. On this one, save the mix to your library below, then make a link from Sounds › My library to open it on your phone.</span>
    </p>
  );
}

const fmt = (v: number, unit: string) => (Number.isFinite(v) ? `${v.toFixed(1)} ${unit}` : `-∞ ${unit}`);

/** Shown in place of short-term max and range when the render is too short to measure them. */
function NeedsSeconds() {
  return <span className="text-zinc-500" title="Short-term loudness and loudness range are measured over 3-second windows.">needs {SHORT_TERM_SECONDS} s of audio</span>;
}

export function LoudnessTable({ r, label }: { r: LoudnessReport; label?: string }) {
  const short = r.seconds !== undefined && r.seconds < SHORT_TERM_SECONDS;
  return (
    <div className="rounded-lg bg-black/30 p-2 text-[11px]" data-testid="studio-loudness-report">
      {label && <div className="mb-1 text-[10px] uppercase tracking-wide text-zinc-500">{label}</div>}
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 tabular-nums">
        <span className="text-zinc-500">Integrated</span><span>{fmt(r.integratedLufs, 'LUFS')}</span>
        <span className="text-zinc-500">True peak</span><span className={r.truePeakDbtp > -0.95 ? 'text-amber-300' : ''}>{fmt(r.truePeakDbtp, 'dBTP')}</span>
        <span className="text-zinc-500">Loudness range</span><span>{short ? <NeedsSeconds /> : fmt(r.lra, 'LU')}</span>
        <span className="text-zinc-500">Short-term max</span><span>{short ? <NeedsSeconds /> : fmt(r.shortTermMaxLufs, 'LUFS')}</span>
        <span className="text-zinc-500">Sample peak</span><span>{fmt(r.samplePeakDbfs, 'dBFS')}</span>
      </div>
    </div>
  );
}

// ─── Export ────────────────────────────────────────────────────────────────

export function ExportDialog({ project, getAudio, onClose }: { project: DAWProject; getAudio: () => Map<string, PcmAudio>; onClose: () => void }) {
  const projectRate = project.sampleRate || getStudioEngine().ctx.sampleRate || 48000;
  const [format, setFormat] = useState<ExportFormat>('wav');
  const [bitDepth, setBitDepth] = useState<16 | 24 | 32>(24);
  const [bitrate, setBitrate] = useState<Mp3Bitrate>(320);
  const [artist, setArtist] = useState('');
  const [rate, setRate] = useState<number>(projectRate >= 48000 ? 48000 : 44100);
  const matched = matchedTarget(project);
  const [targetId, setTargetId] = useState<string>(matched ? 'matched' : 'streaming');
  const [stems, setStems] = useState(false);
  const [stemMode, setStemMode] = useState<'wet' | 'dry'>('wet');
  const loop = loopRange(project);
  const [rangeId, setRangeId] = useState<'song' | 'loop'>('song');
  const range = rangeId === 'loop' ? loop : null;
  const [zipping, setZipping] = useState(false);
  const [busy, setBusy] = useState<{ label: string; f: number } | null>(null);
  const [res, setRes] = useState<ExportResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const target = targetId === 'matched' && matched ? { ...matched, bitDepth: undefined } : LOUDNESS_TARGETS.find((t) => t.id === targetId) || null;
  const forced16 = target?.bitDepth === 16;
  const effDepth: 16 | 24 | 32 = forced16 ? 16 : format === 'flac' && bitDepth === 32 ? 24 : format === 'mp3' ? 16 : bitDepth;
  const mp3Rate = effectiveExportRate('mp3', rate);

  const cancel = () => { abortRef.current?.abort(); };

  const run = async (): Promise<ExportResult | null> => {
    setErr(null); setRes(null);
    abortRef.current?.abort();
    const ctl = new AbortController();
    abortRef.current = ctl;
    setBusy({ label: 'Rendering', f: 0 });
    try {
      const key = [project.key, project.scale].filter(Boolean).join(' ');
      const r = await exportProject(project, getAudio(), {
        format, bitDepth: effDepth, sampleRate: format === 'mp3' ? mp3Rate : rate, stems, stemMode, range, bitrate,
        tags: format === 'mp3' ? { title: project.title, artist: artist.trim() || undefined, bpm: project.bpm, key: key || undefined } : undefined,
        target: target ? { lufs: target.lufs, ceilingDb: target.ceilingDb } : null,
        signal: ctl.signal,
        onProgress: (label, f) => setBusy({ label, f }),
      });
      setRes(r);
      return r;
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') setErr('Export cancelled');
      else setErr(e instanceof Error ? e.message : String(e));
      return null;
    } finally {
      if (abortRef.current === ctl) abortRef.current = null;
      setBusy(null);
    }
  };
  // The mix the library save uploads: the one already rendered here, else render it now.
  const ensureMix = async () => (res ? res.mix : (await run())?.mix || null);

  const sel = 'w-full rounded bg-black/40 px-2 py-1 text-xs text-zinc-100';
  return (
    <Modal title="Export" icon={<Download className="h-4 w-4" />} onClose={onClose} wide>
      <div className="grid grid-cols-2 gap-3 text-xs">
        <label>Format
          <select className={sel} value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} data-testid="studio-export-format">
            <option value="wav">WAV</option>
            <option value="flac">FLAC (lossless, smaller)</option>
            <option value="mp3">MP3 (CBR)</option>
          </select>
        </label>
        {format === 'mp3' ? (
          <label>Bitrate
            <select className={sel} value={bitrate} onChange={(e) => setBitrate(Number(e.target.value) as Mp3Bitrate)} data-testid="studio-export-bitrate">
              {MP3_BITRATES.map((b) => <option key={b} value={b}>{b} kbps CBR</option>)}
            </select>
          </label>
        ) : (
          <label>Bit depth
            <select className={sel} value={effDepth} disabled={forced16} onChange={(e) => setBitDepth(Number(e.target.value) as 16 | 24 | 32)} data-testid="studio-export-depth">
              <option value={16}>16-bit (TPDF dither)</option>
              <option value={24}>24-bit (TPDF dither)</option>
              {format === 'wav' && <option value={32}>32-bit float</option>}
            </select>
          </label>
        )}
        <label>Sample rate
          <select className={sel} value={format === 'mp3' ? mp3Rate : rate} onChange={(e) => setRate(Number(e.target.value))} data-testid="studio-export-rate">
            {(format === 'mp3' ? MP3_SAMPLE_RATES : EXPORT_SAMPLE_RATES).map((r) => (
              <option key={r} value={r}>{kHz(r)}{Math.round(projectRate) === r ? ' (project)' : ''}</option>
            ))}
          </select>
        </label>
        <label>Range
          <select className={sel} value={range ? 'loop' : 'song'} onChange={(e) => setRangeId(e.target.value as 'song' | 'loop')} data-testid="studio-export-range">
            <option value="song">Whole song</option>
            <option value="loop" disabled={!loop}>{loop ? `Loop (${rangeLabel(project, loop)})` : 'Loop (set a loop first)'}</option>
          </select>
        </label>
        <label>Loudness
          <select className={sel} value={targetId} onChange={(e) => setTargetId(e.target.value)} data-testid="studio-export-target">
            {matched && <option value="matched">As mastered to {matched.name} ({matched.lufs} LUFS, {matched.ceilingDb} dBTP)</option>}
            <option value="none">No normalization (clip-safe only)</option>
            {LOUDNESS_TARGETS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        {format === 'mp3' && (
          <label className="col-span-2">Artist (ID3)
            <input className={sel} value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Artist" aria-label="MP3 artist" data-testid="studio-export-artist" />
          </label>
        )}
        <label className="col-span-2 flex items-center gap-2"><input type="checkbox" checked={stems} onChange={(e) => setStems(e.target.checked)} data-testid="studio-export-stems" /> Also export stems (one file per track, no master limiter, all the same length)</label>
        {stems && (
          <label className="col-span-2">Stem effects
            <select className={sel} value={stemMode} onChange={(e) => setStemMode(e.target.value as 'wet' | 'dry')} data-testid="studio-export-stem-mode">
              <option value="wet">With effects, sends and bus routing (as you hear it)</option>
              <option value="dry">Dry (no effects, no sends, no bus) for mixing elsewhere</option>
            </select>
          </label>
        )}
      </div>
      <p className="mt-2 text-[10px] leading-relaxed text-zinc-500">
        Rendered offline through the same engine as playback (32-bit float). MP3 is encoded with lamejs (LGPL-3.0) on a background thread at {MP3_BITRATES.join('/')} kbps CBR, 44.1 or 48 kHz, stereo, with ID3 title, artist, BPM and key.
        {MP3_VBR_SUPPORTED ? '' : ' V0 VBR is not in that encoder’s public API, so it is not offered.'}
      </p>
      <div className="mt-3 flex gap-2">
        <button onClick={() => void run()} disabled={!!busy} className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-violet-600 py-2 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-60" data-testid="studio-export-run">
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> {busy.label} {Math.round(busy.f * 100)}%</> : 'Render'}
        </button>
        {busy && <button onClick={cancel} className="rounded-lg bg-white/10 px-3 text-xs text-zinc-200 hover:bg-white/20" data-testid="studio-export-cancel">Cancel</button>}
      </div>
      {err && <div className="mt-2 rounded bg-red-500/10 p-2 text-xs text-red-300">{err}</div>}
      {res && (
        <div className="mt-3 space-y-2">
          <LoudnessTable r={res.mix.report} label={`${res.mix.name}${target ? ` · gain ${res.gainDb >= 0 ? '+' : ''}${res.gainDb.toFixed(1)} dB · limiter ${res.limiterDb.toFixed(1)} dB` : ''}`} />
          <div className="flex flex-wrap gap-2">
            <button onClick={() => download(res.mix.name, res.mix.blob)} className="flex items-center gap-1 rounded bg-white/10 px-3 py-1.5 text-xs hover:bg-white/20"><Download className="h-3 w-3" /> Download mix</button>
            {res.stems.length > 0 && (
              <button
                onClick={() => void (async () => {
                  setZipping(true);
                  try {
                    const zipName = res.mix.name.replace(/\.[^.]+$/, '') + '_stems.zip';
                    download(zipName, await zipFiles([res.mix, ...res.stems]));
                  } catch (e) {
                    showToast('error', e instanceof Error ? `Zip failed: ${e.message}` : 'Zip failed');
                  } finally { setZipping(false); }
                })()}
                disabled={zipping}
                className="flex items-center gap-1 rounded bg-white/10 px-3 py-1.5 text-xs hover:bg-white/20 disabled:opacity-60"
                data-testid="studio-export-zip"
              >
                {zipping ? <Loader2 className="h-3 w-3 animate-spin" /> : <Archive className="h-3 w-3" />} Mix and {res.stems.length} stems as one zip
              </button>
            )}
            {canShareFiles([res.mix]) && <ShareMix mix={res.mix} title={project.title} />}
          </div>
          {!canShareFiles([res.mix]) && <ShareMixNote />}
          {res.stems.length > 0 && (
            <ul className="max-h-32 overflow-y-auto text-[10px] text-zinc-400">
              {res.stems.map((s) => <li key={s.name} className="flex justify-between"><button className="truncate hover:text-white" onClick={() => download(s.name, s.blob)}>{s.name}</button><span className="tabular-nums">{fmt(s.report.integratedLufs, 'LUFS')} · {fmt(s.report.truePeakDbtp, 'dBTP')}</span></li>)}
            </ul>
          )}
        </div>
      )}
      <SaveToLibrarySection project={project} busy={!!busy} ensureMix={ensureMix} />
    </Modal>
  );
}

/** Upload limit we stay under (the edge proxy rejects request bodies above ~100 MB). */
export const LIBRARY_UPLOAD_MAX_BYTES = 95 * 1024 * 1024;

/**
 * Store a rendered mix in the user's Concord library: a real audio DTU with
 * the file attached (POST /api/artifact/upload), owned by the caller. It then
 * shows up in Studio's Sounds browser and can be dropped into any song.
 */
export async function uploadMixToLibrary(file: { name: string; blob: Blob }, title: string, project: DAWProject): Promise<string> {
  if (file.blob.size > LIBRARY_UPLOAD_MAX_BYTES) {
    throw new Error(`This mix is ${(file.blob.size / 1048576).toFixed(0)} MB, over the 95 MB upload limit. Choose MP3, FLAC, or 16-bit and render again.`);
  }
  const lower = file.name.toLowerCase();
  const type = file.blob.type || (lower.endsWith('.flac') ? 'audio/flac' : lower.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav');
  const r = await api.post('/api/artifact/upload', file.blob, {
    headers: { 'Content-Type': type, 'X-Filename': encodeURIComponent(file.name), 'X-Title': encodeURIComponent(title), 'X-Domain': 'music' },
    timeout: 300000,
  });
  const body = (r?.data || {}) as { ok?: boolean; dtuId?: string; error?: string };
  if (!body.ok || !body.dtuId) throw new Error(body.error || 'Upload failed');
  // Tag it as a Studio mix (best effort: the audio is already stored either way).
  try {
    await api.patch(`/api/dtus/${encodeURIComponent(body.dtuId)}`, {
      tags: ['music', 'studio', 'mix', `${project.bpm}bpm`, project.key && `${project.key} ${project.scale}`].filter(Boolean),
    });
  } catch { /* tags are optional */ }
  return body.dtuId;
}

function SaveToLibrarySection({ project, busy, ensureMix }: { project: DAWProject; busy: boolean; ensureMix: () => Promise<{ name: string; blob: Blob } | null> }) {
  const [title, setTitle] = useState(project.title);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ id: string; title: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setSaving(true); setErr(null); setSaved(null);
    try {
      const mix = await ensureMix();
      if (!mix) throw new Error('Render failed, so there is nothing to save yet.');
      const t = (title || project.title || 'Untitled Song').trim();
      const id = await uploadMixToLibrary(mix, t, project);
      setSaved({ id, title: t });
      showToast('success', `"${t}" saved to your Concord library`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="mt-4 space-y-2 border-t border-white/10 pt-3 text-xs" data-testid="studio-save-library">
      <div className="text-[11px] font-medium">Save the mix to your Concord library</div>
      <p className="text-[10px] leading-relaxed text-zinc-500">Uploads the rendered mix file (with the settings above) as a music item you own. It appears under Sounds in the Studio browser.</p>
      <div className="flex gap-2">
        <input value={title} onChange={(e) => setTitle(e.target.value)} className="flex-1 rounded bg-black/40 px-2 py-1" placeholder="Title" aria-label="Library title" />
        <button onClick={() => void save()} disabled={saving || busy} className="rounded bg-violet-600 px-3 py-1.5 text-white disabled:opacity-60" data-testid="studio-save-library-run">
          {saving ? 'Saving…' : 'Save to library'}
        </button>
      </div>
      {err && <div className="rounded bg-red-500/10 p-2 text-red-300">{err}</div>}
      {saved && <div className="rounded bg-emerald-500/10 p-2 text-emerald-200" data-testid="studio-save-library-done">Saved “{saved.title}” with its audio file. Find it under Sounds.</div>}
    </div>
  );
}

// ─── Auto Mix + Master ─────────────────────────────────────────────────────

export function AutoMixDialog({ project, getAudio, onApply, onRevert, onClose }: {
  project: DAWProject;
  getAudio: () => Map<string, PcmAudio>;
  onApply: (p: DAWProject) => void;
  onRevert: () => void;
  onClose: () => void;
}) {
  const [targetId, setTargetId] = useState('streaming');
  const [busy, setBusy] = useState<{ label: string; f: number } | null>(null);
  const [res, setRes] = useState<(AutoMixResult & { original: DAWProject }) | null>(null);
  const [ab, setAb] = useState<'after' | 'before'>('after');
  const [err, setErr] = useState<string | null>(null);
  const target = LOUDNESS_TARGETS.find((t) => t.id === targetId)!;

  const projectRef = useRef(project);
  // Latest project for the unmount cleanup, which runs after this render.
  // eslint-disable-next-line react-hooks/refs
  projectRef.current = project;
  // Leaving the dialog always returns the engine to the real project.
  useEffect(() => () => { getStudioEngine().setProject(projectRef.current); }, []);

  const run = async () => {
    setErr(null); setBusy({ label: 'Measuring', f: 0 });
    try {
      const original = project;
      const r = await autoMixAndMaster(project, getAudio(), { lufs: target.lufs, ceilingDb: target.ceilingDb }, (label, f) => setBusy({ label, f }));
      onApply(r.project);
      setRes({ ...r, original });
      setAb('after');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const toggle = (which: 'before' | 'after') => {
    if (!res) return;
    setAb(which);
    const eng = getStudioEngine();
    if (which === 'before') {
      const o = res.original;
      eng.setProject({ ...o, masterBus: { ...o.masterBus, volume: o.masterBus.volume + res.matchDb } });
    } else {
      eng.setProject(project);
    }
  };
  return (
    <Modal title="Auto Mix + Master" icon={<Wand2 className="h-4 w-4 text-violet-300" />} onClose={onClose} wide>
      {!res && (
        <>
          <p className="text-xs leading-relaxed text-zinc-400">One click: gain-stages every track to about -18 dBFS RMS, cleans each track by type (high-pass on non-bass, vocal EQ + compression, kick→bass ducking), pans wide parts, glues the bus and masters to a loudness target with a true-peak limiter. Everything stays editable and one Undo puts it back.</p>
          <label className="mt-3 block text-xs">Target
            <select value={targetId} onChange={(e) => setTargetId(e.target.value)} className="mt-1 w-full rounded bg-black/40 px-2 py-1">
              {LOUDNESS_TARGETS.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
            </select>
          </label>
          <button onClick={() => void run()} disabled={!!busy || !project.tracks.some((t) => t.clips.length)} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 py-2 text-sm font-medium text-white disabled:opacity-60" data-testid="studio-automix-run">
            {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> {busy.label} {Math.round(busy.f * 100)}%</> : 'Mix + master my song'}
          </button>
          {!project.tracks.some((t) => t.clips.length) && <p className="mt-1 text-[10px] text-zinc-500">Add some clips first.</p>}
        </>
      )}
      {err && <div className="mt-2 rounded bg-red-500/10 p-2 text-xs text-red-300">{err}</div>}
      {res && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <span className="text-xs text-zinc-400">Compare (level-matched):</span>
            {(['before', 'after'] as const).map((w) => (
              <button key={w} onClick={() => toggle(w)} className={cn('rounded px-3 py-1 text-xs', ab === w ? 'bg-violet-600 text-white' : 'bg-white/10 text-zinc-300')} data-testid={`studio-ab-${w}`}>{w === 'before' ? 'A · Before' : 'B · After'}</button>
            ))}
            <button onClick={() => void getStudioEngine().play(0)} className="ml-auto rounded bg-white/10 px-2 py-1 text-xs">▶ Play</button>
            <button onClick={() => getStudioEngine().stop()} className="rounded bg-white/10 px-2 py-1 text-xs">■</button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <LoudnessTable r={res.before} label="Before" />
            <LoudnessTable r={res.after} label="After" />
          </div>
          <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-zinc-400">{res.notes.map((n) => <li key={n}>{n}</li>)}</ul>
          <div className="flex gap-2">
            <button onClick={() => { toggle('after'); onClose(); }} className="flex items-center gap-1 rounded bg-violet-600 px-3 py-1.5 text-xs text-white"><Check className="h-3 w-3" /> Keep</button>
            <button onClick={() => { getStudioEngine().setProject(res.original); onRevert(); onClose(); }} className="flex items-center gap-1 rounded bg-white/10 px-3 py-1.5 text-xs"><RotateCcw className="h-3 w-3" /> Revert</button>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ─── Versions ──────────────────────────────────────────────────────────────

export function VersionsDialog({ project, saveNow, onRestored, onClose }: { project: DAWProject; saveNow: () => Promise<void>; onRestored: (p: DAWProject, rev: number) => void; onClose: () => void }) {
  const [list, setList] = useState<VersionMeta[] | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const saved = !project.id.startsWith('local_');
  const refresh = async () => { if (saved) setList(await studioTransport.versions(project.id).catch(() => [])); else setList([]); };
  useEffect(() => {
    let cancelled = false;
    const job = saved
      ? studioTransport.versions(project.id).catch(() => [] as VersionMeta[])
      : Promise.resolve([] as VersionMeta[]);
    void job.then((rows) => { if (!cancelled) setList(rows); });
    return () => { cancelled = true; };
  }, [project.id, saved]);
  const snap = async () => {
    setBusy(true);
    try { await saveNow(); await studioTransport.snapshot(project.id, label || `Snapshot ${new Date().toLocaleString()}`); setLabel(''); await refresh(); showToast('success', 'Snapshot saved'); }
    catch (e) { showToast('error', e instanceof Error ? e.message : 'Snapshot failed'); }
    finally { setBusy(false); }
  };
  const restore = async (v: VersionMeta) => {
    setBusy(true);
    try {
      await saveNow();
      const rec = await studioTransport.restore(project.id, v.id);
      if (!rec) throw new Error('Version not found');
      onRestored(fromServerRecord(rec), rec.rev || 0);
      showToast('success', `Restored "${v.label}". Your previous state was kept as a version.`);
      onClose();
    } catch (e) { showToast('error', e instanceof Error ? e.message : 'Restore failed'); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="Versions" icon={<History className="h-4 w-4" />} onClose={onClose}>
      {!saved ? <p className="text-xs text-zinc-400">Saving your song for the first time… versions appear once it&apos;s saved.</p> : (
        <>
          <div className="flex gap-2">
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name this version (optional)" className="flex-1 rounded bg-black/40 px-2 py-1 text-xs" />
            <button onClick={() => void snap()} disabled={busy} className="rounded bg-violet-600 px-3 py-1 text-xs text-white disabled:opacity-60" data-testid="studio-snapshot">Save version</button>
          </div>
          <p className="mt-1 text-[10px] text-zinc-500">Automatic versions are kept every 10 minutes of work and before every restore (last 20).</p>
          <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto">
            {list === null && <li className="text-xs text-zinc-500">Loading…</li>}
            {list?.length === 0 && <li className="text-xs text-zinc-500">No versions yet.</li>}
            {list?.map((v) => (
              <li key={v.id} className="flex items-center justify-between rounded bg-white/[0.03] px-2 py-1.5 text-xs">
                <span><span className="text-zinc-200">{v.label}</span><span className="block text-[10px] text-zinc-500">{new Date(v.at).toLocaleString()} · rev {v.rev}</span></span>
                <button onClick={() => void restore(v)} disabled={busy} className="rounded bg-white/10 px-2 py-0.5 hover:bg-white/20">Restore</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}

// ─── Ask Producer ──────────────────────────────────────────────────────────

const GENRES: [id: string, name: string][] = [
  ['lofi', 'Lofi'], ['boom bap', 'Boom bap'], ['trap', 'Trap'], ['drill', 'Drill'], ['r&b', 'R&B'], ['pop', 'Pop'], ['afrobeats', 'Afrobeats'], ['amapiano', 'Amapiano'], ['reggaeton', 'Reggaeton'], ['reggae', 'Reggae'],
  ['house', 'House'], ['deep house', 'Deep house'], ['techno', 'Techno'], ['garage', 'Garage'], ['drum and bass', 'Drum and bass'], ['synthwave', 'Synthwave'], ['disco', 'Disco'], ['funk', 'Funk'],
  ['rock', 'Rock'], ['indie', 'Indie'], ['folk', 'Folk'], ['gospel', 'Gospel'], ['jazz', 'Jazz'], ['bossa nova', 'Bossa nova'], ['orchestral', 'Orchestral'], ['ambient', 'Ambient'],
];

export function AskProducerDialog({ project, onAddTracks, onClose }: { project: DAWProject; onAddTracks: (tracks: DAWTrack[], presets: DAWProject['synthPresets']) => void; onClose: () => void }) {
  const [genre, setGenre] = useState(project.genre && GENRES.some(([id]) => id === project.genre) ? project.genre : '');
  const [bars, setBars] = useState(8);
  const [prompt, setPrompt] = useState('');
  const [seed, setSeed] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    let tmpId: string | null = null;
    try {
      const promptText = prompt.trim();
      const seedNum = seed.trim() === '' ? Math.floor(Math.random() * 1e9) + 1 : Number(seed);
      const r = await lensRun<{ project: { id: string } }>('studio', 'compose', {
        ...(genre ? { genre } : {}),
        title: (promptText || `${project.title} idea`).slice(0, 80),
        key: project.key,
        scale: project.scale === 'major' ? 'major' : 'minor',
        bpm: project.bpm,
        bars,
        ...(promptText ? { prompt: promptText } : {}),
        ...(Number.isFinite(seedNum) ? { seed: seedNum } : {}),
      });
      tmpId = r.data.result?.project?.id || null;
      if (!r.data.ok || !tmpId) throw new Error(r.data.error || 'The producer could not write an idea');
      const rec = await studioTransport.get(tmpId);
      if (!rec) throw new Error('Idea not found');
      const idea = fromServerRecord(rec);
      const tracks = idea.tracks.filter((t) => t.type !== 'master' && t.clips.length).map((t) => {
        const id = newId('trk');
        return { ...t, id, name: `${t.name} (idea)`, armed: false, clips: t.clips.map((c) => ({ ...c, id: newId('clip'), trackId: id })) };
      });
      onAddTracks(tracks, idea.synthPresets || {});
      showToast('success', `Added ${tracks.length} idea tracks`);
      onClose();
    } catch (e) {
      showToast('error', e instanceof Error ? e.message : 'Ask Producer failed');
    } finally {
      if (tmpId) void lensRun('studio', 'project-delete', { id: tmpId }).catch(() => null);
      setBusy(false);
    }
  };
  return (
    <Modal title="Ask Producer" icon={<Sparkles className="h-4 w-4 text-amber-300" />} onClose={onClose}>
      <p className="text-xs text-zinc-400">Get a starting idea (chords, bass, melody, drums) in {project.key} {project.scale} at {project.bpm} BPM, added as new tracks you can edit or delete. Say the mood, the instruments or how the tune should go, in your own words. Leave the seed blank for a fresh idea, or use a number to get the same one again.</p>
      <div className="mt-3 text-xs">
        <label>What should it sound like?<input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="e.g. dark, sad piano tune that climbs, no drums" maxLength={200} className="mt-1 w-full rounded bg-black/40 px-2 py-1" /></label>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <label>Style<select value={genre} onChange={(e) => setGenre(e.target.value)} className="mt-1 w-full rounded bg-black/40 px-2 py-1"><option value="">From my words</option>{GENRES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
        <label>Length<select value={bars} onChange={(e) => setBars(Number(e.target.value))} className="mt-1 w-full rounded bg-black/40 px-2 py-1">{[4, 8, 16].map((b) => <option key={b} value={b}>{b} bars</option>)}</select></label>
        <label>Seed<input value={seed} onChange={(e) => setSeed(e.target.value)} placeholder="Random" inputMode="numeric" className="mt-1 w-full rounded bg-black/40 px-2 py-1" /></label>
      </div>
      <button onClick={() => void go()} disabled={busy} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500/80 py-2 text-sm font-medium text-black disabled:opacity-60">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} Write an idea</button>
    </Modal>
  );
}
