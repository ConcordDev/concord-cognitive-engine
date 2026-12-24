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
  tennis: <><rect x="40" y="30" width="920" height="460" /><path d="M40 88h920M40 432h920M255 88v344M745 88v344M255 260h490M40 260h16M944 260h16" /><path d="M500 6v508" strokeWidth="4" /></>,
  golf: <><path d="M20 470C160 400 190 250 340 230s210 110 350 60 140-200 270-230M130 510c130-70 170-210 280-220s200 100 330 50 120-190 240-220" /><ellipse cx="850" cy="150" rx="112" ry="74" /><ellipse cx="850" cy="150" rx="146" ry="102" strokeDasharray="3 12" /><path d="M866 160V62l52 20-52 20" /><circle cx="866" cy="160" r="7" /><path d="M690 120c-26-22-58 2-44 26s50 22 62 4-4-20-18-30ZM330 330c-34-8-52 26-26 40s70 6 68-14-24-22-42-26Z" /></>,
  soccer: <><rect x="20" y="10" width="960" height="500" /><path d="M500 10v500M20 110h150v300H20M980 110H830v300h150M20 192h52v136H20M980 192h-52v136h52M170 200a75 75 0 0 1 0 120M830 200a75 75 0 0 0 0 120" /><circle cx="500" cy="260" r="84" /><circle cx="500" cy="260" r="3" /></>,
};

export function FieldLines({ sport }: { sport: string }) {
  return (
    <div aria-hidden className="sb-field">
      <svg viewBox="0 0 1000 520" preserveAspectRatio="xMidYMid meet">{FIELDS[sport] || FIELDS.home}</svg>
    </div>
  );
}
