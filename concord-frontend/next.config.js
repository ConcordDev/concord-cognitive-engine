// @ts-check
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { withSentryConfig } = require("@sentry/nextjs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { spawnSync } = require("node:child_process");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require("node:path");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createHash } = require("node:crypto");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require("node:fs");

// Unity WebGL export compression (PF-10). The committed export is gzip;
// when the export switches to Brotli, set UNITY_WEBGL_COMPRESSION=brotli so
// this static rule names the same Content-Encoding the App Router catch-all
// detects per payload (concord-frontend/lib/unity-web-files.ts). The two
// must agree: a mismatch serves compressed bytes under the wrong encoding
// and the player canvas stays black.
const UNITYWEB_CONTENT_ENCODING =
  process.env.UNITY_WEBGL_COMPRESSION === 'brotli' ? 'br' : 'gzip';


function deterministicBuildId() {
  const hash = createHash("sha256");
  const roots = ["app", "components", "lib", "middleware.ts", "package.json", "next.config.js"];
  const files = [];
  const walk = (rel) => {
    const abs = path.join(__dirname, rel);
    let stat;
    try {
      stat = fs.statSync(abs);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(abs).sort()) walk(path.join(rel, entry));
    } else if (rel !== path.join("lib", "public-csp-hashes.json")) {
      files.push(rel);
    }
  };
  for (const root of roots) walk(root);
  for (const rel of files.sort()) {
    hash.update(rel);
    hash.update(fs.readFileSync(path.join(__dirname, rel)));
  }
  for (const key of Object.keys(process.env).sort()) {
    if (key.startsWith("NEXT_PUBLIC_")) hash.update(`${key}=${process.env[key]}`);
  }
  return hash.digest("hex").slice(0, 21);
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  skipTrailingSlashRedirect: true,
  output: 'standalone',
  // Pyodide vendoring gate trigger (GB-0736 / #1707 follow-up). `next build`
  // awaits this hook on EVERY production build regardless of bundler — Next 16
  // builds with Turbopack by default, where the `webpack` hook below never
  // runs, so the gate used to be skipped and the build exited 0 with no
  // public/pyodide. Dev and `next start` never call it.
  //
  // The build id is a deterministic content hash, not Next's random
  // default: the static public shell's inline scripts are authorized
  // by the sha256 manifest in lib/public-csp-hashes.json, and a
  // random build id salts chunk/module hashes so the prerendered
  // inline payload — and its hashes — changed on every build. Same
  // source + same NEXT_PUBLIC_* env must produce the same shell.
  // The manifest itself is excluded from the hash so regenerating it
  // does not change the build it describes.
  generateBuildId: async () => {
    ensurePyodideVendoredForBuild();
    return deterministicBuildId();
  },
  // Local next dev: Chrome hits 127.0.0.1:3000; Next 15 blocks that host for HMR
  // unless listed. Without it the client never hydrates and the splash never drops.
  allowedDevOrigins: ['127.0.0.1', 'localhost'],
  images: {
    remotePatterns: [
      { protocol: 'http', hostname: 'localhost' },
      { protocol: 'http', hostname: '127.0.0.1' },
      { protocol: 'https', hostname: 'concord-os.org' },
    ],
    unoptimized: process.env.NODE_ENV === 'development',
  },
  // Tree-shake heavy icon libraries and UI packages
  experimental: {
    // Multiple root layouts (static (public) shell + dynamic app
    // segments): unmatched routes render app/global-not-found.tsx.
    globalNotFound: true,
    // Raw uploads (films, episodes) pass through this proxy as the request
    // body; Next's default 10 MB cut truncated them and the backend hung up.
    // Matches the backend's raw cap (CONCORD_MEDIA_UPLOAD_MAX_BYTES, 200 MB).
    proxyClientMaxBodySize: '200mb',
    useTypeScriptCli: true,
    optimizePackageImports: [
      'lucide-react',
      'framer-motion',
      '@tiptap/react',
      '@tiptap/starter-kit',
    ],
  },
  // Security headers (CSP nonces were removed — they block Next.js inline scripts)
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          {
            // HSTS. The Express API sets this via Helmet
            // (server/middleware/index.js) and nginx sets it too
            // (nginx/conf.d/default.conf), but NEITHER is necessarily in the
            // browser's path for the HTML document: the Cloudflare tunnel
            // routes root traffic to this Next.js server on 127.0.0.1:3000,
            // so on that topology the document shipped with no HSTS at all.
            //
            // The existing test (server/tests/platinum-security-headers.test.js)
            // could not catch this — it greps server.js/middleware for an HSTS
            // config, so it passes on the API's header while the frontend has
            // none.
            //
            // Two years, subdomains included, preload-eligible — matching what
            // Helmet already sends on the API so the two layers agree.
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            // Explicitly allow same-origin WebXR (immersive-ar/vr) on the document —
            // navigator.xr is gated by the xr-spatial-tracking policy (Chromium rejects
            // with SecurityError where disallowed). Microphone is listed explicitly as
            // (self) so Studio recording keeps working even if an upstream layer (CDN,
            // reverse proxy) injects a stricter default. Camera/geolocation keep their
            // default `self` allowlist (other lenses use them).
            key: 'Permissions-Policy',
            value: 'microphone=(self), xr-spatial-tracking=(self)',
          },
        ],
      },

      {
        // 3D assets (GLB/GLTF/KTX2/Draco) are content-addressed + immutable — cache hard.
        // Complements the service-worker SWR + the in-memory GLTF LRU cache.
        source: '/:dir(models|meshes|draco|basis)/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      {
        // Studio's recorded sounds. The page asks for each file by its content
        // hash (?v=), so a cached copy can never be out of date.
        source: '/sounds/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      },
      // Production only: `next dev` serves /_next/static chunks under stable,
      // NON-hashed URLs, so an immutable header there pins the browser to stale
      // code across edits (Next warns about exactly this at dev startup).
      ...(process.env.NODE_ENV === 'production' ? [{
        // Launch edge-offload (docs/LAUNCH_EDGE_OFFLOAD.md) — explicit reinforcement of
        // Next.js's own built-in immutable-caching behavior for hashed build output.
        // Next's standalone server already emits this Cache-Control for /_next/static/*
        // (the filename embeds a content hash, so a stale cached copy can never be
        // served under a URL a new build would use), but stating it here makes the
        // contract explicit for the CDN layer in front of it and survives any future
        // change to Next's internal static-file server. Do not lower this — it's the
        // single largest edge-cacheable win for this deployment (see the doc).
        source: '/_next/static/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
        ],
      }] : []),
      {
        // Root-level /public assets (favicon, logos, PWA icons) are NOT content-hashed
        // (unlike /_next/static), so they must NOT be marked immutable — a logo swap at
        // the same URL needs to actually propagate. A moderate cache + SWR still lets
        // both the browser and the Cloudflare edge skip re-fetching on every load,
        // without the multi-year staleness risk immutable would carry for these paths.
        //
        // LATENT RISK, checked and currently clear: this matcher keys on the
        // EXTENSION, not the prefix, so it would also match an API path ending in
        // one — e.g. a future authenticated `/api/avatar/:id.png`. A `public`
        // directive on an authenticated response is cacheable by SHARED caches,
        // which is a cache-poisoning shape. Verified 2026-07-25 that no route
        // under `server/routes/` serves any of these extensions today, so nothing
        // is exposed. Two things keep it that way: the Cloudflare Cache Rule in
        // docs/LAUNCH_EDGE_OFFLOAD.md §4 bypasses `/api/*` at highest priority,
        // and this note. If you ever add an authenticated image/font endpoint
        // under `/api/`, scope this rule to exclude it rather than assuming the
        // edge rule alone will save you — browsers cache too.
        source: '/:path*.(svg|ico|png|jpg|jpeg|webp|woff|woff2|ttf)',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' },
        ],
      },
      {
        // Allow the worker to control scope "/". The policy script and the
        // legacy shim must not be cached, or an old worker keeps winning
        // the update check.
        source: '/sw.js',
        headers: [
          { key: 'Service-Worker-Allowed', value: '/' },
          { key: 'Cache-Control', value: 'no-cache' },
        ],
      },
      {
        source: '/service-worker.js',
        headers: [
          { key: 'Service-Worker-Allowed', value: '/' },
          { key: 'Cache-Control', value: 'no-cache' },
        ],
      },
      {
        source: '/sw-policy.js',
        headers: [{ key: 'Cache-Control', value: 'no-cache' }],
      },
      {
        // Clickjacking: DENY everywhere except the Unity WebGL player paths,
        // which /lenses/world iframes same-origin. `/(.*)` used to set DENY
        // globally and that refused the embed even from the world lens.
        // /unity-client/ (the Unity living world) is the carve-out.
        // The Word panel (word/taskpane.html) is framed by Word on the web; its CSP names who may.
        source: '/((?!unity-client/|runner/frame\\.html$|word/taskpane\\.html$).*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
      {
        // The chat box for client websites: any site may load it, and an hour is the longest an old copy lives.
        source: '/embed/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=3600' },
          { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
        ],
      },
      {
        // CC-SBX-03: the isolated runner frame is iframed by the Code lens
        // (same origin). Its CSP also says frame-ancestors 'self'.
        source: '/runner/frame.html',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'Cache-Control', value: 'no-cache' },
        ],
      },
      {
        source: '/unity-client/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
      {
        // Vendored Pyodide runtime. The path carries the pinned version and the files are
        // SHA-256-verified at vendor time, so they are immutable. .wasm must be served as
        // application/wasm for WebAssembly streaming instantiation.
        source: '/pyodide/:path*',
        headers: [
          { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
          // CC-SBX-03: the isolated runner frame has origin "null", so its Pyodide
          // fetches are cross-origin and need CORS. These are public, immutable,
          // credential-free files; '*' grants no cookie access.
          { key: 'Access-Control-Allow-Origin', value: '*' },
        ],
      },
      {
        source: '/pyodide/:path*.wasm',
        headers: [
          { key: 'Content-Type', value: 'application/wasm' },
        ],
      },
      {
        // Unity compresses *.unityweb at export time (gzip today, Brotli
        // when UNITY_WEBGL_COMPRESSION=brotli). The browser must see the
        // matching Content-Encoding (or Unity's decompressionFallback,
        // which the index route also injects). Without this,
        // createUnityInstance treats compressed bytes as wasm and the
        // canvas stays black.
        source: '/unity-client/Build/:file*.unityweb',
        headers: [
          { key: 'Content-Encoding', value: UNITYWEB_CONTENT_ENCODING },
          { key: 'Content-Type', value: 'application/octet-stream' },
        ],
      },
    ];
  },
  turbopack: {
    root: __dirname,
  },
  typescript: {
    // Keep strict checks by default; allow CI Docker build to opt out explicitly.
    ignoreBuildErrors: process.env.CI_SKIP_TYPECHECK === '1',
  },
  // Next.js 16 removed build-time ESLint integration entirely (the `eslint`
  // key here is now silently ignored with an "Unrecognized key(s)" warning —
  // confirmed via a real `next build` run). The CI_SKIP_LINT_IN_BUILD gate
  // it implemented did nothing under Next 15 either in a way that mattered
  // here: `.github/workflows/ci.yml` already runs `npm run lint` as its own
  // independent step, not relying on next build's internal ESLint pass, so
  // removing this dead config changes no real CI coverage.
  // Proxy API and socket requests to the backend server in production.
  //
  // Topology note (audit 2026-07-27 — reconciles an apparent contradiction
  // with docs/DEPLOYMENT_TOPOLOGY.md, which was never actually wrong, just
  // describing a DIFFERENT one of this repo's two real topologies):
  //   - BARE METAL (pm2/startup.sh, the current primary A40 target — no
  //     nginx container at all): a `cloudflared` binary on the host tunnels
  //     directly to this frontend on :3000 (infra/cloudflare/cloudflared.yml.example's
  //     "BARE METAL" block). Its ingress rules already route /api/*,
  //     /socket.io/*, and /godot-ws straight to the backend on :5050 at the
  //     edge (one hop, avoids double-proxying and keeps TRUST_PROXY hop-count
  //     correct) — so THESE rewrites mostly serve local `next dev`/`next start`
  //     without a tunnel, or as a safety net for any request that reaches
  //     the frontend anyway.
  //   - DOCKER COMPOSE (nginx service in docker-compose.yml, matches
  //     docs/DEPLOYMENT_TOPOLOGY.md's diagram): nginx terminates 80/443 and
  //     does its own reverse-proxying (nginx/conf.d/default.conf) to both
  //     frontend :3000 and backend :5050; an optional Cloudflare tunnel in
  //     that mode points at nginx, not directly at this frontend.
  // Both topologies are real and coexist in the repo; this file's rewrites
  // are harmless in either since they forward to the same BACKEND_URL.
  async redirects() {
    return [
      { source: '/signup', destination: '/register', permanent: true },
      { source: '/conkay', destination: '/lenses/chat?mode=conkay', permanent: false },
      { source: '/chat', destination: '/lenses/chat', permanent: false },
      { source: '/dashboard', destination: '/hub', permanent: false },
      { source: '/marketplace', destination: '/lenses/marketplace', permanent: false },
      { source: '/world', destination: '/lenses/world', permanent: false },
      { source: '/graph', destination: '/lenses/graph', permanent: false },
      { source: '/hermes', destination: '/agents', permanent: false },
      { source: '/dila', destination: '/agents', permanent: false },
      { source: '/lenses', destination: '/hub', permanent: false },
      // tabLabel slugs from lib/lens-registry.ts (redirectsForTabLabels).
      // permanent → 308. Kept in lockstep by tests/lib/lens-tab-redirects.test.ts.
      { source: '/lenses/anonymous', destination: '/lenses/anon', permanent: true },
      { source: '/lenses/concordia-world-ledger-game-world', destination: '/lenses/ledger', permanent: true },
      { source: '/lenses/ecosystem', destination: '/lenses/eco', permanent: true },
      { source: '/lenses/entities', destination: '/lenses/entity', permanent: true },
      { source: '/lenses/governance', destination: '/lenses/council', permanent: true },
      { source: '/lenses/next-bets', destination: '/lenses/strategic-adds', permanent: true },
      { source: '/lenses/quality', destination: '/lenses/code-quality', permanent: true },
      { source: '/lenses/simulation', destination: '/lenses/sim', permanent: true },
      { source: '/lenses/study', destination: '/lenses/srs', permanent: true },
      { source: '/lenses/threads', destination: '/lenses/thread', permanent: true },
      { source: '/lenses/visuals', destination: '/lenses/fractal', permanent: true },
    ];
  },
  async rewrites() {
    const backendUrl = process.env.BACKEND_URL || 'http://127.0.0.1:5050';
    return [
      {
        source: '/api/:path*',
        destination: `${backendUrl}/api/:path*`,
      },
      // HTTP/engine.io polling only. Next 16 `next dest` (launchd) does not
      // proxy WebSocket upgrades; browser sockets use same-origin + polling
      // first (lib/realtime/socket.ts). Production custom server is
      // server-proxy.js which DOES upgrade /socket.io, /unity-ws, and
      // /godot-ws to :5050.
      {
        source: '/socket.io',
        destination: `${backendUrl}/socket.io/`,
      },
      {
        source: '/socket.io/:path*',
        destination: `${backendUrl}/socket.io/:path*`,
      },
      {
        source: '/.well-known/concord-receipt-keys.json',
        destination: `${backendUrl}/.well-known/concord-receipt-keys.json`,
      },
      {
        source: '/health',
        destination: `${backendUrl}/health`,
      },
      {
        source: '/ready',
        destination: `${backendUrl}/ready`,
      },
    ];
  },
  // WebXR opts for AR lens + force-resolve react to the package.json
  // version (18.3.1). Without this alias, Next 15.5 substitutes its
  // bundled React 19 in app-pages-browser chunks, which breaks
  // @react-three/fiber v8 (react-reconciler reaches into 18.x's
  // __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED.ReactCurrentOwner
  // — gone in React 19, throws TypeError on every R3F mount).
  webpack: (config, { isServer, dev }) => {
    // Pyodide vendoring gate (GB-0736; see ensurePyodideVendoredForBuild
    // below): production builds only — `next dev` is covered by the
    // predev --soft hook — and once per process (this hook runs for the
    // client and server compilers). Runs before compilation, ahead of
    // the standalone output's public/ copy.
    if (!dev) {
      ensurePyodideVendoredForBuild();
    }
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        net: false,
        tls: false,
      };
    }
    // three.js's experimental WebGPU renderer (lazy-loaded in ConcordiaScene
    // only when the user opts in via localStorage 'concordia:renderer'='webgpu')
    // uses top-level await. The experiment enables the TLA syntax.
    config.experiments = { ...config.experiments, topLevelAwait: true };
    // Suppress two known-harmless THIRD-PARTY build warnings (not code defects):
    //  • three.js's opt-in WebGPU renderer uses top-level await; webpack's
    //    down-level note ("target may not support async/await") is cosmetic on
    //    the modern browser target and the path is default-OFF.
    //  • @opentelemetry/instrumentation (pulled in via @sentry/node) uses a
    //    dynamic require for auto-instrumentation — the classic "Critical
    //    dependency: the request of a dependency is an expression" warning,
    //    harmless by design.
    config.ignoreWarnings = [
      ...(config.ignoreWarnings || []),
      { module: /three[\\/]examples[\\/]jsm[\\/](capabilities[\\/]WebGPU|renderers[\\/]webgpu)/ },
      { module: /@opentelemetry[\\/]instrumentation/ },
    ];
    return config;
  },
};

// Wrap with Sentry only when actually configured. Without SENTRY_DSN +
// SENTRY_ORG the tunnelRoute /monitoring/* rewrite injects script
// references that hit a redirect (Sentry CDN behaviour) and Chromium
// refuses to follow redirects for <script src> with the default CSP.
// That surfaces as a "Failed to load resource: 404" + "The script
// resource is behind a redirect, which is disallowed." console error
// on every page in dev / unconfigured environments. Skipping
// withSentryConfig when DSN isn't set removes the spurious script
// load entirely; production deployments that set NEXT_PUBLIC_SENTRY_DSN
// (and SENTRY_ORG/SENTRY_PROJECT for source maps) still get the full
// integration.
const sentryDsnConfigured = !!(process.env.NEXT_PUBLIC_SENTRY_DSN && process.env.SENTRY_ORG);

// Pyodide vendoring gate (PR #1707, GB-0736). The Code lens's Python
// runtime is vendored into public/pyodide/ by scripts/vendor-pyodide.mjs,
// but that step was wired only as npm pre-hooks (prebuild/predev) — and a
// build that runs `npx next build` directly, as the deploy lane's does,
// never fires npm lifecycle hooks, so the runtime shipped silently
// absent (public/pyodide/ is gitignored; nothing downstream noticed).
// The gate therefore runs scripts/ensure-pyodide.mjs from this config's
// generateBuildId hook on production builds (bundler-independent — the
// webpack hook alone is skipped under Turbopack): check → vendor →
// re-check. If the runtime cannot be vendored and verified, the build
// FAILS with the remedy named — a warn-and-proceed build would repeat
// the silent-ship failure. A network-less sandbox can opt out explicitly
// with CONCORD_PYODIDE_VENDOR_SKIP=1; the skip is logged loudly, never
// silent, and the runner then honestly reports "runtime unavailable".
//
// The export stays the plain config OBJECT (the Sentry-wrapped ternary
// below): tests/lib/lens-tab-redirects.test.ts require()s this module
// and calls .redirects() on it, so a function-form export would break
// that suite. The generateBuildId hook (plus the webpack hook, kept as a
// belt-and-braces second trigger under `next build --webpack`) is the
// build-time trigger that keeps the object shape intact.
let pyodideGateRan = false;
function ensurePyodideVendoredForBuild() {
  // Once per process: both the generateBuildId and webpack triggers call this.
  if (pyodideGateRan) return;
  pyodideGateRan = true;
  if (process.env.CONCORD_PYODIDE_VENDOR_SKIP === "1") {
    console.warn(
      "[next.config] WARNING: CONCORD_PYODIDE_VENDOR_SKIP=1 — skipping the Pyodide vendoring step and check. " +
        "This build may ship without the Code lens's Python runtime (public/pyodide/); the runner will report \"runtime unavailable\".",
    );
    return;
  }
  const result = spawnSync(process.execPath, [path.join(__dirname, "scripts", "ensure-pyodide.mjs")], {
    stdio: "inherit",
  });
  if (result.error) {
    throw new Error(`[next.config] could not run scripts/ensure-pyodide.mjs: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      "[next.config] Pyodide vendoring failed or the runtime is not verified under public/pyodide/ — " +
        "the Code lens's Python runner would ship broken. Run `npm run vendor:pyodide` (needs network access " +
        "to github.com) and rebuild. To build anyway in a network-less sandbox, set CONCORD_PYODIDE_VENDOR_SKIP=1.",
    );
  }
}

module.exports = sentryDsnConfigured
  ? withSentryConfig(nextConfig, {
      silent: true,
      org: process.env.SENTRY_ORG || "",
      project: process.env.SENTRY_PROJECT || "concord-frontend",
      disableLogger: true,
      tunnelRoute: "/monitoring",
      hideSourceMaps: true,
      widenClientFileUpload: false,
    })
  : nextConfig;
