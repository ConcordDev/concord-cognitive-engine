'use client';
// Reusable local-business website template: editor + live preview.
// Mobile-first (single column, >=44px targets), widens at md.
// Draft is reload-safe via localStorage; Publish saves through the
// local_business domain and only claims success on server confirm.
import { useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

export interface SiteService { name: string; description: string; priceText: string; durationMin: number | null }
export interface SiteFaq { question: string; answer: string }
export interface LocalSite {
  name: string; kind: string; slug: string; tagline: string; about: string;
  phone: string; email: string; address: string; hoursText: string;
  bookingUrl: string; accent: string; services: SiteService[]; faqs: SiteFaq[];
}

export const EMPTY_SITE: LocalSite = {
  name: '', kind: 'barber', slug: '', tagline: '', about: '', phone: '',
  email: '', address: '', hoursText: '', bookingUrl: '', accent: '#2563eb',
  services: [], faqs: [],
};
const DRAFT_KEY = 'local-business-draft-v1';
const KINDS = ['barber', 'detailer', 'tattoo', 'gym', 'contractor', 'other'];

export function SitePreview({ site }: { site: LocalSite }) {
  return (
    <section aria-label="Site preview" className="rounded-2xl border p-5 space-y-5 bg-white text-neutral-900">
      <header>
        <h2 className="text-3xl font-bold" style={{ color: site.accent }}>
          {site.name || 'Your business name'}
        </h2>
        {site.tagline ? <p className="mt-1 text-base">{site.tagline}</p>
          : <p className="mt-1 text-sm text-neutral-500">Add a tagline so visitors know what you do.</p>}
        {site.hoursText && <p className="mt-1 text-sm">Hours: {site.hoursText}</p>}
        <div className="mt-4 flex flex-wrap gap-3">
          {site.bookingUrl
            ? <a href={site.bookingUrl} target="_blank" rel="noreferrer"
                className="min-h-[44px] inline-flex items-center rounded-lg px-5 text-white" style={{ background: site.accent }}>Book now</a>
            : site.phone
              ? <a href={`tel:${site.phone.replace(/[^\d+]/g, '')}`}
                  className="min-h-[44px] inline-flex items-center rounded-lg px-5 text-white" style={{ background: site.accent }}>Call to book</a>
              : <p className="text-sm text-neutral-500">Add a booking link or phone number to enable booking.</p>}
          {site.phone && site.bookingUrl && (
            <a href={`tel:${site.phone.replace(/[^\d+]/g, '')}`}
               className="min-h-[44px] inline-flex items-center rounded-lg border px-5">Call {site.phone}</a>)}
        </div>
      </header>
      <div>
        <h3 className="text-xl font-semibold">Services</h3>
        {site.services.length === 0
          ? <p className="text-sm text-neutral-500">No services listed yet.</p>
          : <ul className="mt-2 divide-y">{site.services.map((s, i) => (
              <li key={i} className="py-3 flex justify-between gap-4">
                <span><strong>{s.name}</strong>
                  {s.description && <span className="block text-sm text-neutral-600">{s.description}</span>}
                  {s.durationMin != null && <span className="block text-sm text-neutral-500">{s.durationMin} min</span>}</span>
                {s.priceText && <span className="font-medium">{s.priceText}</span>}
              </li>))}</ul>}
      </div>
      {site.about && <div><h3 className="text-xl font-semibold">About</h3><p className="mt-1">{site.about}</p></div>}
      <div>
        <h3 className="text-xl font-semibold">Questions</h3>
        {site.faqs.length === 0
          ? <p className="text-sm text-neutral-500">No questions answered yet.</p>
          : site.faqs.map((f, i) => (
              <details key={i} className="py-2 border-b">
                <summary className="min-h-[44px] flex items-center cursor-pointer font-medium">{f.question}</summary>
                <p className="pb-2">{f.answer}</p>
              </details>))}
      </div>
      {(site.address || site.email) && (
        <footer className="text-sm text-neutral-600">
          {site.address && <p>{site.address}</p>}
          {site.email && <a className="underline" href={`mailto:${site.email}`}>{site.email}</a>}
        </footer>)}
    </section>
  );
}

export default function LocalBusinessSite() {
  const [site, setSite] = useState<LocalSite>(EMPTY_SITE);
  const [status, setStatus] = useState('');
  const [svc, setSvc] = useState({ name: '', priceText: '' });
  const [faq, setFaq] = useState({ question: '', answer: '' });

  useEffect(() => {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) setSite({ ...EMPTY_SITE, ...JSON.parse(raw) });
    } catch { /* corrupted draft: start empty, honestly */ }
  }, []);
  const update = (patch: Partial<LocalSite>) => {
    setSite((prev) => {
      const next = { ...prev, ...patch };
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify(next)); } catch { /* storage full */ }
      return next;
    });
  };
  const publish = async () => {
    setStatus('Publishing…');
    const r = await lensRun('local_business', 'save', { site });
    const result = r.data?.result as { ok?: boolean; reason?: string } | null;
    setStatus(result?.ok ? `Published as “${site.slug || site.name}”.`
      : `Not published: ${result?.reason || r.data?.error || 'server did not confirm'}. Draft is saved on this device.`);
  };
  const field = (label: string, key: keyof LocalSite, type = 'text') => (
    <label className="block text-sm font-medium">{label}
      <input type={type} value={String(site[key] ?? '')}
        onChange={(e) => update({ [key]: e.target.value } as Partial<LocalSite>)}
        className="mt-1 w-full min-h-[44px] rounded-lg border px-3 bg-transparent" />
    </label>
  );
  return (
    <main className="mx-auto max-w-6xl p-4 grid gap-6 md:grid-cols-2">
      <section aria-label="Site editor" className="space-y-4">
        <h1 className="text-2xl font-bold">Local business site</h1>
        {field('Business name', 'name')}
        <label className="block text-sm font-medium">Kind
          <select value={site.kind} onChange={(e) => update({ kind: e.target.value })}
            className="mt-1 w-full min-h-[44px] rounded-lg border px-3 bg-transparent">
            {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select></label>
        {field('Tagline', 'tagline')}
        {field('Phone', 'phone', 'tel')}
        {field('Email', 'email', 'email')}
        {field('Address', 'address')}
        {field('Hours', 'hoursText')}
        {field('Booking link (https)', 'bookingUrl', 'url')}
        <label className="block text-sm font-medium">About
          <textarea value={site.about} onChange={(e) => update({ about: e.target.value })}
            className="mt-1 w-full rounded-lg border px-3 py-2 bg-transparent" rows={4} /></label>
        <fieldset className="space-y-2"><legend className="font-medium">Add a service</legend>
          <input aria-label="Service name" value={svc.name} onChange={(e) => setSvc({ ...svc, name: e.target.value })}
            className="w-full min-h-[44px] rounded-lg border px-3 bg-transparent" placeholder="Service name" />
          <input aria-label="Service price text" value={svc.priceText} onChange={(e) => setSvc({ ...svc, priceText: e.target.value })}
            className="w-full min-h-[44px] rounded-lg border px-3 bg-transparent" placeholder="Price shown to visitors (optional)" />
          <button type="button" className="min-h-[44px] rounded-lg border px-4"
            onClick={() => { if (!svc.name.trim()) return;
              update({ services: [...site.services, { name: svc.name.trim(), description: '', priceText: svc.priceText.trim(), durationMin: null }] });
              setSvc({ name: '', priceText: '' }); }}>Add service</button>
          {site.services.map((s, i) => (
            <p key={i} className="flex justify-between text-sm">{s.name}
              <button type="button" aria-label={`Remove ${s.name}`} className="min-h-[44px] px-2 underline"
                onClick={() => update({ services: site.services.filter((_, j) => j !== i) })}>Remove</button></p>))}
        </fieldset>
        <fieldset className="space-y-2"><legend className="font-medium">Add a question</legend>
          <input aria-label="Question" value={faq.question} onChange={(e) => setFaq({ ...faq, question: e.target.value })}
            className="w-full min-h-[44px] rounded-lg border px-3 bg-transparent" placeholder="Question" />
          <input aria-label="Answer" value={faq.answer} onChange={(e) => setFaq({ ...faq, answer: e.target.value })}
            className="w-full min-h-[44px] rounded-lg border px-3 bg-transparent" placeholder="Answer" />
          <button type="button" className="min-h-[44px] rounded-lg border px-4"
            onClick={() => { if (!faq.question.trim() || !faq.answer.trim()) return;
              update({ faqs: [...site.faqs, { question: faq.question.trim(), answer: faq.answer.trim() }] });
              setFaq({ question: '', answer: '' }); }}>Add question</button>
        </fieldset>
        <button type="button" onClick={publish}
          className="min-h-[44px] rounded-lg px-6 text-white" style={{ background: site.accent }}>Publish site</button>
        {status && <p role="status" className="text-sm">{status}</p>}
      </section>
      <SitePreview site={site} />
    </main>
  );
}
