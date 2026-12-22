'use client';

/**
 * The one list of house jobs (maintenance). Both the House room and the Today/summary
 * tiles read it, so a job added in one place shows in the other, and counts match.
 */
import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { localDateString } from '@/components/household/household-math';
import { DOMAIN, HI_CHANGED_EVENT } from './hi-shared';

export interface HouseJob {
  id: string; task: string; season: string; intervalDays: number; dueDate: string;
  lastDone: string; area?: string; notes?: string; daysUntil: number | null; overdue: boolean; done: boolean;
}
export interface HouseJobs { jobs: HouseJob[]; overdueCount: number; upcomingCount: number; loaded: boolean }

export function useHouseJobs(): HouseJobs & { reload: () => Promise<void> } {
  const [state, setState] = useState<HouseJobs>({ jobs: [], overdueCount: 0, upcomingCount: 0, loaded: false });
  const reload = useCallback(async () => {
    const { data } = await lensRun<{ reminders: HouseJob[]; overdueCount: number; upcomingCount: number }>(DOMAIN, 'maintenance-list', { today: localDateString() });
    if (data.ok && data.result) setState({ jobs: data.result.reminders || [], overdueCount: data.result.overdueCount, upcomingCount: data.result.upcomingCount, loaded: true });
    else setState((s) => ({ ...s, loaded: true }));
  }, []);
  useEffect(() => {
    void reload();
    window.addEventListener(HI_CHANGED_EVENT, reload);
    return () => window.removeEventListener(HI_CHANGED_EVENT, reload);
  }, [reload]);
  return { ...state, reload };
}
