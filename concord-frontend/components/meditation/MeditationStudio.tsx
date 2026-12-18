'use client';

/**
 * MeditationStudio — Calm / Headspace 2026-shape session studio: a
 * curated library (guided / breathwork / sleep stories / soundscapes /
 * SOS), a breathwork pacer, and a practice summary. (The check-in lives in Mind's Today place; this
 * studio keeps no second mood store.) Wires meditation.library,
 * meditation.play, meditation.breathwork and meditation.meditation-dashboard.
 *
 * A library click SAVES the session for later (play is an intent,
 * S-MED-1): it never credits the practice record — minutes are
 * written only by sessions actually sat.
 */

import { useCallback, useEffect, useState } from 'react';
import { Sparkles, Play, Wind, Loader2, LifeBuoy } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';

interface Session { id: string; title: string; category: string; durationMin: number; narrator?: string; goal: string; pattern?: string }
interface Dash { totalSessions: number; totalMinutes: number; byCategory: Record<string, number> }
interface Breath { pattern: string; name: string; phases: { label: string; sec: number }[]; cycleSeconds: number }

const CAT_LABEL: Record<string, string> = {
  guided: 'Guided', breathwork: 'Breathwork', sleep_story: 'Sleep Stories', soundscape: 'Soundscapes', sos: 'SOS',
};

export function MeditationStudio(_props: { onPractice?: () => void }) {
  const [library, setLibrary] = useState<Session[]>([]);
  const [cats, setCats] = useState<string[]>([]);
  const [cat, setCat] = useState('guided');
  const [dash, setDash] = useState<Dash | null>(null);
  const [loading, setLoading] = useState(true);
  const [savedTitle, setSavedTitle] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Set<string>>(new Set());
  const [breath, setBreath] = useState<Breath | null>(null);

  const refresh = useCallback(async () => {
    const [lib, d, iv] = await Promise.all([
      lensRun('meditation', 'library', {}),
      lensRun('meditation', 'meditation-dashboard', {}),
      lensRun('meditation', 'intents', {}),
    ]);
    setLibrary((lib.data?.result?.sessions as Session[]) || []);
    setCats((lib.data?.result?.categories as string[]) || []);
    setDash((d.data?.result as Dash) || null);
    const intents = (iv.data?.result?.intents as { sessionId: string }[]) || [];
    setSavedIds(new Set(intents.map((x) => x.sessionId)));
    setLoading(false);
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function play(s: Session) {
    // Save for later — the click writes an intent, NOT practice.
    setSavedTitle(s.title);
    if (s.category === 'breathwork' && s.pattern) {
      const r = await lensRun('meditation', 'breathwork', { pattern: s.pattern, cycles: 8 });
      setBreath((r.data?.result as Breath) || null);
    } else {
      setBreath(null);
    }
    await lensRun('meditation', 'play', { sessionId: s.id });
    await refresh();
  }
  if (loading) return <div className="flex items-center justify-center py-6 text-zinc-400"><Loader2 className="w-4 h-4 animate-spin" /></div>;

  const shown = library.filter(s => s.category === cat);

  return (
    <div className="rounded-2xl border border-indigo-900/40 bg-gradient-to-b from-indigo-950/30 to-zinc-950/60 p-4">
      <div className="flex items-center gap-2 mb-3">
        <Sparkles className="w-4 h-4 text-indigo-300" />
        <h3 className="text-sm font-bold text-zinc-100">Meditation Studio</h3>
      </div>

      {dash && (
        <div className="grid grid-cols-2 gap-2 mb-3">
          {([['Sessions', dash.totalSessions], ['Minutes', dash.totalMinutes]] as const).map(([l, v]) => (
            <div key={l} className="bg-zinc-900/60 border border-zinc-800 rounded-lg px-2 py-1.5 text-center">
              <p className="text-sm font-bold text-zinc-100">{v}</p>
              <p className="text-[9px] text-zinc-400 uppercase tracking-wide">{l}</p>
            </div>
          ))}
        </div>
      )}

      {savedTitle && (
        <div className="bg-indigo-900/30 border border-indigo-800/40 rounded-lg p-2.5 mb-3">
          <p className="text-xs text-indigo-200 inline-flex items-center gap-1"><Play className="w-3 h-3" />Saved for later: <strong>{savedTitle}</strong></p>
          <p className="text-[10px] text-indigo-300/80 mt-0.5">Saved sessions sit outside your practice totals — they count when you sit them in the Session view.</p>
          {breath && (
            <div className="mt-2">
              <p className="text-[11px] text-indigo-300 mb-1">{breath.name} — {breath.cycleSeconds}s/cycle</p>
              <div className="flex gap-1">
                {breath.phases.map((p, i) => (
                  <div key={i} className="flex-1 text-center bg-indigo-950/60 rounded py-1">
                    <p className="text-[10px] capitalize text-indigo-200">{p.label}</p>
                    <p className="text-xs font-bold text-indigo-100">{p.sec}s</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Category tabs */}
      <div className="flex gap-1 mb-2 overflow-x-auto">
        {cats.map(c => (
          <button key={c} onClick={() => setCat(c)}
            className={cn('px-2.5 py-1 text-[11px] rounded whitespace-nowrap', cat === c ? 'bg-indigo-600 text-white' : 'text-zinc-400 hover:text-zinc-200')}>
            {CAT_LABEL[c] || c}
          </button>
        ))}
      </div>

      {/* Session grid */}
      <div className="grid sm:grid-cols-2 gap-2 mb-3">
        {shown.map(s => (
          <button key={s.id} onClick={() => play(s)}
            className="text-left bg-zinc-900/60 border border-zinc-800 rounded-lg p-2.5 hover:border-indigo-700 transition-colors group">
            <div className="flex items-center gap-2">
              {s.category === 'breathwork' ? <Wind className="w-3.5 h-3.5 text-indigo-400" />
                : s.category === 'sos' ? <LifeBuoy className="w-3.5 h-3.5 text-rose-400" />
                : <Play className="w-3.5 h-3.5 text-indigo-400" />}
              <span className="text-xs font-semibold text-zinc-100 flex-1 truncate">{s.title}</span>
              <span className="text-[10px] text-zinc-400">{s.durationMin}m</span>
            </div>
            <p className="text-[10px] text-zinc-400 mt-0.5">{s.narrator || s.goal}{savedIds.has(s.id) ? ' · saved for later' : ''}</p>
          </button>
        ))}
      </div>
    </div>
  );
}
