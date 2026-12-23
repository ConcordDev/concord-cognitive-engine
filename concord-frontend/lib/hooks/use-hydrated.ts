'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

/** False for server rendering and hydration, true once client handlers are ready. */
export function useHydrated() {
  return useSyncExternalStore(subscribe, client, server);
}
