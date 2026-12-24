'use client';

import Wax from './Wax';
import css from './envelope.module.css';

/** What happens on the desk once the server has the letter: it folds, slides in, the flap comes down and the wax is pressed. */
export default function Sealing({ title, to, onAgain }: { title: string; to: string; onAgain: () => void }) {
  return (
    <section className={css.sealing} aria-label={`${title} is sealed`}>
      <div className={css.stage} aria-hidden="true">
        <div className={css.wrap}>
          <div className={css.inside} />
          <div className={css.leaf}><i /><i /><i /></div>
          <svg className={css.pocket} viewBox="0 0 400 250" preserveAspectRatio="none"><path className={css.sides} d="M0 0 L200 138 L400 0 V250 H0Z" /><path className={css.fold} d="M0 250 L176 116 Q200 100 224 116 L400 250Z" /></svg>
          <div className={css.flap}><b /><b /></div>
          <Wax className={css.stamp} />
        </div>
      </div>
      <h2>{title}</h2>
      <p>{to ? `Sealed for ${to}.` : 'Sealed. Choose who it is for when you are ready.'}</p>
      <button type="button" className={css.btn} onClick={onAgain}>Write another</button>
    </section>
  );
}
