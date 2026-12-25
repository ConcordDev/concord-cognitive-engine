'use client';

/**
 * What the councils decided: this person's brain council sessions, and the
 * Atlas council's record of changes to shared knowledge.
 */

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api/client';
import { CouncilSessionCard, type CouncilSession } from '@/components/council/BrainCouncil';

interface AtlasAction { eventId: string; action: string; dtuId: string; reason: string; actor: string; timestamp: string }

const useList = <T,>(key: string, url: string, field: string) => useQuery({
  queryKey: [key],
  queryFn: async () => ((await api.get(url, { params: { limit: 50 } })).data?.[field] ?? []) as T[],
  refetchInterval: 30000,
});

export function CouncilRecords() {
  const sessions = useList<CouncilSession>('council-records', '/api/council/sessions', 'sessions');
  const actions = useList<AtlasAction>('atlas-council-actions', '/api/atlas/council/actions', 'actions');
  const state = (q: { isLoading: boolean; isError: boolean; data?: unknown[] }, none: string) =>
    q.isLoading ? 'Loading…' : q.isError ? "Couldn't load these. Try again in a moment." : q.data?.length ? null : none;
  const noSessions = state(sessions, 'You have no sessions yet. Ask the brain council a question to start one.');
  const noActions = state(actions, 'The Atlas council has made no changes yet.');

  return (
    <div className="space-y-6">
      <section aria-labelledby="brain-council-records">
        <h2 id="brain-council-records" className="mb-3 text-lg font-semibold text-white">Your brain council sessions</h2>
        {noSessions ? <p role="status" className="text-sm text-gray-400">{noSessions}</p> : (
          <div className="space-y-3">{sessions.data?.map((s) => <CouncilSessionCard key={s.id} session={s} compact />)}</div>
        )}
      </section>
      <section aria-labelledby="atlas-council-records">
        <h2 id="atlas-council-records" className="mb-3 text-lg font-semibold text-white">Atlas council changes</h2>
        {noActions ? <p role="status" className="text-sm text-gray-400">{noActions}</p> : (
          <ul className="divide-y divide-lattice-border rounded-lg border border-lattice-border">
            {actions.data?.map((a) => (
              <li key={a.eventId} className="p-3 text-sm">
                <span className="font-medium capitalize text-white">{a.action.replace(/_/g, ' ').toLowerCase()}</span>
                <span className="ml-2 break-all text-gray-400">{a.dtuId}</span>
                {a.reason && <p className="mt-1 break-words text-gray-300">{a.reason}</p>}
                <p className="mt-1 text-xs text-gray-400">{new Date(a.timestamp).toLocaleString()}, by {a.actor}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
