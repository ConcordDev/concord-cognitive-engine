'use client';

import { useCallback, useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';
import { InlineNotice, type Notice } from './InlineNotice';

interface Med { id: string; name: string; strength?: string | null; quantity: number; refillsRemaining: number }
interface Refill { id: string; medId: string; medName: string; status: string; requestedAt: string; responseNote?: string }

/**
 * Medications tab of a chart. Reads the one shared medicine list (the same one
 * My Health and Pharmacy use), for this person only. Roles: in My Health the
 * person requests and cancels a refill; in Clinic the desk approves or denies.
 */
export function ChartMedications({ patientId, role }: { patientId: string; role: 'my' | 'clinic' }) {
  const [meds, setMeds] = useState<Med[]>([]);
  const [refills, setRefills] = useState<Refill[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<Notice>(null);

  const load = useCallback(async () => {
    try {
      const [m, r] = await Promise.all([
        lensRun<{ medications: Med[] }>('pharmacy', 'med-list', { personId: patientId }),
        lensRun<{ refills: Refill[] }>('pharmacy', 'refill-list', { personId: patientId }),
      ]);
      setMeds(m.data?.result?.medications || []); setRefills(r.data?.result?.refills || []);
    } catch { setNotice({ text: 'Could not load medicines. Try again.', tone: 'error' }); }
    finally { setLoading(false); }
  }, [patientId]);
  useEffect(() => { void load(); }, [load]);

  async function act(action: string, input: Record<string, unknown>, okText: string) {
    try {
      const r = await lensRun('pharmacy', action, input);
      const d = r.data as { ok?: boolean; error?: string };
      if (d?.ok === false) { setNotice({ text: d.error || 'That did not work.', tone: 'error' }); return; }
      setNotice({ text: okText, tone: 'ok' }); await load();
    } catch { setNotice({ text: 'That did not work. Try again.', tone: 'error' }); }
  }

  if (loading) return <div className="py-6 text-center text-xs text-gray-400">Loading…</div>;
  const openRefill = (medId: string) => refills.find((r) => r.medId === medId && ['requested', 'processing'].includes(r.status));
  return (
    <div className="space-y-3">
      <InlineNotice notice={notice} onClose={() => setNotice(null)} />
      {meds.length === 0 ? <div className="py-6 text-center text-xs text-gray-400">No medicines on this person&apos;s list yet. Add one from My Health or Pharmacy.</div> : (
        <ul className="divide-y divide-white/5">
          {meds.map((m) => {
            const rf = openRefill(m.id);
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="flex-1 text-white">{m.name}{m.strength ? <span className="text-gray-400"> · {m.strength}</span> : null}<span className="ml-2 text-[11px] text-gray-500">{m.quantity} on hand · {m.refillsRemaining} refill{m.refillsRemaining === 1 ? '' : 's'} left</span></span>
                {role === 'my' && (rf
                  ? <button onClick={() => act('refill-update', { id: rf.id, status: 'cancelled' }, 'Refill request cancelled.')} className="text-xs text-gray-300 underline hover:text-white">Cancel request</button>
                  : <button onClick={() => act('refill-request', { medId: m.id }, `Refill requested for ${m.name}.`)} className="rounded border border-white/15 px-2 py-0.5 text-xs text-gray-200 hover:text-white">Request refill</button>)}
                {role === 'clinic' && rf && (
                  <span className="inline-flex gap-2 text-xs">
                    <button onClick={() => act('refill-update', { id: rf.id, status: 'processing' }, 'Refill approved.')} className="rounded border border-cyan-500/40 px-2 py-0.5 text-cyan-200 hover:bg-cyan-500/10">Approve</button>
                    <button onClick={() => act('refill-update', { id: rf.id, status: 'denied' }, 'Refill denied.')} className="rounded border border-white/15 px-2 py-0.5 text-gray-200 hover:text-white">Deny</button>
                  </span>
                )}
                {rf && <span className="text-[11px] text-gray-400">Refill {rf.status}</span>}
              </li>
            );
          })}
        </ul>
      )}
      {refills.some((r) => r.status === 'denied') && <p className="text-[11px] text-gray-400">A denied request stays in the list above only until a new one is made.</p>}
    </div>
  );
}

export default ChartMedications;
