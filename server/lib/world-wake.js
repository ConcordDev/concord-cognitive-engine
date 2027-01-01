// Who to tell when somebody steps into a world. A world nobody is in only looks in on its people now
// and then (npc-simulator.js); the one who arrives should find everyone where they'd be by now.
const _wakers = new Map();

export const onArrival = (worldId, wake) => { _wakers.set(worldId, wake); return () => { if (_wakers.get(worldId) === wake) _wakers.delete(worldId); }; };

/** Somebody has arrived. Never throws and never waits. */
export function wakeWorld(worldId) {
  try { _wakers.get(worldId)?.(); } catch { /* the next look-in catches up */ }
}
