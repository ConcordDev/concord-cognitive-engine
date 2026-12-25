'use client';

/** The labels on the lid. Each is one real booking; it is glued down only once the server has saved it with its code. */
import { clock, day, KINDS, many, span, until, type Board, type Booking, type Kind } from './kit';
import css from './trunk.module.css';

const ART: Record<Kind, string> = {
  flight: 'M4 30Q42 -6 80 30M76 24l4 6-7 2M4 30m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M42 12l9-3-9-3-5-5h-4l3 5-7 1-3-2h-3l3 4-3 4h3l3-2 7 1-3 5h4z',
  hotel: 'M14 34V12l28-9 28 9v22M10 34h64M36 34v-9q6-7 12 0v9M22 17h6v6h-6zM56 17h6v6h-6zM39 12h6v6h-6zM22 27h6v7h-6zM56 27h6v7h-6z',
  rail: 'M6 28h72M10 28V14q0-4 4-4h38q14 0 22 14v4M18 15h9v7h-9zM32 15h9v7h-9zM46 15h9q7 1 10 7H46zM20 32a3.4 3.4 0 1 0 .1 0M34 32a3.4 3.4 0 1 0 .1 0M60 32a3.4 3.4 0 1 0 .1 0',
  car: 'M6 28v-7q0-3 4-3l10-2 9-9q2-1 5-1h15q4 0 6 3l7 8 11 2q5 1 5 5v4h-6M14 28h-8M30 28h24M29 16h28M42 6v10M22 28a6 6 0 1 0 .1-6M62 28a6 6 0 1 0 .1-6',
  activity: 'M42 4l5 11 12 1-9 8 3 12-11-6-11 6 3-12-9-8 12-1zM8 34h12M64 34h12M6 10l4 4M78 10l-4 4',
  cruise: 'M6 24h72l-8 10H16zM18 24v-8h42l5 8M26 16V9h20v7M31 9V3h6v6M24 20h2M32 20h2M40 20h2M48 20h2M4 38q6-4 12 0t12 0 12 0 12 0 12 0 12 0',
};
export function Art({ kind }: { kind: Kind }) { return <svg viewBox="0 -2 84 42" className={css.art} aria-hidden><path d={ART[kind]} /></svg>; }

export function Label({ b, lean, fresh, onOpen }: { b: Booking; lean: number; fresh?: boolean; onOpen?: () => void }) {
  const air = b.fromPlace && b.toPlace, when = b.date ? `${day(b.date)}${b.time ? `, ${clock(b.time)}` : ''}` : 'No date yet';
  const inside = <>
    <span className={css.kind}><i>{KINDS[b.type]}</i><i>{b.number || (b.type === 'hotel' && b.date && b.endDate ? many((Date.parse(b.endDate) - Date.parse(b.date)) / 86400000, 'night') : air ? '' : null)}</i></span>
    {air ? <span className={css.codes}><b>{b.fromPlace!.code}</b><Art kind={b.type} /><b>{b.toPlace!.code}</b></span> : <Art kind={b.type} />}
    <strong>{air ? `${b.fromPlace!.city} to ${b.toPlace!.city}` : b.title}</strong>
    <span className={css.stamp}>{when}</span>
    {!b.labelPasted && <em>Needs its code</em>}
  </>;
  const props = { className: css.label, 'data-kind': b.type, 'data-lean': lean % 5, 'data-off': !b.labelPasted || undefined, 'data-new': fresh || undefined };
  return onOpen ? <button type="button" {...props} aria-label={`${b.title}, ${KINDS[b.type].toLowerCase()}, ${when}${b.labelPasted ? '' : ', needs its code'}`} onClick={onOpen}>{inside}</button> : <div {...props}>{inside}</div>;
}

/** Canvas, straps, brass and lock. The labels are the page's own. */
export function Lid({ children, label }: { children: React.ReactNode; label: string }) {
  return <section className={css.trunk} aria-label={label}><span className={css.lock} aria-hidden /><span className={css.strap} aria-hidden /><span className={css.strap} aria-hidden /><div className={css.lid}>{children}</div></section>;
}
export function TripLabel({ name, startDate, endDate, destination }: { name: string; startDate: string; endDate: string; destination: string }) {
  return <div className={css.tripLabel}><h1>{name}</h1>{destination.toLowerCase() !== name.toLowerCase() && <span>{destination}</span>}<b>{span(startDate, endDate)}</b><em>{until({ startDate, endDate })}</em></div>;
}
const SHOWN = 11;
export default function Labels({ b, fresh, onOpen, onPaste, onAll }: { b: Board; fresh: string[]; onOpen: (id: string) => void; onPaste?: () => void; onAll: () => void }) {
  const live = b.bookings.filter((x) => x.status !== 'cancelled'), show = live.length > SHOWN + 1 ? live.slice(0, SHOWN) : live;
  return (
    <Lid label={`${b.trip.name}, ${many(live.filter((x) => x.labelPasted).length, 'booking')} on the trunk`}>
      <TripLabel {...b.trip} />
      {show.map((x, i) => <Label key={`${x.id}${x.labelPasted}`} b={x} lean={i} fresh={fresh.includes(x.id)} onOpen={() => onOpen(x.id)} />)}
      {live.length > show.length && <button type="button" className={css.blank} onClick={onAll}><b>{live.length - show.length} more</b></button>}
      {onPaste && <button type="button" className={css.blank} onClick={onPaste}><b>Paste a confirmation</b><span>The email is enough</span></button>}
    </Lid>
  );
}
