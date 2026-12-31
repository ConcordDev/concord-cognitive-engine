'use client';

/**
 * Game Design — The Prototype Box (approved look 2026-12-22 17:31 ET).
 * Thin shell keeping the admission-gate warm-up probe (a 503 on
 * game-list is boot lag, retried) and the N new-design focus contract.
 * Rooms live once inside PrototypeBox; old workbench panels are
 * unmounted, records preserved, named in the box footer/dossier.
 */
import { UnlessVisitor } from '@/components/auth/GuestWelcome';
import { useCallback, useEffect, useState } from 'react';
import { LensShell } from '@/components/lens/LensShell';
import { NorthStarFrame } from '@/components/lens/NorthStarFrame';
import { useLensCommand } from '@/hooks/useLensCommand';
import { useLensNav } from '@/hooks/useLensNav';
import { lensRun } from '@/lib/api/client';
import { PrototypeBox } from '@/components/game-design/PrototypeBox';

type Phase = 'loading' | 'ready' | 'error';

function isWarming(message: string): boolean {
  return /service_overloaded|event_loop_lag|status code 503/i.test(message);
}

async function probeReady(): Promise<void> {
  let last = 'Could not reach the prototype box.';
  for (let attempt = 0; attempt < 8; attempt++) {
    const list = await lensRun<{ games?: unknown }>('game-design', 'game-list', {});
    if (list.data?.ok) return;
    last = list.data?.error || last;
    if (!isWarming(last) || attempt === 7) throw new Error(last);
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error(last);
}

export default function GameDesignPage() {
  useLensNav('game-design');
  const [phase, setPhase] = useState<Phase>('loading');
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let cancelled = false;
    probeReady().then(() => { if (!cancelled) setPhase('ready'); })
      .catch((err) => {
        if (cancelled) return;
        setPhase('error');
        setLoadError(err instanceof Error ? err.message : 'Could not load the prototype box.');
      });
    return () => { cancelled = true; };
  }, []);

  const load = useCallback(() => {
    setPhase('loading');
    setLoadError('');
    probeReady().then(() => setPhase('ready'))
      .catch((err) => {
        setPhase('error');
        setLoadError(err instanceof Error ? err.message : 'Could not load the prototype box.');
      });
  }, []);

  const focusNewDesign = useCallback(() => {
    const el = document.getElementById('gd-new-game-title');
    if (el instanceof HTMLInputElement) el.focus();
  }, []);

  useLensCommand(
    [{ id: 'game-design-new', keys: 'n', description: '+ New design', category: 'actions', action: focusNewDesign }],
    { lensId: 'game-design' },
  );

  return (
    <LensShell lensId="game-design" asMain={false}>
      <NorthStarFrame
        lensId="game-design"
        crumb="Game Design"
        subtitle="Greybox the level, record the playtest, read the track"
      >
        {phase === 'loading' && (
          <p data-testid="gd-loading" role="status" aria-busy="true" className="text-[14px] opacity-70">
            Opening the prototype box.
          </p>
        )}
        {phase === 'error' && (
          <UnlessVisitor because={loadError}>
          <div data-testid="gd-error" role="alert">
            <p className="text-[14px]">{loadError || 'Could not load the prototype box.'}</p>
            <button type="button" onClick={load} className="mt-4 min-h-11 text-[14px] underline">
              Retry
            </button>
          </div>
          </UnlessVisitor>
        )}
        <div className="mb-3 flex justify-end">
          <button type="button" onClick={focusNewDesign} disabled={phase !== 'ready'} title="New design (N)"
            className="min-h-11 rounded-full border border-current px-5 py-2.5 text-[15px] font-medium disabled:opacity-60">
            + New design
          </button>
        </div>
        {phase === 'ready' && <PrototypeBox />}
      </NorthStarFrame>
    </LensShell>
  );
}
