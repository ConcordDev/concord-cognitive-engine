
// MU-M02 remote players. Derives render state ONLY from real
// move-stream samples supplied by the caller (WF-09 AOI set /
// gateway stream): a player with no samples is absent, never
// invented at origin. Interpolation is linear between bracketing
// samples; extrapolation past the newest sample is refused
// (holds last sample, labelled). Samples older than staleMs
// expire. Behind cf.net.remotePlayers (default OFF; flag-off
// caller keeps legacy rendering, this derivation is opt-in).
export const REMOTE_TUNING = Object.freeze({ staleMs: 5000,
  tuningPending: true });
export function deriveRemotePlayer({ userId, samples = [], nowMs,
    staleMs = REMOTE_TUNING.staleMs } = {}) {
  const s = samples.filter((m) => m && [m.x, m.y, m.z, m.atMs]
    .every(Number.isFinite)).sort((a, b) => a.atMs - b.atMs);
  if (!userId || !s.length) {return { present: false, userId: userId ?? null,
    reason: "no-samples" };}
  const newest = s[s.length - 1];
  if (nowMs - newest.atMs > staleMs) {return { present: false, userId,
    reason: "stale-expired", ageMs: nowMs - newest.atMs };}
  let pos, mode;
  if (nowMs >= newest.atMs) { pos = newest; mode = "hold-newest-no-extrapolation"; }
  else {
    let a = s[0], b = newest;
    for (let i = 1; i < s.length; i++)
      {if (s[i].atMs >= nowMs) { a = s[i - 1]; b = s[i]; break; }}
    const span = b.atMs - a.atMs, t = span > 0 ? (nowMs - a.atMs) / span : 0;
    pos = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t,
            z: a.z + (b.z - a.z) * t };
    mode = "interpolated";
  }
  return { present: true, userId, pos: { x: pos.x, y: pos.y, z: pos.z },
    mode, sampleCount: s.length, newestAtMs: newest.atMs };
}
export function deriveRemotePlayers({ streams = {}, nowMs, staleMs } = {}) {
  return Object.keys(streams).sort().map((userId) =>
    deriveRemotePlayer({ userId, samples: streams[userId], nowMs, staleMs }));
}
