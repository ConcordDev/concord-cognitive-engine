import Link from 'next/link';
import type { DailyQuote } from '@/lib/splash/daily-quotes';
import { splashWordmarkFont } from './fonts';
import { DailyQuoteFigure } from './DailyQuoteFigure';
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
 * Server Component: the quote is chosen by the caller for first
 * paint, then DailyQuoteFigure corrects it to the visitor's date —
 * / is a cached static shell, so the cached quote can lag a day
 * boundary. Initial client render matches the server quote, so
 * there is no hydration mismatch.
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
          <p className={styles.tagline}>Concord OS</p>
          <h1>What will<br />you make?</h1>
          <nav className={styles.shortcuts} aria-label="Try an app without an account">
            {SPLASH_TRY_LENSES.filter(({ lensId }) => ['music', 'research', 'conkay'].includes(lensId)).map(({ href, name, lensId }) => (
              <a key={href} href={href}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img alt="" src={`/orrery/${lensId}-icon.webp`} width={32} height={32} />{name}
              </a>
            ))}
          </nav>
          <Link href={SPLASH_ENTER_HREF} className={styles.enter}>Create a free account <span aria-hidden="true">→</span></Link>
          <a href="/hub">Explore as a guest ↗</a>
        </div>
      </div>
      <section className={styles.purpose} aria-labelledby="splash-purpose-title">
        <h2 id="splash-purpose-title">Everything you need. Bring your agent.</h2>
        <p className={styles.why}>
          Make music, art, podcasts, writing, and software. Your work stays yours.
        </p>
        <ul className={styles.economy}>
          <li>Concord is free. No ads, no subscriptions.</li>
          <li>When selling is switched on, you keep what you earn. Concord takes a small fee only when something sells.</li>
          <li>That market isn&apos;t on yet. We&apos;re finishing the tools first.</li>
        </ul>
        <a href="#try-these">Try these ↓</a>
        <DailyQuoteFigure initialQuote={quote} />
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
