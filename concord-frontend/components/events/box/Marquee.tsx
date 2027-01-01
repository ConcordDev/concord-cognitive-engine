'use client';

/** The sign outside. Its letters are what guests have been shown, so it is lit only while a page is up. */
import { Fragment } from 'react';
import css from './box.module.css';

const Letters = ({ text, from }: { text: string; from: number }) => <>{text.split(/\s+/).map((word, w, all) => { const at = from + all.slice(0, w).join('').length; return <Fragment key={w}><span>{[...word].map((c, i) => <i key={i} style={{ animationDelay: `${Math.min(at + i, 48) * 34}ms` }}>{c}</i>)}</span>{' '}</Fragment>; })}</>;
export default function Marquee({ top, name, under, lit, setting, children }: { top: string; name: string; under: string; lit: boolean; setting?: boolean; children?: React.ReactNode }) {
  return (
    <section className={css.marquee} data-lit={lit || undefined} data-setting={setting || undefined} aria-label={lit ? 'The sign is lit' : 'The sign is dark'}>
      <div className={css.board}>
        {/* The lit letters are decoration; each line also carries its words once, for screen readers and search. */}
        <p><span className="sr-only">{top}</span><span aria-hidden="true"><Letters text={top} from={0} /></span></p>
        <h1 data-long={name.length > 26 || undefined}><span className="sr-only">{name}</span><span aria-hidden="true"><Letters text={name} from={top.length} /></span></h1>
        {under && <p><span className="sr-only">{under}</span><span aria-hidden="true"><Letters text={under} from={top.length + name.length} /></span></p>}
        {children}
      </div>
    </section>
  );
}
