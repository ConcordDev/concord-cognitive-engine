/**
 * Air-gap / zero-egress flag for the frontend.
 *
 * NEXT_PUBLIC_CONCORD_AIRGAP=1 mirrors the server's CONCORD_AIRGAP=1
 * (server/lib/airgap.js). It is a build-time public env var, so an air-gap
 * deployment builds the frontend with it set; the same build must not be
 * reused for a connected deployment. See docs/AIRGAP.md.
 *
 * Under air-gap the browser must not dial third parties either: map tiles
 * come from a local tile URL (NEXT_PUBLIC_CONCORD_TILE_URL /
 * NEXT_PUBLIC_CONCORD_TERRAIN_TILE_URL) or not at all, cloud backup is
 * refused, and external video embeds render an offline fallback instead
 * of an iframe. Monaco is always bundled locally (components/code/proof/
 * monacoLocal.ts), air-gap or not.
 */

const TRUTHY = new Set(['1', 'true', 'yes', 'on']);

/** True when this build is an air-gap build. Read live so tests can flip it. */
export function isAirgapEnabled(): boolean {
  return TRUTHY.has(String(process.env.NEXT_PUBLIC_CONCORD_AIRGAP || '').trim().toLowerCase());
}

export const AIRGAP_ERROR_CODE = 'airgap_offline';

/** Structured offline refusal, same shape family as the server guard. */
export function airgapOfflineResult(): { ok: false; error: string; offline: true } {
  return { ok: false, error: AIRGAP_ERROR_CODE, offline: true };
}

const METADATA_HOSTS = new Set([
  '169.254.169.254', '169.254.170.2', '100.100.100.200', 'fd00:ec2::254',
  'metadata.google.internal', 'metadata.google', 'metadata.goog', 'metadata',
]);

/** Parse an IPv6 literal into eight 16-bit groups (any spelling), or null. */
export function parseIpv6Groups(host: string): number[] | null {
  let h = String(host || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!h.includes(':')) return null;
  const v4 = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  let tail: number[] = [];
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return null;
    tail = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]];
    h = h.slice(0, v4.index).replace(/:$/, '');
    if (!h) return null;
  }
  const halves = h.split('::');
  if (halves.length > 2) return null;
  const side = (x: string): number[] | null => {
    if (x === '') return [];
    const out: number[] = [];
    for (const part of x.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      out.push(parseInt(part, 16));
    }
    return out;
  };
  const head = side(halves[0]);
  if (head === null) return null;
  if (halves.length === 1) {
    const groups = [...head, ...tail];
    return groups.length === 8 ? groups : null;
  }
  const rest = side(halves[1]);
  if (rest === null) return null;
  const missing = 8 - head.length - rest.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...Array(missing).fill(0), ...rest, ...tail];
}

function mappedIpv4(host: string): string | null {
  const g = parseIpv6Groups(host);
  if (!g) return null;
  const mapped = g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff;
  const mappedWithZero = g.slice(0, 4).every((x) => x === 0) && g[4] === 0xffff && g[5] === 0;
  if (!mapped && !mappedWithZero) return null;
  return `${(g[6] >> 8) & 0xff}.${g[6] & 0xff}.${(g[7] >> 8) & 0xff}.${g[7] & 0xff}`;
}

function isPrivateIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  // No blanket CGNAT/link-local/0/8 allowance (audit D4 mirror): those
  // ranges contain cloud metadata and shared-space peers.
  return a === 127 || a === 10 || host === '0.0.0.0'
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168);
}

/** True when a hostname is loopback / private / internal. Metadata never is. */
export function isLocalOrInternalHost(hostname: string): boolean {
  const host = String(hostname || '').trim().toLowerCase()
    .replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return false;
  if (METADATA_HOSTS.has(host) || host.endsWith('.metadata.google.internal')) return false;
  const g = parseIpv6Groups(host);
  if (g) {
    // fd00:ec2::254 in any spelling (audit R1 canonicalization).
    if (g[0] === 0xfd00 && g[1] === 0x0ec2 && g.slice(2, 7).every((x) => x === 0) && g[7] === 0x254) {
      return false;
    }
    const mapped = mappedIpv4(host);
    if (mapped) return isPrivateIpv4(mapped) && !METADATA_HOSTS.has(mapped);
    if (g.every((x) => x === 0)) return true;
    if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
    return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (isPrivateIpv4(host)) return true;
  if (!host.includes('.') && !host.includes(':')) return true; // service name
  return false;
}

/**
 * True when `url` would leave this deployment: an absolute http(s) URL to a
 * non-local host, including the protocol-relative (`//host/x`) and
 * backslash (`https:\\host`, `\\\\host`, `/\host`) forms browsers
 * resolve to a host. Relative URLs are same-origin and never external.
 * ASCII tab/newline are stripped first (audit R4): the WHATWG URL parser
 * removes them, so `ht\ttps://…` navigates as https in a browser.
 */
export function isExternalUrl(url: string): boolean {
  const raw = String(url || '').replace(/[\t\n\r]/g, '').trim();
  if (!raw) return false;
  if (/^[/\\]{2}/.test(raw)) {
    try {
      return !isLocalOrInternalHost(new URL(`https://${raw.replace(/^[/\\]+/, '')}`).hostname);
    } catch {
      return true; // unparseable host form: treat as external, fail closed
    }
  }
  if (!/^https?:[/\\]{2}/i.test(raw)) return false;
  try {
    return !isLocalOrInternalHost(new URL(raw.replace(/\\/g, '/')).hostname);
  } catch {
    return true;
  }
}

/**
 * Default WebRTC ICE servers (census): public STUN is browser UDP
 * egress that CSP does not govern, so air-gap builds get none (host
 * candidates only — same-LAN peers still connect). The server's
 * /api/webrtc/ice-servers likewise serves [] offline.
 */
/** Drop non-local STUN/TURN entries from a server-supplied list offline. */
export function filterAirgapIceServers(servers: RTCIceServer[]): RTCIceServer[] {
  if (!isAirgapEnabled()) return servers;
  return (servers || []).filter((server) => {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    return urls.every((u) => {
      const m = /^(?:stun|turn|turns):([^:?/]+)/i.exec(String(u || ''));
      return m ? isLocalOrInternalHost(m[1]) : false;
    });
  });
}

export function defaultIceServers(): RTCIceServer[] {
  if (isAirgapEnabled()) return [];
  return [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
}

/**
 * Resolve a configurable tile URL under air-gap: the operator's local tile
 * template when set (and itself local/relative), otherwise null meaning
 * "render without tiles" — never the public default.
 */
export function resolveLocalTileUrl(envValue: string | undefined): string | null {
  const v = String(envValue || '').trim();
  if (!v) return null;
  if (isExternalUrl(v)) return null;
  return v;
}
