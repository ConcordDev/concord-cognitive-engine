'use client';

/**
 * Property — the realestate lens with housing folded in: listings you watch, what a
 * mortgage on one would cost each month, and the homes you hold in the world.
 *
 * Built on the lens kit: every number goes through sourced(); each request shows
 * loading, error (the server's words), empty (why) or ready; the body holds at 390px.
 * Names live in property.constants.ts until the identity is approved.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { LensAsync, LensBody, LensDialog, LensField, LensForm, LensTabStrip, SourcedNumber, counted, lensCall, lensPrimary, lensQuiet, sourced, statusOf, useLensAction } from '@/components/lens-kit';
import { PROPERTY as P } from './property.constants';
import './property.css';

type Listing = { id: string; title?: string; address: string; city?: string; price: number; beds?: number; baths?: number; sqft?: number; status?: string };
type House = { id: string; name?: string; world_id?: string; visibility?: string };
type Mortgage = { status?: string; message?: string; monthly: { principalAndInterest: number; tax: number; insurance: number; pmi: number; hoa: number; total: number }; loanAmount: number; totalInterest: number; formula: string; assumptions?: string[] };

const KEY = [P.domain, P.actions.list];
const asking = (v: number) => sourced({ value: v, style: 'money', label: 'asking price', source: { kind: 'user', note: 'the asking price you entered' }, uncertainty: { kind: 'exact', why: 'the listed price' } });

export function PropertyApp() {
  const [room, setRoom] = useState<string>(P.rooms[0].id);
  const [adding, setAdding] = useState(false);
  const [paying, setPaying] = useState<Listing | null>(null);
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const r = await lensCall<{ listings?: Listing[] }>(P.domain, P.actions.list);
      if (!r.ok) throw new Error(r.error || 'refused');
      return r.result?.listings ?? [];
    },
  });
  const homes = useQuery({
    queryKey: [P.housingDomain, P.actions.homes],
    enabled: room === 'homes',
    queryFn: async () => {
      const r = await lensCall<{ houses?: House[] }>(P.housingDomain, P.actions.homes);
      if (!r.ok) throw new Error(r.error || 'refused');
      return r.result?.houses ?? [];
    },
  });
  const remove = useLensAction(P.domain, P.actions.remove, [KEY]);
  const listings = q.data ?? [];
  return (
    <div className="lk-property min-h-full">
      <LensBody label={P.name}>
        <header className="mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h1 className="min-w-0 break-words text-xl font-semibold">{P.name}</h1>
          {room === 'listings' ? <button type="button" className={lensPrimary} onClick={() => setAdding(true)}>{P.copy.add}</button> : null}
        </header>
        <LensTabStrip label={`${P.name} rooms`} tabs={[...P.rooms]} active={room} onSelect={setRoom} />
        <main className="mt-3 min-w-0">
          {room === 'homes' ? (
            <LensAsync status={statusOf(homes, () => (homes.data ?? []).length === 0)} error={homes.error} onRetry={() => homes.refetch()}
              empty={{ title: P.copy.homesEmptyTitle, why: P.copy.homesEmptyWhy }}>
              <p className="mb-2 text-sm text-[color:var(--lk-text-muted)]"><SourcedNumber n={counted((homes.data ?? []).length, 'homes')} /> homes</p>
              <ul className="min-w-0 divide-y divide-[color:var(--lk-line)]">
                {(homes.data ?? []).map((h) => (
                  <li key={h.id} className="min-w-0 break-words py-2">
                    <p className="font-medium">{h.name || h.id}</p>
                    <p className="text-sm text-[color:var(--lk-text-muted)]">{h.world_id}{h.visibility ? ` · ${h.visibility}` : ''}</p>
                  </li>
                ))}
              </ul>
            </LensAsync>
          ) : (
            <LensAsync status={statusOf(q, () => listings.length === 0)} error={q.error} onRetry={() => q.refetch()}
              empty={{ title: P.copy.emptyTitle, why: P.copy.emptyWhy, action: { label: P.copy.add, onClick: () => setAdding(true) } }}>
              <ul className="min-w-0 divide-y divide-[color:var(--lk-line)]">
                {listings.map((l) => (
                  <li key={l.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p className="break-words font-medium">{l.title || l.address}</p>
                      <p className="break-words text-sm text-[color:var(--lk-text-muted)]">
                        {l.title ? l.address : ''}{l.city ? ` · ${l.city}` : ''}
                        {l.beds ? <> · <SourcedNumber n={counted(l.beds, 'bedrooms')} /> {P.copy.beds}</> : null}
                        {l.baths ? <> · <SourcedNumber n={counted(l.baths, 'bathrooms')} /> {P.copy.baths}</> : null}
                      </p>
                    </div>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <SourcedNumber n={asking(l.price)} />
                      <button type="button" className={lensQuiet} onClick={() => setPaying(l)} aria-label={`${P.copy.payment} for ${l.title || l.address}`}>{P.copy.payment}</button>
                      <button type="button" className={lensQuiet} disabled={remove.pending} onClick={() => remove.run({ id: l.id })} aria-label={`${P.copy.remove} ${l.title || l.address}`}>{P.copy.remove}</button>
                    </div>
                  </li>
                ))}
              </ul>
              {remove.error ? <p role="alert" className="mt-2 text-sm text-[color:var(--lk-danger)]">{remove.error}</p> : null}
            </LensAsync>
          )}
        </main>
      </LensBody>
      <AddListing open={adding} onClose={() => setAdding(false)} />
      <Payment listing={paying} onClose={() => setPaying(null)} />
    </div>
  );
}

const BLANK = { address: '', title: '', city: '', price: '', beds: '', baths: '' };

function AddListing({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [f, setF] = useState(BLANK);
  const add = useLensAction(P.domain, P.actions.add, [KEY]);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const submit = async () => {
    const input: Record<string, unknown> = { address: f.address, title: f.title, city: f.city, price: f.price === '' ? undefined : Number(f.price) };
    if (f.beds !== '') input.beds = Number(f.beds);
    if (f.baths !== '') input.baths = Number(f.baths);
    const r = await add.run(input);
    if (r.ok) { setF(BLANK); onClose(); }
  };
  return (
    <LensDialog open={open} onClose={() => { add.reset(); onClose(); }} title={P.copy.addTitle}
      footer={<button type="submit" form="property-add" className={lensPrimary} disabled={add.pending}>{P.copy.save}</button>}>
      <LensForm id="property-add" onSubmit={submit} error={add.error}>
        <LensField label="Address" value={f.address} onChange={set('address')} required />
        <LensField label="Name (optional)" value={f.title} onChange={set('title')} />
        <LensField label="City" value={f.city} onChange={set('city')} />
        <LensField label="Asking price (USD)" type="number" value={f.price} onChange={set('price')} required />
        <LensField label="Bedrooms" type="number" value={f.beds} onChange={set('beds')} />
        <LensField label="Bathrooms" type="number" value={f.baths} onChange={set('baths')} />
      </LensForm>
    </LensDialog>
  );
}

function Payment({ listing, onClose }: { listing: Listing | null; onClose: () => void }) {
  const [f, setF] = useState({ rate: '', taxRate: '', insurance: '', downPercent: '20', termYears: '30' });
  const [result, setResult] = useState<Mortgage | null>(null);
  const [notComputed, setNotComputed] = useState<string | null>(null);
  const calc = useLensAction<Mortgage>(P.domain, P.actions.payment);
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));
  const close = () => { calc.reset(); setResult(null); setNotComputed(null); onClose(); };
  const submit = async () => {
    if (!listing) return;
    const num = (v: string) => (v === '' ? undefined : Number(v));
    const r = await calc.run({ price: listing.price, rate: num(f.rate), taxRate: num(f.taxRate), insurance: num(f.insurance), downPercent: num(f.downPercent), termYears: num(f.termYears) });
    const m = r.ok ? (r.result as Mortgage) : null;
    // The server refuses to assume a rate, tax or insurance figure: it answers NOT_COMPUTED with what is missing.
    if (m?.status === 'NOT_COMPUTED') { setResult(null); setNotComputed(m.message || 'Not computed'); return; }
    setNotComputed(null);
    setResult(m);
  };
  const solver = { kind: 'solver' as const, id: `${P.domain}.${P.actions.payment}`, run: listing?.id };
  const why = { kind: 'unknown' as const, reason: 'as good as your rate quote, tax rate and insurance figure' };
  const money = (v: number, label: string) => sourced({ value: v, style: 'money', label, source: solver, uncertainty: why });
  return (
    <LensDialog open={!!listing} onClose={close} title={`${P.copy.paymentTitle}${listing ? ` — ${listing.title || listing.address}` : ''}`}
      footer={<button type="submit" form="property-pay" className={lensPrimary} disabled={calc.pending}>{P.copy.paymentRun}</button>}>
      <LensForm id="property-pay" onSubmit={submit} error={calc.error || notComputed}>
        <p className="text-sm text-[color:var(--lk-text-muted)]">{P.copy.paymentHint}</p>
        <LensField label="Interest rate (% a year)" type="number" value={f.rate} onChange={set('rate')} required />
        <LensField label="Property tax (% of price a year)" type="number" value={f.taxRate} onChange={set('taxRate')} required />
        <LensField label="Insurance (USD a year)" type="number" value={f.insurance} onChange={set('insurance')} required />
        <LensField label="Down payment (%)" type="number" value={f.downPercent} onChange={set('downPercent')} />
        <LensField label="Term (years)" type="number" value={f.termYears} onChange={set('termYears')} />
      </LensForm>
      {result ? (
        <section aria-label={P.copy.payment} className="mt-4 min-w-0 rounded-md border border-[color:var(--lk-line)] p-3" data-testid="property-payment">
          <p className="text-lg font-semibold">{P.copy.payment}: <SourcedNumber n={money(result.monthly.total, P.copy.payment)} showUncertainty /></p>
          <dl className="mt-2 grid min-w-0 grid-cols-2 gap-x-3 gap-y-1 text-sm">
            <dt>Principal + interest</dt><dd><SourcedNumber n={money(result.monthly.principalAndInterest, 'principal and interest')} /></dd>
            <dt>Tax</dt><dd><SourcedNumber n={money(result.monthly.tax, 'tax')} /></dd>
            <dt>Insurance</dt><dd><SourcedNumber n={money(result.monthly.insurance, 'insurance')} /></dd>
            <dt>PMI</dt><dd><SourcedNumber n={money(result.monthly.pmi, 'PMI')} /></dd>
          </dl>
          <p className="mt-2 break-words text-xs text-[color:var(--lk-text-muted)]">{result.formula}{result.assumptions?.length ? ` · ${result.assumptions.join('; ')}` : ''}</p>
        </section>
      ) : null}
    </LensDialog>
  );
}
