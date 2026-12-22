'use client';

/** Lets a team's page recolour the whole lens while you're on it, and hand it back when you leave. */

import { createContext, useContext, useLayoutEffect } from 'react';
import type { World } from './world';

export const WorldContext = createContext<(w: World | null) => void>(() => {});

export function useWorld(world: World | null) {
  const set = useContext(WorldContext);
  useLayoutEffect(() => { set(world); }, [set, world]);
  useLayoutEffect(() => () => set(null), [set]);
}
