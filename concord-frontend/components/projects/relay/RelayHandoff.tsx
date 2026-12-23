'use client';

/**
 * RelayHandoff — the baton. Rendered by a parent only after the server confirms an assignment, so
 * it can never show a hand-off that did not happen. Under reduced motion the baton simply rests at
 * the new runner.
 */

export function RelayHandoff({ from, to }: { from: string | null; to: string | null }) {
  const label = to ? `Handed ${from ? `from ${from} ` : ''}to ${to}` : `Dropped by ${from || 'no one'}: now unassigned`;
  return (
    <div className="rl-handoff" role="status" aria-label={label} data-testid="relay-handoff">
      <span className="rl-runner">{from || 'Unassigned'}</span>
      <span className="rl-handoff-track" aria-hidden="true"><span className="rl-baton" /></span>
      <span className="rl-runner">{to || 'Unassigned'}</span>
    </div>
  );
}
