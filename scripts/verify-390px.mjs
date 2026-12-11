#!/usr/bin/env node
/**
 * scripts/verify-390px.mjs — Permanent 390px phone-width verification harness.
 *
 * SINGLE HOME: this file (plus verify-390px-README.md beside it) is the one
 * place the 390px checks live. Do not copy it elsewhere; extend it here.
 * It is part of the Concord verification harness, in the repo's scripts/
 * area next to the lens-proof-*.mjs proofs, and follows their conventions
 * (real Chromium via Playwright, real routes, screenshots as evidence).
 *
 * WHAT IT DOES
 *   Opens the live site (default https://concord-os.org) at an EXACT
 *   390x844 phone viewport and runs a ticket's checks against the real
 *   rendered page: control visibility, tappability (no click — the centre
 *   point must hit the control itself, not a covering element), and whether
 *   fixed bottom controls overlap page content (footer links, Linked
 *   providers, etc.) when scrolled to the bottom.
 *
 * READ-ONLY: it never clicks, types, submits, or writes anything to the
 * site. Scrolling and measuring only. A "tappable" verdict is proven by
 * geometry (elementFromPoint), not by pressing the control.
 *
 * USAGE
 *   node scripts/verify-390px.mjs --ticket FIX-settings-002
 *   node scripts/verify-390px.mjs --ticket FIX-astronomy-006 --base https://concord-os.org
 *   node scripts/verify-390px.mjs --ticket FIX-settings-002 --storage-state /path/to/state.json
 *   node scripts/verify-390px.mjs --ticket FIX-settings-002 --out /tmp/run1
 *   node scripts/verify-390px.mjs --list
 *
 * OPTIONS
 *   --ticket <id>          Ticket id from the TICKETS registry below (required unless --list).
 *   --lens <domain>        Override the registry lens (default: registry value).
 *   --base <url>           Site base (default https://concord-os.org).
 *   --storage-state <path> Playwright storageState JSON from a signed-in
 *                          browser session. Needed for lenses that redirect
 *                          signed-out visitors to /login. The file lives
 *                          OUTSIDE the repo, is never committed, and its
 *                          contents are never printed or logged.
 *   --out <dir>            Report + screenshot dir (default
 *                          ~/.zuko/lens-northstar/proof/390px/<ticket>-<stamp>/).
 *   --width/--height       Viewport (default 390x844).
 *   --headed               Show the browser window (default headless).
 *   --list                 List registered tickets and exit.
 *
 * ADDING A TICKET: add one entry to TICKETS (lens, path, checks, notes).
 * Checks are named functions in CHECKS; a ticket lists the ones it needs.
 * If a ticket needs a new kind of measurement, add a CHECKS function —
 * do not fork this file.
 *
 * VERDICTS
 *   REPRODUCES        At least one check failed: a named control is hidden,
 *                     covered, or overlapped at 390px.
 *   DOES-NOT-REPRODUCE Every check passed at 390px.
 *   BLOCKED           The page could not be exercised (e.g. signed-out
 *                     redirect to /login with no --storage-state, or the
 *                     lens did not load). Reason is in the report.
 *   Exit code: 0 verdict reached, 2 blocked, 1 script error.
 *
 * SESSION NOTE (2026-12-08): the cloud browser's signed-in Tester session
 * lives in the leased browser VM, not on this VM — no Chromium profile on
 * this VM holds concord-os.org cookies (searched ~/.config, ~/.cache,
 * /tmp, ~/workspace, ~/concord). Until a storage-state export path exists
 * for that session, authenticated lenses run BLOCKED without
 * --storage-state. Do NOT work around this by guessing passwords or
 * trying other accounts; supply a storage state or leave it BLOCKED.
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const SCRIPT_VERSION = '1.4.3';
const DEFAULT_BASE = 'https://concord-os.org';
const DEFAULT_WIDTH = 390;
const DEFAULT_HEIGHT = 844;

// ---------------------------------------------------------------------------
// Ticket registry — one entry per 390px ticket. settings-002 was the first.
// ---------------------------------------------------------------------------
const TICKETS = {
  'FIX-settings-002': {
    lens: 'settings',
    path: '/lenses/settings',
    title: 'Settings: Review CTA + Help button vs footer / Linked providers at 390px',
    checks: ['viewport', 'review-cta', 'help-button', 'footer-overlap'],
    notes:
      'Premise (B7): Review button + Help control sit in a 64-108px band above the ' +
      'viewport bottom while the shell reserves only 64px bottom padding; footer ' +
      'links and Linked providers sit in that band.',
  },
  'FIX-mining-010': {
    lens: 'mining',
    path: '/lenses/mining',
    title: 'Mining: view horizontally clipped and sideways-scrollable at 390px',
    checks: ['viewport', 'horizontal-overflow'],
    notes:
      'Premise (fix_tickets.jsonl): panel navigation and content fit the 390-wide ' +
      'viewport, or overflow is clearly contained without clipping primary controls. ' +
      'Fix 99ae62a5d (muse-b3): frame root gained overflow-x-clip; strip half cured by ' +
      'the landed shell genus c86910c5c (strip scrolls internally, active pill kept in view). ' +
      'Status FIXED_PENDING_VERIFY — this run is the re-walk.',
  },
  'FIX-astronomy-006': {
    lens: 'astronomy',
    path: '/lenses/astronomy',
    title: 'Astronomy: tab strips overflow, header clipped, Log FAB overlaps list, cramped fields at 390px',
    checks: ['viewport', 'horizontal-overflow', 'log-fab', 'target-fields'],
    notes:
      'Premise (fix-list row 1661, FPV bdd52fb6e, RCA-mobile-clip-fab): 390x844 ' +
      'Sky Chart + Observing Log Targets — tab strips overflow and clip, header ' +
      'cramped, floating "+ Log an observation" overlaps the target list, Add ' +
      'target fields cramped. Expected: tabs reachable with cue; FAB clear of ' +
      'list; usable form fields. B4 declared-basis split (dossier 4280, 2026-12-03) ' +
      'graded the desktop legs live; the 390px leg is graded here. The tab-strip ' +
      'and header legs are graded by the generic horizontal-overflow check ' +
      '(contained scroll = reachable, clip/hidden = unreachable); footer-overlap ' +
      'is not listed — it is the settings-002 shared-shell leg, not this premise.',
  },
  'FIX-manufacturing-001': {
    lens: 'manufacturing',
    path: '/lenses/manufacturing',
    title: 'Manufacturing: OEE Board table parent overflow hidden, Delete clipped at 390px',
    checks: ['viewport', 'horizontal-overflow'],
    notes:
      'Premise (fix-list FPV 4b78317fc, RCA-mobile-table-tap-fab): 390x844 ' +
      'Gantt/Lot/Maintenance/WIP/OEE Board tables clip right columns (End, Kind, Delete, OEE) ' +
      'with no scroll cue; ~8px text in Maintenance. B9 note-led SPLIT (dossier 7325, 2026-12-06) ' +
      'narrows it: Gantt/Lot/Maintenance/WIP tables scroll and Maintenance text is 14px; ' +
      'the OEE Board table parent is overflow hidden (scrollW 403 / clientW 356), the Delete head ' +
      'sits 353-420 against the parent edge 374, wheel and drag leave scrollLeft at 0 in two methods. ' +
      'Graded by the generic horizontal-overflow check (clip without a scrollable container = fail). ' +
      'Needs a signed-in session (member lens) — runs BLOCKED without --storage-state.',
  },
  'FIX-housing-008': {
    lens: 'housing',
    path: '/lenses/housing',
    title: 'Housing: Claim & build FAB covers Bedroom place controls; tabs clipped at 390px',
    checks: ['viewport', 'horizontal-overflow', 'fab-overlap'],
    fab: 'Claim & build',
    watch: [
      { label: 'bedroom-place-button', text: '^place$' },
    ],
    notes:
      'Premise (Review 4 re-grade 2026-12-05, B7 house-state at 390x844): the ' +
      'name/tag leg passes, but the Claim & build FAB overlaps the Bedroom ' +
      'place button at scroll end with its centre not hittable, and no scroll ' +
      'position leaves that control clear. Desktop re-walk 2026-12-08 passes ' +
      'every leg (name/tag separated ~50px; place controls hittable; FAB far ' +
      'below). The Real Estate Search homes FAB vs Desk/World tabs leg is ' +
      'adjacent texture (desktop passes); it lives on /lenses/realestate and ' +
      'is not graded by this entry. Needs a signed-in run with a claimed ' +
      'house (Tester "My House") for the Bedroom leg — signed-out the place ' +
      'button is not rendered and fab-overlap blocks.',
  },
  'FIX-inheritance-009': {
    lens: 'inheritance',
    path: '/lenses/inheritance',
    title: 'Inheritance: probate timeline labels overlap/clip; Add a beneficiary FAB obscures Intestacy table and remainder at 390px',
    checks: ['viewport', 'horizontal-overflow', 'fab-overlap'],
    fab: 'Add a beneficiary',
    watch: [
      { label: 'intestacy-table', text: 'If survived by' },
      { label: 'remainder', text: 'Unallocated remainder' },
    ],
    notes:
      'Premise (Review 4 re-grade 2026-12-05, B7 probate-events-state at ' +
      '390x844): remainder passes, no label-label overlaps, but a long ' +
      'timeline event label measures 400px wide centred at -5 to 395, ' +
      'clipped 5px at each viewport edge. Adjacent texture: the Add a ' +
      'beneficiary FAB overlaps the Intestacy Reference table at rest and ' +
      'scroll end. Desktop re-walk 2026-12-08: labels overlap at desktop ' +
      'too (stacked labels, garbled selection); table and remainder clear ' +
      'the FAB at desktop. The timeline-label clip leg is graded by ' +
      'horizontal-overflow (label extends beyond the viewport); the FAB ' +
      'legs by fab-overlap. The Intestacy table renders only after a state ' +
      'lookup, so the table watch needs a signed-in run with lookup state ' +
      '(Tester, California result) — signed-out it blocks.',
  },
  'FIX-council-005': {
    lens: 'council',
    path: '/lenses/council',
    title: 'Council: horizontal overflow; fixed bottom nav and floating buttons overlap content and intercept taps at 390px',
    checks: ['viewport', 'horizontal-overflow', 'fixed-nav-overlap'],
    notes:
      'Premise (fix-list row 219, FPV bdd52fb6e, RCA-mobile-clip-fab): 390x844 ' +
      'Council, open a proposal detail — horizontal overflow, fixed bottom ' +
      'nav and floating buttons overlap content and intercept taps. Expected: ' +
      'no overflow; content clear of fixed nav. Fix: fixed corner actions ' +
      'sit above the bottom nav (safe-area offset) and tablists scroll ' +
      'instead of clipping. B4 declared-basis split (dossier 4292, 2026-12-03) ' +
      'graded the desktop legs live and NAMED-OWED the live 390px leg. The ' +
      'proposal-detail leg needs a click into a proposal, which the harness ' +
      'never does — it is not graded here; the list view is. footer-overlap ' +
      'is not listed — it is the settings-002 shared-shell leg, not this premise.',
  },
  'FIX-debate-006': {
    lens: 'debate',
    path: '/lenses/debate',
    title: 'Debate: lens row clipped; floating Open the floor overlaps content and bottom nav at 390px',
    checks: ['viewport', 'horizontal-overflow', 'fixed-nav-overlap'],
    notes:
      'Premise (fix-list row 1766, FPV bdd52fb6e, RCA-mobile-clip-fab): 390x844 ' +
      'Debate Floor empty — lens row clipped, floating Open the floor ' +
      'overlaps content and the bottom nav. Expected: lens row reachable ' +
      'with cue; FAB clear of metrics and bottom nav. Fix: fixed corner ' +
      'actions sit above the bottom nav (safe-area offset) and tablists ' +
      'scroll instead of clipping. B4 declared-basis split (dossier 4260, ' +
      '2026-12-03) graded the desktop legs live and NAMED-OWED the live ' +
      '390px leg. The lens-row leg is graded by horizontal-overflow ' +
      '(contained scroll = reachable, clip/hidden = unreachable); the FAB ' +
      'legs by fixed-nav-overlap (tappable, intercepts nothing, clear of ' +
      'the nav). Overlap with non-interactive metrics text is recorded, ' +
      'not failed, per the harness convention. The walker vision ' +
      'MATCHES_EXPECTED conf 1.00 does not govern. The Floor is empty in ' +
      'the repro, so the signed-out run grades the empty Floor; a ' +
      'populated Floor needs a signed-in run.',
  },
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--list') out.list = true;
    else if (a === '--headed') out.headed = true;
    else if (a.startsWith('--')) {
      const key = a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      out[key] = argv[++i];
    }
  }
  return out;
}

function stamp() {
  return new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
}

// ---------------------------------------------------------------------------
// Egress — localhost forward proxy for the VM's MITM egress proxy.
//
// Why this exists (verified 2026-12-08 with eight probes): the VM reaches
// the internet only through the HTTPS_PROXY env proxy, which (a) MITMs TLS
// with the "Hatch Sandbox Egress CA" (curl trusts it via the system store;
// Chromium does not — see ignoreHTTPSErrors below), and (b) accepts
// CONNECTs forwarded by Node but rejects byte-identical CONNECTs sent by
// Chromium directly (ERR_TUNNEL_CONNECTION_FAILED in every direct mode:
// hostname, IPv6 literal, with/without auth, with/without
// ignoreHTTPSErrors). The proven route is a localhost tee: Chromium talks
// CONNECT to 127.0.0.1, Node forwards the bytes to the real proxy, the
// proxy answers 200, and the TLS tunnel pipes through. curl confirms the
// proxy accepts unauthenticated CONNECT; when env credentials exist the
// tee adds Proxy-Authorization preemptively (the way curl does).
//
// The tee binds 127.0.0.1 only, lives for one run, forwards only to the
// configured egress proxy, and never logs request contents or credentials.
// ---------------------------------------------------------------------------
import http from 'node:http';
import net from 'node:net';

async function startEgressForwardProxy(envProxy) {
  const auth =
    envProxy.username || envProxy.password
      ? `Basic ${Buffer.from(`${decodeURIComponent(envProxy.username || '')}:${decodeURIComponent(envProxy.password || '')}`).toString('base64')}`
      : null;
  const server = http.createServer();
  server.on('connect', (req, clientSocket) => {
    const upstream = net.connect(envProxy.port, envProxy.hostname, () => {
      let head = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
      const headers = { ...req.headers };
      if (auth && !headers['proxy-authorization']) headers['proxy-authorization'] = auth;
      for (const [k, v] of Object.entries(headers)) head += `${k}: ${v}\r\n`;
      head += '\r\n';
      upstream.write(head);
    });
    upstream.on('data', function onFirst(chunk) {
      upstream.removeListener('data', onFirst);
      clientSocket.write(chunk);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    upstream.on('error', () => clientSocket.destroy());
    clientSocket.on('error', () => upstream.destroy());
  });
  server.on('request', (req, res) => {
    // Plain-http (non-CONNECT) requests, forwarded to the egress proxy as a
    // proxy-style request (absolute URI). Rare for this harness (https only),
    // but a stray http:// redirect must not hang the run.
    const headers = { ...req.headers };
    if (auth && !headers['proxy-authorization']) headers['proxy-authorization'] = auth;
    const upstream = http.request(
      { host: envProxy.hostname, port: envProxy.port, method: req.method, path: req.url, headers },
      (upRes) => {
        res.writeHead(upRes.statusCode, upRes.headers);
        upRes.pipe(res);
      },
    );
    upstream.on('error', () => res.destroy());
    req.pipe(upstream);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, port: server.address().port };
}

function resolveProxy(base) {
  const raw = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (!raw) return undefined;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return undefined;
  }
  const host = new URL(base).hostname;
  const noProxy = (process.env.NO_PROXY || process.env.no_proxy || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (noProxy.some((p) => p === '*' || host === p || host.endsWith(p.replace(/^\./, '')))) return undefined;
  const proxy = { hostname: u.hostname, port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80) };
  if (u.username) proxy.username = u.username; // still percent-encoded; decoded only where used
  if (u.password) proxy.password = u.password;
  if (noProxy.length) proxy.bypass = noProxy.join(',');
  return proxy;
}

function resolveChromiumExecutable() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH && fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_PATH)) {
    return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  }
  const cache = path.join(os.homedir(), '.cache', 'ms-playwright');
  const candidates = [];
  if (fs.existsSync(cache)) {
    for (const dir of fs.readdirSync(cache)) {
      if (!dir.startsWith('chromium-')) continue;
      for (const sub of ['chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
        const p = path.join(cache, dir, sub);
        if (fs.existsSync(p)) candidates.push(p);
      }
    }
  }
  candidates.sort().reverse(); // newest revision first
  return candidates[0] || undefined; // undefined => Playwright's own lookup / channel
}

async function rectsOverlap(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function intersectRect(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.width, b.x + b.width) - x;
  const h = Math.min(a.y + a.height, b.y + b.height) - y;
  if (w <= 0 || h <= 0) return null;
  return { x, y, width: w, height: h };
}

// ---------------------------------------------------------------------------
// Checks — each returns { name, status: 'pass'|'fail'|'blocked', detail, evidence }
// ---------------------------------------------------------------------------
const CHECKS = {
  async viewport(page, t) {
    const m = await page.evaluate(() => ({
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      devicePixelRatio: window.devicePixelRatio,
    }));
    const ok = m.innerWidth === t.width;
    return {
      name: 'viewport',
      status: ok ? 'pass' : 'fail',
      detail: `measured viewport ${m.innerWidth}x${m.innerHeight} css px (expected width ${t.width}), devicePixelRatio ${m.devicePixelRatio}`,
      evidence: m,
    };
  },

  // Shared probe: is a fixed control visible, enabled, and actually hittable
  // at its centre point (i.e. nothing covers it)? No click is performed.
  // Some controls render twice (e.g. a hidden desktop-rail twin plus the
  // floating mobile launcher) — probe the first VISIBLE instance, not
  // merely the first match.
  async probeControl(page, selector, label) {
    const loc = page.locator(selector);
    const count = await loc.count();
    if (count === 0) {
      return { name: label, status: 'fail', detail: `${label}: no element matches ${selector}`, evidence: { selector, count: 0 } };
    }
    let target = null;
    let targetIndex = 0;
    let visibleCount = 0;
    for (let i = 0; i < count; i++) {
      const cand = loc.nth(i);
      if (await cand.isVisible().catch(() => false)) {
        visibleCount++;
        if (!target) {
          target = cand;
          targetIndex = i;
        }
      }
    }
    if (!target) {
      return { name: label, status: 'fail', detail: `${label}: ${count} element(s) match ${selector} but none is visible at 390px`, evidence: { selector, count, visibleCount: 0 } };
    }
    const visible = true;
    const enabled = await target.isEnabled().catch(() => false);
    const box = await target.boundingBox().catch(() => null);
    if (!box) {
      return { name: label, status: 'fail', detail: `${label}: visible instance has no bounding box`, evidence: { selector, visible } };
    }
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const hit = await page.evaluate(
      ({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        if (!el) return { hit: null, tag: null };
        const labelled =
          el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('data-testid') || el.textContent?.trim().slice(0, 40) || '';
        return { hit: el.tagName.toLowerCase(), labelled, cls: String(el.className || '').slice(0, 80) };
      },
      { x: cx, y: cy },
    );
    // Hittable if the topmost element at the centre IS the control or one of
    // its descendants (icon span inside the button, etc.). Match by the
    // visible instance's index, not the first match (twins exist).
    const selfHit = await page.evaluate(
      ({ selector, index, x, y }) => {
        const el = document.elementFromPoint(x, y);
        if (!el) return false;
        const ctrl = document.querySelectorAll(selector)[index];
        return !!ctrl && (ctrl === el || ctrl.contains(el));
      },
      { selector, index: targetIndex, x: cx, y: cy },
    );
    const detail =
      `${label}: ${count} match(es), ${visibleCount} visible — probed instance ${targetIndex}: rect x=${Math.round(box.x)} y=${Math.round(box.y)} w=${Math.round(box.width)} h=${Math.round(box.height)} ` +
      `(bottom ${Math.round(box.y + box.height)} of viewport ${await page.evaluate(() => window.innerHeight)}), ` +
      `visible=${visible} enabled=${enabled} centre-point hits <${hit.hit}> (${hit.labelled || 'no label'}) — ` +
      (selfHit ? 'control itself is on top (tappable)' : 'COVERED by another element (not tappable)');
    return {
      name: label,
      status: visible && enabled && selfHit ? 'pass' : 'fail',
      detail,
      evidence: { selector, box, visible, enabled, centreHit: hit, selfHit, matches: count, visibleMatches: visibleCount },
    };
  },

  async 'review-cta'(page) {
    // Settings NorthStarFrame CTA: button[data-testid="north-star-cta"], aria-label "Review".
    return CHECKS.probeControl(page, '[data-testid="north-star-cta"]', 'review-cta');
  },

  async 'help-button'(page) {
    // Global HelpButton launcher: button[aria-label="Help and feedback"], fixed bottom-right, below lg.
    return CHECKS.probeControl(page, 'button[aria-label="Help and feedback"]', 'help-button');
  },

  async 'footer-overlap'(page) {
    // Scroll to the very bottom, then check whether the fixed Review CTA /
    // Help button overlap page content that lives at the bottom of the
    // document (footer links, "Linked sign-in providers" row), and which
    // element is on top at the overlap point.
    // The shell is 100dvh: the window never scrolls; #main-content is the
    // scroll container. window.scrollTo is a no-op here (fixed 2026-12-08:
    // the footer-overlap check measured the viewport top, not the bottom).
    await page.evaluate(() => {
      const m = document.querySelector('#main-content');
      if (m) m.scrollTo(0, m.scrollHeight);
      else window.scrollTo(0, document.body.scrollHeight);
    });
    await page.waitForTimeout(800);
    const vh = await page.evaluate(() => window.innerHeight);

    const fixed = {};
    for (const [key, selector] of Object.entries({
      reviewCta: '[data-testid="north-star-cta"]',
      helpButton: 'button[aria-label="Help and feedback"]',
    })) {
      const loc = page.locator(selector).first();
      if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
        fixed[key] = await loc.boundingBox().catch(() => null);
      }
    }

    // Bottom-of-document content: the Linked providers heading and any
    // footer/nav links whose rects fall in the document's last 200px.
    const bottomContent = await page.evaluate(() => {
      // Same 100dvh-shell note as the scroll above: positions are relative
      // to #main-content's scroll, not the window's (window.scrollY is 0).
      const scroller = document.querySelector('#main-content');
      const scrollTop = scroller ? scroller.scrollTop : window.scrollY;
      const docBottom = scroller ? scroller.scrollHeight : document.body.scrollHeight;
      const items = [];
      // Fixed-position elements do not move with scroll: their viewport
      // rects must NOT be shifted by scrollY, and they are controls, not
      // page content. Skip them (and their descendants) here, or the fixed
      // CTA "overlaps itself" — a false positive seen in the first run.
      const isFixed = (el) => {
        let n = el;
        while (n && n !== document.body) {
          if (getComputedStyle(n).position === 'fixed') return true;
          n = n.parentElement;
        }
        return false;
      };
      const linked = Array.from(document.querySelectorAll('*')).find(
        (el) => el.children.length === 0 && !isFixed(el) && /Linked sign-in providers/i.test(el.textContent || ''),
      );
      if (linked) {
        const r = linked.getBoundingClientRect();
        items.push({ kind: 'linked-providers-heading', text: (linked.textContent || '').trim().slice(0, 60), rect: { x: r.x, y: r.y + scrollTop, width: r.width, height: r.height } });
      }
      const footer = document.querySelector('footer');
      if (footer && !isFixed(footer)) {
        for (const a of footer.querySelectorAll('a')) {
          if (isFixed(a)) continue;
          const r = a.getBoundingClientRect();
          if (r.height === 0) continue;
          items.push({ kind: 'footer-link', text: (a.textContent || '').trim().slice(0, 60), rect: { x: r.x, y: r.y + scrollTop, width: r.width, height: r.height } });
        }
      }
      // Any other visible link/text in the document's last 200px.
      for (const a of document.querySelectorAll('a, button')) {
        if (isFixed(a)) continue;
        const r = a.getBoundingClientRect();
        if (r.height === 0) continue;
        const absTop = r.y + scrollTop;
        if (absTop + r.height > docBottom - 200 && absTop < docBottom) {
          const text = (a.textContent || '').trim().slice(0, 60);
          if (text && !items.some((i) => i.text === text && i.kind === (a.tagName === 'A' ? 'footer-link' : 'bottom-button'))) {
            items.push({ kind: a.tagName === 'A' ? 'bottom-link' : 'bottom-button', text, rect: { x: r.x, y: absTop, width: r.width, height: r.height } });
          }
        }
      }
      return { docBottom, viewportHeight: window.innerHeight, scrollY: scrollTop, items };
    });

    // Fixed controls are positioned relative to the viewport; convert the
    // bottom content rects (document coords) to viewport coords at the
    // current scroll position to test overlap.
    const overlaps = [];
    for (const item of bottomContent.items) {
      const viewRect = {
        x: item.rect.x,
        y: item.rect.y - bottomContent.scrollY,
        width: item.rect.width,
        height: item.rect.height,
      };
      if (viewRect.y + viewRect.height < 0 || viewRect.y > vh) continue; // not on screen
      for (const [ctrl, frect] of Object.entries(fixed)) {
        if (!frect) continue;
        const inter = intersectRect(viewRect, frect);
        if (inter) {
          const cx = inter.x + inter.width / 2;
          const cy = inter.y + inter.height / 2;
          const top = await page.evaluate(
            ({ x, y }) => {
              const el = document.elementFromPoint(x, y);
              return el ? { tag: el.tagName.toLowerCase(), label: (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().slice(0, 50) } : null;
            },
            { x: cx, y: cy },
          );
          overlaps.push({ control: ctrl, content: item.kind, text: item.text, overlap: inter, topmostAtOverlap: top });
        }
      }
    }

    const detail =
      overlaps.length === 0
        ? `no overlap: fixed controls clear all ${bottomContent.items.length} bottom-of-page items when scrolled to the bottom (doc height ${Math.round(bottomContent.docBottom)}px)`
        : `${overlaps.length} overlap(s) at page bottom: ` +
          overlaps.map((o) => `${o.control} covers ${o.content} "${o.text}" (topmost at overlap: <${o.topmostAtOverlap?.tag}> ${o.topmostAtOverlap?.label || ''})`).join('; ');
    return {
      name: 'footer-overlap',
      status: overlaps.length === 0 ? 'pass' : 'fail',
      detail,
      evidence: { fixed, bottomItems: bottomContent.items.length, overlaps },
    };
  },

  async 'horizontal-overflow'(page) {
    // Mining-010 shape: at 390px the page must not scroll sideways, and no
    // primary control may be clipped beyond the viewport without a scrollable
    // container. The landed strip genus scrolls the tab strip internally
    // (overflow-x auto) — that is contained overflow, a pass, not a defect.
    // A control clipped only by an overflow-x clip/hidden ancestor has no
    // way to reach it, so it fails. Measurement only, no interaction.
    const m = await page.evaluate(() => {
      const vw = window.innerWidth;
      // Off-canvas UI is not a defect: a closed slide-in drawer (fixed,
      // translated entirely off-viewport) and everything inside it sits
      // beyond the viewport by design. Skip those elements, plus anything
      // hidden (visibility:hidden / aria-hidden) — they are not clipped
      // content, they are closed/hidden UI.
      const isOffCanvas = (el) => {
        let n = el;
        while (n && n !== document.body) {
          const cs = getComputedStyle(n);
          if (cs.visibility === 'hidden') return true;
          if (n.getAttribute && n.getAttribute('aria-hidden') === 'true') return true;
          if (cs.position === 'fixed') {
            const r = n.getBoundingClientRect();
            if (r.right <= 0 || r.left >= vw || r.bottom <= 0 || r.top >= window.innerHeight) return true;
          }
          n = n.parentElement;
        }
        return false;
      };
      const classify = (el) => {
        // Walk ancestors: 'scroll' = reachable by scrolling the container;
        // 'clip' = hidden with no way to reach it.
        let n = el.parentElement;
        while (n && n !== document.body) {
          const cs = getComputedStyle(n);
          if (cs.overflowX === 'auto' || cs.overflowX === 'scroll') {
            if (n.scrollWidth > n.clientWidth + 1) return 'scroll';
          }
          if (cs.overflowX === 'clip' || cs.overflowX === 'hidden') return 'clip';
          n = n.parentElement;
        }
        return 'none';
      };
      const doc = document.documentElement;
      const beyond = [];
      const clipContained = [];
      for (const el of document.querySelectorAll('body *')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.right <= vw + 1 && r.left >= -1) continue;
        if (isOffCanvas(el)) continue; // closed drawer / hidden UI, not a clip
        const kind = classify(el);
        const item = {
          tag: el.tagName.toLowerCase(),
          cls: String(el.className || '').slice(0, 60),
          text: (el.textContent || '').trim().slice(0, 40),
          left: Math.round(r.left),
          right: Math.round(r.right),
        };
        if (kind === 'scroll') continue; // contained by a scrolling container
        if (kind === 'clip') clipContained.push(item);
        else beyond.push(item);
      }
      return {
        innerWidth: vw,
        docScrollWidth: doc.scrollWidth,
        bodyScrollWidth: document.body.scrollWidth,
        canScrollSideways: doc.scrollWidth > vw + 1,
        beyond: beyond.slice(0, 12),
        beyondCount: beyond.length,
        clipContained: clipContained.slice(0, 12),
        clipContainedCount: clipContained.length,
      };
    });
    const primaryClipped = m.clipContained.filter(
      (i) => i.tag === 'button' || i.tag === 'a' || i.tag === 'input' || i.tag === 'select',
    );
    const fail = m.canScrollSideways || m.beyondCount > 0 || primaryClipped.length > 0;
    const detail =
      `page scrollWidth ${m.docScrollWidth}px vs viewport ${m.innerWidth}px ` +
      `(sideways scroll: ${m.canScrollSideways ? 'YES' : 'no'}); ` +
      `${m.beyondCount} element(s) extend beyond the viewport with no scrollable container` +
      (m.beyondCount ? `: ${m.beyond.map((i) => `<${i.tag}> "${i.text}" right=${i.right}`).join('; ')}` : '') +
      `; ${m.clipContainedCount} element(s) clipped by a clip/hidden ancestor` +
      (primaryClipped.length ? ` including ${primaryClipped.length} primary control(s): ${primaryClipped.map((i) => `<${i.tag}> "${i.text}"`).join('; ')}` : '');
    return {
      name: 'horizontal-overflow',
      status: fail ? 'fail' : 'pass',
      detail,
      evidence: m,
    };
  },

  // Council-005: the fixed bottom nav and the floating corner actions must
  // not overlap page content or intercept its taps at 390px, and the
  // floating actions must sit above the bottom nav (safe-area offset).
  // The proposal-detail leg needs a click into a proposal, which the
  // harness never does — it is not graded here; the list view is.
  // The shell's own fixed controls (Help button, Review CTA) are reported
  // but excluded from the fail condition: they are the settings-002 shell
  // leg, not this premise. Overlap with non-interactive text is recorded,
  // not failed: a fixed control legitimately scrolls over page text; the
  // defect is covering something tappable (or being covered itself).
  async 'fixed-nav-overlap'(page) {
    const vw = await page.evaluate(() => window.innerWidth);
    const vh = await page.evaluate(() => window.innerHeight);
    const zoneTop = vh - 160;
    const fixed = await page.evaluate((zoneTop) => {
      const vh = window.innerHeight;
      const vw = window.innerWidth;
      const isShell = (el) => {
        if (el.getAttribute('data-testid') === 'north-star-cta') return true;
        const label = `${el.getAttribute('aria-label') || ''} ${(el.textContent || '').trim()}`;
        return /help and feedback/i.test(label);
      };
      const isVisible = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
      };
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        const cs = getComputedStyle(el);
        if (cs.position !== 'fixed') continue;
        if (!isVisible(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.bottom < zoneTop) continue; // not a bottom-zone control
        // Report the innermost fixed element, not a fixed wrapper around
        // another fixed element.
        let hasFixedDescendant = false;
        for (const d of el.querySelectorAll('*')) {
          if (getComputedStyle(d).position === 'fixed' && d.getBoundingClientRect().width > 0) { hasFixedDescendant = true; break; }
        }
        if (hasFixedDescendant) continue;
        const label = (el.getAttribute('aria-label') || el.getAttribute('title') || (el.textContent || '').trim().slice(0, 40) || el.tagName.toLowerCase()).slice(0, 60);
        out.push({
          tag: el.tagName.toLowerCase(),
          label,
          rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) },
          shell: isShell(el),
          isNav: r.bottom >= vh - 1 && r.width >= vw * 0.5,
        });
      }
      return out;
    }, zoneTop);
    const graded = fixed.filter((f) => !f.shell);
    if (graded.length === 0) {
      return {
        name: 'fixed-nav-overlap',
        status: 'blocked',
        detail: `no lens fixed bottom nav or floating actions rendered in this view (${fixed.length} fixed bottom-zone element(s), all shell controls)`,
        evidence: { fixed, graded: [] },
      };
    }
    const probe = await page.evaluate((args) => {
      const gradedRects = args.rects;
      const inFixed = (el) => {
        if (getComputedStyle(el).position === 'fixed') return true;
        let n = el.parentElement;
        while (n && n !== document.body) {
          if (getComputedStyle(n).position === 'fixed') return true;
          n = n.parentElement;
        }
        return false;
      };
      const insideRect = (el, fr) => {
        let n = el;
        while (n && n !== document.body) {
          const r = n.getBoundingClientRect();
          if (Math.abs(r.x - fr.x) < 1 && Math.abs(r.y - fr.y) < 1 && Math.abs(r.width - fr.width) < 1 && Math.abs(r.height - fr.height) < 1) return true;
          n = n.parentElement;
        }
        return false;
      };
      const results = [];
      for (const fr of gradedRects) {
        const cx = fr.x + fr.width / 2;
        const cy = fr.y + fr.height / 2;
        const top = document.elementFromPoint(cx, cy);
        const selfHit = !!top && insideRect(top, fr);
        const intercepted = [];
        for (const el of document.querySelectorAll('a, button, input, select, textarea, [role="button"], [role="tab"]')) {
          if (inFixed(el)) continue; // a fixed control's own content
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const ccx = r.x + r.width / 2;
          const ccy = r.y + r.height / 2;
          if (ccx < fr.x || ccx > fr.x + fr.width || ccy < fr.y || ccy > fr.y + fr.height) continue;
          const t = document.elementFromPoint(ccx, ccy);
          if (t && insideRect(t, fr)) {
            intercepted.push({ tag: el.tagName.toLowerCase(), label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 40) });
          }
        }
        results.push({ rect: fr, selfHit, intercepted, centreHit: top ? { tag: top.tagName.toLowerCase(), label: (top.getAttribute('aria-label') || top.getAttribute('title') || top.textContent || '').trim().slice(0, 50) } : null });
      }
      return results;
    }, { rects: graded.map((g) => g.rect) });
    probe.forEach((p, i) => { p.label = graded[i].label; p.isNav = graded[i].isNav; });
    const nav = graded.find((g) => g.isNav);
    const navOverlap = [];
    if (nav) {
      for (const g of graded) {
        if (g.isNav) continue;
        const inter = intersectRect(g.rect, nav.rect);
        if (inter) navOverlap.push({ floating: g.label, nav: nav.label, overlap: inter });
      }
    }
    const notTappable = probe.filter((p) => !p.selfHit);
    const intercepting = probe.filter((p) => p.intercepted.length > 0);
    const status = notTappable.length === 0 && intercepting.length === 0 && navOverlap.length === 0 ? 'pass' : 'fail';
    const detail =
      `${graded.length} lens fixed bottom-zone control(s) (${fixed.filter((f) => f.shell).length} shell control(s) excluded): ` +
      probe.map((p) => `${p.isNav ? 'nav' : 'floating'} "${p.label}" ${p.rect.width}x${p.rect.height} at y=${p.rect.y} — ${p.selfHit ? 'tappable' : 'COVERED at centre'}; intercepts ${p.intercepted.length === 0 ? 'nothing' : p.intercepted.map((c) => `<${c.tag}> "${c.label}"`).join(', ')}`).join(' | ') +
      (nav ? `; floating-vs-nav: ${navOverlap.length === 0 ? 'all clear above the nav' : navOverlap.map((o) => `"${o.floating}" OVERLAPS nav "${o.nav}"`).join('; ')}` : '; no bottom nav rendered (floating-vs-nav leg N/A)');
    return {
      name: 'fixed-nav-overlap',
      status,
      detail,
      evidence: { fixed, graded, probe, nav: nav ? nav.label : null, navOverlap },
    };
  },

  // Astronomy-006: the floating "+ Log an observation" button must be
  // present, visible and tappable at its centre, sit clear of the bottom
  // nav, and not cover the centre of any interactive element. Overlap with
  // non-interactive text is recorded, not failed: a floating button
  // legitimately scrolls over page text; the defect is covering something
  // tappable (or being covered itself).
  async 'log-fab'(page) {
    const fab = await page.evaluate(() => {
      for (const b of document.querySelectorAll('button, a[role="button"]')) {
        const name = `${b.getAttribute('aria-label') || ''} ${(b.textContent || '').trim()}`;
        if (!/log an observation/i.test(name)) continue;
        const r = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        if (r.width === 0 || r.height === 0 || cs.display === 'none' || cs.visibility === 'hidden') continue;
        return { label: name.trim().slice(0, 60), rect: { x: r.x, y: r.y, width: r.width, height: r.height }, position: cs.position };
      }
      return null;
    });
    if (!fab) {
      return { name: 'log-fab', status: 'blocked', detail: 'no visible "+ Log an observation" button in this render', evidence: { found: false } };
    }
    const probe = await page.evaluate((rect) => {
      let fabEl = null;
      for (const b of document.querySelectorAll('button, a[role="button"]')) {
        const name = `${b.getAttribute('aria-label') || ''} ${(b.textContent || '').trim()}`;
        if (/log an observation/i.test(name)) { fabEl = b; break; }
      }
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      const el = document.elementFromPoint(cx, cy);
      const selfHit = !!fabEl && !!el && (fabEl === el || fabEl.contains(el));
      let navTop = null;
      for (const n of document.querySelectorAll('nav, footer, [data-testid*="nav" i], [data-testid*="bottom" i]')) {
        const cs = getComputedStyle(n);
        if (cs.position !== 'fixed') continue;
        const r = n.getBoundingClientRect();
        if (r.height > 0 && r.bottom >= window.innerHeight - 1) { navTop = r.top; break; }
      }
      const covered = [];
      for (const el2 of document.querySelectorAll('a, button, input, select, textarea, [role="button"], [role="tab"]')) {
        if (fabEl && (el2 === fabEl || fabEl.contains(el2))) continue;
        const r = el2.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const ccx = r.x + r.width / 2;
        const ccy = r.y + r.height / 2;
        if (ccx < rect.x || ccx > rect.x + rect.width || ccy < rect.y || ccy > rect.y + rect.height) continue;
        const top = document.elementFromPoint(ccx, ccy);
        if (top && fabEl && (fabEl === top || fabEl.contains(top))) {
          covered.push({ tag: el2.tagName.toLowerCase(), label: (el2.getAttribute('aria-label') || el2.textContent || '').trim().slice(0, 40) });
        }
      }
      return { selfHit, navTop, covered, centreHit: el ? { tag: el.tagName.toLowerCase(), label: (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().slice(0, 50) } : null };
    }, fab.rect);
    const clearOfNav = probe.navTop === null || fab.rect.y + fab.rect.height <= probe.navTop + 0.5;
    const status = probe.selfHit && clearOfNav && probe.covered.length === 0 ? 'pass' : 'fail';
    const detail =
      `FAB "${fab.label}" rect x=${Math.round(fab.rect.x)} y=${Math.round(fab.rect.y)} w=${Math.round(fab.rect.width)} h=${Math.round(fab.rect.height)} (${fab.position}) — ` +
      `centre hits <${probe.centreHit?.tag || 'nothing'}> (${probe.centreHit?.label || 'no label'}): ${probe.selfHit ? 'tappable' : 'COVERED'}; ` +
      `bottom nav ${probe.navTop === null ? 'not found' : `top ${Math.round(probe.navTop)} — FAB ${clearOfNav ? 'clear' : 'OVERLAPS nav'}`}; ` +
      `interactive elements covered: ${probe.covered.length === 0 ? 'none' : probe.covered.map((c) => `<${c.tag}> "${c.label}"`).join(', ')}`;
    return { name: 'log-fab', status, detail, evidence: { fab, ...probe, clearOfNav } };
  },

  // Astronomy-006: the Add target form's fields must be visible, usable,
  // and not clipped or off-screen at 390px. The form lives in the
  // Observing Log Targets sub-tab; if that view is not loaded, the leg is
  // blocked, not failed.
  async 'target-fields'(page, t) {
    const form = await page.evaluate(() => {
      const isVisible = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
      };
      let scope = null;
      for (const h of document.querySelectorAll('h1, h2, h3, h4, legend, [role="heading"]')) {
        if (/add (a )?target/i.test(h.textContent || '') && isVisible(h)) {
          scope = h.closest('form, section, div') || h.parentElement;
          break;
        }
      }
      if (!scope) {
        for (const inp of document.querySelectorAll('input, select, textarea')) {
          const id = `${inp.getAttribute('name') || ''} ${inp.getAttribute('id') || ''} ${inp.getAttribute('aria-label') || ''} ${inp.getAttribute('placeholder') || ''}`;
          if (/target/i.test(id) && isVisible(inp)) { scope = inp.closest('form, section, div') || inp.parentElement; break; }
        }
      }
      if (!scope || !isVisible(scope)) return null;
      const fields = [];
      for (const inp of scope.querySelectorAll('input, select, textarea')) {
        if (!isVisible(inp)) continue;
        const r = inp.getBoundingClientRect();
        fields.push({ tag: inp.tagName.toLowerCase(), type: inp.getAttribute('type') || '', name: (inp.getAttribute('name') || inp.getAttribute('aria-label') || inp.getAttribute('placeholder') || '').slice(0, 40), rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }, scrollWidth: inp.scrollWidth, clientWidth: inp.clientWidth });
      }
      return { fields };
    });
    if (!form || form.fields.length === 0) {
      return { name: 'target-fields', status: 'blocked', detail: 'Add target form not rendered in this view (Targets sub-tab not loaded)', evidence: { found: false } };
    }
    const results = [];
    for (const f of form.fields) {
      const cx = f.rect.x + f.rect.width / 2;
      const cy = f.rect.y + f.rect.height / 2;
      const hit = await page.evaluate(({ x, y }) => {
        const el = document.elementFromPoint(x, y);
        if (!el) return null;
        return { tag: el.tagName.toLowerCase(), label: (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().slice(0, 40) };
      }, { x: cx, y: cy });
      results.push({ ...f, centreHit: hit, clipped: f.scrollWidth > f.clientWidth + 1, inViewport: f.rect.x >= -0.5 && f.rect.x + f.rect.width <= t.width + 0.5 });
    }
    const bad = results.filter((r) => r.clipped || !r.inViewport);
    const detail =
      `${results.length} field(s): ` +
      results.map((r) => `${r.tag}[${r.name || r.type}] ${r.rect.width}px wide — ${r.clipped ? 'CLIPPED text' : 'fits'}; ${r.inViewport ? 'in viewport' : 'OFF-SCREEN'}; centre hits <${r.centreHit?.tag || 'nothing'}>`).join(' | ');
    return { name: 'target-fields', status: bad.length === 0 ? 'pass' : 'fail', detail, evidence: { fields: results } };
  },

  // Generic FAB-vs-content check (housing-008, inheritance-009): a fixed
  // floating action button must be tappable at its centre, must not cover
  // the centre of any interactive element, and must not cover the centre of
  // any watched content element. t.ticket.fab is a regex matched against a
  // button's aria-label + text; t.ticket.watch is [{label, text}] with text
  // a regex matched against an element's text (innermost match wins).
  // Measured at three scroll positions — page bottom (the runner already
  // scrolled there), page top, and with each watched item scrolled to the
  // viewport centre — because a fixed FAB only covers content that scrolls
  // under it. A watched item that is not rendered (no house claimed, no
  // lookup result) blocks the check: the leg cannot be graded on an empty
  // render. Overlap with non-centre parts of a watched item is recorded,
  // not failed: a floating button legitimately scrolls over page text; the
  // defect is covering something's centre (or being covered itself).
  async 'fab-overlap'(page, t) {
    const fabSrc = t.ticket.fab;
    const watch = t.ticket.watch || [];
    const fab = await page.evaluate((src) => {
      const re = new RegExp(src, 'i');
      const isVisible = (el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && cs.display !== 'none' && cs.visibility !== 'hidden';
      };
      for (const b of document.querySelectorAll('button, a[role="button"]')) {
        const name = `${b.getAttribute('aria-label') || ''} ${(b.textContent || '').trim()}`;
        if (!re.test(name) || !isVisible(b)) continue;
        const r = b.getBoundingClientRect();
        return { label: name.trim().slice(0, 60), rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }, position: getComputedStyle(b).position };
      }
      return null;
    }, fabSrc);
    if (!fab) {
      return { name: 'fab-overlap', status: 'blocked', detail: `no visible button matching /${fabSrc}/i in this render`, evidence: { found: false } };
    }
    const probe = await page.evaluate((args) => {
      const re = new RegExp(args.fabSrc, 'i');
      let fabEl = null;
      for (const b of document.querySelectorAll('button, a[role="button"]')) {
        const name = `${b.getAttribute('aria-label') || ''} ${(b.textContent || '').trim()}`;
        if (re.test(name)) { fabEl = b; break; }
      }
      const rect = args.rect;
      const cx = rect.x + rect.width / 2;
      const cy = rect.y + rect.height / 2;
      const el = document.elementFromPoint(cx, cy);
      const selfHit = !!fabEl && !!el && (fabEl === el || fabEl.contains(el));
      const covered = [];
      for (const el2 of document.querySelectorAll('a, button, input, select, textarea, [role="button"], [role="tab"]')) {
        if (fabEl && (el2 === fabEl || fabEl.contains(el2))) continue;
        const r = el2.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const ccx = r.x + r.width / 2;
        const ccy = r.y + r.height / 2;
        if (ccx < rect.x || ccx > rect.x + rect.width || ccy < rect.y || ccy > rect.y + rect.height) continue;
        const top = document.elementFromPoint(ccx, ccy);
        if (top && fabEl && (fabEl === top || fabEl.contains(top))) {
          covered.push({ tag: el2.tagName.toLowerCase(), label: (el2.getAttribute('aria-label') || el2.textContent || '').trim().slice(0, 40) });
        }
      }
      return { selfHit, covered, centreHit: el ? { tag: el.tagName.toLowerCase(), label: (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().slice(0, 50) } : null };
    }, { fabSrc, rect: fab.rect });
    const watched = [];
    for (const w of watch) {
      const m = await page.evaluate((args) => {
        const re = new RegExp(args.textSrc, 'i');
        const fabRe = new RegExp(args.fabSrc, 'i');
        const els = Array.from(document.querySelectorAll('body *'));
        let target = null;
        for (let i = els.length - 1; i >= 0; i--) {
          const el = els[i];
          const txt = (el.textContent || '').trim();
          if (!txt || !re.test(txt)) continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          target = el;
          break;
        }
        if (!target) return { label: args.label, found: false };
        const fabEl = (() => {
          for (const b of document.querySelectorAll('button, a[role="button"]')) {
            const name = `${b.getAttribute('aria-label') || ''} ${(b.textContent || '').trim()}`;
            if (fabRe.test(name)) return b;
          }
          return null;
        })();
        const measure = () => {
          const r = target.getBoundingClientRect();
          const cx = r.x + r.width / 2;
          const cy = r.y + r.height / 2;
          const top = document.elementFromPoint(cx, cy);
          const fabRect = fabEl ? fabEl.getBoundingClientRect() : null;
          const centreCovered = !!fabEl && !!top && (fabEl === top || fabEl.contains(top));
          const intersects = !!fabRect && r.left < fabRect.right && r.right > fabRect.left && r.top < fabRect.bottom && r.bottom > fabRect.top;
          return { rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }, centreCovered, intersects, centreHit: top ? top.tagName.toLowerCase() : null };
        };
        // 100dvh shell: scroll #main-content, not the window (no-op here).
        const scroller = document.querySelector('#main-content');
        const scrollTo = (top) => {
          if (scroller) scroller.scrollTo({ top, behavior: 'instant' });
          else window.scrollTo({ top, behavior: 'instant' });
        };
        const positions = [];
        scrollTo(scroller ? scroller.scrollHeight : document.body.scrollHeight);
        positions.push({ pos: 'bottom', ...measure() });
        scrollTo(0);
        positions.push({ pos: 'top', ...measure() });
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
        positions.push({ pos: 'centred', ...measure() });
        return { label: args.label, found: true, text: (target.textContent || '').trim().slice(0, 60), tag: target.tagName.toLowerCase(), positions };
      }, { label: w.label, textSrc: w.text, fabSrc });
      watched.push(m);
    }
    const missing = watched.filter((w) => !w.found);
    const centreCovered = watched.filter((w) => w.found && w.positions.some((p) => p.centreCovered));
    const status = !probe.selfHit || probe.covered.length > 0 || centreCovered.length > 0 ? 'fail' : missing.length > 0 ? 'blocked' : 'pass';
    const detail =
      `FAB "${fab.label}" rect x=${fab.rect.x} y=${fab.rect.y} w=${fab.rect.width} h=${fab.rect.height} (${fab.position}) — ` +
      `centre hits <${probe.centreHit?.tag || 'nothing'}> (${probe.centreHit?.label || 'no label'}): ${probe.selfHit ? 'tappable' : 'COVERED'}; ` +
      `interactive elements covered: ${probe.covered.length === 0 ? 'none' : probe.covered.map((c) => `<${c.tag}> "${c.label}"`).join(', ')}; ` +
      watched.map((w) => {
        if (!w.found) return `${w.label}: NOT RENDERED (leg ungraded)`;
        const cov = w.positions.filter((p) => p.centreCovered).map((p) => p.pos).join('/');
        return `${w.label} <${w.tag}> "${w.text}": centre covered at ${cov || 'no measured position'}`;
      }).join('; ');
    return { name: 'fab-overlap', status, detail, evidence: { fab, selfHit: probe.selfHit, coveredInteractive: probe.covered, watched } };
  },
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.list) {
    for (const [id, t] of Object.entries(TICKETS)) {
      console.log(`${id} — ${t.lens} ${t.path} — checks: ${t.checks.join(', ')}`);
      console.log(`    ${t.title}`);
    }
    return 0;
  }

  const ticketId = args.ticket;
  if (!ticketId || !TICKETS[ticketId]) {
    console.error(`Unknown or missing --ticket. Known tickets: ${Object.keys(TICKETS).join(', ')}. Use --list.`);
    return 1;
  }
  const ticket = TICKETS[ticketId];
  const width = Number(args.width || DEFAULT_WIDTH);
  const height = Number(args.height || DEFAULT_HEIGHT);
  const base = (args.base || DEFAULT_BASE).replace(/\/$/, '');
  const lensPath = args.lens ? `/lenses/${args.lens}` : ticket.path;
  const outDir = args.out || path.join(os.homedir(), '.zuko', 'lens-northstar', 'proof', '390px', `${ticketId}-${stamp()}`);
  fs.mkdirSync(outDir, { recursive: true });

  const log = (...a) => console.log(`[390px:${ticketId}]`, ...a);
  const executablePath = resolveChromiumExecutable();
  const envProxy = resolveProxy(base);
  // Chromium cannot use the egress proxy directly (see header note) — go
  // through the localhost forward proxy. ignoreHTTPSErrors is required
  // because the egress proxy MITMs TLS with a CA Chromium does not trust;
  // same convention as lens-proof-lib.mjs.
  let forwardProxy = null;
  let proxyServer = null;
  if (envProxy) {
    forwardProxy = await startEgressForwardProxy(envProxy);
    proxyServer = `http://127.0.0.1:${forwardProxy.port}`;
  }
  log(`script v${SCRIPT_VERSION} — viewport ${width}x${height} — base ${base} — lens ${lensPath}`);
  log(`chromium: ${executablePath || '(playwright default lookup)'} — egress: ${proxyServer ? `localhost forward proxy :${forwardProxy.port} -> env proxy (credentials never logged)` : 'none/direct'}`);
  log(`out: ${outDir}`);
  if (args.storageState) log(`storage state: ${args.storageState} (loaded, contents never logged)`);

  const report = {
    script: 'scripts/verify-390px.mjs',
    scriptVersion: SCRIPT_VERSION,
    ticket: ticketId,
    title: ticket.title,
    lens: ticket.lens,
    base,
    url: `${base}${lensPath}`,
    viewport: { width, height },
    startedAt: new Date().toISOString(),
    auth: null,
    checks: [],
    verdict: 'BLOCKED',
    verdictReason: '',
    screenshots: [],
  };

  let browser;
  try {
    browser = await chromium.launch({
      headless: !args.headed,
      ...(executablePath ? { executablePath } : {}),
      ...(proxyServer ? { proxy: { server: proxyServer } } : {}),
      args: ['--no-sandbox'],
    });
    const contextOptions = {
      viewport: { width, height },
      isMobile: true,
      hasTouch: true,
      deviceScaleFactor: 2,
      // The VM's egress proxy MITMs TLS with a CA Chromium does not trust
      // (verified 2026-12-08); without this every https navigation fails
      // with ERR_CERT_AUTHORITY_INVALID. Same convention as lens-proof-lib.
      ignoreHTTPSErrors: true,
    };
    if (args.storageState) {
      if (!fs.existsSync(args.storageState)) throw new Error(`storage state file not found: ${args.storageState}`);
      contextOptions.storageState = args.storageState;
    }
    const context = await browser.newContext(contextOptions);
    const page = await context.newPage();
    page.on('pageerror', (e) => log('pageerror:', String(e).slice(0, 200)));

    const resp = await page.goto(`${base}${lensPath}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForTimeout(2500);
    const finalUrl = page.url();
    const status = resp ? resp.status() : null;
    log(`goto ${lensPath} -> ${finalUrl} (HTTP ${status})`);

    const authed = !/\/(login|onboarding|signup)/.test(new URL(finalUrl).pathname);
    // The lens can render its frame signed-out (HTTP 200, no redirect) with
    // degraded content — detect that directly instead of inferring from URL.
    const signedOut = await page.evaluate(() =>
      Array.from(document.querySelectorAll('a, button')).some((el) => /^\s*log in\s*$/i.test(el.textContent || '')),
    );
    if (signedOut) log('note: page is SIGNED-OUT (Log in control present) — content may be degraded vs a signed-in session');
    report.auth = { finalUrl, httpStatus: status, signedInPage: authed && !signedOut, signedOut, viaStorageState: !!args.storageState };
    if (!authed) {
      const shotPath = path.join(outDir, 'blocked-login-redirect.png');
      await page.screenshot({ path: shotPath });
      report.screenshots.push(shotPath);
      report.verdict = 'BLOCKED';
      report.verdictReason =
        `Lens redirected to ${new URL(finalUrl).pathname} — sign-in required and no usable session. ` +
        `No signed-in profile exists on this VM; re-run with --storage-state <exported session> (see README).`;
      log('BLOCKED:', report.verdictReason);
      return finish(report, outDir, 2);
    }

    // Let the lens settle, then scroll to the bottom for the footer checks.
    await page.waitForTimeout(1500);
    // 100dvh shell: scroll #main-content, not the window (no-op here).
    await page.evaluate(() => {
      const m = document.querySelector('#main-content');
      if (m) m.scrollTo(0, m.scrollHeight);
      else window.scrollTo(0, document.body.scrollHeight);
    });
    await page.waitForTimeout(800);

    for (const name of ticket.checks) {
      const fn = CHECKS[name];
      if (!fn) {
        report.checks.push({ name, status: 'blocked', detail: `no such check: ${name}`, evidence: null });
        continue;
      }
      try {
        const result = await fn(page, { width, height, ticket });
        report.checks.push(result);
        log(`${result.status.toUpperCase()} ${name}: ${result.detail}`);
      } catch (e) {
        report.checks.push({ name, status: 'blocked', detail: `check threw: ${String(e).slice(0, 200)}`, evidence: null });
        log(`BLOCKED ${name}: ${String(e).slice(0, 200)}`);
      }
    }

    // Evidence screenshots: viewport at the bottom + full page.
    const bottomShot = path.join(outDir, 'bottom-viewport.png');
    await page.screenshot({ path: bottomShot });
    report.screenshots.push(bottomShot);
    const fullShot = path.join(outDir, 'full-page.png');
    await page.screenshot({ path: fullShot, fullPage: true });
    report.screenshots.push(fullShot);

    const failed = report.checks.filter((c) => c.status === 'fail');
    const blocked = report.checks.filter((c) => c.status === 'blocked');
    if (failed.length > 0) {
      report.verdict = 'REPRODUCES';
      report.verdictReason = `${failed.length} check(s) failed: ${failed.map((c) => c.name).join(', ')}`;
    } else if (blocked.length > 0) {
      report.verdict = 'BLOCKED';
      report.verdictReason = `${blocked.length} check(s) blocked: ${blocked.map((c) => c.name).join(', ')}`;
    } else {
      report.verdict = 'DOES-NOT-REPRODUCE';
      report.verdictReason = 'All checks passed at 390px.';
    }
    if (report.auth.signedOut) {
      report.verdictReason +=
        ' (Run signed-out: the lens renders its frame without a session, so legs needing signed-in content — e.g. the populated Linked providers list — are graded on the signed-out render; re-run with --storage-state for the full signed-in check.)';
    }
    log(`VERDICT: ${report.verdict} — ${report.verdictReason}`);
    return finish(report, outDir, report.verdict === 'REPRODUCES' || report.verdict === 'DOES-NOT-REPRODUCE' ? 0 : 2);
  } catch (e) {
    report.verdict = 'BLOCKED';
    report.verdictReason = `script error: ${String(e).slice(0, 300)}`;
    log('ERROR:', report.verdictReason);
    return finish(report, outDir, 1);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (forwardProxy) forwardProxy.server.close();
  }

  function finish(rep, dir, code) {
    rep.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(rep, null, 2));
    log(`report: ${path.join(dir, 'report.json')}`);
    return code;
  }
}

process.exit(await main());
