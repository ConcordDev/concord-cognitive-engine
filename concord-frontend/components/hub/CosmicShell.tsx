import Image from 'next/image';
import styles from './CosmicHub.module.css';

/** The hub's backdrop: the landing's stars, violet glow and crystal orb. */
export function CosmicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.root} data-testid="cosmic-hub">
      <div className={styles.stars} aria-hidden="true" />
      <div className={styles.glow} aria-hidden="true" />
      <Image
        src="/brand/orb.png"
        alt=""
        aria-hidden="true"
        width={550}
        height={510}
        sizes="(max-width: 700px) 380px, 52vw"
        className={styles.orb}
      />
      {children}
    </div>
  );
}
