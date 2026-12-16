'use client';

/**
 * Insurance — the policies you hold, what they cost, when they renew.
 *
 * Built on the lens kit: every number goes through sourced(); each request shows
 * loading, error (the server's words), empty (why) or ready; the body holds at 390px.
 * Names live in insurance.constants.ts until the identity is approved.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LensAsync, LensBody, LensDialog, LensField, LensForm, LensTabStrip, SourcedNumber, lensCall, lensPrimary, lensQuiet, sourced, statusOf, useLensAction } from '@/components/lens-kit';
import { INSURANCE as I } from './insurance.constants';
import './insurance.css';

type Policy = { id: string; carrier: string; policyNumber: string; kind: string; annualPremium: number; deductible: number; renewalDate?: string; status?: string; insuredName?: string | null };

const KEY = [I.domain, I.actions.list];
const yours = (v: number, label: string) => sourced({ value: v, style: 'money', label, source: { kind: 'user', note: 'from your policy, as entered' }, uncertainty: { kind: 'exact', why: 'the amount on the policy you entered' } });

export function InsuranceApp() {
  const [room, setRoom] = useState<string>(I.rooms[0].id);
  const [adding, setAdding] = useState(false);
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const r = await lensCall<{ policies?: Policy[] }>(I.domain, I.actions.list);
      if (!r.ok) throw new Error(r.error || 'refused');
      return r.result?.policies ?? [];
    },
  });
  const remove = useLensAction(I.domain, I.actions.remove, [KEY]);
  const policies = q.data ?? [];
  const total = policies.reduce((s, p) => s + (Number(p.annualPremium) || 0), 0);
  return (
    <div className="lk-insurance min-h-full">
      <LensBody label={I.name}>
        <header className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h1 className="min-w-0 break-words text-xl font-semibold">{I.name}</h1>
          <button type="button" className={lensPrimary} onClick={() => setAdding(true)}>{I.copy.add}</button>
        </header>
        <LensTabStrip label={`${I.name} rooms`} tabs={[...I.rooms]} active={room} onSelect={setRoom} />
        <main className="mt-3 min-w-0">
          <LensAsync status={statusOf(q, () => policies.length === 0)} error={q.error} onRetry={() => q.refetch()}
            empty={{ title: I.copy.emptyTitle, why: I.copy.emptyWhy, action: { label: I.copy.add, onClick: () => setAdding(true) } }}>
            <p className="mb-3 text-sm text-[color:var(--lk-text-muted)]" data-testid="insurance-total">
              {I.copy.totalPremium}: <SourcedNumber n={sourced({ value: total, style: 'money', label: I.copy.totalPremium, source: { kind: 'computed', from: 'the annual premiums on the policies listed' }, uncertainty: { kind: 'exact', why: 'a sum of the premiums you entered' } })} />
            </p>
            <ul className="min-w-0 divide-y divide-[color:var(--lk-line)]">
              {policies.map((p) => (
                <li key={p.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="break-words font-medium">{p.carrier} · {p.kind}</p>
                    <p className="break-words text-sm text-[color:var(--lk-text-muted)]">
                      #{p.policyNumber}{p.renewalDate ? ` · ${I.copy.renews} ${p.renewalDate}` : ''} · {I.copy.deductible} <SourcedNumber n={yours(p.deductible, 'deductible')} />
                    </p>
                  </div>
                  <div className="flex min-w-0 items-center gap-2">
                    <SourcedNumber n={yours(p.annualPremium, 'annual premium')} />
                    <button type="button" className={lensQuiet} disabled={remove.pending} onClick={() => remove.run({ id: p.id })} aria-label={`${I.copy.remove} ${p.carrier} ${p.policyNumber}`}>{I.copy.remove}</button>
                  </div>
                </li>
              ))}
            </ul>
            {remove.error ? <p role="alert" className="mt-2 text-sm text-[color:var(--lk-danger)]">{remove.error}</p> : null}
          </LensAsync>
        </main>
      </LensBody>
      <AddPolicy open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

const BLANK = { carrier: '', policyNumber: '', kind: 'auto', annualPremium: '', deductible: '', renewalDate: '' };

function AddPolicy({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [f, setF] = useState(BLANK);
  const add = useLensAction(I.domain, I.actions.add, [KEY]);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const submit = async () => {
    const input: Record<string, unknown> = { carrier: f.carrier, policyNumber: f.policyNumber, kind: f.kind };
    if (f.annualPremium !== '') input.annualPremium = Number(f.annualPremium);
    if (f.deductible !== '') input.deductible = Number(f.deductible);
    if (f.renewalDate) input.renewalDate = f.renewalDate;
    const r = await add.run(input);
    if (r.ok) { setF(BLANK); onClose(); }
  };
  return (
    <LensDialog open={open} onClose={() => { add.reset(); onClose(); }} title={I.copy.addTitle}
      footer={<button type="submit" form="insurance-add" className={lensPrimary} disabled={add.pending}>{I.copy.save}</button>}>
      <LensForm id="insurance-add" onSubmit={submit} error={add.error}>
        <LensField label="Carrier" value={f.carrier} onChange={set('carrier')} required />
        <LensField label="Policy number" value={f.policyNumber} onChange={set('policyNumber')} required />
        <LensField label="Kind" value={f.kind} onChange={set('kind')} options={I.kinds} />
        <LensField label="Annual premium (USD)" type="number" value={f.annualPremium} onChange={set('annualPremium')} />
        <LensField label="Deductible (USD)" type="number" value={f.deductible} onChange={set('deductible')} />
        <LensField label="Renewal date" type="date" value={f.renewalDate} onChange={set('renewalDate')} hint="Leave empty for a year from today." />
      </LensForm>
    </LensDialog>
  );
}
