'use client';

/** The bar as it should be loaded, one millimetre to one unit, from the plates this person has. */
import type { CSSProperties } from 'react';
import { barOf, gymPlates, loadBar, plateLook, sideText } from './plates';
import type { Settings } from './say';
import css from './platform.module.css';

const mm = (n: number) => `calc(${n}px * var(--mm))`;
function Side({ side, unit, left }: { side: number[]; unit: Settings['unit']; left?: boolean }) {
  return (
    <span className={css.sleeve} data-left={left || undefined}>
      {side.map((w, i) => { const p = plateLook(w, unit); return <i key={i} style={{ width: mm(p.wide), height: mm(p.tall), backgroundImage: `url(/fitness/plate-${p.file}.webp)`, animationDelay: `${i * 40}ms` } as CSSProperties} />; })}
      {side.length > 0 && <i className={css.collar} />}
    </span>
  );
}
export default function Barbell({ weight, s, onPick }: { weight: number; s: Settings; onPick?: (w: number) => void }) {
  const bar = barOf(s), got = loadBar(weight, bar, s.plates || gymPlates(s.unit)); if (!got) return <p className={css.onbar}>{weight > 0 ? `Lighter than the ${bar} ${s.unit} bar.` : `The bar is ${bar} ${s.unit}.`}</p>;
  const { on, under, over } = got;
  return (
    <div className={css.loaded}>
      <div className={css.bar} role="img" aria-label={`A ${bar} ${s.unit} bar with ${sideText(on.side)} on each side`} key={on.side.join()}><Side side={on.side} unit={s.unit} left /><b /><Side side={on.side} unit={s.unit} /></div>
      <p className={css.onbar}>{on.side.length ? <><b>{sideText(on.side)}</b> each side of a {bar} {s.unit} bar</> : `Just the ${bar} ${s.unit} bar`}
        {!on.exact && <>. Your plates can’t make {weight}.{onPick && <> Try {[under, over].filter((x): x is number => x !== null).map((x, i) => <span key={x}>{i ? ' or ' : ''}<button type="button" className={css.link} onClick={() => onPick(x)}>{x} {s.unit}</button></span>)}</>}</>}</p>
    </div>
  );
}
