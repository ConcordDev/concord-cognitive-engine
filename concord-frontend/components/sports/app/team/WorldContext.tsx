'use client';

/** Lets a team's page recolour the whole lens while you're on it, and hand it back when you leave. */

import { createContext, useContext, useLayoutEffect } from 'react';
import type { World } from './world';

export const WorldContext = createContext<(w: World | null) => void>(() => {});

/** Moving between a team's pages remounts them, so leaving waits a moment to see if the same team comes straight back. */
let leaving: ReturnType<typeof setTimeout> | undefined;

export function useWorld(world: World | null) {
  const set = useContext(WorldContext);
  useLayoutEffect(() => { if (world) { clearTimeout(leaving); set(world); } }, [set, world]);
  useLayoutEffect(() => () => { clearTimeout(leaving); leaving = setTimeout(() => set(null), 0); }, [set]);
}
