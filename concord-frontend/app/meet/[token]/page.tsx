'use client';

/**
 * Public booking page — /meet/[token]
 *
 * A signed-out guest books from an owner's booking page. Plain
 * unauthenticated fetch against the public routes (same shape as
 * app/share/chat/[token]): the token is the only access control, and
 * the server returns only free slots. Times render in the GUEST's
 * zone with the zone named; the owner's zone is noted so nobody is
 * surprised. No account, no payment (booking payments are a won't-do).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import '@/components/calendar/almanac.css';
import { almanacFontVars } from '@/components/calendar/almanacFonts';
import { slotLabelInZone } from '@/components/calendar/almanac';

interface Schedule { title: string; description?: string; durationMin: number; tz: string | null; questions?: string[]; weekdays?: number[] }
interface Slot { startUtc: string; endUtc: string; available: boolean }
interface Booking { id: string; title: string; startUtc: string; endUtc: string; tz: string | null }

/** Fourteen calendar days from today in `timeZone`. The host works in their own days, so the picker does too. */
function nextDays(timeZone: string): { key: string; at: Date }[] {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date())) p[x.type] = x.value;
  return Array.from({ length: 14 }, (_, i) => {
    const at = new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) + i));
    return { key: at.toISOString().slice(0, 10), at };
  });
}

export default function PublicBookPage() {
  const params = useParams<{ token: string }>();
  const token = (params?.token as string) || '';
  const guestTz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const hostTz = schedule?.tz || null;
  const days = useMemo(() => nextDays(hostTz || guestTz), [hostTz, guestTz]);
  const [date, setDate] = useState(() => days[0].key);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [cancelToken, setCancelToken] = useState('');
  const [cancelled, setCancelled] = useState(false);

  const load = useCallback(async (d: string) => {
    if (!token) return;
    setLoading(true); setError(null); setPicked(null);
    try {
      const res = await fetch(`/api/calendar/book/${encodeURIComponent(token)}?date=${encodeURIComponent(d)}`);
      const data = await res.json();
      if (!res.ok || !data.ok || !data.result?.schedule) { setError(data.error || 'This booking link is not valid.'); setSchedule(null); return; }
      setSchedule(data.result?.schedule);
      setSlots((data.result?.slots || []).filter((s: Slot) => s.available !== false));
    } catch { setError('Network error. Please try again.'); }
    finally { setLoading(false); }
  }, [token]);

  useEffect(() => { void load(date); }, [load, date]);

  // Once the schedule is known, never leave the picker parked on a day
  // the host doesn't work (e.g. landing here on a Saturday for a
  // Mon–Fri page): jump to the first offered day.
  const weekdays = schedule?.weekdays;
  useEffect(() => {
    const works = (d: { at: Date }) => !weekdays || weekdays.length === 0 || weekdays.includes(d.at.getUTCDay());
    const selected = days.find((d) => d.key === date);
    if (!selected || !works(selected)) {
      const first = days.find(works);
      if (first) setDate(first.key);
    }
  }, [weekdays, days, date]);

  async function submit() {
    if (!picked) { setError('Pick a time first.'); return; }
    if (!name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Your name and a valid email are required.'); return;
    }
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/calendar/book/${encodeURIComponent(token)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slotStartUtc: picked, name: name.trim(), email: email.trim(), answers, note: note.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.result?.booking) { setError(data.error || 'That time could not be booked.'); void load(date); return; }
      setBooking(data.result?.booking);
      setCancelToken(data.result?.cancelToken || '');
    } catch { setError('Network error. Please try again.'); }
    finally { setBusy(false); }
  }

  async function cancel() {
    if (!cancelToken) return;
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/calendar/book/${encodeURIComponent(token)}/cancel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cancelToken }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) { setError(data.error || 'Could not cancel this booking.'); return; }
      setCancelled(true);
    } catch { setError('Network error. Please try again.'); }
    finally { setBusy(false); }
  }

  const shell = (children: React.ReactNode) => (
    <div className={`almanac ${almanacFontVars} min-h-screen px-4 py-10`}>
      <main className="mx-auto w-full max-w-xl rounded-2xl border p-6 shadow-sm"
        style={{ background: 'var(--alm-surface)', borderColor: 'var(--alm-lines)' }}>
        {children}
      </main>
      <p className="mt-4 text-center text-[12px]" style={{ color: 'var(--alm-secondary)' }}>
        Booked through Concord Calendar. No account needed, and no payment is taken here.
      </p>
    </div>
  );

  if (booking) {
    return shell(
      <div className="space-y-4">
        <h1 className="alm-title text-[28px] leading-tight">{cancelled ? 'Booking cancelled' : 'You are booked'}</h1>
        <p className="text-[15px]">
          {booking.title} · {new Date(booking.startUtc).toLocaleDateString('en-US', { timeZone: guestTz, weekday: 'long', month: 'long', day: 'numeric' })}
          {' '}at {slotLabelInZone(booking.startUtc, guestTz)} (your time)
        </p>
        {booking.tz && booking.tz !== guestTz && (
          <p className="text-[13px]" style={{ color: 'var(--alm-secondary)' }}>
            That is {slotLabelInZone(booking.startUtc, booking.tz)} for the person you are meeting ({booking.tz.replace(/_/g, ' ')}).
          </p>
        )}
        {error && <p role="alert" className="text-[14px]" style={{ color: 'var(--alm-brick)' }}>{error}</p>}
        {!cancelled && cancelToken && (
          <button type="button" onClick={() => void cancel()} disabled={busy}
            className="rounded-lg border px-4 py-2 text-[14px] font-medium disabled:opacity-50"
            style={{ borderColor: 'var(--alm-lines)' }}>
            {busy ? 'Cancelling…' : 'Cancel this booking'}
          </button>
        )}
        {cancelled && <p className="text-[14px]">The time is free again. You can book another below by reloading this page.</p>}
      </div>,
    );
  }

  return shell(
    <div className="space-y-5">
      <header>
        <h1 className="alm-title text-[28px] leading-tight">{schedule?.title || 'Book a time'}</h1>
        {schedule?.description && <p className="mt-1 text-[15px]">{schedule.description}</p>}
        {schedule && (
          <p className="mt-2 text-[13px]" style={{ color: 'var(--alm-secondary)' }}>
            {schedule.durationMin} minutes · times below are in your time zone ({guestTz.replace(/_/g, ' ')});
            {hostTz ? ` the host keeps ${hostTz.replace(/_/g, ' ')} hours.` : ' the host has not set a time zone.'}
          </p>
        )}
      </header>

      <div>
        <p className="mb-2 text-[13px] font-semibold">Pick a day</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Day">
          {days.map((d) => {
            const key = d.key;
            // Days the host never works are shown but not offered.
            const offered = !weekdays || weekdays.length === 0 || weekdays.includes(d.at.getUTCDay());
            return (
              <button key={key} type="button" aria-pressed={date === key} disabled={!offered}
                title={offered ? undefined : 'Not offered this day'}
                onClick={() => setDate(key)}
                className="rounded-lg border px-2.5 py-1.5 text-[13px] disabled:cursor-not-allowed disabled:opacity-40 disabled:line-through"
                style={date === key && offered
                  ? { background: 'var(--alm-sky)', color: 'var(--alm-on-sky)', borderColor: 'var(--alm-sky)' }
                  : { borderColor: 'var(--alm-lines)' }}>
                {d.at.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <p className="mb-2 text-[13px] font-semibold">Pick a time <span style={{ color: 'var(--alm-secondary)' }}>({guestTz.replace(/_/g, ' ')})</span></p>
        {loading ? (
          <p className="flex items-center gap-2 text-[14px]" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Loading times…</p>
        ) : slots.length === 0 ? (
          <p className="text-[14px]" style={{ color: 'var(--alm-secondary)' }}>No free times this day. Try another day.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Available times">
            {slots.map((s) => (
              <button key={s.startUtc} type="button" aria-pressed={picked === s.startUtc}
                onClick={() => setPicked(s.startUtc)}
                className="alm-mono rounded-lg border px-3 py-2 text-[13px]"
                style={picked === s.startUtc
                  ? { background: 'var(--alm-sky)', color: 'var(--alm-on-sky)', borderColor: 'var(--alm-sky)' }
                  : { borderColor: 'var(--alm-lines)' }}>
                {slotLabelInZone(s.startUtc, guestTz)}
              </button>
            ))}
          </div>
        )}
      </div>

      {picked && schedule && (
        <div className="space-y-3 border-t pt-4" style={{ borderColor: 'var(--alm-lines)' }}>
          <p className="text-[14px]">Booking {new Date(picked).toLocaleDateString('en-US', { timeZone: guestTz, weekday: 'long', month: 'long', day: 'numeric' })}, {slotLabelInZone(picked, guestTz)} your time
            {hostTz && hostTz !== guestTz && <> · {slotLabelInZone(picked, hostTz)} host time</>}.</p>
          <label className="block text-[13px] font-medium">Your name
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name"
              className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2 text-[15px]" style={{ borderColor: 'var(--alm-lines)' }} />
          </label>
          <label className="block text-[13px] font-medium">Your email
            <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email"
              className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2 text-[15px]" style={{ borderColor: 'var(--alm-lines)' }} />
          </label>
          {(schedule.questions || []).map((q) => (
            <label key={q} className="block text-[13px] font-medium">{q}
              <input value={answers[q] || ''} onChange={(e) => setAnswers({ ...answers, [q]: e.target.value })}
                className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2 text-[15px]" style={{ borderColor: 'var(--alm-lines)' }} />
            </label>
          ))}
          <label className="block text-[13px] font-medium">Note (optional)
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
              className="mt-1 w-full rounded-lg border bg-transparent px-3 py-2 text-[15px]" style={{ borderColor: 'var(--alm-lines)' }} />
          </label>
          <button type="button" onClick={() => void submit()} disabled={busy}
            className="alm-btn-primary w-full rounded-lg px-4 py-2.5 text-[15px] font-semibold disabled:opacity-50">
            {busy ? 'Booking…' : 'Book this time'}
          </button>
        </div>
      )}
      {error && <p role="alert" className="text-[14px]" style={{ color: 'var(--alm-brick)' }}>{error}</p>}
    </div>,
  );
}
