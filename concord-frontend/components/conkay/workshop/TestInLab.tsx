'use client';

/**
 * TestInLab — write this design's load test into the person's own Lab
 * protocols, from the design's own numbers. Same server action an agent calls
 * (lab.test-plan-from-design); pressing it again opens the same protocol.
 */

import { useState } from 'react';
import Link from 'next/link';
import { FlaskConical, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

export function TestInLab({ buildId }: { buildId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<{ id: string; steps: number; existing: boolean } | null>(null);
  const write = async () => {
    setBusy(true); setError('');
    try {
      const { data } = await lensRun('lab', 'test-plan-from-design', { buildId });
      if (data?.ok) setPlan({ id: data.result.protocol.id, steps: data.result.protocol.steps.length, existing: !!data.result.existing });
      else setError(data?.message || data?.error || 'That did not work. Try again.');
    } catch { setError('Concord could not be reached. Try again.'); }
    setBusy(false);
  };
  if (plan) {
    return (
      <div className="mt-2 rounded-md border border-[color:var(--ws-line)] p-2" role="status">
        <p className="text-[color:var(--ws-text)]">{plan.existing ? 'This test is already in your Lab.' : `A ${plan.steps}-step test is in your Lab.`}</p>
        <p className="mt-0.5">You take each reading. Send them back when you finish and they are compared with this design.</p>
        <Link href={`/lenses/lab?room=protocols&protocol=${encodeURIComponent(plan.id)}`} className="mt-1 inline-block text-[color:var(--ws-arc)] underline underline-offset-2">Open the test</Link>
      </div>
    );
  }
  return (
    <div className="mt-2">
      <button type="button" onClick={() => void write()} disabled={busy} className="flex w-fit items-center gap-1.5 rounded-md border border-[color:var(--ws-arc)] px-2.5 py-1 text-[11px] font-medium text-[color:var(--ws-arc)] hover:bg-[color:var(--ws-arc-soft)] disabled:opacity-40">
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <FlaskConical className="h-3.5 w-3.5" aria-hidden />}Test this in the Lab
      </button>
      {error ? <p role="alert" className="mt-1 text-[color:var(--ws-amber)]">{error}</p> : null}
    </div>
  );
}
