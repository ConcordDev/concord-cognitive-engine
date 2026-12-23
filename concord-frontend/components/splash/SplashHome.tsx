import Link from 'next/link';
import type { DailyQuote } from '@/lib/splash/daily-quotes';
import { splashQuoteFont, splashWordmarkFont } from './fonts';
import { TRY_LENSES } from '@/lib/try-lenses';
import styles from './SplashHome.module.css';

/** Signup goes directly to the single registration form. */
export const SPLASH_ENTER_HREF = '/register';

/**
 * "Try these" lenses. Plain <a> on purpose: a full page load lets the
 * middleware mark a signed-out visit as a guest (read-only) visit; a
 * client-side <Link> would keep the landing's non-guest layout.
 */
export const SPLASH_TRY_LENSES = TRY_LENSES;
/** The public ConKay results wall — real solver runs, viewable logged out. */
export const SPLASH_SHOWCASE_HREF = '/conkay/designs';

interface SplashHomeProps {
  quote: DailyQuote;
}

/**
 * The eclipse continues behind the account form and the AI choice.
 *
 * Server Component on purpose: the quote is chosen by the caller on the
 * server, so the markup is final HTML with nothing for the client to
 * recompute (no hydration mismatch, no flash on load).
 */
export function SplashHome({ quote }: SplashHomeProps) {
  return (
    <div className={styles.root}>
      <div className={styles.hero}>
        <nav className={styles.nav} aria-label="Site">
          <span className={splashWordmarkFont.className}>Concord</span>
          <Link href="/login">Sign in</Link>
        </nav>
        <div className={styles.intro}>
          <p className={styles.tagline}>A system for the people</p>
          <h1>What will<br />you make?</h1>
          <p>Compose a track, write a story or build a machine. Your tools live together here.</p>
          <Link href={SPLASH_ENTER_HREF} className={styles.enter}>Create a free account <span aria-hidden="true">→</span></Link>
          <a href="/hub">Explore as a guest ↗</a>
        </div>
      </div>
      <section className={styles.purpose} aria-labelledby="splash-purpose-title">
        <h2 id="splash-purpose-title">A place to create, sell, and trade — built for everyone.</h2>
        <p className={styles.why}>
          Make music, art, podcasts, writing, and software. Your work stays yours.
        </p>
        <ul className={styles.economy}>
          <li>Concord is free. No ads, no subscriptions.</li>
          <li>When selling is switched on, you keep what you earn. Concord takes a small fee only when something sells.</li>
          <li>That market isn&apos;t on yet. We&apos;re finishing the tools first.</li>
        </ul>
        <a href="#try-these">Try these ↓</a>
        <figure>
          <blockquote className={splashQuoteFont.className}>“{quote.text}”</blockquote>
          <figcaption>{quote.author}</figcaption>
        </figure>
        <h3 className={styles.tryTitle}>See it work</h3>
        <a href={SPLASH_SHOWCASE_HREF} className={styles.tryItem} data-testid="splash-showcase">
          <span className={styles.tryName}>What ConKay built</span>
          <span className={styles.tryBlurb}>
            A car, a robot, a fuel blend, a chemical mixture and a reactor-site check, each run through
            ConKay&apos;s real solvers. Every number shows where it came from, and what still needs a
            physical test. No account needed.
          </span>
        </a>
        <h3 id="try-these" className={styles.tryTitle}>Try these</h3>
        <ul className={styles.tryList}>
          {SPLASH_TRY_LENSES.map((l) => (
            <li key={l.href}>
              <a href={l.href} className={styles.tryItem}>
                <span className={styles.tryName}>{l.name}</span>
                <span className={styles.tryBlurb}>{l.blurb}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
