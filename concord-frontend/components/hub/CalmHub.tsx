'use client';

/**
 * CalmHub — what a first-time person (signed in or guest) sees on /hub:
 * Chat up front, the same short "Try these" list as the landing, and one
 * clear way into the full lens explorer. No counts, no lens wall.
 */

import Link from 'next/link';
import { ArrowRight, MessageSquare } from 'lucide-react';
import { TRY_LENSES } from '@/lib/try-lenses';

export function CalmHub({ onExplore }: { onExplore: () => void }) {
  const others = TRY_LENSES.filter((l) => l.name !== 'Chat');
  return (
    <section data-testid="calm-hub" className="space-y-6">
      <Link
        href="/lenses/chat"
        className="flex items-center gap-4 rounded-2xl border border-neon-cyan/30 bg-neon-cyan/5 p-5 transition-colors hover:border-neon-cyan/60"
      >
        <MessageSquare className="h-8 w-8 shrink-0 text-neon-cyan" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-lg font-semibold text-white">Start with Chat</span>
          <span className="block text-sm text-gray-300">Ask Concord anything. It&apos;s the easiest way in.</span>
        </span>
        <ArrowRight className="h-5 w-5 shrink-0 text-neon-cyan" aria-hidden="true" />
      </Link>

      <div>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-gray-400">Or try one of these</h2>
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {others.map((l) => (
            <li key={l.href}>
              <Link
                href={l.href}
                className="flex h-full flex-col gap-1 rounded-xl border border-lattice-border bg-lattice-surface/40 p-4 transition-colors hover:border-neon-cyan/40"
              >
                <span className="font-semibold text-white">{l.name}</span>
                <span className="text-sm text-gray-400">{l.blurb}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>

      <button
        type="button"
        onClick={onExplore}
        data-testid="calm-hub-explore"
        className="inline-flex items-center gap-2 rounded-lg border border-lattice-border px-4 py-2.5 text-sm text-gray-200 transition-colors hover:border-neon-cyan/50 hover:text-white"
      >
        Explore everything
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </section>
  );
}
