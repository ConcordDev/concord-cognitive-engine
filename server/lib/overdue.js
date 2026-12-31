// server/lib/overdue.js
//
// When a scheduled send is too late to go out by itself. The timed jobs can be off for a while
// (a pause, a long outage); without a limit, switching them back on published everything that
// had come due in the meantime at once, as if it were new. Past the limit the item is kept,
// marked missed, and left for its author to send again or delete.

export const TOO_LATE_MS = 24 * 3600_000;

export function tooLateToSend(at, now = Date.now()) {
  const due = new Date(at).getTime();
  return Number.isFinite(due) && now - due > TOO_LATE_MS;
}
