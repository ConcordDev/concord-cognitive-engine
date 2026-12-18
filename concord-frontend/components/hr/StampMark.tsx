'use client';

import { cn } from '@/lib/utils';
import { playThunk } from './punchSound';

/**
 * A rubber-stamp mark in carbon blue: "IN 8:02 AM". It only ever appears
 * after the server has confirmed the punch; `fresh` plays the stamp-in motion
 * once for that confirmation and nothing plays on load.
 */
export function StampMark({ kind, time, fresh = false }: { kind: 'IN' | 'OUT'; time: string; fresh?: boolean }) {
  return (
    <span className={cn('pc-stamp text-xs font-medium', fresh && 'pc-stamp-in')} data-testid="stamp-mark">
      {kind} {time}
    </span>
  );
}

/** Event the clock panels send once a punch is confirmed, so the rack can stamp that card. */
export const PUNCH_EVENT = 'hr:punch';
export interface PunchDetail { employeeId: string; kind: 'IN' | 'OUT'; at: string }
export function announcePunch(detail: PunchDetail): void {
  playThunk();
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<PunchDetail>(PUNCH_EVENT, { detail }));
}
