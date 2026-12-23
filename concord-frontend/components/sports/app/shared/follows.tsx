'use client';

/** Who the viewer follows, shared by every sports page. */

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { lensCall } from '@/lib/lens-kit/api';
import type { Follow } from '../types';

interface FollowsValue {
  follows: Follow[];
  ready: boolean;
  signedIn: boolean;
  error: string | null;
  isFollowing: (league: string, teamId: string | null) => boolean;
  /** Resolves to null when saved, or the reason it wasn't. */
  setFollow: (league: string, team: { id: string; name: string }, on: boolean, replaces?: string) => Promise<string | null>;
  removeTyped: (f: Follow) => Promise<string | null>;
}

const Ctx = createContext<FollowsValue | null>(null);

export function FollowsProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const [follows, setFollows] = useState<Follow[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const r = await lensCall<{ teams: Follow[] }>('sports', 'team-list');
    if (r.ok) { setFollows(r.result?.teams || []); setError(null); } else setError(r.error || 'Couldn’t load the teams you follow.');
    setReady(true);
  }, []);

  useEffect(() => {
    if (isLoading) return;
    if (isAuthenticated) void reload(); else { setFollows([]); setReady(true); }
  }, [isAuthenticated, isLoading, reload]);

  const isFollowing = useCallback(
    (league: string, teamId: string | null) => !!teamId && follows.some((f) => f.teamId === teamId && f.league === league),
    [follows],
  );

  const setFollow = useCallback<FollowsValue['setFollow']>(async (league, team, on, replaces) => {
    const drop = (list: Follow[]) => list.filter((f) => !(f.teamId === team.id && f.league === league));
    setFollows((list) => (on ? [...drop(list), { id: `saving-${league}-${team.id}`, name: team.name, league, teamId: team.id }] : drop(list)));
    const r = await lensCall('sports', 'team-follow', { league, teamId: team.id, following: on, replaces });
    await reload(); // the server's list is the truth, whether that worked or not
    return r.ok ? null : r.error || 'That didn’t save.';
  }, [reload]);

  const removeTyped = useCallback<FollowsValue['removeTyped']>(async (f) => {
    const r = await lensCall('sports', 'team-follow', { name: f.name, league: f.league });
    await reload();
    return r.ok ? null : r.error || 'That didn’t save.';
  }, [reload]);

  const value = useMemo(
    () => ({ follows, ready, signedIn: isAuthenticated, error, isFollowing, setFollow, removeTyped }),
    [follows, ready, isAuthenticated, error, isFollowing, setFollow, removeTyped],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFollows(): FollowsValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useFollows needs FollowsProvider');
  return v;
}
