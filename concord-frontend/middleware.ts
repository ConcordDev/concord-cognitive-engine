import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { TAB_LABEL_REDIRECTS } from './lib/lens-tab-redirects';
import { SHELF_NAME_REDIRECT_MAP } from './lib/shelf-name-redirects';
import { lookupOwnerDtu } from './lib/dtu/public-fetch';
import { RUNNER_FRAME_PATH, runnerFrameCsp, browserOrigin } from './lib/code/runnerCsp';
import { PAGE_PATH_HEADER } from './lib/page-path';
import { isLocalOrInternalHost } from './lib/airgap';
import { WORD_PANEL_CSP, WORD_PANEL_PATH } from '@/lib/research/wordPanelCsp';
import publicCspHashManifest from './lib/public-csp-hashes.json';

// Signed-out browsing of Music + Market (GB-0664). Kept literal here (not imported from lib/anon-browse.tsx,
// a client module) because middleware runs on the edge runtime; tests pin the two copies equal.
const ANON_BROWSE_HEADER = 'x-concord-anon-browse';
const PUBLIC_BROWSE_LENSES = new Set(['/lenses/music', '/lenses/market']);

// GB-1536 "Enter means Enter": guests (signed-out visitors) browse /hub
// and every non-admin lens read-only in the normal shell. Only this
// middleware may set the guest header — any inbound copy is stripped.
// Keep the literal in sync with lib/guest-constants.ts (GUEST_HEADER).
const GUEST_HEADER = 'x-concord-guest';

// Desk-only / operator lenses never open to guests — they keep the
// sign-in redirect even though /lenses/* generally guest-passes.
const DESK_ONLY_LENS_PREFIXES = [
  '/lenses/admin',
  '/lenses/security',
  '/lenses/vault',
  '/lenses/privacy',
  '/lenses/sentinel',
  '/lenses/debug',
  '/lenses/ops',
  '/lenses/system',
  '/lenses/lock',
  '/lenses/byo-keys',
];

// GB-1536: the post-Enter screens are removed altogether. Their URLs
// 308 to /hub (confirm-age is NOT here — the 18+ gate stays; brain-mode
// is NOT here either — founder ruling on the GB-1536 flag, 2026-11-14:
// it STAYS as a post-signup step, public beside confirm-age below).
const REMOVED_FLOW_REDIRECTS: Record<string, string> = {
  '/explore': '/hub',
  '/onboarding': '/hub',
  '/onboarding/location': '/hub',
};

// A label slug that is not the lens path (Threads → /lenses/threads,
// Visuals → /lenses/visuals) 308s to the canonical route. Checked before
// auth so the URL itself moves. The list is the registry tabLabels.
const TAB_LABEL_REDIRECT_MAP: Record<string, string> = Object.fromEntries(
  TAB_LABEL_REDIRECTS.map((entry) => [entry.source, entry.destination]),
);

/**
 * Auth middleware — enforces authentication via cookie check, and (below)
 * generates a per-request CSP nonce.
 *
 * Security audit 2026-07-30: a prior CSP-nonce attempt was reportedly
 * removed because "it blocks Next.js inline scripts" — but the more likely
 * real cause (confirmed by grep) is that a naive `style-src 'nonce-x'`
 * WITHOUT `'unsafe-inline'` would have broken this app outright: CSP nonces
 * only apply to `<style>` ELEMENTS, never to the `style="..."` HTML
 * ATTRIBUTE, and this codebase has 800+ files using React's `style={{...}}`
 * prop (which compiles to that attribute) — there is no way to nonce those,
 * only to allow them. The Express API's own Helmet CSP
 * (server/middleware/index.js) already made exactly this call —
 * `styleSrc: ["'self'", "'unsafe-inline'"]`, commented "Required for
 * styled-components/emotion" — this mirrors that established, working
 * precedent for the much-more-inline-style-heavy frontend.
 *
 * Flipped to fully-enforced `Content-Security-Policy` (2026-07-30), after a
 * dedicated pre-flight audit rather than a browser test of all 260 lenses
 * (infeasible in this sandbox): confirmed zero raw `<script>` tags, zero
 * `javascript:` URLs, and zero `next/script` usage anywhere in `app/` or
 * `components/` (script-src's nonce + 'strict-dynamic' covers everything
 * that remains — Next's own bootstrap + its chunks); confirmed style-src's
 * `'unsafe-inline'` is unaffected by the flip (no nonce/hash competes with
 * it in that same directive, so the one known un-nonced `<style>` tag in
 * AmbientFeedback.tsx was never actually at risk); and traced all 13 files
 * using `<iframe>` — Forge/AppBuilder/PreviewPane's live previews use
 * sandboxed `srcDoc` (same-origin inline document, not a `frame-src`-gated
 * navigation) and LensStationOverlay/ArtifactRenderer use same-origin
 * relative paths (both already covered by 'self'), leaving exactly two real
 * external cases — YouTube embeds for rocket-launch webcasts
 * (LaunchCountdown.tsx) and NASA APOD's video-of-the-day entries
 * (NasaLivePanel.tsx/NasaExplorer.tsx) — now covered by the `frame-src`
 * directive below. See docs/SECURITY_SCAN_TRIAGE_2026-07.md for the full
 * report-only rollout history this flip closes out.
 */

/**
 * Studio document only. Chrome often lets a nonce-trusted script call
 * audioWorklet.addModule on a same-origin URL under 'strict-dynamic'; Safari
 * often does not, because 'strict-dynamic' ignores 'self' and the worklet
 * fetch is not treated as a nonce-propagated load. This route drops only
 * 'strict-dynamic'. The nonce and 'self' stay. No 'unsafe-inline', no
 * 'blob:' in script-src, no host allowlist.
 *
 * Weakening: a same-origin classic script on /lenses/studio no longer needs
 * the nonce. Every other document keeps 'strict-dynamic'. Non-production
 * still adds 'unsafe-eval' (Next dev), including on this route; production
 * does not.
 */
export function isStudioDocument(pathname: string): boolean {
  return pathname === '/lenses/studio' || pathname.startsWith('/lenses/studio/');
}

export function scriptSrcForDocument(pathname: string, nonce: string, nodeEnv: string): string {
  const parts = ["'self'", `'nonce-${nonce}'`];
  if (!isStudioDocument(pathname)) parts.push("'strict-dynamic'");
  parts.push("'wasm-unsafe-eval'");
  if (nodeEnv !== 'production') parts.push("'unsafe-eval'");
  return `script-src ${parts.join(' ')}`;
}

/**
 * script-src for the static public shell: the prerendered inline
 * scripts are authorized by the sha256 hash manifest
 * (lib/public-csp-hashes.json, regenerated/drift-checked by
 * scripts/public-csp-hashes.mjs after a build), never by nonce and
 * never 'unsafe-inline'. 'strict-dynamic' lets those trusted inline
 * scripts load the hashed chunks, same as the nonce policy.
 */
export function publicShellScriptSrc(nodeEnv: string): string {
  const hashes = (publicCspHashManifest.hashes as string[]).map(
    (hash) => `'sha256-${hash}'`,
  );
  const parts = ["'self'", ...hashes, "'strict-dynamic'", "'wasm-unsafe-eval'"];
  if (nodeEnv !== 'production') parts.push("'unsafe-eval'");
  // script-src-elem without 'strict-dynamic': Next's parser-inserted
  // chunk tags on a prerendered page carry no nonce (and not every
  // chunk carries an integrity attribute), so 'strict-dynamic' alone
  // would refuse the shell's own chunks and hydration would never
  // run. Element loads are therefore 'self' + the inline hashes,
  // while script-src keeps 'strict-dynamic' for everything else.
  const elemParts = ["'self'", ...hashes];
  return `script-src ${parts.join(' ')}; script-src-elem ${elemParts.join(' ')}`;
}


/**
 * Air-gap build (NEXT_PUBLIC_CONCORD_AIRGAP=1): the browser is part of the
 * zero-egress boundary, and the compose/k8s network layer does NOT
 * constrain it — only this CSP does. So img/media/connect/frame drop
 * their https:/wss: blankets and stay same-origin (plus an explicitly
 * configured local API origin). External user content simply does not
 * load offline; that is the honest air-gap trade.
 */
export function isAirgapBuild(): boolean {
  return ['1', 'true', 'yes', 'on'].includes(
    String(process.env.NEXT_PUBLIC_CONCORD_AIRGAP || '').trim().toLowerCase(),
  );
}


export function buildCsp(
  nonce: string | null,
  opts?: {
    frameAncestors?: "'none'" | "'self'";
    pathname?: string;
    publicShell?: boolean;
  },
): string {
  // Default document policy is frame-ancestors 'none'. /unity-client/ is the
  // same-origin iframe exception (world lens → Unity living world).
  const frameAncestors = opts?.frameAncestors ?? "'none'";
  const pathname = opts?.pathname ?? '/';
  const directives = [
    `default-src 'self'`,
    // 'strict-dynamic' lets Next's own nonce'd bootstrap script load its
    // chunks/webpack runtime without allowlisting every chunk URL by hand.
    // 'wasm-unsafe-eval' is required for @dimforge/rapier3d-compat's
    // client-side WASM physics (world-lens) — narrower than 'unsafe-eval',
    // it permits WASM instantiation only, not arbitrary string-to-JS eval.
    // Do NOT allowlist https://static.cloudflareinsights.com (or
    // cloudflareinsights.com). Cloudflare Web Analytics auto-injects
    // beacon.min.js at the edge; this CSP correctly refuses it. Allowing
    // the host would contradict docs/PRIVACY_POLICY.md (no analytics, no
    // web beacons, no third-party scripts, no analytics providers) and
    // would not even authorize the tag: 'strict-dynamic' makes CSP3
    // browsers ignore script-src host allowlists for a parser-inserted
    // script that does not carry this response's nonce. Turn the snippet
    // off in the Cloudflare dashboard (Web Analytics → disable JS
    // injection). The app does not embed the beacon.
    // /lenses/studio omits 'strict-dynamic' — see scriptSrcForDocument.
    opts?.publicShell
      ? publicShellScriptSrc(process.env.NODE_ENV || '')
      : scriptSrcForDocument(pathname, nonce ?? '', process.env.NODE_ENV || ''),
    // See header comment: nonces cannot cover the `style` HTML attribute,
    // and this app's React components use it pervasively. Monaco is bundled
    // locally (components/code/proof/monacoLocal.ts) in every editor, so no
    // CDN style/font origin is allowlisted.
    `style-src 'self' 'unsafe-inline'`,
    // Generous, mirroring the API's own imgSrc precedent: user-uploaded
    // avatars/artifacts, generated thumbnails, and canvas/data-URI content
    // all need this.
    isAirgapBuild() ? `img-src 'self' data: blob:` : `img-src 'self' data: blob: https:`,
    // Music lens streams from external free-API sources (iTunes/Jamendo/
    // Audius — see CLAUDE.md's music-lens section) whose CDN hosts aren't
    // enumerable in advance. blob:/data: — chat/agent song artifacts are
    // rendered client-side by Concord Studio (lib/daw/render-song.ts) into a
    // WAV blob URL; without blob: the <audio> refuses it ("no supported
    // sources") and the inline player never plays (INC-127).
    isAirgapBuild() ? `media-src 'self' data: blob:` : `media-src 'self' data: blob: https:`,
    `font-src 'self' data:`,
    // Web Workers (avatar animator, physics offload) are blob: URLs.
    `worker-src 'self' blob:`,
    // 'https:'/'wss:'/'ws:' cover every real production topology (frontend
    // and backend share an origin behind the Cloudflare tunnel there). But
    // local dev and CI/E2E run frontend (:3000) and backend (:5050) as
    // genuinely separate plain-http origins (NEXT_PUBLIC_API_URL is an
    // absolute http://localhost:5050 URL there) — connect-src's scheme
    // allowlist has no 'http:' entry, so EVERY cross-origin call was
    // silently CSP-blocked before it even reached the network layer,
    // independent of the backend's own CORS headers (confirmed directly: a
    // real fetch to http://localhost:5050 logs "Refused to connect ...
    // violates ... Content Security Policy directive" in the browser
    // console, and a Playwright page.route() mock of the same URL never
    // even fires, because CSP evaluates the destination before
    // routing/interception decides how to answer it).
    //
    // NOT gated on NODE_ENV: `next build`/`next start` (what CI's E2E job
    // actually runs) always bakes NODE_ENV='production' into the bundle
    // regardless of the shell env, so a NODE_ENV check here would silently
    // never fire in exactly the CI topology this exists to fix. Instead,
    // derive the exact allowed origin from NEXT_PUBLIC_API_URL itself (the
    // same env var the frontend's own API client uses to build every
    // request) when — and only when — it's explicitly a plain-http URL;
    // real production either omits it (same-origin) or sets it to
    // https://..., already covered by 'https:' above, so this is inert
    // there and precise (not a `http://localhost:*` wildcard) everywhere
    // else.
    `connect-src 'self'${isAirgapBuild() ? '' : ' https: wss: ws:'}${(() => {
      const apiUrl = process.env.NEXT_PUBLIC_API_URL;
      if (!apiUrl) return '';
      try {
        const u = new URL(apiUrl);
        if (u.protocol !== 'http:') return '';
        // Air-gap (audit M4): the appended origin must actually be the
        // local API it claims to be — a public http NEXT_PUBLIC_API_URL
        // must not punch a hole in the air-gap connect-src.
        if (isAirgapBuild() && !isLocalOrInternalHost(u.hostname)) return '';
        return ` ${u.origin}`;
      } catch {
        return '';
      }
    })()}`,
    // Pre-flight for the enforce flip (2026-07-30): grepped every real
    // `<iframe src={...}>` in the app. Forge/AppBuilder/PreviewPane's live
    // previews all use `srcDoc` (inline, sandboxed, same-origin document —
    // not a `frame-src`-gated navigation) and LensStationOverlay's src is a
    // same-origin `/lenses/...` path — both already covered by 'self'. Two
    // real external cases: LaunchCountdown.tsx's `ytEmbed()` always builds
    // a `https://www.youtube.com/embed/...` URL for rocket-launch webcasts,
    // and NASA's APOD API links its video-of-the-day entries to YouTube
    // too (astronomy/NasaLivePanel.tsx, NasaExplorer.tsx). No other
    // external iframe source exists in the app today.
    isAirgapBuild() ? `frame-src 'self'` : `frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors ${frameAncestors}`,
  ];
  return directives.join('; ');
}

const PUBLIC_PATHS = new Set([
  '/',
  '/about',          // previous marketing homepage, kept public after `/` became the splash
  // No-login ConKay demo: runs the real beam FEA through the GET-only
  // /api/conkay/demo/* routes and saves nothing. Logged-out visits to
  // /lenses/conkay are sent here instead of to /login (see below).
  '/conkay/demo',
  // ConKay results page: read-only, precomputed showcase snapshots served by
  // the same GET-only /api/conkay/demo/designs* routes. /conkay/designs/<id>
  // is covered by PUBLIC_PREFIXES below.
  '/conkay/designs',
  // Paste a ConKay receipt and check its Ed25519 signature. The page calls
  // POST /api/receipts/verify, which is public on the API.
  '/verify',
  // Public proof page: static verified claims with code basis, no auth.
  '/proof',
  '/download',
  '/.well-known/concord-receipt-keys.json',
  '/.well-known/oauth-protected-resource', // MCP OAuth discovery (RFC 9728): public JSON, never a login redirect
  '/.well-known/oauth-authorization-server', // MCP OAuth discovery (RFC 8414): public JSON, never a login redirect
  '/login',
  '/login/2fa',     // FIX-settings-005: the 2FA challenge id arrives via ?challenge= and the session cookie is only set BY this page — it must be public like /reset-password
  '/register',
  '/packed',         // capacity-gate overflow/waitlist — anonymous by design
  '/signup',         // alias → /register
  '/forgot-password',
  '/reset-password',  // token arrives via ?token= — the page itself must be public
  // GB-1536: the onboarding screens are deleted; the 18+ confirm-age
  // gate STAYS public (OAuth sign-ups land here before they can act).
  '/onboarding/confirm-age',
  // Founder ruling on the GB-1536 flag (2026-11-14): brain-mode STAYS
  // as the one kept post-signup step — public like confirm-age (a new
  // account lands here right after signup, before its return-to).
  '/onboarding/brain-mode',
  // ConKay <-> Unity WebGL postMessage smoke (public/conkay-bridge-smoke.html).
  // Must stay public so headless proof can load without a session cookie.
  '/conkay-bridge-smoke.html',
  // Industrial slice smoke: FEA util→color→spawn_primitive (public HTML).
  '/conkay-industrial-smoke.html',
  // Mesh apply smoke: partMesh positions/indices → apply_mesh (public HTML).
  '/conkay-apply-mesh-smoke.html',
  // NLP CAD smoke: free-text → intent → apply_mesh (public HTML).
  '/conkay-nlp-cad-smoke.html',
  // GLB load smoke: load_glb URL → glTFast → glb_loaded (public HTML).
  '/conkay-glb-smoke.html',
  // Evo-asset generate→resolve→load_glb smoke (public HTML).
  '/conkay-evo-glb-smoke.html',
  // CAD Wave 1 assembly multi-part + revise smoke (public HTML).
  '/conkay-assembly-smoke.html',
  // set_transform player-LIVE smoke: apply_mesh → set_transform → transform_set.
  '/conkay-set-transform-smoke.html',
]);

const PUBLIC_PREFIXES = [
  '/conkay/designs/',
  '/api/',
  '/socket.io',
  '/_next/',
  '/icons/',
  '/legal/',
  '/dtu/',
  '/ar/view/',
  '/lens/',
  '/newsletter/',
  '/profile/',
  // Static render-pipeline assets must serve unauthenticated. Without
  // these, AvatarSystem3D's loadHeroMesh falls through to procedural
  // for every hero NPC (Phase S bake wasted), the soundscape engine
  // never loads stems, and procedural-buildings textures 307 to login.
  '/meshes/',
  '/music/',
  '/sounds/',
  '/textures/',
  // Godot Web export (scripts/export-godot-web.mjs -> public/godot-client/).
  // index.html/.js/.wasm aren't covered by STATIC_ASSET_RE below (that list
  // deliberately excludes .html/.js/.wasm as too broad a carve-out for the
  // app generally), so without this prefix every file in the export 307'd
  // an anonymous visitor to /login -- including index.html itself, the one
  // file that must load before the embedded client can even attempt its
  // own gateway auth. Same "static render-pipeline asset" reasoning as
  // /meshes/ above: these are asset bytes, not a page route, and the real
  // auth happens inside the client via the gateway token it's given at boot.
  '/godot-client/',
  // Vendored Pyodide runtime (scripts/vendor-pyodide.mjs -> public/pyodide/v0.26.4/). The Code
  // lens's python-exec worker importScripts()s pyodide.js and fetches the .wasm/.zip from here;
  // .wasm/.zip/.js under it are not covered by STATIC_ASSET_RE, so without this prefix an
  // unauthenticated request 307s to /login (the file is a static runtime asset, not a page).
  '/pyodide/',
  // Vendored MapLibre GL worker (public/maplibre/maplibre-gl-worker.mjs, wired by
  // lib/maplibre/worker.ts). Map views are guest-passed, but the worker script itself is a
  // .mjs static asset STATIC_ASSET_RE does not cover; without this prefix a signed-out
  // visitor's worker fetch 307s to /login and the map never loads its worker (GB-1775).
  '/maplibre/',
  // CC-SBX-03: the isolated runner frame and its two generated worker bundles
  // (public/runner/). Static, no secrets; the frame gets its own CSP below.
  '/runner/',
  // The Word panel, the Google Docs script and the browser save button (public/word, docs-tool, save).
  // Word loads its panel with no Concord cookie; the panel sends a read-only key instead.
  '/word/',
  '/docs-tool/',
  '/save/',
  // The chat box for client websites (public/embed/chat.js), loaded by pages on other sites.
  '/embed/',
  // Unity living world — scripts/export-unity-web.mjs writes the export to
  // public/unity-client/ (index.html nonce-injected by
  // app/unity-client/index.html/route.ts). Static render-pipeline asset
  // bytes that must load inside the world-lens iframe without a 307→/login;
  // real auth is the parent /lenses/world session + /unity-ws.
  '/unity-client/',
  '/manifest.json',
  '/manifest.webmanifest',
  '/robots.txt',
  '/favicon.ico',
  '/favicon.svg',
  // Welding client portal — a customer with no Concord account opens a
  // token link a welder sent them (`/api/welding/portal/:token`, itself
  // public). Without this prefix the middleware would 307 an anonymous
  // customer to /login before the page ever renders, defeating the whole
  // point of a no-account customer portal.
  '/welding-portal/',
  // Consulting client portal — a client with no Concord account opens the token link a
  // consultant sent (`/api/consulting/portal/:token`, itself public).
  '/portal/',
  // Public booking page — a customer with no account books an open slot from a business's link
  // (`/api/services/booking/:token`, itself public).
  '/book/',
  // A client's own page — their agreement, messages and calls, for somebody with no account
  // (`/api/client-page/:token`, itself public).
  '/client/',
  // Where Stripe sends a client after paying, or not paying, for a service. They have no account.
  '/payment/',
  // One shop's chat, for somebody with no account (the route in app/ask). The shop's own
  // on/off state is checked by `/api/channels/web/:slug/*`.
  '/ask/',
  // E-signature signing page — a recipient with no Concord account opens
  // the `/sign/:token` link a sender emailed or shared, backed by the
  // public `/api/esign/:token` routes (server.js). Without this prefix the
  // middleware would 307 them to /login before they could sign.
  '/sign/',
  // Animation public share viewer — an anonymous visitor with a share
  // link opens `/share/animation/:token`, backed by the public
  // `/api/animation/share/:token` route (server.js). Without this prefix
  // the middleware would 307 the visitor to /login before the page ever
  // renders, defeating the whole point of a logged-out-viewable share link.
  '/share/animation/',
  // Chat public share viewer — an anonymous visitor with a share link opens
  // `/share/chat/:token`, backed by the public `/api/chat/share/:token`
  // route (server.js). Without this prefix the middleware would 307 the
  // visitor to /login before the page ever renders, same as the animation
  // share fix above — this is the #1 organic loop for a chat product.
  '/share/chat/',
  // Calendar public booking + invite pages — a guest with no Concord
  // account opens the `/meet/:token` link a host shared (or the
  // `/invite/:token` link from an event invite), backed by the public
  // token-scoped `/api/calendar/book/*` routes. Without these prefixes
  // the middleware would 307 them to /login before they could book or
  // RSVP, defeating the whole point of a no-account booking link. The
  // trailing slash keeps the bare `/meet` and `/invite` (no token)
  // behind sign-in.
  '/meet/',
  '/invite/',
  // Public share pages for creative proof links (`/proof/:token`), published
  // event pages (`/e/:slug`), shared docs (`/shared/docs/:token`) and
  // experience clips/reels (`/share/clip|reel/:token`), all backed by the
  // token-scoped `/api/public-share/:kind/:id` route (server.js). Without
  // these prefixes an anonymous recipient is 307'd to /login.
  '/proof/',
  '/e/',
  // A workout somebody shared from Fitness.
  '/w/',
  '/shared/docs/',
  '/share/clip/',
  '/share/reel/',
  // Studio library sound links (`/share/sound/:token`), backed by the public
  // `/api/studio/shared/:token` routes (server/routes/studio-share.js). A
  // listener with no account must reach the player, not /login.
  '/share/sound/',
  // Carpentry client job portal and nonprofit campaign pages, same route.
  '/portal/carpentry/',
  '/give/',
  // Spectate public viewer — a read-only, no-account-required live world
  // feed at `/spectate/:worldId`, backed by the public
  // `/api/spectate/:worldId/subscribe|feed` + `/api/spectate/heartbeat`
  // routes (server.js). Without this prefix the middleware would 307 an
  // anonymous visitor to /login before the page ever renders, defeating
  // the point of an always-on embeddable spectator feed. Distinct from
  // `/lenses/spectate/:worldId`, the authenticated in-app version.
  '/spectate/',
  // Explore fork sub-pages (`/explore/engine`, `/explore/world`) — same
  // public "look around first" showcase as the top-level `/explore` (in
  // PUBLIC_PATHS above), just split into two audience-specific entry paths.
  '/explore/',
  // PWA service worker + its scope assets must serve unauthenticated, or the SW
  // script is fetched via a 307→/login redirect and the browser refuses to register
  // it ("The script resource is behind a redirect, which is disallowed").
  '/sw.js',
  '/sw-policy.js',
  '/service-worker.js',
  // Precached navigation fallback. Own entry so it stays public even if the
  // `/offline` lens prefix later gains a trailing slash (`/offline.html`
  // would stop matching `/offline/`).
  '/offline.html',
  '/offline',
  '/workbox-',
];

// Anything served out of `public/` — including top-level files like
// `/logo-cosmic.svg` or `/og-image.png` — is world-readable by construction
// in Next.js (there is no auth gate a static file in `public/` could ever
// honor). Prior to this, only a curated set of PUBLIC_PREFIXES subdirectories
// (/meshes/, /music/, /sounds/, /textures/, ...) were exempted, so any
// top-level static asset 307'd anonymous visitors to /login instead of
// serving the file (e.g. the logo on the public /login page itself was
// broken). Matching by extension covers the whole class without gating
// real page routes, which never end in a static-file extension.
const STATIC_ASSET_RE =
  /\.(svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp3|ogg|wav|mp4|webm|glb|gltf|json|txt|xml|md|map)$/i;

// Shared edge caching for HTML is allowlist-only. The exact paths
// below render nonce-free from the static (public) route group — own
// root layout, no headers/cookies, force-static (ISR 60s for /) — so
// an anonymous GET/HEAD copy is identical for every visitor and may
// enter a shared cache under the hash CSP above. Every other page
// carries a per-request CSP nonce and stays private/no-store, as
// does any allowlist request with an auth/refresh cookie,
// Authorization, an RSC/prefetch/segment/state-tree marker, any
// query string, a non-GET/HEAD method, or a redirect/non-200
// status known to the middleware. The Set-Cookie check in
// withPageCacheHeaders only sees headers already present on the
// middleware response (e.g. a redirect this middleware created);
// it cannot see a Set-Cookie added downstream while the page
// renders, because middleware runs first. The allowlist pages are
// static and set no cookies, and a downstream Set-Cookie is
// refused by the edge's default no-cache-on-Set-Cookie behaviour
// (docs/LAUNCH_EDGE_OFFLOAD.md section 4) — that edge default, not
// this guard, is the backstop for that shape. The edge rule order
// that mirrors this at the CDN is section 3.2 of the same doc.
export const PUBLIC_CACHE_ALLOWLIST = new Set([
  '/',
  '/about',
  '/hub',
  '/proof',
  '/legal/terms',
  '/legal/privacy',
  '/legal/cookies',
  '/legal/acceptable-use',
  '/legal/ai-disclosure',
  '/legal/dmca',
  '/legal/security',
]);

const PUBLIC_HTML_CACHE_CONTROL =
  'public, max-age=0, s-maxage=60, stale-while-revalidate=300';
const PRIVATE_HTML_CACHE_CONTROL = 'private, no-store';
const PAGE_VARY_PARTS = [
  'Cookie',
  'Authorization',
  'RSC',
  'Next-Router-State-Tree',
  'Next-Router-Prefetch',
  'Next-Router-Segment-Prefetch',
];

// Non-page responses keep their own caching: API/socket traffic, Next
// internals, static-asset prefixes, and share-card images.
const NON_PAGE_PREFIXES = [
  '/api/',
  '/socket.io',
  '/_next/',
  '/card/',
  '/icons/',
  '/meshes/',
  '/music/',
  '/sounds/',
  '/textures/',
  '/godot-client/',
  '/pyodide/',
  '/maplibre/',
  '/runner/',
  '/word/',
  '/docs-tool/',
  '/save/',
  '/embed/',
  '/unity-client/',
];

// A single-segment /dtu/<id> page URL (not /dtu/<id>/anything).
const DTU_PAGE_RE = /^\/dtu\/[^/]+\/?$/;
// Not a route: rewriting here renders the app's not-found page.
const DTU_NOT_FOUND_PATH = '/dtu-not-found';

export function middleware(request: NextRequest): NextResponse | Promise<NextResponse> {
  const { pathname } = request.nextUrl;

  const hasSessionCookie =
    request.cookies.has('concord_auth') ||
    request.cookies.has('concord_refresh');

  // The static shell also answers its trailing-slash spelling
  // (skipTrailingSlashRedirect); it gets the hash CSP so its inline
  // scripts run, but only the exact allowlist path is cacheable.
  const isPublicShellPath =
    PUBLIC_CACHE_ALLOWLIST.has(pathname) ||
    (pathname.length > 1 &&
      pathname.endsWith('/') &&
      PUBLIC_CACHE_ALLOWLIST.has(pathname.slice(0, -1)));

  // Page/redirect cache headers (see PUBLIC_CACHE_ALLOWLIST above).
  // Applied to the early 308s too: a permanent redirect with no explicit
  // Cache-Control is heuristically cacheable by shared caches, query
  // string and all.
  function withPageCacheHeaders(response: NextResponse): NextResponse {
    const isPagePath =
      !STATIC_ASSET_RE.test(pathname) &&
      !NON_PAGE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
    if (!isPagePath) return response;
    const search =
      typeof request.nextUrl.search === 'string'
        ? request.nextUrl.search
        : new URL(request.url).search;
    const publicEligible =
      PUBLIC_CACHE_ALLOWLIST.has(pathname) &&
      (request.method === 'GET' || request.method === 'HEAD') &&
      (response.status ?? 200) === 200 &&
      !hasSessionCookie &&
      !request.headers.has('authorization') &&
      !request.headers.has('rsc') &&
      !request.headers.has('next-router-prefetch') &&
      !request.headers.has('next-router-segment-prefetch') &&
      !request.headers.has('next-router-state-tree') &&
      !search &&
      !response.headers.has('set-cookie');
    response.headers.set(
      'Cache-Control',
      publicEligible ? PUBLIC_HTML_CACHE_CONTROL : PRIVATE_HTML_CACHE_CONTROL,
    );
    const vary = response.headers.get('vary');
    const varyParts = new Set(
      (vary ? vary.split(',') : []).map((part) => part.trim()).filter(Boolean),
    );
    for (const part of PAGE_VARY_PARTS) varyParts.add(part);
    response.headers.set('Vary', [...varyParts].join(', '));
    return response;
  }

  const ALIASES: Record<string, string> = {
    '/signup': '/register',
    '/chat': '/lenses/chat',
    '/dashboard': '/hub',
    '/marketplace': '/lenses/marketplace',
    '/world': '/lenses/world',
    '/graph': '/lenses/graph',
    '/settings': '/lenses/settings',
    '/hermes': '/agents',
    '/dila': '/agents',
    '/lenses': '/hub',
  };
  const aliasDest = ALIASES[pathname];
  // Tab labels first, then shelf app names (/lenses/writing → creative-writing).
  const tabDest = TAB_LABEL_REDIRECT_MAP[pathname] || SHELF_NAME_REDIRECT_MAP[pathname];
  const redirectDest = aliasDest || tabDest;
  if (redirectDest) {
    const dest = new URL(redirectDest, request.url);
    if (typeof request.nextUrl.search === 'string') dest.search = request.nextUrl.search;
    // tabLabel and shelf-name aliases are permanent (neither is a lens id). /signup
    // stays the only other 308; the rest of ALIASES remain temporary.
    const status = (tabDest || pathname === '/signup') ? 308 : 307;
    return withPageCacheHeaders(NextResponse.redirect(dest, status));
  }

  // GB-1536: the removed post-Enter screens 308 to /hub for EVERY
  // request (bookmarks, old emails, stale links) — Enter means /hub now.
  const removedDest =
    REMOVED_FLOW_REDIRECTS[pathname] || (pathname.startsWith('/explore/') ? '/hub' : undefined);
  if (removedDest) {
    return withPageCacheHeaders(NextResponse.redirect(new URL(removedDest, request.url), 308));
  }

  // Nonce is generated for every non-public-shell request (not just
  // authenticated ones) — the CSP must cover the public /login,
  // /explore, etc. pages too. Base64 of a random UUID, the standard
  // pattern (128 bits of entropy, never reused across requests). The
  // static public shell gets no nonce at all: its inline scripts are
  // authorized by the hash manifest, so a cached copy stays valid.
  const nonce = isPublicShellPath ? null : btoa(crypto.randomUUID());
  // /unity-client/ is the world-lens iframe document.
  // frame-ancestors 'none' (and X-Frame-Options DENY) would refuse even a
  // same-origin embed — pass frameAncestors into buildCsp (not only a later
  // string-replace) so the CSP is correct from the start.
  const csp = buildCsp(nonce, {
    pathname,
    publicShell: isPublicShellPath,
    ...(pathname.startsWith('/unity-client/')
      ? { frameAncestors: "'self'" as const }
      : {}),
  });

  // Propagate the nonce to Server Components via a request header (read
  // with `(await headers()).get('x-nonce')`), and set the CSP itself as a
  // fully-enforced header on the response — see the header comment for the
  // pre-flight audit that justified the flip from report-only. For the
  // public shell, strip any inbound nonce/CSP so an ISR regeneration
  // can never bake a nonce into the shared copy.
  const forwardedHeaders = new Headers(request.headers);
  if (nonce) {
    forwardedHeaders.set('x-nonce', nonce);
  } else {
    forwardedHeaders.delete('x-nonce');
    forwardedHeaders.set('Content-Security-Policy', csp);
  }
  // Only this middleware may say "signed-out visitor browse": drop any copy the client sent.
  forwardedHeaders.delete(ANON_BROWSE_HEADER);
  // GB-1536: same for the guest header — a client must never mint its
  // own guest flag (role gates key off it downstream).
  forwardedHeaders.delete(GUEST_HEADER);
  // The layout names the page for link previews from this; set here, so a client's own copy is overwritten.
  // Sent to sign in on the way to an app, the link is still that app's.
  forwardedHeaders.set(PAGE_PATH_HEADER, encodeURI((pathname === '/login' && new URL(request.url).searchParams.get('from')) || pathname));

  function withCspHeaders(response: NextResponse): NextResponse {
    let effectiveCsp = csp;
    // Unity WebGL static template + ConKay smoke need classic inline scripts
    // (no nonce). Also allow same-origin framing for world lens / smoke iframe.
    if (
      pathname === '/conkay-bridge-smoke.html' ||
      pathname === '/conkay-industrial-smoke.html' ||
      pathname === '/conkay-apply-mesh-smoke.html' ||
      pathname === '/conkay-nlp-cad-smoke.html' ||
      pathname === '/conkay-glb-smoke.html' ||
      pathname === '/conkay-evo-glb-smoke.html' ||
      pathname === '/conkay-assembly-smoke.html' ||
      pathname === '/conkay-set-transform-smoke.html'
    ) {
      effectiveCsp = csp
        .replace(/frame-ancestors 'none'/, "frame-ancestors 'self'")
        .replace(
          /script-src [^;]+/,
          "script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:",
        );
    }
    // CC-SBX-03: the isolated runner frame gets its own, much narrower policy
    // (lib/code/runnerCsp.ts), not a variant of the page policy.
    if (pathname === RUNNER_FRAME_PATH) {
      effectiveCsp = runnerFrameCsp(browserOrigin(request.headers, request.nextUrl.origin));
    }
    if (pathname === WORD_PANEL_PATH) effectiveCsp = WORD_PANEL_CSP;
    response.headers.set('Content-Security-Policy', effectiveCsp);
    if (nonce) response.headers.set('x-nonce', nonce);

    return withPageCacheHeaders(response);
  }

  const passThroughOptions = { request: { headers: forwardedHeaders } };

  // Authed home must never paint marketing landing. Cookie check is
  // first-party (httpOnly) so this 307 happens before HTML.
  if (pathname === '/' && hasSessionCookie) {
    return withCspHeaders(NextResponse.redirect(new URL('/hub', request.url), 307));
  }

  // Allow public paths through
  if (PUBLIC_PATHS.has(pathname)) {
    return withCspHeaders(NextResponse.next(passThroughOptions));
  }

  // Public DTU page: answer a missing/hidden DTU with a REAL 404 status.
  // app/loading.tsx puts every page behind a Suspense boundary, so the
  // response commits 200 before page.tsx's notFound() can run (Next streaming
  // guide, "Status codes": a status cannot change once streaming starts, and
  // the documented remedy is to decide before the boundary — here, in the
  // proxy layer). Same lookup, same viewer cookies and same "no dtu => 404"
  // rule as page.tsx, so nothing new is revealed: an owner still reaches the
  // page; anyone else gets the same not-found page, now with status 404.
  if (DTU_PAGE_RE.test(pathname)) {
    const rawId = pathname.split('/')[2] || '';
    let dtuId = rawId;
    try { dtuId = decodeURIComponent(rawId); } catch { /* malformed escape: look up the raw segment */ }
    return lookupOwnerDtu(dtuId, request.headers.get('cookie')).then(({ dtu, reachable }) => {
      // Only a miss the backend confirmed is a 404; if it could not be asked
      // (timeout, wrong host at the edge) leave the decision to the page.
      if (!dtu && reachable) {
        const missing = request.nextUrl.clone();
        missing.pathname = DTU_NOT_FOUND_PATH;
        missing.search = '';
        // CB-1649 / FIX-010: the rewrite must carry the internal origin
        // over http. Live, request.nextUrl arrives as https://localhost:3001
        // (the outer TLS termination plus the internal proxy host), but the
        // Next server on localhost:3001 is plain HTTP — a rewrite to
        // https://localhost:3001 is treated as an external origin, proxied
        // over TLS, and the handshake fails with EPROTO (the live
        // /dtu/<missing-id> 500). Forcing a loopback origin to http makes
        // the rewrite same-origin with the Next server itself, so it stays
        // internal and no TLS is attempted. Non-loopback hosts are left
        // alone, so other topologies keep their current behaviour.
        if (missing.hostname === 'localhost' || missing.hostname === '127.0.0.1' || missing.hostname.endsWith('.localhost')) {
          missing.protocol = 'http:';
        }
        return withCspHeaders(NextResponse.rewrite(missing, { status: 404, ...passThroughOptions }));
      }
      return withCspHeaders(NextResponse.next(passThroughOptions));
    });
  }

  // GB-1536: the lens-view app routes (/lens/*) guest-pass too — a
  // signed-out visit there carries the guest flag like /lenses/* does.
  if (!hasSessionCookie && pathname.startsWith('/lens/')) {
    forwardedHeaders.set(GUEST_HEADER, '1');
    return withCspHeaders(NextResponse.next(passThroughOptions));
  }

  // Allow public prefixes through
  if (PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return withCspHeaders(NextResponse.next(passThroughOptions));
  }

  // Allow static assets (by extension) through — see STATIC_ASSET_RE comment.
  if (STATIC_ASSET_RE.test(pathname)) {
    return withCspHeaders(NextResponse.next(passThroughOptions));
  }

  // Check for session cookie (httpOnly cookie set by backend on login).
  const hasSession =
    request.cookies.has('concord_auth') ||
    request.cookies.has('concord_refresh');

  // GB-1536 "Enter means Enter": a signed-out visitor guest-passes to
  // /hub and every non-admin lens, read-only, in the normal shell —
  // signup happens when they try to ACT, not at the door. Music and
  // Market keep their anon-browse flag as well (the 30 s preview
  // machinery reads it); /lenses/conkay now renders the lens itself in
  // guest mode instead of bouncing to the demo. Desk-only lenses and
  // every other app route keep the sign-in redirect.
  if (!hasSession) {
    const isDeskOnlyLens = DESK_ONLY_LENS_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
    if (!isDeskOnlyLens && (pathname === '/hub' || pathname.startsWith('/lenses/'))) {
      forwardedHeaders.set(GUEST_HEADER, '1');
      if (PUBLIC_BROWSE_LENSES.has(pathname)) {
        forwardedHeaders.set(ANON_BROWSE_HEADER, '1');
      }
      return withCspHeaders(NextResponse.next(passThroughOptions));
    }
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('from', pathname);
    return withCspHeaders(NextResponse.redirect(loginUrl));
  }

  return withCspHeaders(NextResponse.next(passThroughOptions));
}

export const config = {
  matcher: [
    /*
     * Match all paths except static files and images.
     */
    '/((?!_next/static|_next/image|favicon.ico|icons/).*)',
  ],
};
