'use client';

/**
 * Public invite page — /invite/[token]
 *
 * The guest answers their own invite here (the owner cannot answer for
 * them). Plain unauthenticated fetch, same shape as app/share/chat/[token]
 * and app/meet/[token]; the token is the only access control.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import '@/components/calendar/almanac.css';
import { almanacFontVars } from '@/components/calendar/almanacFonts';
import { rsvpLabel, slotLabelInZone } from '@/components/calendar/almanac';

type Rsvp = 'accepted' | 'declined' | 'tentative';
interface InviteEvent { title: string; start: string; end: string; tz?: string; location?: string; description?: string }

export default function PublicInvitePage() {
  const params = useParams<{ token: string }>();
  const token = (params?.token as string) || '';
  const guestTz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', []);
  const [event, setEvent] = useState<InviteEvent | null>(null);
  const [guest, setGuest] = useState('');
  const [rsvp, setRsvp] = useState<string>('pending');
  const [respondedAt, setRespondedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true); setError(null);
    try {
      const res = await fetch(`/api/calendar/invite/${encodeURIComponent(token)}`);
      const data = await res.json();
      if (!res.ok || !data.ok || !data.result?.event) { setError(data.error || 'This invite link is not valid.'); return; }
      setEvent(data.result?.event);
      setGuest(data.result?.invite?.guest || '');
      setRsvp(data.result?.invite?.rsvp || 'pending');
      setRespondedAt(data.result?.invite?.respondedAt || null);
    } catch { setError('Network error. Please try again.'); }
    finally { setLoading(false); }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  async function answer(value: Rsvp) {
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/api/calendar/invite/${encodeURIComponent(token)}/rsvp`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rsvp: value }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok || !data.result?.invite) { setError(data.error || 'Your answer could not be saved.'); return; }
      setRsvp(data.result?.invite?.rsvp);
      setRespondedAt(data.result?.invite?.respondedAt || null);
    } catch { setError('Network error. Please try again.'); }
    finally { setBusy(false); }
  }

  return (
    <div className={`almanac ${almanacFontVars} min-h-screen px-4 py-10`}>
      <main className="mx-auto w-full max-w-xl rounded-2xl border p-6 shadow-sm"
        style={{ background: 'var(--alm-surface)', borderColor: 'var(--alm-lines)' }}>
        {loading ? (
          <p className="flex items-center gap-2 text-[14px]" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Loading invite…</p>
        ) : !event ? (
          <p role="alert" className="text-[15px]">{error || 'Invite not found.'}</p>
        ) : (
          <div className="space-y-4">
            <header>
              <p className="text-[13px]" style={{ color: 'var(--alm-secondary)' }}>
                You are invited{guest ? `, ${guest}` : ''}
              </p>
              <h1 className="alm-title mt-1 text-[28px] leading-tight">{event.title}</h1>
            </header>
            <p className="text-[15px]">
              {new Date(event.start).toLocaleDateString('en-US', { timeZone: guestTz, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
              {' '}· {slotLabelInZone(event.start, guestTz)} – {slotLabelInZone(event.end, guestTz)} (your time)
            </p>
            {event.tz && event.tz !== guestTz && (
              <p className="text-[13px]" style={{ color: 'var(--alm-secondary)' }}>
                Host time: {slotLabelInZone(event.start, event.tz)} ({event.tz.replace(/_/g, ' ')}).
              </p>
            )}
            {event.location && <p className="text-[15px]">{event.location}</p>}
            {event.description && <p className="whitespace-pre-wrap text-[15px]">{event.description}</p>}

            <div className="border-t pt-4" style={{ borderColor: 'var(--alm-lines)' }}>
              <p className="mb-3 text-[14px]" role="status">
                Your answer: <strong>{rsvpLabel(rsvp, respondedAt)}</strong>
              </p>
              <div className="flex flex-wrap gap-2">
                {([['accepted', 'Accept'], ['tentative', 'Tentative'], ['declined', 'Decline']] as [Rsvp, string][]).map(([value, label]) => (
                  <button key={value} type="button" disabled={busy} aria-pressed={rsvp === value}
                    onClick={() => void answer(value)}
                    className="rounded-lg border px-4 py-2 text-[15px] font-medium disabled:opacity-50"
                    style={rsvp === value
                      ? { background: 'var(--alm-sky)', color: 'var(--alm-on-sky)', borderColor: 'var(--alm-sky)' }
                      : { borderColor: 'var(--alm-lines)' }}>
                    {label}
                  </button>
                ))}
              </div>
              <p className="mt-3 text-[13px]" style={{ color: 'var(--alm-secondary)' }}>
                You can change your answer any time from this link. The host sees it right away.
              </p>
            </div>
            {error && <p role="alert" className="text-[14px]" style={{ color: 'var(--alm-brick)' }}>{error}</p>}
          </div>
        )}
      </main>
    </div>
  );
}
