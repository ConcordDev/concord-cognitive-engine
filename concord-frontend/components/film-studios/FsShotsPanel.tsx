'use client';

/**
 * FsShotsPanel — per-scene shot list with size / angle / movement / lens.
 */

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Trash2, Camera, ChevronUp, ChevronDown, Link2, Clapperboard, RefreshCw } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { ErrorState } from '@/components/ui';

interface Scene { id: string; number: string; slugline: string }
interface ShotTake {
  videoUrl: string; prompt: string; provider: string; duration: number;
  aspect: string; model: string | null; createdAt: string;
}
interface ShotGeneration {
  jobId: string | null; status: string; provider: string; prompt: string;
  duration: number; aspect: string; model: string | null;
  videoUrl: string | null; error: string | null;
  takes: ShotTake[]; updatedAt: string;
}
interface Shot {
  id: string; number: string; size: string; angle: string; movement: string;
  lens: string | null; equipment: string | null; description: string | null;
  storyboardUrl?: string | null; generation?: ShotGeneration | null;
}
interface BoardFrame {
  shotId: string; number: string; position: number; size: string; angle: string;
  movement: string; description: string | null; storyboardUrl: string | null;
  frameNotes: string | null; hasFrame: boolean; generation?: ShotGeneration | null;
}

const SIZES = ['ECU', 'CU', 'MCU', 'MS', 'MWS', 'WS', 'EWS', 'OTS', 'POV', 'INSERT'];
const ANGLES = ['eye_level', 'high', 'low', 'dutch', 'overhead', 'ots', 'pov', 'worm'];
const MOVES = ['static', 'pan', 'tilt', 'dolly', 'track', 'handheld', 'steadicam', 'crane', 'zoom', 'drone'];

export function FsShotsPanel({ projectId }: { projectId: string }) {
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [activeScene, setActiveScene] = useState<string>('');
  const [shots, setShots] = useState<Shot[]>([]);
  const [board, setBoard] = useState<BoardFrame[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'board'>('list');
  const [form, setForm] = useState({ size: 'MS', angle: 'eye_level', movement: 'static', lens: '', description: '' });
  // Per-shot video generation (generation audit item 3): which shot's
  // generate form is open, the form inputs, which shot is busy, and the
  // last generate error. The prompt input is the EXPLICIT prompt only —
  // blank means "use the shot description"; the server builds the full
  // prompt from the scene slugline + shot size/angle/movement + content.
  const [genOpen, setGenOpen] = useState<string | null>(null);
  const [genForm, setGenForm] = useState({ prompt: '', duration: 8, aspect: '16:9', provider: 'sora', model: '' });
  const [genBusy, setGenBusy] = useState<string | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  const openGen = (sh: Shot) => {
    setGenOpen(sh.id);
    setGenError(null);
    setGenForm({
      prompt: '',
      duration: sh.generation?.duration ?? 8,
      aspect: sh.generation?.aspect ?? '16:9',
      provider: sh.generation?.provider ?? 'sora',
      model: sh.generation?.model ?? '',
    });
  };

  const runGen = async (shotId: string) => {
    setGenBusy(shotId);
    setGenError(null);
    const r = await lensRun('film-studios', 'shot-generate', {
      shotId,
      prompt: genForm.prompt.trim() || undefined,
      duration: genForm.duration,
      aspect: genForm.aspect,
      provider: genForm.provider,
      model: genForm.model.trim() || undefined,
    });
    if (r.data?.ok === false) setGenError(r.data?.error || 'Generation failed to start.');
    setGenBusy(null);
    await loadShots();
  };

  const checkGen = async (shotId: string) => {
    setGenBusy(shotId);
    const r = await lensRun('film-studios', 'shot-generation-status', { shotId });
    if (r.data?.ok === false) setGenError(r.data?.error || 'Could not check generation status.');
    setGenBusy(null);
    await loadShots();
  };

  const loadScenes = useCallback(async () => {
    const r = await lensRun('film-studios', 'scene-list', { projectId });
    if (r.data?.ok === false) {
      setLoadError(r.data?.error || 'Could not load scenes.');
      setLoading(false);
      return;
    }
    setLoadError(null);
    const list: Scene[] = r.data?.result?.scenes || [];
    setScenes(list);
    setActiveScene((prev) => (list.some((s) => s.id === prev) ? prev : list[0]?.id || ''));
    setLoading(false);
  }, [projectId]);

  const loadShots = useCallback(async () => {
    if (!activeScene) { setShots([]); setBoard([]); return; }
    const [r, b] = await Promise.all([
      lensRun('film-studios', 'shot-list', { sceneId: activeScene }),
      lensRun('film-studios', 'shot-board-sequence', { sceneId: activeScene }),
    ]);
    if (r.data?.ok === false || b.data?.ok === false) {
      setLoadError(r.data?.error || b.data?.error || 'Could not load shots.');
      return;
    }
    setShots(r.data?.result?.shots || []);
    setBoard(b.data?.result?.frames || []);
  }, [activeScene]);

  useEffect(() => { void loadScenes(); }, [loadScenes]);
  useEffect(() => { void loadShots(); }, [loadShots]);

  const addShot = async () => {
    if (!activeScene) return;
    await lensRun('film-studios', 'shot-add', { sceneId: activeScene, ...form, description: form.description.trim() });
    setForm({ size: 'MS', angle: 'eye_level', movement: 'static', lens: '', description: '' });
    await loadShots();
  };

  const delShot = async (id: string) => {
    await lensRun('film-studios', 'shot-delete', { id });
    await loadShots();
  };

  // Drag-link: reorder storyboard frames within the scene.
  const moveBoardFrame = async (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= board.length) return;
    const ids = board.map((f) => f.shotId);
    [ids[index], ids[target]] = [ids[target], ids[index]];
    await lensRun('film-studios', 'storyboard-reorder', { sceneId: activeScene, shotIds: ids });
    await loadShots();
  };

  // Drag-link: relink a shot to a different scene.
  const relinkShot = async (shotId: string, sceneId: string) => {
    if (!sceneId) return;
    await lensRun('film-studios', 'shot-relink-scene', { shotId, sceneId });
    await loadShots();
  };

  if (loading) {
    return <div className="flex items-center justify-center py-10 text-[var(--fo-muted,#a1a1aa)]"><Loader2 className="w-5 h-5 animate-spin" /></div>;
  }

  if (loadError) {
    return <div className="p-4"><ErrorState message={loadError} onRetry={() => { void loadScenes(); void loadShots(); }} /></div>;
  }

  if (scenes.length === 0) {
    return <p className="text-[11px] text-[var(--fo-muted,#a1a1aa)] italic py-8 text-center">Add scenes in the Script tab before building shot lists.</p>;
  }

  return (
    <div className="space-y-4">
      {/* Scene selector + view toggle */}
      <div className="flex items-center gap-2">
        <select value={activeScene} onChange={(e) => setActiveScene(e.target.value)}
          className="flex-1 bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded-lg px-2 py-2 text-xs text-[var(--fo-ink,#f4f4f5)]">
          {scenes.map((s) => <option key={s.id} value={s.id}>{s.number} · {s.slugline}</option>)}
        </select>
        <div className="flex rounded-lg border border-[var(--fo-rule-2,#3f3f46)] overflow-hidden">
          <button type="button" onClick={() => setView('list')}
            className={cn('px-3 py-1.5 text-xs font-medium', view === 'list' ? 'bg-[var(--fo-tape,#c026d3)] text-white' : 'bg-[var(--fo-input,#09090b)] text-[var(--fo-muted,#a1a1aa)]')}>
            Shot list
          </button>
          <button type="button" onClick={() => setView('board')}
            className={cn('px-3 py-1.5 text-xs font-medium', view === 'board' ? 'bg-[var(--fo-tape,#c026d3)] text-white' : 'bg-[var(--fo-input,#09090b)] text-[var(--fo-muted,#a1a1aa)]')}>
            Storyboard
          </button>
        </div>
      </div>

      {/* New shot */}
      <section className="bg-[var(--fo-paper-2,rgba(24,24,27,0.7))] border border-[var(--fo-rule,#27272a)] rounded-xl p-3 space-y-2">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <select value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })}
            className="bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded-lg px-2 py-1.5 text-xs text-[var(--fo-ink,#f4f4f5)]">
            {SIZES.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <select value={form.angle} onChange={(e) => setForm({ ...form, angle: e.target.value })}
            className="bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded-lg px-2 py-1.5 text-xs text-[var(--fo-ink,#f4f4f5)]">
            {ANGLES.map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}</option>)}
          </select>
          <select value={form.movement} onChange={(e) => setForm({ ...form, movement: e.target.value })}
            className="bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded-lg px-2 py-1.5 text-xs text-[var(--fo-ink,#f4f4f5)]">
            {MOVES.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2">
          <input placeholder="Lens (e.g. 35mm)" value={form.lens} onChange={(e) => setForm({ ...form, lens: e.target.value })}
            className="w-32 bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded-lg px-2 py-1.5 text-xs text-[var(--fo-ink,#f4f4f5)]" />
          <input placeholder="Shot description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="flex-1 bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded-lg px-2 py-1.5 text-xs text-[var(--fo-ink,#f4f4f5)]" />
          <button type="button" onClick={addShot}
            className="flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-[var(--fo-tape,#c026d3)] hover:bg-[#b72d23] text-white rounded-lg">
            <Plus className="w-3.5 h-3.5" /> Shot
          </button>
        </div>
      </section>

      {/* Shot list */}
      {view === 'list' && (
        shots.length === 0 ? (
          <p className="text-[11px] text-[var(--fo-muted,#a1a1aa)] italic py-6 text-center">No shots in this scene yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {shots.map((sh) => (
              <li key={sh.id} className="bg-[var(--fo-paper-2,rgba(24,24,27,0.7))] border border-[var(--fo-rule,#27272a)] rounded-lg px-3 py-2">
                <div className="flex items-center gap-3">
                  {sh.storyboardUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={sh.storyboardUrl} alt="storyboard" className="w-14 h-9 object-cover rounded shrink-0" />
                  ) : (
                    <span className="flex items-center justify-center w-8 h-8 rounded bg-[rgba(214,58,47,0.1)] text-[var(--fo-tape,#e879f9)] text-xs font-bold shrink-0">
                      {sh.number}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-[var(--fo-ink,#f4f4f5)]">
                      <span className="font-semibold">{sh.size}</span> · {sh.angle.replace(/_/g, ' ')} · {sh.movement}
                      {sh.lens && <span className="text-[var(--fo-muted,#a1a1aa)]"> · {sh.lens}</span>}
                    </p>
                    {sh.description && <p className="text-[11px] text-[var(--fo-muted,#a1a1aa)] truncate">{sh.description}</p>}
                    {sh.generation && (
                      <p className="text-[11px] truncate">
                        {sh.generation.status === 'completed' ? (
                          <span className="text-[var(--fo-good,#4ade80)]">Video ready · {sh.generation.provider} · {sh.generation.takes.length} take{sh.generation.takes.length === 1 ? '' : 's'}</span>
                        ) : sh.generation.status === 'pending' ? (
                          <span className="text-[var(--fo-warn,#facc15)]">Generating… {sh.generation.provider}</span>
                        ) : (
                          <span className="text-[var(--fo-bad,#fb7185)]">Generation failed: {sh.generation.error || sh.generation.status}</span>
                        )}
                      </p>
                    )}
                  </div>
                  {/* Drag-link: relink shot to a different scene */}
                  {scenes.length > 1 && (
                    <select value="" onChange={(e) => relinkShot(sh.id, e.target.value)}
                      className="bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded px-1.5 py-1 text-[10px] text-[var(--fo-muted,#a1a1aa)] shrink-0"
                      title="Relink shot to another scene">
                      <option value="">↪ scene</option>
                      {scenes.filter((s) => s.id !== activeScene).map((s) => (
                        <option key={s.id} value={s.id}>{s.number} · {s.slugline}</option>
                      ))}
                    </select>
                  )}
                  <button type="button"
                    onClick={() => (genOpen === sh.id ? setGenOpen(null) : openGen(sh))}
                    className="text-[var(--fo-muted,#a1a1aa)] hover:text-[var(--fo-tape,#e879f9)] shrink-0" title={sh.generation ? 'Regenerate video for this shot' : 'Generate video for this shot'}>
                    <Clapperboard className="w-3.5 h-3.5" />
                  </button>
                  <button type="button"
                    onClick={async () => {
                      const url = window.prompt('Storyboard image URL:', sh.storyboardUrl || '');
                      if (url !== null) {
                        await lensRun('film-studios', 'shot-storyboard-set', { shotId: sh.id, imageUrl: url.trim() });
                        await loadShots();
                      }
                    }}
                    className="text-[var(--fo-muted,#a1a1aa)] hover:text-[var(--fo-tape,#e879f9)] shrink-0" title="Set storyboard frame">
                    <Camera className="w-3.5 h-3.5" />
                  </button>
                  <button aria-label="Delete" type="button" onClick={() => delShot(sh.id)} className="text-[var(--fo-faint,#52525b)] hover:text-[var(--fo-bad,#fb7185)] shrink-0">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Per-shot video generation: the generated video, its takes, and the regenerate loop. */}
                {sh.generation?.videoUrl && (
                  <div className="mt-2">
                    {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
                    <video src={sh.generation.videoUrl} controls className="w-full max-w-sm rounded-lg bg-black" />
                    {sh.generation.takes.length > 1 && (
                      <p className="text-[10px] text-[var(--fo-muted,#a1a1aa)] mt-1">
                        Takes: {sh.generation.takes.map((t, i) => (
                          <a key={t.videoUrl} href={t.videoUrl} target="_blank" rel="noreferrer" className="underline mr-2">Take {i + 1}</a>
                        ))}
                      </p>
                    )}
                  </div>
                )}
                {sh.generation?.status === 'pending' && (
                  <div className="mt-2 flex items-center gap-2">
                    <p className="text-[11px] text-[var(--fo-warn,#facc15)]">Generating on {sh.generation.provider}… check back for the video.</p>
                    <button type="button" onClick={() => checkGen(sh.id)} disabled={genBusy === sh.id}
                      className="flex items-center gap-1 px-2 py-1 text-[11px] bg-[var(--fo-paper-2,#27272a)] hover:bg-[var(--fo-rule,#3f3f46)] text-[var(--fo-ink-2,#d4d4d8)] rounded disabled:opacity-50">
                      <RefreshCw className="w-3 h-3" /> Check status
                    </button>
                  </div>
                )}
                {genOpen === sh.id && (
                  <div className="mt-2 space-y-2 border-t border-[var(--fo-rule,#27272a)] pt-2">
                    <p className="text-[11px] text-[var(--fo-muted,#a1a1aa)]">
                      Generate this shot as video. Blank prompt uses the shot description; the server builds the prompt from the scene slugline + shot size/angle/movement. Regenerating keeps the old takes.
                    </p>
                    <input placeholder="Video prompt (optional — blank uses the shot description)" value={genForm.prompt}
                      onChange={(e) => setGenForm({ ...genForm, prompt: e.target.value })}
                      className="w-full bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded-lg px-2 py-1.5 text-xs text-[var(--fo-ink,#f4f4f5)]" />
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] text-[var(--fo-muted,#a1a1aa)]">Duration
                        <input type="number" min={1} max={60} value={genForm.duration}
                          onChange={(e) => setGenForm({ ...genForm, duration: Number(e.target.value) || 8 })}
                          className="ml-1 w-16 bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded px-2 py-1 text-xs text-[var(--fo-ink,#f4f4f5)]" />
                        s
                      </label>
                      <select value={genForm.aspect} onChange={(e) => setGenForm({ ...genForm, aspect: e.target.value })}
                        className="bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded-lg px-2 py-1 text-xs text-[var(--fo-ink,#f4f4f5)]">
                        {['16:9', '9:16', '4:3', '1:1'].map((a) => <option key={a} value={a}>{a}</option>)}
                      </select>
                      <select value={genForm.provider} onChange={(e) => setGenForm({ ...genForm, provider: e.target.value })}
                        className="bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded-lg px-2 py-1 text-xs text-[var(--fo-ink,#f4f4f5)]">
                        <option value="sora">Sora</option>
                        <option value="veo">Veo</option>
                        <option value="runway">Runway</option>
                      </select>
                      <input placeholder="Model (optional)" value={genForm.model}
                        onChange={(e) => setGenForm({ ...genForm, model: e.target.value })}
                        className="flex-1 min-w-0 bg-[var(--fo-input,#09090b)] border border-[var(--fo-rule-2,#3f3f46)] rounded-lg px-2 py-1 text-xs text-[var(--fo-ink,#f4f4f5)]" />
                    </div>
                    {genError && <p className="text-[11px] text-[var(--fo-bad,#fb7185)]">{genError}</p>}
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => runGen(sh.id)} disabled={genBusy === sh.id}
                        className="px-3 py-1.5 text-xs font-medium bg-[var(--fo-tape,#c026d3)] hover:bg-[#b72d23] text-white rounded-lg disabled:opacity-50">
                        {genBusy === sh.id ? 'Starting…' : sh.generation ? 'Regenerate' : 'Generate video'}
                      </button>
                      <button type="button" onClick={() => setGenOpen(null)}
                        className="px-3 py-1.5 text-xs bg-[var(--fo-paper-2,#27272a)] hover:bg-[var(--fo-rule,#3f3f46)] text-[var(--fo-ink-2,#d4d4d8)] rounded-lg">
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )
      )}

      {/* Storyboard — drag-link reorder of thumbnail frames */}
      {view === 'board' && (
        board.length === 0 ? (
          <p className="text-[11px] text-[var(--fo-muted,#a1a1aa)] italic py-6 text-center">No shots to board. Add shots in the list view first.</p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {board.map((f, idx) => (
              <div key={f.shotId} className="bg-[var(--fo-paper-2,rgba(24,24,27,0.7))] border border-[var(--fo-rule,#27272a)] rounded-lg overflow-hidden">
                <div className="relative aspect-video bg-[var(--fo-input,#09090b)] flex items-center justify-center">
                  {f.generation?.videoUrl ? (
                    /* eslint-disable-next-line jsx-a11y/media-has-caption */
                    <video src={f.generation.videoUrl} controls className="w-full h-full object-cover" />
                  ) : f.hasFrame && f.storyboardUrl ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img src={f.storyboardUrl} alt={`frame ${f.position}`} className="w-full h-full object-cover" />
                  ) : (
                    <Link2 className="w-5 h-5 text-zinc-700" />
                  )}
                  <span className="absolute top-1 left-1 text-[10px] font-bold bg-black/70 text-[var(--fo-tape,#e879f9)] px-1.5 py-0.5 rounded">
                    {f.position}
                  </span>
                  {f.generation?.status === 'pending' && (
                    <span className="absolute top-1 right-1 text-[10px] font-bold bg-black/70 text-[var(--fo-warn,#facc15)] px-1.5 py-0.5 rounded">
                      Generating…
                    </span>
                  )}
                  {f.generation && (f.generation.status === 'failed' || f.generation.status === 'error') && (
                    <span className="absolute top-1 right-1 text-[10px] font-bold bg-black/70 text-[var(--fo-bad,#fb7185)] px-1.5 py-0.5 rounded">
                      Generation failed
                    </span>
                  )}
                </div>
                <div className="p-1.5">
                  <p className="text-[11px] text-[var(--fo-ink,#f4f4f5)] truncate">
                    <span className="font-semibold">{f.size}</span> · {f.movement}
                  </p>
                  {f.description && <p className="text-[10px] text-[var(--fo-muted,#a1a1aa)] truncate">{f.description}</p>}
                  <div className="flex items-center gap-1 mt-1">
                    <button aria-label="Collapse" type="button" onClick={() => moveBoardFrame(idx, -1)} disabled={idx === 0}
                      className="flex-1 flex items-center justify-center bg-[var(--fo-paper-2,#27272a)] hover:bg-[var(--fo-rule,#3f3f46)] disabled:opacity-30 rounded py-0.5">
                      <ChevronUp className="w-3 h-3 text-[var(--fo-ink-2,#d4d4d8)]" />
                    </button>
                    <button aria-label="Expand" type="button" onClick={() => moveBoardFrame(idx, 1)} disabled={idx === board.length - 1}
                      className="flex-1 flex items-center justify-center bg-[var(--fo-paper-2,#27272a)] hover:bg-[var(--fo-rule,#3f3f46)] disabled:opacity-30 rounded py-0.5">
                      <ChevronDown className="w-3 h-3 text-[var(--fo-ink-2,#d4d4d8)]" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
}
