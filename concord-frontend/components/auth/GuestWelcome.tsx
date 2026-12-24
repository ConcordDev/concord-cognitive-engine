'use client';

/**
 * What a signed-out visitor sees where an app would otherwise open somebody's
 * own work: what the app is for, what it looks like in use, and the way in.
 * Nothing is broken when an app has no account to open, so it never says so.
 */
import type { ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AppMark } from '@/components/threads/AppMark';
import { useGuest, useGuestAuth } from '@/lib/guest';
import { GUEST_BLOCKED_MESSAGE } from '@/lib/guest-bridge';
import { currentReturnTo } from '@/lib/return-to';
import { registerHref } from '@/lib/signup-destination';
import { APP_LINES, APP_PHOTOS, appAt } from '@/lib/shell/app-lines';
import styles from './GuestWelcome.module.css';

/** True when a failed read only failed because nobody is signed in. */
export function useGuestBlocked(message?: string | null): boolean {
  return useGuest() && message === GUEST_BLOCKED_MESSAGE;
}

export function GuestWelcome({ className }: { className?: string }) {
  const app = appAt(usePathname());
  const { openAuth } = useGuestAuth();
  const photo = app && APP_PHOTOS.has(app.id);
  return (
    <section className={className ? `${styles.wrap} ${className}` : styles.wrap} aria-label="Create an account">
      <div className={styles.card} data-photo={photo || undefined}>
        <div className={styles.words}>
          {app && <span className={styles.mark}><AppMark app={app.id} size={44} /></span>}
          <h2>{app ? app.name : 'Yours once you join'}</h2>
          <p>{(app && APP_LINES[app.id]) || 'This part keeps your own work, so it needs an account.'}</p>
          <div className={styles.ways}>
            <Link href={registerHref(currentReturnTo())} className={styles.join}>Create a free account</Link>
            <button type="button" className={styles.login} onClick={() => openAuth('signin')}>Log in</button>
          </div>
          <small>Free, no ads, no subscriptions.</small>
        </div>
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className={styles.photo} src={`/app-screens/${app.id}.webp`} alt={`${app.name} in use, with sample work`} loading="lazy" decoding="async" />
        )}
      </div>
    </section>
  );
}

/**
 * A desk's own "would not open" notice, unless the only reason is that nobody is
 * signed in. `className` puts the welcome on the app's own sheet where its ink
 * only reads on paper.
 */
export function UnlessVisitor({ because, className, children }: { because?: string | null; className?: string; children: ReactNode }) {
  return useGuestBlocked(because) ? <GuestWelcome className={className} /> : <>{children}</>;
}
