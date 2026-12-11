'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { getLensBarSlot, subscribeLensBarSlot } from '@/lib/shell/lens-bar-slot';

const serverSlot = () => null;

/**
 * Renders a lens's own strip inside the shell's lens bar (desktop and
 * tablet; the slot is hidden on phones, where the bar stays compact).
 * Renders nothing when no bar is mounted (standalone or diegetic pages).
 */
export function LensBarSlot({ children }: { children: ReactNode }) {
  const slot = useSyncExternalStore(subscribeLensBarSlot, getLensBarSlot, serverSlot);
  return slot ? createPortal(children, slot) : null;
}

export default LensBarSlot;
