'use client';
import { useState, type ReactNode } from 'react';
import { isLow, isOut, kindName, stockWords } from './data';
import s from './hall.module.css';

/** What stands on the shelf when a listing has no photo: a plain object of its kind, never a stand-in picture of the real thing. */
function Thing({ kind }: { kind: string }) {
  const line = { stroke: '#4a3423', strokeWidth: 2.2, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  const paper = '#fffaf0', kraft = '#d9b98a', kraftDark = '#c7a372', sage = '#8b9b78';
  const art: Record<string, ReactNode> = {
    digital_download: <g {...line}><path d="M34 8h38l16 16v80H34z" fill={paper} /><path d="M72 8v16h16" fill="#eadcc0" /><path d="M44 42h34M44 54h34M44 66h22" fill="none" stroke="#b9a07b" /><path d="M61 76v16m-7-7 7 7 7-7" fill="none" stroke={sage} strokeWidth={3} /></g>,
    service: <g {...line}><path d="M18 46h84v18a8 8 0 0 0 0 16v18H18V80a8 8 0 0 0 0-16z" fill={paper} /><path d="M76 50v44" strokeDasharray="2 6" fill="none" /><path d="M32 66h32M32 78h22" fill="none" stroke="#b9a07b" /></g>,
    subscription: <g {...line}><path d="M30 28h60v76H30z" fill={kraftDark} /><path d="M26 22h60v76H26z" fill="#eadcc0" /><path d="M22 16h60v76H22z" fill={paper} /><path d="M22 34h60" fill="none" /><path d="M34 48h36M34 60h36M34 72h20" fill="none" stroke="#b9a07b" /></g>,
    merch_apparel: <g {...line}><path d="M42 26 18 40l8 20 12-6v50h44V54l12 6 8-20-24-14c-6 9-30 9-36 0z" fill={sage} /></g>,
    merch_print: <g {...line}><path d="M20 14h80v90H20z" fill="#8a623f" /><path d="M29 23h62v72H29z" fill={paper} /><path d="M37 82l16-24 12 15 8-9 12 18z" fill={sage} strokeWidth={1.6} /><circle cx="72" cy="42" r="7" fill="#e7c06a" strokeWidth={1.6} /></g>,
    record: <g {...line}><circle cx="74" cy="62" r="38" fill="#33261b" /><circle cx="74" cy="62" r="12" fill="#e7c06a" /><path d="M14 22h72v82H14z" fill={paper} /><circle cx="50" cy="63" r="20" fill="none" stroke={sage} strokeWidth={6} /></g>,
  };
  art.merch_vinyl = art.music_track = art.music_album = art.record;
  return (
    <svg viewBox="0 0 120 106" className={s.thing} aria-hidden="true">
      {art[kind] ?? <g {...line}><path d="M16 38h88v66H16z" fill={kraft} /><path d="M16 38l12-16h64l12 16z" fill={kraftDark} /><path d="M52 22h16v82H52z" fill="#efdcb6" strokeWidth={1.6} /></g>}
    </svg>
  );
}

export function Picture({ src, kind, title }: { src?: string; kind: string; title: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!src || broken === src) return <Thing kind={kind} />;
  // eslint-disable-next-line @next/next/no-img-element -- photos come from the hall's own access-checked route
  return <img src={src} alt={`Photo of ${title}`} loading="lazy" onError={() => setBroken(src)} />;
}

/** One place on a shelf: the thing, standing on the plank, with its hand-written card below. */
export function Place({ title, kind, image, stockQty, free, sub, note, chosen, fresh, draft, onOpen, children }: {
  title: string; kind: string; image?: string; stockQty: number | null; free: boolean; sub?: string; note?: string; chosen?: boolean; fresh?: boolean; draft?: boolean; onOpen: () => void; children?: ReactNode;
}) {
  const stock = isOut({ stockQty }) || isLow({ stockQty }) ? stockWords({ stockQty }) : '';
  return (
    <li className={s.place} data-chosen={chosen || undefined} data-fresh={fresh || undefined} data-draft={draft || undefined}>
      <button type="button" className={s.open} aria-pressed={Boolean(chosen)} onClick={onOpen}>
        <span className={s.stand}><Picture src={image} kind={kind} title={title} /></span>
        <span className={s.card}>
          <b>{title}</b>
          <span className={s.cardLine}>{sub ?? kindName(kind)}</span>
          <span className={s.cardFoot}>{free ? <em>Free</em> : null}{stock ? <span data-out={isOut({ stockQty }) || undefined}>{stock}</span> : note ? <span>{note}</span> : null}</span>
        </span>
      </button>
      {children}
    </li>
  );
}
