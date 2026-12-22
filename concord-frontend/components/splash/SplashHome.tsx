import Image from 'next/image';
import Link from 'next/link';
import type { DailyQuote } from '@/lib/splash/daily-quotes';
import { splashQuoteFont, splashWordmarkFont } from './fonts';
import { TRY_LENSES } from '@/lib/try-lenses';
import styles from './SplashHome.module.css';

/**
 * Where "Enter" goes: straight to signup (CB-1593). The signup page links
 * to sign-in and to a guest look-around, so Enter never bounces through
 * /hub -> /login. Signed-in visitors never see this page (middleware 307s
 * them from / to /hub).
 */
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
 * Minimal splash homepage for logged-out visitors: the crystal-orb logo as
 * a backdrop, the CONC◉RD wordmark, the quote of the day and the tagline.
 *
 * Server Component on purpose: the quote is chosen by the caller on the
 * server, so the markup is final HTML with nothing for the client to
 * recompute (no hydration mismatch, no flash on load).
 */
export function SplashHome({ quote }: SplashHomeProps) {
  return (
    <div className={styles.root}>
      <div className={styles.stars} aria-hidden="true" />
      <div className={styles.glow} aria-hidden="true" />
      <Image
        src="/brand/orb.png"
        alt=""
        aria-hidden="true"
        width={550}
        height={510}
        priority
        sizes="(max-width: 700px) 440px, 62.5vw"
        className={styles.orb}
      />

      <nav className={styles.nav} aria-label="Site">
        <span className={styles.domain}>concord-os.org</span>
        <Link href={SPLASH_ENTER_HREF} className={styles.enter}>
          Enter <span aria-hidden="true">→</span>
        </Link>
      </nav>

      <div className={styles.center}>
        <h1 className={`${splashWordmarkFont.className} ${styles.wordmark}`} aria-label="Concord">
          <span className={styles.chrome} aria-hidden="true">
            CONC
          </span>
          <Image
            src="/brand/orb-o.png"
            alt=""
            aria-hidden="true"
            width={106}
            height={102}
            priority
            className={styles.orbO}
          />
          <span className={`${styles.chrome} ${styles.chromeLast}`} aria-hidden="true">
            RD
          </span>
        </h1>

        <div className={styles.what}>
          <h2 className={styles.headline}>A place to create, sell, and trade — built for everyone.</h2>
          <p className={styles.subline}>
            Make music, art, podcasts, writing, and software. Share it, sell it, trade it. Free, no ads.
          </p>
          <a href="#try-these" className={styles.tryHint}>
            Try these <span aria-hidden="true">↓</span>
          </a>
        </div>

        <figure className={styles.quoteBlock}>
          <blockquote className={`${splashQuoteFont.className} ${styles.quote}`}>
            <p>“{quote.text}”</p>
          </blockquote>
          <figcaption className={styles.author}>{quote.author}</figcaption>
        </figure>
      </div>

      <p className={styles.tagline}>
        A system <span className={styles.for}>for</span> the people
      </p>

      <section className={styles.purpose} aria-labelledby="splash-purpose-title">
        <h2 id="splash-purpose-title" className={styles.sectionTitle}>
          Why be on Concord
        </h2>
        <p className={styles.why}>
          Make music, art, shows, writing, code and designs in one place. Trade with no middleman. Your work stays yours.
        </p>
        <ul className={styles.economy}>
          <li>Concord is free. No ads, no subscriptions.</li>
          <li>When selling is switched on, you keep what you earn. Concord takes a small fee only when something sells.</li>
          <li>That market isn&apos;t on yet. We&apos;re finishing the tools first.</li>
        </ul>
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
