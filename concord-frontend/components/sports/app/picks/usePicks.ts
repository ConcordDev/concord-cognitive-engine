'use client';

import { useCallback, useMemo, useState } from 'react';
import { lensCall } from '@/lib/lens-kit/api';
import { useFollows } from '../shared/follows';
import { useLiveBoard } from '../shared/useLiveBoard';
import type { MyPicks, Pick, PickGame } from './types';

const NONE: MyPicks = { picks: [], record: { won: 0, lost: 0, off: 0, waiting: 0, rate: null, sports: [] }, unanswered: 0, typed: 0, fetchedAt: '' };
const underWay = (d: MyPicks) => d.picks.some((p) => p.result === 'pending' && Date.parse(p.start) <= Date.now());

/** The viewer's own picks. A choice shows at once, and goes back if the server says no. */
export function usePicks() {
  const { signedIn, ready } = useFollows();
  const board = useLiveBoard<MyPicks>(
    signedIn ? 'picks:mine' : 'picks:out',
    () => (signedIn ? lensCall<MyPicks>('sports', 'pickem-mine') : Promise.resolve({ ok: true, result: NONE })),
    underWay,
  );
  const [chosen, setChosen] = useState<Record<string, string | null>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<Record<string, string | null>>({});
  const saved = useMemo(() => new Map(board.data?.picks.map((p) => [p.key, p])), [board.data]);
  const { refresh } = board;

  const choose = useCallback(async (game: PickGame, choice: string | null) => {
    const { key, league, eventId, matchId, on } = game;
    setSaving((s) => ({ ...s, [key]: true }));
    setNotes((n) => ({ ...n, [key]: null }));
    setChosen((c) => ({ ...c, [key]: choice }));
    const r = await lensCall<{ pick: Pick | null }>('sports', 'pickem-pick', { league, eventId, ...(matchId ? { matchId } : {}), on, choice });
    if (!r.ok) {
      setChosen(({ [key]: _, ...rest }) => rest);
      setNotes((n) => ({ ...n, [key]: r.error || 'That didn’t save. Try again.' }));
    }
    setSaving((s) => ({ ...s, [key]: false }));
    refresh();
  }, [refresh]);

  return {
    signedIn, ready, board, choose,
    savedPick: (key: string) => saved.get(key),
    choiceOf: (key: string) => (key in chosen ? chosen[key] : saved.get(key)?.choice ?? null),
    isSaving: (key: string) => !!saving[key],
    noteOn: (key: string) => notes[key] || null,
  };
}
export type Picks = ReturnType<typeof usePicks>;
