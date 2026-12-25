/**
 * Editing the master: free inserts (before the mastering chain) that can be
 * added and reordered, and the mastering chain's four devices, which can be
 * reordered and switched off one by one.
 */

import type { DAWProject, MasteringChain, MasterSlot } from './types';

export const MASTER_SLOTS: readonly MasterSlot[] = ['eq', 'multibandCompressor', 'stereoWidener', 'limiter'];

/** The chain's order, with any unknown or repeated slot dropped and missing ones added at their default place. */
export function masterOrder(m: Pick<MasteringChain, 'order'> | null | undefined): MasterSlot[] {
  const seen = new Set<MasterSlot>();
  const out: MasterSlot[] = [];
  for (const s of m?.order || []) {
    if (MASTER_SLOTS.includes(s) && !seen.has(s)) { seen.add(s); out.push(s); }
  }
  for (const s of MASTER_SLOTS) {
    if (seen.has(s)) continue;
    const at = out.findIndex((x) => MASTER_SLOTS.indexOf(x) > MASTER_SLOTS.indexOf(s));
    if (at < 0) out.push(s); else out.splice(at, 0, s);
  }
  return out;
}

/** Move an item one place earlier (-1) or later (+1). Out of range leaves it. */
export function moveItem<T>(list: readonly T[], index: number, dir: -1 | 1): T[] {
  const to = index + dir;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

export function moveMasterSlot(m: MasteringChain, slot: MasterSlot, dir: -1 | 1): MasteringChain {
  const order = masterOrder(m);
  return { ...m, order: moveItem(order, order.indexOf(slot), dir) };
}

/** Where a song matched to a reference should land when it is exported. Null when it wasn't matched, or mastering is off. */
export function matchedTarget(p: Pick<DAWProject, 'masteringChain'>): { name: string; lufs: number; ceilingDb: number } | null {
  const m = p.masteringChain;
  if (!m?.enabled || !m.matchedTo || !Number.isFinite(m.loudnessTarget)) return null;
  const ceiling = Number(m.limiter?.params?.ceiling);
  return { name: m.matchedTo, lufs: m.loudnessTarget, ceilingDb: Number.isFinite(ceiling) ? Math.min(0, ceiling) : -1 };
}
