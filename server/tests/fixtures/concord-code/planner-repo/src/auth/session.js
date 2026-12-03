// Fixture: session expiry compared in seconds against milliseconds.
export function isExpired(session, nowMs) {
  return session.expiresAt < nowMs / 1000;
}
