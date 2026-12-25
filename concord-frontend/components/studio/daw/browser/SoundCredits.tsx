'use client';

import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, HeartHandshake } from 'lucide-react';
import { DEMO_SONG } from '@/lib/daw/demo-song';
import { SONG_TOOLS, SOUND_SOURCES, type SoundSource } from '@/lib/daw/sounds/credits';
import { effectCredit, effectsNow, loadEffects } from '@/lib/daw/sounds/effects';
import { Modal } from '../Dialogs';

function Row({ s, what }: { s: SoundSource; what?: string }) {
  return (
    <li>
      <a href={s.url} target="_blank" rel="noreferrer" className="group flex items-baseline gap-2 rounded px-2 py-1.5 hover:bg-white/5">
        <span className="min-w-0 flex-1">
          <span className="text-zinc-100">{s.title}</span> <span className="text-zinc-400">by {s.by}</span>
          {what && <span className="block text-[11px] text-zinc-400">{what}</span>}
        </span>
        <ExternalLink className="h-3 w-3 flex-shrink-0 self-center text-zinc-500 group-hover:text-zinc-200" aria-hidden />
      </a>
    </li>
  );
}

/** Everyone whose recordings are in the library, and what you may do with them. */
export function SoundCredits({ onClose }: { onClose: () => void }) {
  const [effects, setEffects] = useState(effectsNow);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    loadEffects().then((l) => { if (alive) setEffects(l); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, []);
  // One name each, with a link to one of their recordings.
  const people = useMemo(() => {
    const by = new Map<string, { url: string; n: number }>();
    for (const e of effects || []) {
      const url = effectCredit(e).url;
      if (!e.by || !url) continue;
      by.set(e.by, { url: by.get(e.by)?.url || url, n: (by.get(e.by)?.n || 0) + 1 });
    }
    return [...by].sort((a, b) => a[0].localeCompare(b[0], undefined, { sensitivity: 'base' }));
  }, [effects]);
  const head = 'bo-engrave mb-1 mt-4 text-xs';

  return (
    <Modal title="Who recorded these sounds" icon={<HeartHandshake className="h-4 w-4 text-[var(--bo-amber)]" aria-hidden />} onClose={onClose} wide>
      <div className="text-xs leading-relaxed text-zinc-300" data-testid="studio-sound-credits">
        <p>Every recording in the library is public domain (CC0). Use them in anything, sell what you make, and you don&apos;t have to credit anyone. These people gave them away.</p>
        <h3 className={head}>Instruments and drums</h3>
        <ul className="grid sm:grid-cols-2">{Object.values(SOUND_SOURCES).map((s) => <Row key={s.url} s={s} />)}</ul>
        <h3 className={head}>Sound effects</h3>
        <p>
          Recorded by {people.length || 'more than 200'} people on Freesound and chosen with the labels of{' '}
          <a href="https://zenodo.org/records/4060432" target="_blank" rel="noreferrer" className="underline hover:text-white">FSD50K</a>
          {' '}by Fonseca, Favory, Pons, Font and Serra (labels CC BY 4.0). Files were trimmed, levelled and turned into MP3.
        </p>
        {people.length > 0 && (
          <p className="mt-2 max-h-40 overflow-y-auto rounded bg-black/25 p-2 leading-6" data-testid="studio-recordists">
            {people.map(([name, { url, n }], i) => (
              <span key={name}>
                {i > 0 && ' · '}
                <a href={url} target="_blank" rel="noreferrer" title={n > 1 ? `${n} recordings` : '1 recording'} className="hover:text-white hover:underline">{name}</a>
              </span>
            ))}
          </p>
        )}
        {failed && !people.length && <p className="mt-2 text-amber-200">The names did not load. Check your connection and open this again.</p>}
        <h3 className={head}>Breaking songs down</h3>
        <ul>{SONG_TOOLS.map((s) => <Row key={s.url} s={s} what={s.what} />)}</ul>
        <p className="mt-4 text-zinc-400">The grooves, the synths and the drum hits under Hits were made for Concord. “{DEMO_SONG.title}” belongs to {DEMO_SONG.by}, who shared it to learn from and play with.</p>
      </div>
    </Modal>
  );
}
