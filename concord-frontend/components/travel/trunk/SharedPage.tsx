'use client';

/** What a traveller hands to people at home, and the invitation they hand to people coming along. */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useGuest } from '@/lib/guest';
import { registerHref } from '@/lib/signup-destination';
import { DayStrip, TripMap } from './DaysRoom';
import { Lid, TripLabel, Art } from './Labels';
import { trunkFonts } from './fonts';
import { Card, clock, day, Field, lasts, run, Slip, span, type Day, type Place } from './kit';
import css from './trunk.module.css';

interface Flight { id: string; number: string | null; title: string; date: string; time: string | null; endDate: string | null; endTime: string | null; minutes: number | null; from: { code: string; city: string } | null; to: { code: string; city: string } | null }
interface Page { name: string; destination: string; startDate: string; endDate: string; today: string; place: Place | null; days: Day[]; flights: Flight[] }
function useRead<T>(action: string, input: Record<string, unknown>) {
  const [got, setGot] = useState<T | null>(null), [failed, setFailed] = useState(''), key = JSON.stringify(input);
  useEffect(() => { let on = true; run<T>(action, JSON.parse(key)).then((r) => { if (on) setGot(r); }, (e: Error) => { if (on) setFailed(e.message); }); return () => { on = false; }; }, [action, key]);
  return { got, failed };
}
const Wait = ({ failed }: { failed: string }) => <div className={`${css.room} ${trunkFonts}`}><p className={css.none} role={failed ? 'alert' : 'status'}>{failed || 'Opening the trunk…'} {failed && <Link href="/lenses/travel">Go to Travel</Link>}</p></div>;

export default function SharedPage({ pageId }: { pageId: string }) {
  const { got: p, failed } = useRead<Page>('trunk-page', { pageId }); const guest = useGuest(); if (!p) return <Wait failed={failed} />;
  return (
    <div className={`${css.room} ${css.shared} ${trunkFonts}`}>
      <Lid label={p.name}><TripLabel {...p} />{p.flights.map((f, i) => f.from && f.to && (
        <div key={f.id} className={css.label} data-kind="flight" data-lean={i % 5}><span className={css.kind}><i>Flight</i><i>{f.number}</i></span><span className={css.codes}><b>{f.from.code}</b><Art kind="flight" /><b>{f.to.code}</b></span><strong>{f.from.city} to {f.to.city}</strong><span className={css.stamp}>{day(f.date)}{f.time && `, ${clock(f.time)}`}</span>{f.endTime && f.endDate && <span className={css.lands}>Lands {f.endDate !== f.date ? `${day(f.endDate)}, ` : ''}{clock(f.endTime)}{f.minutes ? `, ${lasts(f.minutes)}` : ''}</span>}</div>))}</Lid>
      <div className={css.front}><Card title="Day by day" className={css.days}><DayStrip days={p.days} today={p.today} /></Card><TripMap b={{ days: p.days, bookings: [], trip: { place: p.place } }} /></div>
      <p className={css.outro}>Times are local to each place. Shared from Travel on Concord. <Link href={guest ? registerHref('/lenses/travel') : '/lenses/travel'}>{guest ? 'Keep your own trips, free' : 'Open your own trips'}</Link></p>
    </div>
  );
}

export function JoinPage({ inviteId }: { inviteId: string }) {
  const { got: p, failed } = useRead<{ from: string; name: string; destination: string; startDate: string; endDate: string }>('trunk-peek', { inviteId }); const guest = useGuest(), router = useRouter(), [said, setSaid] = useState(''); if (!p) return <Wait failed={failed} />;
  const join = async (f: FormData) => { setSaid(''); try { const r = await run<{ tripId: string }>('trunk-join', { inviteId, name: f.get('name') }); router.replace(`/lenses/travel?trip=${r.tripId}`); return true; } catch (e) { setSaid((e as Error).message); return false; } };
  return (
    <div className={`${css.room} ${css.shared} ${trunkFonts}`}>
      <Lid label={p.name}><TripLabel {...p} /></Lid>
      <Card title={`${p.from} wants you along`} className={css.join}><p>{p.name}, {span(p.startDate, p.endDate)}. You’ll plan it together: bookings, days, packing and shared costs. Your papers stay yours.</p>
        {guest ? <Link className={css.go} href={registerHref(`/lenses/travel?join=${inviteId}`)}>Make a free account to join</Link> : <Slip label="Join the trip" keep onSave={join}><Field label="What should the others call you?"><input name="name" required maxLength={80} /></Field><button type="submit" className={css.go}>Join the trip</button></Slip>}
        {said && <p role="alert">{said}</p>}</Card>
    </div>
  );
}
