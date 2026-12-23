import styles from './CosmicHub.module.css';

export function CosmicShell({ children }: { children: React.ReactNode }) {
  return (
    <div className={`shell-dark ${styles.root}`} data-testid="cosmic-hub">
      {children}
    </div>
  );
}
