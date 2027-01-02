'use client';

/**
 * Public booking page — /book/[token]
 *
 * A customer with no Concord account opens the link a business shared, picks a service and a day,
 * sees that one business's open times, and books one. Public routes: GET /api/services/booking/:token
 * and POST /api/services/booking/:token/book. Nothing here is invented, and nothing is sent: the
 * page says so, because Concord does not email or text confirmations.
 */

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';

interface Page {
  businessName: string;
  services: { name: string; duration: number; price: number }[];
}
interface Slot { staff: string; time: string; duration: number }
interface View { page: Page; date: string; service?: string; slots: Slot[]; firstDate: string; lastDate: string; reason?: string }

const GONE: Record<string, string> = {
  link_not_found: 'This link does not match any business. Check that you copied all of it.',
  link_revoked: 'The business turned this booking page off. Ask them for a new link.',
  link_expired: 'This booking page has expired. Ask the business for a new link.',
};
const ERRORS: Record<string, string> = {
  slot_taken: 'That time was just taken. Pick another one below.',
  name_required: 'Type your name.',
  contact_required: 'Add an email or a phone number so the business can reach you.',
  date_out_of_range: 'That day is not open for booking.',
  closed_that_day: 'The business is closed that day. Pick another day.',
  service_not_offered: 'That service is not offered here.',
};

/** The server opens days by its UTC date, so start there: a local date can be out of range near midnight. */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function BookingPage() {
  const { token } = useParams<{ token: string }>();
  const [view, setView] = useState<View | null>(null);
  const [gone, setGone] = useState('');
  const [date, setDate] = useState(today());
  const [service, setService] = useState('');
  const [chosen, setChosen] = useState<Slot | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState<{ service: string; date: string; time: string; businessName: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const q = new URLSearchParams({ date, ...(service ? { service } : {}) });
      const res = await fetch(`/api/services/booking/${encodeURIComponent(token)}?${q}`);
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.ok) {
        setView(body.result);
        setService((cur) => cur || body.result.service || body.result.page.services[0]?.name || '');
      } else setGone(GONE[body?.error] || 'This page could not be loaded. Try again in a moment.');
    } catch {
      setGone('Could not reach the server. Check your connection and reload.');
    }
  }, [token, date, service]);

  useEffect(() => { void load(); }, [load]);

  async function book() {
    if (!chosen) return;
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`/api/services/booking/${encodeURIComponent(token)}/book`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, time: chosen.time, staff: chosen.staff, service, name: name.trim(), email: email.trim(), phone: phone.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body?.ok) setDone({ ...body.result.booked, note: body.result.note });
      else {
        setError(ERRORS[body?.error] || GONE[body?.error] || 'Your booking was not saved. Try again.');
        if (body?.error === 'slot_taken' || body?.error === 'closed_that_day') { setChosen(null); void load(); }
      }
    } catch {
      setError('Your booking was not saved. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto min-h-screen max-w-xl bg-stone-50 px-5 py-10 text-stone-900">
      {!view && !gone && <p role="status" aria-busy="true">Opening…</p>}
      {gone && (
        <div role="alert" className="rounded-lg border border-stone-300 bg-white p-5">
          <h1 className="text-lg font-semibold">This page is not available</h1>
          <p className="mt-2 text-sm text-stone-700">{gone}</p>
        </div>
      )}
      {done && (
        <article className="rounded-lg border border-emerald-700 bg-white p-6" data-testid="booked">
          <h1 className="text-2xl font-semibold">You are booked</h1>
          <p className="mt-3 text-sm">{done.service} at {done.businessName} on {done.date} at {done.time}.</p>
          <p className="mt-3 rounded bg-stone-100 px-3 py-2 text-sm">{done.note}</p>
        </article>
      )}
      {view && !done && (
        <article className="rounded-lg border border-stone-300 bg-white p-6">
          <h1 className="text-2xl font-semibold">{view.page.businessName}</h1>
          <p className="mt-1 text-sm text-stone-600">Pick a service and a day, then a time.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">Service
              <select value={service} onChange={(e) => { setService(e.target.value); setChosen(null); }}
                className="mt-1 block min-h-11 w-full rounded border border-stone-400 px-2 text-sm">
                {view.page.services.map((x) => <option key={x.name} value={x.name}>{x.name} · {x.duration} min{x.price ? ` · $${x.price}` : ''}</option>)}
              </select>
            </label>
            <label className="block text-sm">Day
              <input type="date" value={date} min={view.firstDate} max={view.lastDate}
                onChange={(e) => { setDate(e.target.value); setChosen(null); }}
                className="mt-1 block min-h-11 w-full rounded border border-stone-400 px-2 text-sm" />
            </label>
          </div>
          <div className="mt-4" aria-label="Open times">
            {view.slots.length === 0 ? (
              <p className="text-sm text-stone-600">{(view.reason && ERRORS[view.reason]) || 'No open times that day. Try another day.'}</p>
            ) : (
              <ul className="flex flex-wrap gap-2">
                {view.slots.map((s) => (
                  <li key={`${s.staff}-${s.time}`}>
                    <button type="button" onClick={() => setChosen(s)} aria-pressed={chosen?.time === s.time && chosen?.staff === s.staff}
                      className={`min-h-11 rounded border px-3 text-sm ${chosen?.time === s.time && chosen?.staff === s.staff ? 'border-emerald-700 bg-emerald-50' : 'border-stone-400'}`}>
                      {s.time}{s.staff !== 'Any' ? ` · ${s.staff}` : ''}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {chosen && (
            <form className="mt-5 space-y-3" onSubmit={(e) => { e.preventDefault(); void book(); }}>
              <label className="block text-sm">Your name
                <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" className="mt-1 block min-h-11 w-full rounded border border-stone-400 px-3 text-sm" />
              </label>
              <label className="block text-sm">Email
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" className="mt-1 block min-h-11 w-full rounded border border-stone-400 px-3 text-sm" />
              </label>
              <label className="block text-sm">Phone (if you prefer)
                <input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" className="mt-1 block min-h-11 w-full rounded border border-stone-400 px-3 text-sm" />
              </label>
              <button type="submit" disabled={busy} className="min-h-11 rounded bg-emerald-700 px-4 text-sm font-medium text-white disabled:opacity-60">
                Book {chosen.time} on {date}
              </button>
            </form>
          )}
          {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
          <p className="mt-6 text-xs text-stone-500">Concord shows your booking to the business. It does not email or text a confirmation, and it does not take payments.</p>
        </article>
      )}
    </main>
  );
}
