'use client';
import { useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

interface Status { state: string; servicesTotal: number; servicesUp: number;
  servicesDown: number; servicesUnknown: number; checkedAt: string | null }
const LABEL: Record<string, string> = {
  operational: 'All systems operational', degraded: 'Some services degraded',
  outage: 'Service outage', no_services: 'No services reporting yet',
  unknown: 'Status unknown — no recent check',
};
export default function StatusPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    lensRun('client_status', 'public', {}).then((r) => {
      const result = r.data?.result as Status | null;
      if (result) setStatus(result);
      else setError('Status is unavailable right now.');
    }).catch(() => setError('Status is unavailable right now.'));
  }, []);
  return (
    <main className="mx-auto max-w-2xl p-4 space-y-4">
      <h1 className="text-2xl font-bold">Service status</h1>
      {error && <p role="alert">{error}</p>}
      {!status && !error && <p>Checking…</p>}
      {status && <>
        <p className="text-lg font-medium">{LABEL[status.state] || status.state}</p>
        <p className="text-sm">{status.servicesUp} of {status.servicesTotal} services up
          {status.servicesDown > 0 && `, ${status.servicesDown} down`}
          {status.servicesUnknown > 0 && `, ${status.servicesUnknown} not yet checked`}.</p>
        <p className="text-sm text-neutral-500">
          {status.checkedAt ? `Last checked ${status.checkedAt}.` : 'No check has run yet.'}</p>
      </>}
    </main>
  );
}
