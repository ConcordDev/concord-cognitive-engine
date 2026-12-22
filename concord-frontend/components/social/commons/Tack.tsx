'use client';

/**
 * The Commons tack. It appears on your own post once the server has the post (the post has a
 * real id and a createdAt from the server), and drops in once. It is not a loading state:
 * a post that is not saved has no tack. Held-for-review posts have no server state in this
 * build, so the "Waiting for review" wording is not shown anywhere.
 */
const FRESH_MS = 90_000;

export function Tack({ mine, createdAt }: { mine: boolean; createdAt?: string | null }) {
  if (!mine || !createdAt) return null;
  const t = Date.parse(createdAt);
  if (!Number.isFinite(t) || Date.now() - t > FRESH_MS) return null;
  return <span className="commons-tack" data-testid="commons-tack" aria-hidden="true" />;
}
