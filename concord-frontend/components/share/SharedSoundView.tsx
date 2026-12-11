'use client';

/**
 * Public page for a sound shared from the Studio library: play it, download
 * it. No account needed; the link's token is the only access control and the
 * owner can stop the link at any time.
 */

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Download, Loader2, Music2 } from 'lucide-react';
import { fetchSharedSound, formatDuration, formatSize, type SharedSoundResult } from '@/lib/daw/share-links';

const MESSAGES: Record<'gone' | 'missing' | 'network', string> = {
  gone: 'The person who shared this sound has stopped sharing it.',
  missing: 'This link doesn’t point to a sound. Check that it was copied in full.',
  network: 'Couldn’t reach Concord. Check your connection and try again.',
};

export default function SharedSoundView({ token }: { token: string }) {
  const [result, setResult] = useState<SharedSoundResult | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchSharedSound(token).then((r) => { if (alive) setResult(r); });
    return () => { alive = false; };
  }, [token]);

  const sound = result?.ok ? result.sound : null;
  const facts = sound ? [sound.bpm ? `${Math.round(sound.bpm)} BPM` : null, sound.key, formatDuration(sound.durationSec), formatSize(sound.sizeBytes)].filter(Boolean) : [];

  return (
    <main className="min-h-screen bg-[#0a0a0b] px-4 py-10 text-zinc-100">
      <div className="mx-auto max-w-xl">
        {!result ? (
          <div role="status" className="flex items-center gap-2 text-zinc-400"><Loader2 className="h-4 w-4 animate-spin" /> Opening…</div>
        ) : !result.ok ? (
          <div role="alert" className="flex items-start gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/5 p-5 text-sm text-rose-200" data-testid="shared-sound-error">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {MESSAGES[result.reason]}
          </div>
        ) : sound && (
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6" data-testid="shared-sound">
            <p className="flex items-center gap-2 text-sm text-zinc-500"><Music2 className="h-4 w-4 text-cyan-300" /> Shared from Concord Studio</p>
            <h1 className="mt-2 break-words text-3xl font-semibold">{sound.title}</h1>
            {facts.length > 0 && <p className="mt-1 text-sm text-zinc-400">{facts.join(' · ')}</p>}
            <audio controls preload="metadata" src={sound.audioUrl} className="mt-5 w-full" aria-label={`Play ${sound.title}`} />
            <div className="mt-4 flex flex-wrap gap-2">
              <a href={sound.downloadUrl} download className="inline-flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-500" data-testid="shared-sound-download">
                <Download className="h-4 w-4" /> Download
              </a>
              <Link href="/lenses/studio" className="inline-flex items-center rounded-lg bg-white/10 px-4 py-2 text-sm text-zinc-200 hover:bg-white/20">Make music on Concord</Link>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
