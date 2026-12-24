/** The marks beside a player's name: a booking, a sending-off, a goal. Each says what it is to a screen reader. */
export function Card({ kind }: { kind: 'yellow' | 'red' }) {
  return <span className={`sb-card sb-card-${kind}`} role="img" aria-label={kind === 'red' ? 'Red card' : 'Yellow card'} />;
}

export function Ball({ count = 1 }: { count?: number }) {
  return (
    <span role="img" aria-label={count === 1 ? 'Goal' : `${count} goals`} className="sb-goalmark">
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="m8 4.6 3.2 2.3-1.2 3.8H6L4.8 6.9Z" className="sb-goalmark-in" /></svg>
      {count > 1 && <span aria-hidden>{count}</span>}
    </span>
  );
}
