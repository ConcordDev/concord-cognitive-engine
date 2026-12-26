
// CI-12 city stream screens. Substrate audited: city-streaming.js
// (startStream/endStream/listActiveStreams/getStreamViewers,
// in-memory creator streams per city). Descriptors derive ONLY
// from caller-supplied real stream records in that shape; viewer
// counts pass through only when the record carries them (null =
// unknown, never a fake live count). No active stream for a city
// = honest idle/not-configured screen. Ended or malformed records
// refused. Behind cf.city.streamScreens (default OFF).
export function streamScreenDescriptor(stream) {
  if (!stream?.streamId || !stream?.cityId)
    {return { ok: false, reason: "stream-record-missing-id-or-city" };}
  if (stream.endedAt || stream.live === false)
    {return { ok: false, reason: "stream-not-live-refused",
      streamId: stream.streamId };}
  const viewers = Number.isFinite(stream.viewerCount)
    ? Math.max(0, Math.floor(stream.viewerCount)) : null;
  return { ok: true, screen: { streamId: stream.streamId,
    cityId: stream.cityId, title: stream.title ?? null,
    creatorId: stream.creatorId ?? stream.userId ?? null,
    districtId: stream.districtId ?? null,
    viewerCount: viewers,
    viewerCountNote: viewers === null
      ? "substrate record carries no viewer count; none fabricated"
      : "from substrate record",
    live: true, source: "city-streaming record" } };
}
export function cityStreamScreens({ cityId = null, streams = [] } = {}) {
  const screens = [], refused = [];
  for (const s of streams) {
    if (cityId && s?.cityId !== cityId) continue;
    const r = streamScreenDescriptor(s);
    if (r.ok) screens.push(r.screen);
    else refused.push({ streamId: s?.streamId ?? null, reason: r.reason });
  }
  return { cityId, screens, refused,
    state: screens.length ? "live" : "idle-not-configured",
    emptyReason: screens.length ? null
      : "no active city-streaming records for this city; screen idle, no fake broadcast",
    counts: { screens: screens.length, refused: refused.length } };
}
