'use client';

/**
 * /explore — public, no-account entry fork.
 *
 * Split entry paths (was a single page mixing two audiences that repel each
 * other): a sovereign-data/knowledge-engine pitch ("no ads, no extraction,
 * you own every byte") was sitting in the same equal-weight tile grid as
 * "violent, bloody world (18+)", then the closing CTA restated the content
 * warning right under the trust band. A visitor drawn by one framing reads
 * the other as a red flag. This page no longer pitches either audience
 * directly — it forks immediately into `/explore/engine` (the knowledge
 * substrate: DTUs, citation economy, sovereignty — zero combat/violence
 * framing) and `/explore/world` (Concordia: living NPCs, factions, real
 * combat — 18+ stated plainly, once, where it belongs). The live
 * cross-world activity feed stays here since it's a real, honest draw for
 * both audiences and doesn't front-load either pitch.
 *
 * Read-only. Pulls from public-read endpoints (no auth). Degrades gracefully
 * to static-but-true showcase content if a fetch fails.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Sparkles, ArrowRight, Globe, Brain, Swords, Activity } from 'lucide-react';

interface WorldEvent { kind?: string; summary?: string; ts?: number; worldId?: string }

export default function ExplorePage() {
  const [events, setEvents] = useState<WorldEvent[]>([]);
  const [worlds, setWorlds] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/cross-world/feed?limit=18&sinceMs=86400000', { credentials: 'omit' });
        if (res.ok) {
          const json = await res.json();
          if (!cancelled) {
            const evs: WorldEvent[] = Array.isArray(json?.events) ? json.events : [];
            setEvents(evs.filter((e) => e?.summary).slice(0, 12));
            if (typeof json?.worlds === 'number') setWorlds(json.worlds);
          }
        }
      } catch { /* public endpoint unreachable — fall back to static showcase */ }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="min-h-screen bg-lattice-void text-white">
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-5 border-b border-lattice-border">
        <Link href="/" className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-neon-cyan to-neon-blue flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-white" />
          </div>
          <span className="text-xl font-bold">Concord</span>
        </Link>
        <div className="flex items-center gap-3 text-sm">
          <Link href="/login" className="text-gray-300 hover:text-white transition-colors">Sign in</Link>
          <Link href="/register" className="px-4 py-2 rounded-lg bg-gradient-to-r from-neon-cyan to-neon-blue text-white font-semibold hover:shadow-lg hover:shadow-neon-cyan/25 transition-all">
            Create free account
          </Link>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-12">
        {/* Hero */}
        <div className="text-center mb-4">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-neon-cyan/10 border border-neon-cyan/20 text-neon-cyan text-xs font-semibold mb-5">
            <Activity className="w-3.5 h-3.5" /> Look around first — no account needed
          </span>
          <h1 className="text-4xl md:text-6xl font-bold mb-5 leading-tight">
            <span className="text-white">See it before</span>{' '}
            <span className="bg-gradient-to-r from-neon-cyan via-neon-blue to-neon-purple bg-clip-text text-transparent">you commit</span>
          </h1>
          <p className="text-lg text-gray-400 max-w-2xl mx-auto">
            One substrate, two very different front doors. Pick the one you came for —
            you can always find the other later.
          </p>
        </div>

        {/* The fork */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-16">
          <Link href="/explore/engine" className="group bg-lattice-surface border border-lattice-border hover:border-neon-cyan/50 rounded-xl p-6 transition-colors">
            <Brain className="w-8 h-8 text-neon-cyan mb-4" />
            <h2 className="text-xl font-bold text-white mb-2">A sovereign second brain</h2>
            <p className="text-gray-400 text-sm leading-relaxed mb-4">
              Capture knowledge as DTUs you own, cite, and get paid when others build on it.
              No ads, no data extraction, real deterministic compute for the domains that need it.
            </p>
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-neon-cyan">
              See the knowledge engine <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </span>
          </Link>
          <Link href="/explore/world" className="group bg-lattice-surface border border-lattice-border hover:border-red-500/50 rounded-xl p-6 transition-colors">
            <Swords className="w-8 h-8 text-red-400 mb-4" />
            <h2 className="text-xl font-bold text-white mb-2">A living, violent 3D world</h2>
            <p className="text-gray-400 text-sm leading-relaxed mb-4">
              Concordia — hundreds of NPCs running their own lives, factions, and wars,
              with real Skyrim-style combat. Mature content, 18+.
            </p>
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-400">
              See the world <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
            </span>
          </Link>
        </section>

        {/* Live activity — the ghost-town antidote, honest draw for both audiences */}
        <section className="mb-4">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-gray-300 flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-neon-green opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-neon-green" />
              </span>
              Live in the world right now
            </h2>
            {worlds != null && <span className="text-xs text-gray-500">{worlds} world{worlds === 1 ? '' : 's'} active</span>}
          </div>
          <div className="bg-lattice-surface border border-lattice-border rounded-xl divide-y divide-lattice-border max-h-80 overflow-y-auto">
            {loading ? (
              <div className="p-6 text-center text-gray-500 text-sm">Tuning in to the world…</div>
            ) : events.length > 0 ? (
              events.map((e, i) => (
                <div key={i} className="flex items-start gap-3 px-4 py-3">
                  <span className="mt-0.5 text-neon-blue shrink-0"><Globe className="w-4 h-4" /></span>
                  <div className="min-w-0">
                    <p className="text-sm text-gray-200">{e.summary}</p>
                    {e.kind && <span className="text-[11px] text-gray-500">{e.kind.replace(/[:_-]/g, ' ')}</span>}
                  </div>
                </div>
              ))
            ) : (
              // Honest fallback: the world is always simulating — the feed
              // window was just quiet. Say so rather than show a fake stream.
              <div className="p-6 text-center text-gray-400 text-sm">
                Hundreds of NPCs are living their lives, forming factions, and trading right now —
                <Link href="/register" className="text-neon-cyan hover:underline"> step in to watch it unfold.</Link>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
