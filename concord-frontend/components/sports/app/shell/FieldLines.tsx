/** The markings of the surface each sport is played on, laid down behind the page heading. */
import type { ReactNode } from 'react';

const yards = Array.from({ length: 19 }, (_, i) => 100 + (i + 1) * 40);
const FIELDS: Record<string, ReactNode> = {
  // Running-track lanes: the one surface that isn't any single sport's.
  home: Array.from({ length: 7 }, (_, i) => <rect key={i} x={20 + i * 26} y={10 + i * 26} width={960 - i * 52} height={500 - i * 52} rx={250 - i * 26} />),
  football: <><rect x="20" y="20" width="960" height="480" /><path d="M100 20v480M900 20v480" />{yards.map((x) => <path key={x} d={`M${x} 20v480`} strokeDasharray={(x - 100) % 80 ? '6 14' : undefined} />)}<path d="M100 190h800M100 330h800" strokeDasharray="2 14" /></>,
  basketball: <><rect x="20" y="10" width="960" height="500" /><path d="M500 10v500M20 45h142a240 240 0 0 1 0 430H20M980 45H838a240 240 0 0 0 0 430h142" /><circle cx="500" cy="260" r="62" /><circle cx="500" cy="260" r="22" /><path d="M20 178h194v164H20M980 178H786v164h194" /><circle cx="214" cy="260" r="62" /><circle cx="786" cy="260" r="62" /><circle cx="73" cy="260" r="9" /><circle cx="927" cy="260" r="9" /></>,
  baseball: <><path d="M500 505 60 150M500 505l440-355M60 150C250-40 750-40 940 150" /><path d="M500 505 330 368l170-137 170 137Z" /><path d="M262 313c70-150 406-150 476 0" /><circle cx="500" cy="368" r="22" /><circle cx="500" cy="505" r="34" /><path d="m500 221 12 10-12 10-12-10ZM330 358l12 10-12 10-12-10ZM670 358l12 10-12 10-12-10Z" /></>,
  hockey: <><rect x="20" y="20" width="960" height="480" rx="130" /><path d="M500 20v480M360 20v480M640 20v480M90 45v430M910 45v430" /><circle cx="500" cy="260" r="70" /><circle cx="210" cy="135" r="62" /><circle cx="210" cy="385" r="62" /><circle cx="790" cy="135" r="62" /><circle cx="790" cy="385" r="62" /><path d="M90 225a35 35 0 0 1 0 70M910 225a35 35 0 0 0 0 70" /></>,
  soccer: <><rect x="20" y="10" width="960" height="500" /><path d="M500 10v500M20 110h150v300H20M980 110H830v300h150M20 192h52v136H20M980 192h-52v136h52M170 200a75 75 0 0 1 0 120M830 200a75 75 0 0 0 0 120" /><circle cx="500" cy="260" r="84" /><circle cx="500" cy="260" r="3" /></>,
};

export function FieldLines({ sport }: { sport: string }) {
  return (
    <div aria-hidden className="sb-field">
      <svg viewBox="0 0 1000 520" preserveAspectRatio="xMidYMid meet">{FIELDS[sport] || FIELDS.home}</svg>
    </div>
  );
}
