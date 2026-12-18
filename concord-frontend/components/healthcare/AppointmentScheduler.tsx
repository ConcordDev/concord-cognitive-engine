'use client';

import { useEffect, useState } from 'react';
import { Calendar, Search, Loader2, Video, MapPin, CreditCard, ListChecks } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';
import { StripePaymentForm } from '@/components/payment/StripePaymentForm';
import { SkeletonTableRows } from '@/components/ui';
import { InlineNotice, type Notice } from './InlineNotice';

interface MyAppointment {
  id: string; providerId: string; date: string; time: string; kind: 'in_person' | 'telehealth';
  status: 'booked' | 'completed' | 'cancelled'; copayUsd?: number; copayStatus?: 'unpaid' | 'pending' | 'paid';
}

export interface Provider {
  id: string;
  name: string;
  specialty: string;
  practice: string;
  inNetwork: boolean;
  nextSlot?: string;
  acceptsTelehealth: boolean;
  rating?: number;
  distanceMi?: number;
}

export interface AppointmentSlot {
  providerId: string;
  date: string;
  time: string;
  kind: 'in_person' | 'telehealth';
}

export function AppointmentScheduler() {
  const [notice, setNotice] = useState<Notice>(null);
  const [specialty, setSpecialty] = useState('Primary care');
  const [insurance, setInsurance] = useState('');
  const [zipCode, setZipCode] = useState('');
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedProvider, setSelectedProvider] = useState<Provider | null>(null);
  const [slots, setSlots] = useState<AppointmentSlot[]>([]);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<{ providerId: string; slot: AppointmentSlot; appointmentId?: string; copayUsd?: number } | null>(null);
  const [copayUsd, setCopayUsd] = useState<string>('');
  const [copayIntent, setCopayIntent] = useState<{ clientSecret: string; copayUsd: number } | null>(null);
  const [copayMessage, setCopayMessage] = useState<string | null>(null);

  // healthcare.appointment-list — was a real, working macro (status +
  // copay-status filters) with no view anywhere: once booked, an
  // appointment vanished from the UI with no way to see it again.
  const [view, setView] = useState<'book' | 'mine'>('book');
  const [myAppointments, setMyAppointments] = useState<MyAppointment[]>([]);
  const [myLoading, setMyLoading] = useState(false);
  const [payingId, setPayingId] = useState<string | null>(null);
  const [myCopayIntent, setMyCopayIntent] = useState<{ appointmentId: string; clientSecret: string; copayUsd: number } | null>(null);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- search is a stable closure; run once on mount
  useEffect(() => { search(); }, []);

  async function loadMyAppointments() {
    setMyLoading(true);
    try {
      const res = await lensRun<{ appointments: MyAppointment[] }>({ domain: 'healthcare', action: 'appointment-list', input: { status: 'all', copayStatus: 'all' } });
      setMyAppointments(res.data?.result?.appointments || []);
    } catch (e) { console.error('[MyAppointments] failed', e); }
    finally { setMyLoading(false); }
  }
  useEffect(() => { if (view === 'mine') loadMyAppointments(); }, [view]);

  async function chargeMyCopay(appointmentId: string) {
    setPayingId(appointmentId);
    try {
      const res = await lensRun({ domain: 'healthcare', action: 'appointment-charge-copay', input: { appointmentId } });
      const data = res.data as { ok?: boolean; error?: string; result?: { clientSecret: string; copayUsd: number } };
      if (data.ok && data.result) setMyCopayIntent({ appointmentId, clientSecret: data.result.clientSecret, copayUsd: data.result.copayUsd });
      else setNotice({ text: String(data.error || 'Co-pay charge unavailable'), tone: 'error' });
    } catch (e) { console.error('[MyAppointments] chargeCopay', e); }
    finally { setPayingId(null); }
  }

  async function search() {
    setLoading(true); setSelectedProvider(null); setSlots([]); setConfirmed(null);
    try {
      const res = await lensRun({
        domain: 'healthcare', action: 'providers-search',
        input: { specialty, insurance: insurance || undefined, zipCode: zipCode || undefined },
      });
      setProviders((res.data?.result?.providers || []) as Provider[]);
    } catch (e) { console.error('[Provider search] failed', e); }
    finally { setLoading(false); }
  }

  async function loadSlots(p: Provider) {
    setSelectedProvider(p); setSlots([]);
    try {
      const res = await lensRun({
        domain: 'healthcare', action: 'provider-slots', input: { providerId: p.id, days: 14 },
      });
      setSlots((res.data?.result?.slots || []) as AppointmentSlot[]);
    } catch (e) { console.error('[Slots] failed', e); }
  }

  async function book(slot: AppointmentSlot) {
    if (!selectedProvider) return;
    setBookingId(slot.date + slot.time);
    try {
      const copayNum = Number(copayUsd);
      const res = await lensRun({
        domain: 'healthcare', action: 'appointment-book',
        input: {
          providerId: selectedProvider.id, date: slot.date, time: slot.time, kind: slot.kind,
          copayUsd: Number.isFinite(copayNum) && copayNum > 0 ? copayNum : undefined,
        },
      });
      const appt = (res.data as { result?: { appointment?: { id: string; copayUsd?: number } } }).result?.appointment;
      setConfirmed({ providerId: selectedProvider.id, slot, appointmentId: appt?.id, copayUsd: appt?.copayUsd });
    } catch (e) { console.error('[Book] failed', e); }
    finally { setBookingId(null); }
  }

  async function chargeCopay() {
    if (!confirmed?.appointmentId) return;
    setCopayMessage(null);
    try {
      const res = await lensRun({
        domain: 'healthcare', action: 'appointment-charge-copay',
        input: { appointmentId: confirmed.appointmentId },
      });
      const data = res.data as { ok?: boolean; error?: string; result?: { clientSecret: string; copayUsd: number } };
      if (data.ok && data.result) {
        setCopayIntent({ clientSecret: data.result.clientSecret, copayUsd: data.result.copayUsd });
      } else {
        setCopayMessage(data.error || 'Co-pay charge unavailable');
      }
    } catch (e) { setCopayMessage((e as Error).message); }
  }

  function onCopaySuccess() {
    setCopayMessage('✓ Co-pay paid');
    setCopayIntent(null);
  }

  // Group slots by date
  const slotsByDate = slots.reduce((acc, s) => {
    if (!acc[s.date]) acc[s.date] = [];
    acc[s.date].push(s);
    return acc;
  }, {} as Record<string, AppointmentSlot[]>);

  return (
    <div className="bg-lattice-deep border border-cyan-500/20 rounded-lg overflow-hidden">
      <InlineNotice notice={notice} onClose={() => setNotice(null)} />
      <header className="px-4 py-2 border-b border-white/10 flex items-center gap-2">
        <Calendar className="w-4 h-4 text-cyan-400" />
        <span className="text-xs uppercase font-semibold text-gray-300 tracking-wider">Appointments</span>
        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => setView('book')} className={cn('px-2 py-1 text-[11px] rounded', view === 'book' ? 'bg-cyan-500/20 text-cyan-200' : 'text-gray-400 hover:text-white')}>Find &amp; Book</button>
          <button onClick={() => setView('mine')} className={cn('px-2 py-1 text-[11px] rounded inline-flex items-center gap-1', view === 'mine' ? 'bg-cyan-500/20 text-cyan-200' : 'text-gray-400 hover:text-white')}><ListChecks className="w-3 h-3" />My Appointments</button>
        </div>
      </header>

      {view === 'mine' ? (
        <div className="p-3">
          {myLoading ? (
            <SkeletonTableRows rows={3} columns={3} />
          ) : myAppointments.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs text-gray-400">No appointments yet.</div>
          ) : (
            <ul className="divide-y divide-white/5">
              {myAppointments.map(a => (
                <li key={a.id} className="py-2.5 flex items-center gap-3">
                  {a.kind === 'telehealth' ? <Video className="w-3.5 h-3.5 text-cyan-400" /> : <MapPin className="w-3.5 h-3.5 text-gray-400" />}
                  <span className="text-sm text-white">{a.date} at {a.time}</span>
                  <span className={cn('text-[9px] uppercase px-1.5 py-0.5 rounded font-mono', a.status === 'booked' ? 'bg-cyan-500/20 text-cyan-300' : a.status === 'completed' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-gray-500/20 text-gray-400')}>{a.status}</span>
                  {!!a.copayUsd && (
                    <span className="ml-auto flex items-center gap-2">
                      <span className="text-[10px] text-gray-400">co-pay ${a.copayUsd.toFixed(2)} · {a.copayStatus || 'unpaid'}</span>
                      {(a.copayStatus || 'unpaid') === 'unpaid' && myCopayIntent?.appointmentId !== a.id && (
                        <button onClick={() => chargeMyCopay(a.id)} disabled={payingId === a.id} className="px-2 py-0.5 text-[10px] rounded border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-40 inline-flex items-center gap-1">
                          <CreditCard className="w-3 h-3" />Pay
                        </button>
                      )}
                    </span>
                  )}
                </li>
              ))}
              {myCopayIntent && (
                <li className="py-3">
                  <StripePaymentForm
                    clientSecret={myCopayIntent.clientSecret}
                    amountUsd={myCopayIntent.copayUsd}
                    description="Visit co-pay"
                    onSuccess={() => { setMyCopayIntent(null); loadMyAppointments(); }}
                    onCancel={() => setMyCopayIntent(null)}
                  />
                </li>
              )}
            </ul>
          )}
        </div>
      ) : (
      <>
      <div className="p-3 border-b border-white/10 grid grid-cols-4 gap-2 text-xs">
        <select value={specialty} onChange={e => setSpecialty(e.target.value)} className="px-2 py-1.5 bg-lattice-deep border border-lattice-border rounded text-white">
          {['Primary care', 'Cardiology', 'Dermatology', 'Mental health', 'Pediatrics', 'OB/GYN', 'Orthopedics', 'Neurology'].map(s => <option key={s}>{s}</option>)}
        </select>
        <input value={insurance} onChange={e => setInsurance(e.target.value)} placeholder="Insurance" className="px-2 py-1.5 bg-lattice-deep border border-lattice-border rounded text-white" />
        <input value={zipCode} onChange={e => setZipCode(e.target.value)} placeholder="ZIP code" className="px-2 py-1.5 bg-lattice-deep border border-lattice-border rounded text-white" />
        <button onClick={search} disabled={loading} className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-cyan-500 text-black font-bold hover:bg-cyan-400 disabled:opacity-50">
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          Search
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 max-h-[600px]">
        <div className="overflow-y-auto border-r border-white/5">
          {providers.length === 0 && !loading ? (
            <div className="px-3 py-10 text-center text-xs text-gray-400">No providers match.</div>
          ) : (
            <ul className="divide-y divide-white/5">
              {providers.map(p => (
                <li key={p.id}>
                  <button
                    onClick={() => loadSlots(p)}
                    className={cn('w-full text-left px-3 py-2 hover:bg-white/[0.04]', selectedProvider?.id === p.id && 'bg-cyan-500/10')}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-sm text-white">{p.name}</span>
                      {p.inNetwork && <span className="text-[9px] uppercase px-1.5 py-0.5 rounded bg-green-500/20 text-green-300 font-bold">In-net</span>}
                      {p.acceptsTelehealth && <Video className="w-3 h-3 text-cyan-400" />}
                      {p.rating && <span className="ml-auto text-[10px] text-yellow-400 tabular-nums">★ {p.rating.toFixed(1)}</span>}
                    </div>
                    <div className="text-[10px] text-gray-400 mt-0.5">
                      {p.specialty} · {p.practice}
                      {p.distanceMi != null && ` · ${p.distanceMi.toFixed(1)} mi`}
                      {p.nextSlot && ` · next ${p.nextSlot}`}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="overflow-y-auto p-3">
          {!selectedProvider ? (
            <div className="text-xs text-gray-400 italic text-center py-10">Select a provider to see availability.</div>
          ) : confirmed ? (
            <div className="space-y-3">
              <div className="bg-green-500/10 border border-green-500/40 rounded p-4 text-center">
                <Calendar className="w-8 h-8 text-green-400 mx-auto mb-2" />
                <h3 className="text-sm font-bold text-green-300 mb-1">Appointment booked!</h3>
                <p className="text-xs text-gray-300">{selectedProvider.name} · {confirmed.slot.date} at {confirmed.slot.time}</p>
                <p className="text-[10px] text-gray-400 mt-1">{confirmed.slot.kind === 'telehealth' ? 'Video call link will be sent before visit' : 'In-person'}</p>
              </div>
              {confirmed.copayUsd && confirmed.copayUsd > 0 && !copayIntent && (
                <button
                  type="button"
                  onClick={chargeCopay}
                  className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded border border-cyan-500/40 bg-cyan-500/15 text-sm text-cyan-100"
                >
                  <CreditCard className="w-4 h-4" /> Pay ${confirmed.copayUsd.toFixed(2)} co-pay
                </button>
              )}
              {copayIntent && (
                <StripePaymentForm
                  clientSecret={copayIntent.clientSecret}
                  amountUsd={copayIntent.copayUsd}
                  description="Visit co-pay"
                  onSuccess={onCopaySuccess}
                  onCancel={() => setCopayIntent(null)}
                />
              )}
              {copayMessage && <p className="text-[11px] text-emerald-300 text-center">{copayMessage}</p>}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="text-sm font-medium text-white">{selectedProvider.name}</div>
              <div className="text-xs text-gray-400">{selectedProvider.specialty} · {selectedProvider.practice}</div>
              <div className="rounded border border-lattice-border bg-lattice-surface/60 p-2">
                <label className="text-[10px] uppercase tracking-wider text-gray-400">Co-pay (USD, optional)</label>
                <input
                  type="number" min={0} step="0.01" placeholder="0.00"
                  value={copayUsd}
                  onChange={(e) => setCopayUsd(e.target.value)}
                  className="mt-1 w-full bg-lattice-void border border-lattice-border rounded px-2 py-1 text-xs text-white font-mono"
                />
              </div>
              {Object.entries(slotsByDate).slice(0, 10).map(([date, daySlots]) => (
                <div key={date}>
                  <div className="text-[10px] uppercase tracking-wider text-gray-400 mb-1 tabular-nums">
                    {new Date(date).toLocaleDateString(undefined, { weekday: 'short', month: 'numeric', day: 'numeric' })}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {daySlots.map(s => (
                      <button
                        key={`${date}-${s.time}`}
                        onClick={() => book(s)}
                        disabled={bookingId === date + s.time}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs rounded border border-cyan-500/40 text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-50"
                      >
                        {s.kind === 'telehealth' ? <Video className="w-3 h-3" /> : <MapPin className="w-3 h-3" />}
                        {s.time}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      </>
      )}
    </div>
  );
}

export default AppointmentScheduler;
