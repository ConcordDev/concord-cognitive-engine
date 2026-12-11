import type { PlaybackState } from './types';

/** Routes where the producer's own song owns the speakers. */
export function isStudioPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return pathname === '/lenses/studio' || pathname.startsWith('/lenses/studio/');
}

/** True while the footer player is making (or about to make) sound. */
export function isAudible(state: PlaybackState | null | undefined): boolean {
  return state === 'playing' || state === 'loading' || state === 'buffering';
}
