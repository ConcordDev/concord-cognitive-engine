'use client';

import type { ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { LensEmpty, LensError, LensLoading } from '@/components/lens-kit/LensStates';
import type { LiveBoard } from './useLiveBoard';
import type { FailedLeague } from '../types';
import { clockTime } from './time';

/** The server names ESPN only when ESPN is what failed. */
const espnDown = (error: string) => /^espn/i.test(error);

/** When the scores are from, or that ESPN has stopped answering. */
export function UpdatedAt({ at, error, onRefresh, what = 'scores' }: { at: string; error: string | null; onRefresh: () => void; what?: string }) {
  return (
    <p className="flex min-w-0 items-center gap-1 text-sm" role="status">
      <span className={error ? 'sb-warn' : 'sb-muted'}>
        {error ? `${espnDown(error) ? 'ESPN isn’t answering' : 'Couldn’t refresh'}. Last ${what} from ${clockTime(at)}.` : `ESPN, ${clockTime(at)}`}
      </span>
      <button type="button" className="sb-icon" onClick={onRefresh} aria-label={`Refresh ${what}`}><RefreshCw size={16} aria-hidden /></button>
    </p>
  );
}

/** Which leagues are missing from what's on screen. */
export function MissingLeagues({ failed }: { failed: FailedLeague[] }) {
  if (!failed.length) return null;
  return <p role="status" className="sb-warn text-sm">Missing right now because ESPN didn’t answer: {failed.map((f) => f.name).join(', ')}.</p>;
}

/** Loading, failed with nothing to show, empty, or the board. */
export function BoardFrame<T>({ board, isEmpty, empty, children, loading = 'Loading scores', failed = 'No scores right now' }: {
  board: LiveBoard<T>; isEmpty: (d: T) => boolean;
  empty: { title: string; why: string; action?: { label: string; onClick: () => void } };
  children: (d: T) => ReactNode; loading?: string; failed?: string;
}) {
  if (board.loading) return <LensLoading label={loading} rows={6} />;
  if (!board.data) return <LensError title={failed} error={board.error?.replace(/^espn/, 'ESPN')} onRetry={board.refresh} />;
  if (isEmpty(board.data)) return <LensEmpty {...empty} />;
  return <>{children(board.data)}</>;
}
