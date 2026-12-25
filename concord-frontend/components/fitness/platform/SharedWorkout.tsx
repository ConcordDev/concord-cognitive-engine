'use client';

/** A workout somebody shared. It opens for anyone; using it needs no account to try. */
import { useRouter } from 'next/navigation';
import { aimed, clock, many, type SharedWorkoutPage } from './say';
import { platformFonts } from './fonts';
import css from './platform.module.css';

export default function SharedWorkout({ slug, w }: { slug: string; w: SharedWorkoutPage | null | undefined }) {
  const router = useRouter();
  // eslint-disable-next-line @next/next/no-html-link-for-pages -- a whole page load, because the server decides on one whether this is a guest
  if (!w) return <main className={`${css.room} ${css.page} ${platformFonts}`}><p className={css.none} role="alert">{w === null ? 'This workout isn’t shared any more, or the link is missing a piece.' : 'This didn’t load. Try again in a moment.'} {w === null ? <a className={css.quiet} href="/lenses/fitness">See Fitness</a> : <button type="button" className={css.quiet} onClick={() => router.refresh()}>Try again</button>}</p></main>;
  const sets = w.lifts.reduce((n, l) => n + l.sets, 0);
  return (
    <main className={`${css.room} ${css.page} ${platformFonts}`}>
      <section className={css.oak} aria-label={w.name}>
        <div className={css.call}><div><p>{w.by ? `From ${w.by}` : 'A workout'}</p><h1>{w.name}</h1><p>{many(w.lifts.length, 'exercise')}, {many(sets, 'set')}</p></div></div>
        {w.about && <div className={css.panel}><p>{w.about}</p></div>}
        <ol className={`${css.panel} ${css.card1}`}>{w.lifts.map((l, i) => <li key={i} data-pair={l.pair || undefined}><span className={css.no}>{i + 1}</span><div><b>{l.name}</b><small>{l.pair ? 'Back to back with the one above' : l.rest ? `Rest ${clock(l.rest)}` : 'No rest'}</small></div><strong>{aimed(l, l.mode)}</strong></li>)}</ol>
        <div className={css.row}>{/* A whole page load, because the server decides on one whether this is a guest. */}<a className={css.go} href={`/lenses/fitness?room=lift&take=${encodeURIComponent(slug)}`}>Use this workout</a><p>Try it without an account, or keep a copy in yours.</p></div>
      </section>
      <p className={css.note}>Made with Fitness on Concord. Free, no ads, no subscription. For training and tracking, not medical advice.</p>
    </main>
  );
}
