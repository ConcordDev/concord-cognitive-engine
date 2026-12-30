/**
 * Auth routes — extracted from server.js
 * Mounted at /api/auth
 */
import { registerFillElapsedMs, isTooFastFill } from "../lib/register-fill-timing.js";
import { recordSignupAttribution } from "../lib/referral-attribution.js";
import { capacityGateBlocks, WAITLIST_PATH } from "../lib/launch-protection.js";
import express from "express";
import crypto from "crypto";
import logger from '../logger.js';
import { isEmailBanned, scanUsername as scanUsernameGuard } from "../lib/content-guard.js";
import { deriveLockerKey, generateLockerSalt } from "../lib/personal-locker/crypto.js";
import {
  sendPasswordResetEmail,
  verifyResetToken,
  consumeResetToken,
  getEmailServiceStatus,
} from "../lib/email-service.js";
import { isHighPowerModeAllowed } from "../lib/high-power-allowlist.js";
import {
  SELF_SERVE_API_KEY_LIMIT,
  isPersonSession,
  normalizeLegacyKeyScopes,
  normalizeSelfServeScopes,
  publicApiKey,
} from "../lib/self-serve-api-keys.js";
import {
  base32Decode,
  verifyTotp,
  generateSecretBase32,
  buildOtpauthUri,
  generateRecoveryCodes,
  hashRecoveryCode,
  encryptSecret,
  decryptSecret,
  signInChallenges,
} from "../lib/totp.js";

// ── Auth rate limiters (defense-in-depth) ────────────────────────────────────
// Two independent buckets:
//   • Per-IP (_loginAttempts)     — stops a single attacker from spraying.
//   • Per-account (_accountAttempts) — stops a distributed attacker from
//     brute-forcing one account across many IPs. NAT/carrier-grade NAT
//     share IPs among legitimate users, so the per-IP bucket alone is
//     easy to evade with a botnet. Per-account lockout closes that gap.
const _loginAttempts = new Map();     // ip -> { count, resetAt }
const _accountAttempts = new Map();   // username|email -> { count, resetAt }
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_PER_IP = 20;       // was 10 — NAT/CGNAT carriers share IPs
const LOGIN_MAX_PER_ACCOUNT = 10;  // was 6 — legitimate users typo passwords

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = _loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    _loginAttempts.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return true;
  }
  entry.count++;
  if (entry.count > LOGIN_MAX_PER_IP) return false;
  return true;
}

function checkAccountRateLimit(identifier) {
  if (!identifier) return true;
  const key = String(identifier).toLowerCase();
  const now = Date.now();
  const entry = _accountAttempts.get(key);
  if (!entry || now > entry.resetAt) {
    _accountAttempts.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
    return true;
  }
  entry.count++;
  if (entry.count > LOGIN_MAX_PER_ACCOUNT) return false;
  return true;
}

function clearAccountRateLimit(identifier) {
  if (!identifier) return;
  _accountAttempts.delete(String(identifier).toLowerCase());
}

// Cleanup stale entries every 30 minutes to prevent memory leak
// @resource-leak-ok: process-lifetime — auth-attempt rate-limit cleanup
const _loginRateLimitCleanup = setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of _loginAttempts) {
    if (now > entry.resetAt) _loginAttempts.delete(ip);
  }
  for (const [k, entry] of _accountAttempts) {
    if (now > entry.resetAt) _accountAttempts.delete(k);
  }
}, 30 * 60 * 1000);
_loginRateLimitCleanup.unref();

export default function createAuthRouter({
  AuthDB,
  AuditDB,
  db,
  jwt,
  authRateLimiter,
  _TOKEN_BLACKLIST,
  _REFRESH_FAMILIES,
  REFRESH_TOKEN_COOKIE,
  NODE_ENV,
  resolveCookieSecure,
  validate,
  hashPassword,
  verifyPassword,
  createToken,
  createRefreshToken,
  verifyToken,
  setAuthCookie,
  setRefreshCookie,
  clearAuthCookie,
  auditLog,
  generateApiKey,
  hashApiKey,
  requireRole,
  generateCsrfToken,
  uid,
  structuredLog,
  saveAuthData,
  invalidateViewerLocation,
  setLockerKey,
  clearLockerKey,
}) {
  const router = express.Router();
  let _dummyPasswordHash = null; // lazily-built hash for the unknown-user login compare

  // Apply stricter rate limiting to auth endpoints
  const authRateLimitMiddleware = authRateLimiter || ((req, res, next) => next());

  // ── Bot Prevention: per-IP daily registration cap ──────────────────
  const _regIpDaily = new Map(); // ip → { count, day }
  // Raised from a hardcoded 3 (2026-08-24, live growth-readiness pass): 3/IP/day
  // is fine for a single bad actor but false-positives hard on any real launch-
  // day traffic pattern — corporate/campus NAT and mobile-carrier CGNAT
  // routinely put dozens to hundreds of distinct real people behind one public
  // IP. At that cap, the 4th+ legitimate signup behind a shared IP silently
  // 429s with a message ("try again tomorrow") that reads as a broken site,
  // not a rate limit — exactly the kind of thing that would undermine a real
  // "get to 1000 signups on day one" push. This cap is also NOT the only bot
  // defense here — the honeypot field + 2-second minimum-fill-time checks
  // above already catch naive scripted registration attempts independently
  // of IP, so this layer can afford to be a coarser backstop rather than the
  // primary defense. Env-overridable so it can be tuned without a redeploy.
  const MAX_REGISTRATIONS_PER_IP_PER_DAY = Number(process.env.CONCORD_REG_CAP_PER_IP_PER_DAY) || 25;
  // CI / e2e jobs register many fresh test users from one runner IP and
  // would exhaust the daily cap mid-suite (the Phase Z playthrough's
  // beforeAll registers a user per run). CONCORD_RATE_LIMIT_BYPASS=1 is
  // the same flag ci.yml already sets to relax the unauth throttle
  // (server.js:6590) — the registration cap is a rate limit, so it
  // honors the same flag. Unit tests don't set it; production never does.
  const _REG_CAP_BYPASS = process.env.CONCORD_RATE_LIMIT_BYPASS === "1";

  // Cleanup stale entries from _regIpDaily every hour to prevent memory leak
  // @resource-leak-ok: process-lifetime — auth-attempt rate-limit cleanup
  const _regIpCleanupInterval = setInterval(() => {
    const today = new Date().toISOString().slice(0, 10);
    for (const [ip, entry] of _regIpDaily) {
      if (entry.day !== today) _regIpDaily.delete(ip);
    }
  }, 60 * 60 * 1000);
  _regIpCleanupInterval.unref();

  // AUTH: prod-write-mw — productionWriteAuthMiddleware (server.js:5808) enforces req.user for all writes in production
  router.post("/register", authRateLimitMiddleware, validate("userRegister"), async (req, res) => {
    // Capacity gate (off unless CONCORD_CAPACITY_GATE=1): anonymous
    // sign-ups go to the packed/waitlist page. A signed-in caller is
    // never blocked by it.
    if (capacityGateBlocks(req)) {
      return res.status(503).json({
        ok: false,
        error: "We're packed right now. Join the waitlist and we'll make room.",
        code: "CAPACITY_PACKED",
        redirect: WAITLIST_PATH,
      });
    }
    const { username, password, dateOfBirth } = req.validated || req.body;
    // Stored lower-cased so login (exact, then lower-cased lookup) and the duplicate
    // check agree. Rows registered before this keep their original case and still
    // match through the exact-first lookup.
    const email = typeof (req.validated || req.body).email === "string"
      ? (req.validated || req.body).email.trim().toLowerCase()
      : (req.validated || req.body).email;

    // ── Age gate (18+) ──────────────────────────────────────────────
    // Concordia contains mature/violent content, so registration requires the
    // user to attest to a date of birth and be at least 18. We compute the age
    // precisely (accounting for whether this year's birthday has passed) and
    // reject under-18 (and absurd/future dates). The DOB is stored as the
    // legal-defensibility record that the user attested to being an adult.
    const MIN_AGE = 18;
    const dob = new Date(`${dateOfBirth}T00:00:00Z`);
    if (Number.isNaN(dob.getTime())) {
      return res.status(400).json({ ok: false, error: "A valid date of birth is required." });
    }
    const _now = new Date();
    let _age = _now.getUTCFullYear() - dob.getUTCFullYear();
    const _mDiff = _now.getUTCMonth() - dob.getUTCMonth();
    if (_mDiff < 0 || (_mDiff === 0 && _now.getUTCDate() < dob.getUTCDate())) _age--;
    if (dob.getTime() > _now.getTime() || _age > 120) {
      return res.status(400).json({ ok: false, error: "A valid date of birth is required." });
    }
    if (_age < MIN_AGE) {
      return res.status(403).json({ ok: false, error: `You must be at least ${MIN_AGE} years old to create an account.`, code: "AGE_RESTRICTED" });
    }

    // ── Bot prevention: honeypot field ──────────────────────────────
    // Frontend must NOT fill this field; bots auto-fill hidden inputs.
    if (req.body.website || req.body.url || req.body.phone_number) {
      // Silently reject — looks like success to the bot
      try { console.warn("[auth] register_silent_reject reason=honeypot ip=" + (req.ip || "unknown")); } catch (_) { /* noop */ }
      return res.status(201).json({ ok: true, user: { id: "ok", username } });
    }

    // ── Bot prevention: timing check ────────────────────────────────
    // Legitimate users take ≥2 seconds to fill a 4-field form. The fill time
    // is measured on ONE clock where possible — see lib/register-fill-timing.js.
    const _fillElapsedMs = registerFillElapsedMs(req.body);
    if (isTooFastFill(_fillElapsedMs)) {
      try { console.warn("[auth] register_silent_reject reason=too_fast elapsedMs=" + Math.round(_fillElapsedMs) + " ip=" + (req.ip || "unknown")); } catch (_) { /* noop */ }
      return res.status(201).json({ ok: true, user: { id: "ok", username } });
    }

    // ── Bot prevention: per-IP daily cap ────────────────────────────
    const today = new Date().toISOString().slice(0, 10);
    const ipKey = req.ip || "unknown";
    const ipEntry = _regIpDaily.get(ipKey);
    if (!_REG_CAP_BYPASS && ipEntry && ipEntry.day === today && ipEntry.count >= MAX_REGISTRATIONS_PER_IP_PER_DAY) {
      return res.status(429).json({ ok: false, error: "Too many registrations from this network today. Try again tomorrow." });
    }

    // Check if registration is allowed
    if (String(process.env.ALLOW_REGISTRATION || "true").toLowerCase() !== "true") {
      return res.status(403).json({ ok: false, error: "Registration disabled" });
    }

    // Check for banned email (re-registration prevention) and prohibited usernames
    try {
      if (isEmailBanned(db, email)) {
        return res.status(403).json({ ok: false, error: "Registration not permitted" });
      }
      const usernameScan = scanUsernameGuard(username);
      if (usernameScan.blocked) {
        return res.status(400).json({ ok: false, error: "Username not permitted" });
      }
    } catch (_) { /* content-guard may not be available yet */ }

    // ── Bot prevention: disposable email domain blocking ────────────
    const emailDomain = email.split("@")[1]?.toLowerCase();
    const DISPOSABLE_DOMAINS = new Set([
      "mailinator.com", "guerrillamail.com", "tempmail.com", "throwaway.email",
      "yopmail.com", "sharklasers.com", "guerrillamailblock.com", "grr.la",
      "dispostable.com", "maildrop.cc", "temp-mail.org", "fakeinbox.com",
      "trashmail.com", "getnada.com", "10minutemail.com", "minutemail.com",
    ]);
    if (DISPOSABLE_DOMAINS.has(emailDomain)) {
      return res.status(400).json({ ok: false, error: "Please use a permanent email address" });
    }

    // Check for existing user
    if (AuthDB.getUserByUsername(username)) {
      return res.status(409).json({ ok: false, error: "Username taken" });
    }
    if (AuthDB.getUserByEmail(email)) {
      return res.status(409).json({ ok: false, error: "Email taken" });
    }

    const userId = crypto.randomUUID();
    const userCount = AuthDB.getUserCount();
    const _passwordHash = await hashPassword(password);
    const user = {
      id: userId,
      username,
      email,
      passwordHash: _passwordHash,
      role: userCount === 0 ? "owner" : "member",
      scopes: userCount === 0 ? ["*"] : ["read", "write"],
      emailVerified: false,
      dateOfBirth: dateOfBirth || null,
      createdAt: new Date().toISOString(),
      lastLoginAt: null
    };

    // Guard: if bcrypt is unavailable, passwordHash will be null — reject registration
    if (!user.passwordHash) {
      return res.status(503).json({ ok: false, error: "Password hashing unavailable. Install bcryptjs to enable registration." });
    }

    AuthDB.createUser(user);

    // Durable first-touch attribution: valid ?ref= code, else organic
    // round-robin. Best-effort so attribution storage can never block
    // account creation; the row is the record of truth when written.
    try {
      recordSignupAttribution(db, userId, req.body?.ref);
    } catch (e) { logger.warn('auth', 'attribution record failed', { error: e?.message }); }

    // Grant starter inventory so the new user can immediately gather, craft,
    // and trade without spending the first 30 minutes empty-handed.
    try {
      import("../lib/starter-content.js").then((sc) => {
        sc.grantStarterInventoryToUser?.(db, userId);
      }).catch(() => { /* starter grant best-effort */ });
    } catch { /* import silent */ }

    // Track per-IP daily registrations
    if (ipEntry && ipEntry.day === today) {
      ipEntry.count++;
    } else {
      _regIpDaily.set(ipKey, { count: 1, day: today });
    }

    const token = createToken(userId);
    const refreshToken = createRefreshToken(userId);

    // SECURITY: Set httpOnly cookies for browser auth
    if (token) setAuthCookie(res, token, req);
    if (refreshToken) setRefreshCookie(res, refreshToken, req);

    // Track refresh token family
    try {
      const decoded = jwt.decode(refreshToken);
      if (decoded?.family) _REFRESH_FAMILIES.set(decoded.family, { userId, currentJti: decoded.jti, rotatedAt: Date.now() });
    } catch (_e) { logger.debug('auth', 'silent catch', { error: _e?.message }); }

    // Audit log registration
    auditLog("auth", "register", {
      userId,
      username,
      ip: req.ip,
      userAgent: req.headers["user-agent"]
    });

    res.status(201).json({
      ok: true,
      user: { id: userId, username, email, role: user.role },
      token // Also return token for non-browser clients
    });
  });

  // ── Two-factor authentication (FIX-settings-005) ────────────────────
  // Enrolment lives at /2fa/* below; enforcement gates this router's
  // /login and OAuth completion (routes/oauth.js) on the shared
  // challenge store from lib/totp.js. The store of record is the
  // user_totp table (migration 511); every read is guarded, so a DB
  // without the table behaves exactly as before — no 2FA anywhere.
  function getTotpRow(userId) {
    if (!db || !userId) return null;
    try {
      return db.prepare("SELECT user_id, secret_enc, enabled, last_step, confirmed_at FROM user_totp WHERE user_id = ?").get(userId) || null;
    } catch (_e) { return null; }
  }

  function twoFactorEnabled(userId) {
    const row = getTotpRow(userId);
    return !!(row && row.enabled);
  }

  // Verify a TOTP code OR consume a recovery code for the user.
  // Returns "totp" | "recovery" | null. The replay guard (last_step)
  // and the code consumption persist as side effects of a SUCCESS only.
  function verifySecondFactor(userId, code) {
    const row = getTotpRow(userId);
    if (!row || !row.enabled) return null;
    const secret = decryptSecret(row.secret_enc);
    if (secret) {
      const verdict = verifyTotp(base32Decode(secret), code, { lastAcceptedStep: row.last_step ?? -1 });
      if (verdict.ok) {
        try { db.prepare("UPDATE user_totp SET last_step = ? WHERE user_id = ?").run(verdict.step, userId); } catch (_e) { /* the ±1 window still bounds reuse */ }
        return "totp";
      }
    }
    try {
      const hash = hashRecoveryCode(code);
      const rec = db.prepare("SELECT id FROM user_totp_recovery WHERE user_id = ? AND code_hash = ? AND used_at IS NULL").get(userId, hash);
      if (rec) {
        db.prepare("UPDATE user_totp_recovery SET used_at = ? WHERE id = ?").run(Date.now(), rec.id);
        return "recovery";
      }
    } catch (_e) { /* table absent → no recovery path */ }
    return null;
  }

  // Derive the personal locker key from the plaintext password.
  // Background — does not block the response. Runs at the password
  // step (the only moment the password exists), including on the 2FA
  // challenge path: every locker endpoint requires a completed
  // session, so deriving the key before the second factor completes
  // exposes nothing usable.
  function kickLockerDerivation(user, password) {
    if (!setLockerKey || !db || !password) return;
    (async () => {
      try {
        let lockerSalt = user.locker_salt;
        if (!lockerSalt) {
          lockerSalt = generateLockerSalt();
          db.prepare("UPDATE users SET locker_salt = ? WHERE id = ?").run(lockerSalt, user.id);
        }
        const key = await deriveLockerKey(password, user.id, lockerSalt);
        setLockerKey(user.id, key);
      } catch (_e) { /* non-fatal — locker simply stays locked */ }
    })();
  }

  // Issue a completed sign-in: last-login stamp, token pair, cookies,
  // refresh-family tracking, audit. Called by /login when no second
  // factor stands in the way, and by /login/verify-2fa once it does.
  function issueSession(req, res, user, { password = null, factor = "password" } = {}) {
    AuthDB.updateUserLogin(user.id);

    const token = createToken(user.id);
    const refreshToken = createRefreshToken(user.id);

    // SECURITY: Set httpOnly cookies for browser auth
    if (token) setAuthCookie(res, token, req);
    if (refreshToken) setRefreshCookie(res, refreshToken, req);

    // Track refresh token family
    try {
      if (refreshToken) {
        const decoded = jwt.decode(refreshToken);
        if (decoded?.family) _REFRESH_FAMILIES.set(decoded.family, { userId: user.id, currentJti: decoded.jti, rotatedAt: Date.now() });
      }
    } catch (_e) { logger.debug('auth', 'silent catch', { error: _e?.message }); }

    // Audit successful login
    auditLog("auth", "login_success", {
      userId: user.id,
      username: user.username,
      ip: req.ip,
      userAgent: req.headers["user-agent"],
      factor
    });

    if (password) kickLockerDerivation(user, password);

    res.json({
      ok: true,
      user: { id: user.id, username: user.username, email: user.email, role: user.role },
      token: token || undefined // Only return token if JWT is available
    });
  }

  // AUTH: prod-write-mw — productionWriteAuthMiddleware (server.js:5808) enforces req.user for all writes in production
  router.post("/login", authRateLimitMiddleware, validate("userLogin"), async (req, res) => {
    // Defense-in-depth: per-IP AND per-account rate limiting so NAT
    // doesn't defeat the IP bucket and a botnet can't target one account.
    // req.ip is the trusted client address (lib/trusted-client-ip.js):
    // forwarded headers count only from a loopback peer. Do not read
    // X-Forwarded-For or CF-Connecting-IP here — a direct client can spoof them.
    const ip = req.ip || req.socket?.remoteAddress || req.connection?.remoteAddress || "unknown";
    if (!checkLoginRateLimit(ip)) {
      return res.status(429).json({ ok: false, error: "Too many login attempts. Try again in 15 minutes." });
    }

    const { username, email, password } = req.validated || req.body;
    const accountKey = username || email;
    if (!checkAccountRateLimit(accountKey)) {
      return res.status(429).json({ ok: false, error: "Too many failed login attempts for this account. Try again in 15 minutes." });
    }

    // Find user by username or email
    let user = null;
    if (username) {
      user = AuthDB.getUserByUsername(username);
      // The login form has one box labelled "Username or Email". An address typed
      // there arrives as `username`; fall back to the email lookup (exact, then
      // lower-cased, matching how addresses are normalised at sign-up).
      if (!user && username.includes("@")) {
        user = AuthDB.getUserByEmail(username) || AuthDB.getUserByEmail(username.toLowerCase());
      }
    } else if (email) {
      user = AuthDB.getUserByEmail(email) || AuthDB.getUserByEmail(String(email).toLowerCase());
    }

    // Unknown user: still pay for one password compare so the response time does not
    // tell an attacker which accounts exist. Same hash function (same cost) as a real
    // account; the hash is built once, from a random secret nobody holds.
    if (!user) {
      try {
        _dummyPasswordHash ||= hashPassword(crypto.randomBytes(24).toString("hex"));
        await verifyPassword(password, await _dummyPasswordHash);
      } catch (_e) { logger.debug('auth', 'dummy compare failed', { error: _e?.message }); }
    }

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      // Audit failed login attempt
      auditLog("auth", "login_failed", {
        attemptedUser: username || email,
        ip: req.ip,
        userAgent: req.headers["user-agent"],
        requestId: req.id
      });
      return res.status(401).json({ ok: false, error: "Invalid credentials" });
    }

    // Successful login — clear the per-account failure bucket. We do NOT
    // revoke other active sessions: users legitimately want to be logged
    // in on multiple devices at once. A proper "log out everywhere"
    // button belongs in settings and should call revokeAllForUser
    // explicitly. Session fixation for THIS login path is already
    // mitigated by the fact that the new cookie replaces whatever
    // cookie was on the browser — and the new JTI is unrelated to any
    // prior one, so an attacker holding a pre-login cookie can't
    // elevate it via this response.
    clearAccountRateLimit(accountKey);

    // Two-factor gate (FIX-settings-005): the password has verified,
    // but an enrolled account earns no session until the second factor
    // does — no tokens, no cookies, only a 5-minute challenge. The
    // locker derivation still runs here (see kickLockerDerivation).
    if (twoFactorEnabled(user.id)) {
      kickLockerDerivation(user, password);
      const challengeId = signInChallenges.mint(user.id);
      auditLog("auth", "login_2fa_challenge", {
        userId: user.id,
        username: user.username,
        ip: req.ip,
        userAgent: req.headers["user-agent"]
      });
      return res.json({ ok: true, twoFactorRequired: true, challengeId });
    }

    return issueSession(req, res, user, { password });
  });

  // Second step of a gated sign-in. The challenge id is the only
  // credential this endpoint takes: it was minted server-side after
  // the password verified, lives 5 minutes, and burns after 5 failed
  // attempts or on success. One error shape for every failure — the
  // response never says which factor was tried or why it failed.
  // AUTH: public — pre-session by design; the server-minted, single-use sign-in challenge id is the credential; protected by authRateLimitMiddleware.
  router.post("/login/verify-2fa", authRateLimitMiddleware, async (req, res) => {
    const { challengeId, code } = req.body || {};
    const challenge = typeof challengeId === "string" ? signInChallenges.get(challengeId) : null;
    if (!challenge) {
      return res.status(401).json({ ok: false, error: "This sign-in step has expired. Sign in again to get a fresh one." });
    }
    const user = AuthDB.getUser(challenge.userId);
    if (!user) {
      signInChallenges.burn(challengeId);
      return res.status(401).json({ ok: false, error: "This sign-in step has expired. Sign in again to get a fresh one." });
    }
    const factor = verifySecondFactor(user.id, code);
    if (!factor) {
      signInChallenges.fail(challengeId);
      auditLog("auth", "login_2fa_failed", {
        userId: user.id,
        ip: req.ip,
        userAgent: req.headers["user-agent"]
      });
      return res.status(401).json({ ok: false, error: "That code didn't match. Check your authenticator app, or use a recovery code." });
    }
    signInChallenges.burn(challengeId);
    return issueSession(req, res, user, { factor });
  });

  // ── 2FA enrolment + management (authenticated) ──────────────────────

  router.get("/2fa/status", (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const row = getTotpRow(req.user.id);
    let recoveryCodesRemaining = 0;
    if (row && row.enabled && db) {
      try {
        const counted = db.prepare("SELECT COUNT(*) AS n FROM user_totp_recovery WHERE user_id = ? AND used_at IS NULL").get(req.user.id);
        recoveryCodesRemaining = counted?.n || 0;
      } catch (_e) { /* table absent */ }
    }
    return res.json({
      ok: true,
      enabled: !!(row && row.enabled),
      pending: !!row && !row.enabled,
      confirmedAt: row?.confirmed_at || null,
      recoveryCodesRemaining,
    });
  });

  // Begin (or restart) enrolment: mint a PENDING secret. Nothing is
  // enforced until /2fa/enable proves possession with a valid code.
  // The plaintext secret is returned in this response only, for the
  // authenticator setup (QR + manual entry); it is stored encrypted.
  router.post("/2fa/setup", (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Not authenticated" });
    if (!db) return res.status(503).json({ ok: false, error: "Two-factor authentication is unavailable on this server." });
    const existing = getTotpRow(req.user.id);
    if (existing && existing.enabled) {
      return res.status(409).json({ ok: false, error: "Two-factor authentication is already on. Turn it off first if you need to set it up again." });
    }
    const secret = generateSecretBase32();
    try {
      db.prepare(
        "INSERT INTO user_totp (user_id, secret_enc, enabled, last_step, created_at, confirmed_at) VALUES (?, ?, 0, -1, ?, NULL) " +
        "ON CONFLICT(user_id) DO UPDATE SET secret_enc = excluded.secret_enc, enabled = 0, last_step = -1, created_at = excluded.created_at, confirmed_at = NULL"
      ).run(req.user.id, encryptSecret(secret), Date.now());
    } catch (_e) {
      return res.status(503).json({ ok: false, error: "Two-factor authentication is unavailable on this server." });
    }
    const account = req.user.username || req.user.email || req.user.id;
    return res.json({ ok: true, secret, otpauthUri: buildOtpauthUri({ account, secretBase32: secret }) });
  });

  // Confirm enrolment: a valid code against the pending secret turns
  // enforcement ON and issues the recovery codes — returned in this
  // response only; at rest they exist solely as SHA-256 hashes.
  router.post("/2fa/enable", (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const row = getTotpRow(req.user.id);
    if (!row) return res.status(400).json({ ok: false, error: "Start setup first, then confirm with a code from your authenticator." });
    if (row.enabled) return res.status(409).json({ ok: false, error: "Two-factor authentication is already on." });
    const secret = decryptSecret(row.secret_enc);
    const { code } = req.body || {};
    const verdict = secret ? verifyTotp(base32Decode(secret), code, { lastAcceptedStep: -1 }) : { ok: false };
    if (!verdict.ok) {
      return res.status(401).json({ ok: false, error: "That code didn't match the setup secret. Check the time on your phone and try again." });
    }
    const recoveryCodes = generateRecoveryCodes();
    try {
      db.prepare("UPDATE user_totp SET enabled = 1, confirmed_at = ?, last_step = ? WHERE user_id = ?").run(Date.now(), verdict.step, req.user.id);
      db.prepare("DELETE FROM user_totp_recovery WHERE user_id = ?").run(req.user.id);
      const insert = db.prepare("INSERT INTO user_totp_recovery (user_id, code_hash, used_at, created_at) VALUES (?, ?, NULL, ?)");
      for (const code of recoveryCodes) insert.run(req.user.id, hashRecoveryCode(code), Date.now());
    } catch (_e) {
      return res.status(503).json({ ok: false, error: "Two-factor authentication is unavailable on this server." });
    }
    auditLog("auth", "2fa_enabled", { userId: req.user.id, ip: req.ip, userAgent: req.headers["user-agent"] });
    return res.json({ ok: true, recoveryCodes });
  });

  // Shared gate for the destructive 2FA actions: the account password
  // AND a current second factor (TOTP or an unused recovery code).
  async function requirePasswordAndFactor(req, res) {
    const user = AuthDB.getUser(req.user.id);
    const { password, code } = req.body || {};
    if (!user || !(await verifyPassword(String(password || ""), user.passwordHash))) {
      res.status(401).json({ ok: false, error: "Your password didn't match." });
      return null;
    }
    if (!verifySecondFactor(user.id, code)) {
      res.status(401).json({ ok: false, error: "That code didn't match. Turning this off needs your password and a current code." });
      return null;
    }
    return user;
  }

  router.post("/2fa/disable", async (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Not authenticated" });
    if (!twoFactorEnabled(req.user.id)) return res.status(400).json({ ok: false, error: "Two-factor authentication is not on for this account." });
    const user = await requirePasswordAndFactor(req, res);
    if (!user) return;
    try {
      db.prepare("DELETE FROM user_totp WHERE user_id = ?").run(req.user.id);
      db.prepare("DELETE FROM user_totp_recovery WHERE user_id = ?").run(req.user.id);
    } catch (_e) {
      return res.status(503).json({ ok: false, error: "Two-factor authentication is unavailable on this server." });
    }
    auditLog("auth", "2fa_disabled", { userId: req.user.id, ip: req.ip, userAgent: req.headers["user-agent"] });
    return res.json({ ok: true });
  });

  // Replace the recovery-code set: the old set burns, the new set is
  // returned in this response only.
  router.post("/2fa/recovery-codes", async (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Not authenticated" });
    if (!twoFactorEnabled(req.user.id)) return res.status(400).json({ ok: false, error: "Two-factor authentication is not on for this account." });
    const user = await requirePasswordAndFactor(req, res);
    if (!user) return;
    const recoveryCodes = generateRecoveryCodes();
    try {
      db.prepare("DELETE FROM user_totp_recovery WHERE user_id = ?").run(req.user.id);
      const insert = db.prepare("INSERT INTO user_totp_recovery (user_id, code_hash, used_at, created_at) VALUES (?, ?, NULL, ?)");
      for (const code of recoveryCodes) insert.run(req.user.id, hashRecoveryCode(code), Date.now());
    } catch (_e) {
      return res.status(503).json({ ok: false, error: "Two-factor authentication is unavailable on this server." });
    }
    auditLog("auth", "2fa_recovery_regenerated", { userId: req.user.id, ip: req.ip, userAgent: req.headers["user-agent"] });
    return res.json({ ok: true, recoveryCodes });
  });

  router.get("/me", (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Not authenticated" });
    // Pull the declared region/nation directly so the frontend knows
    // whether to show "Choose Your Universe" onboarding.
    let declaredRegional = null;
    let declaredNational = null;
    let primaryLens = null;
    let brainMode = "private";
    let brainModeSetAt = null;
    try {
      if (db) {
        const row = db.prepare(
          "SELECT declared_regional, declared_national, primary_lens FROM users WHERE id = ?"
        ).get(req.user.id);
        if (row) {
          declaredRegional = row.declared_regional || null;
          declaredNational = row.declared_national || null;
          primaryLens = row.primary_lens || null;
        }
      }
    } catch (_e) { /* columns may not exist on older schemas — fall through */ }
    try {
      if (db) {
        const bmRow = db.prepare(
          "SELECT brain_mode, brain_mode_set_at FROM users WHERE id = ?"
        ).get(req.user.id);
        if (bmRow) {
          brainMode = bmRow.brain_mode === "high_power" ? "high_power" : "private";
          brainModeSetAt = bmRow.brain_mode_set_at || null;
        }
      }
    } catch (_e) { /* migration 397 not applied on older schemas — fail closed to 'private' */ }

    res.json({
      ok: true,
      user: {
        id: req.user.id,
        username: req.user.username,
        email: req.user.email,
        role: req.user.role,
        scopes: req.user.scopes,
        declaredRegional,
        declaredNational,
        primaryLens,
        brainMode,
        // The user has never made an explicit choice (every account
        // defaults to 'private' via the migration's column default, so
        // brainMode alone can't distinguish "chose private" from "never
        // asked") — the frontend uses this, not brainMode itself, to
        // decide whether to show the ChooseYourBrain onboarding step.
        needsBrainModeChoice: !brainModeSetAt,
        // Rollout gate (CONCORD_HIGH_POWER_ALLOWLIST) — independent of
        // brain_mode. The frontend uses this to decide whether to show
        // the High Power card/toggle at all; Private is never gated by
        // it. See lib/high-power-allowlist.js for the full contract.
        highPowerAllowed: isHighPowerModeAllowed(req.user.id),
        // Convenience: frontend gate for the onboarding screen.
        needsOnboarding: !declaredRegional && !declaredNational && !primaryLens,
      }
    });
  });

  // POST /choose-universe — set region / nation / primary lens in one
  // call. The "Choose Your Universe" post-signup screen hits this. All
  // three fields are optional individually, but the caller must pass
  // at least one. Adds the primary_lens column lazily if the schema
  // doesn't have it yet.
  router.post("/choose-universe", (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const { regional, national, primaryLens } = req.body || {};

    if (!regional && !national && !primaryLens) {
      return res.status(400).json({
        ok: false,
        error: "must_provide_at_least_one",
        fields: ["regional", "national", "primaryLens"],
      });
    }

    try {
      // Ensure primary_lens column exists (idempotent).
      try {
        const cols = db.prepare("PRAGMA table_info(users)").all();
        if (!cols.some((c) => c.name === "primary_lens")) {
          db.exec("ALTER TABLE users ADD COLUMN primary_lens TEXT");
        }
      } catch (_e) { /* best-effort */ }

      const now = new Date().toISOString();

      // Fetch existing so we don't null out fields the caller omitted.
      const existing = db.prepare(
        "SELECT declared_regional, declared_national, primary_lens FROM users WHERE id = ?"
      ).get(req.user.id);
      if (!existing) return res.status(404).json({ ok: false, error: "user_not_found" });

      const nextRegional = regional !== undefined ? (regional || null) : existing.declared_regional;
      const nextNational = national !== undefined ? (national || null) : existing.declared_national;
      const nextPrimaryLens = primaryLens !== undefined ? (primaryLens || null) : existing.primary_lens;

      // Record location history if we changed region/nation.
      if (nextRegional !== existing.declared_regional || nextNational !== existing.declared_national) {
        try {
          db.prepare(`
            INSERT INTO user_location_history (id, user_id, regional, national, previous_regional, previous_national, changed_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            `ulh_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`,
            req.user.id,
            nextRegional,
            nextNational,
            existing.declared_regional,
            existing.declared_national,
            now,
          );
        } catch (_e) { /* history table may not exist yet — non-fatal */ }
      }

      db.prepare(`
        UPDATE users
        SET declared_regional = ?,
            declared_national = ?,
            primary_lens = ?,
            location_declared_at = COALESCE(location_declared_at, ?)
        WHERE id = ?
      `).run(nextRegional, nextNational, nextPrimaryLens, now, req.user.id);

      auditLog("auth", "choose_universe", {
        userId: req.user.id,
        regional: nextRegional,
        national: nextNational,
        primaryLens: nextPrimaryLens,
        ip: req.ip,
      });

      // Drop the cached viewer-location so userVisibleDTUs sees the
      // new region / nation on the very next feed query instead of
      // waiting out the TTL.
      try { invalidateViewerLocation?.(req.user.id); } catch (_e) { /* best-effort */ }

      return res.json({
        ok: true,
        universe: {
          regional: nextRegional,
          national: nextNational,
          primaryLens: nextPrimaryLens,
        },
      });
    } catch (e) {
      console.error("[auth] choose-universe failed:", e?.message);
      return res.status(500).json({ ok: false, error: "Internal error" });
    }
  });

  // POST /choose-brain-mode — Private Mode / High Power Mode. Private is
  // the durable default for every account (migration 397's column
  // default); this is the explicit opt-in surface for High Power. A
  // dedicated endpoint rather than folding into choose-universe above —
  // that handler's region/nation validation is unrelated, and conflating
  // them risks a future edit to one accidentally touching the other.
  //
  // The written value is the WHOLE-ACCOUNT guarantee: byo-router.js
  // #getBrainMode reads this same column and gates every one of the 4
  // LLM dispatch chokepoints (ctx.llm.chat, callBrain, streaming chat,
  // and its fallback) on it. Private always wins, even over a
  // configured BYO key, so choosing 'private' here is a hard guarantee,
  // not a preference.
  //
  // Rollout gate: CONCORD_HIGH_POWER_ALLOWLIST (lib/high-power-allowlist.js).
  // Re-checked HERE, server-side, not just hidden in the frontend UI — a
  // client that skips (or never loads) the visibility check can't bypass
  // it by calling this endpoint directly. Private is NEVER gated by this;
  // only an attempt to set 'high_power' can be rejected.
  router.post("/choose-brain-mode", (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Not authenticated" });
    const { brainMode } = req.body || {};
    if (brainMode !== "private" && brainMode !== "high_power") {
      return res.status(400).json({
        ok: false,
        error: "invalid_brain_mode",
        allowed: ["private", "high_power"],
      });
    }
    if (brainMode === "high_power" && !isHighPowerModeAllowed(req.user.id)) {
      return res.status(403).json({ ok: false, error: "high_power_not_available" });
    }

    try {
      // Defensive: migration 397 adds these columns, but degrade
      // gracefully for a minimal/pre-migration schema (same convention
      // as choose-universe's primary_lens lazy-add above) rather than
      // 500ing a user out of the onboarding flow.
      try {
        const cols = db.prepare("PRAGMA table_info(users)").all();
        if (!cols.some((c) => c.name === "brain_mode")) {
          db.exec(`ALTER TABLE users ADD COLUMN brain_mode TEXT NOT NULL DEFAULT 'private' CHECK (brain_mode IN ('private','high_power'))`);
        }
        if (!cols.some((c) => c.name === "brain_mode_set_at")) {
          db.exec(`ALTER TABLE users ADD COLUMN brain_mode_set_at INTEGER`);
        }
      } catch (_e) { /* best-effort */ }

      const now = Math.floor(Date.now() / 1000);
      db.prepare(`UPDATE users SET brain_mode = ?, brain_mode_set_at = ? WHERE id = ?`).run(brainMode, now, req.user.id);
      globalThis.__concordBustUserCache?.(req.user.id);

      auditLog("auth", "choose_brain_mode", {
        userId: req.user.id,
        brainMode,
        ip: req.ip,
      });

      return res.json({ ok: true, brainMode, brainModeSetAt: now });
    } catch (e) {
      console.error("[auth] choose-brain-mode failed:", e?.message);
      return res.status(500).json({ ok: false, error: "Internal error" });
    }
  });

  // Logout - clears auth cookie + blacklists token (Tier 1: Auth Hardening)
  router.post("/logout", authRateLimitMiddleware, (req, res) => {
    // Blacklist current access token so it can't be replayed
    const cookieToken = req.cookies?.concord_auth;
    if (cookieToken && jwt) {
      try {
        const decoded = jwt.decode(cookieToken);
        if (decoded?.jti) {
          const expiresAt = decoded.exp ? decoded.exp * 1000 : Date.now() + 7 * 86400000;
          _TOKEN_BLACKLIST.revoke(decoded.jti, expiresAt, decoded.userId || decoded.sub || (req.user && req.user.id));
        }
      } catch (_e) { logger.debug('auth', 'silent catch', { error: _e?.message }); }
    }

    // Also revoke refresh token
    const refreshCookie = req.cookies?.[REFRESH_TOKEN_COOKIE];
    if (refreshCookie && jwt) {
      try {
        const decoded = jwt.decode(refreshCookie);
        if (decoded?.jti) _TOKEN_BLACKLIST.revoke(decoded.jti, Date.now() + 30 * 86400000, decoded.userId || decoded.sub || (req.user && req.user.id));
        if (decoded?.family) _REFRESH_FAMILIES.delete(decoded.family);
      } catch (_e) { logger.debug('auth', 'silent catch', { error: _e?.message }); }
    }

    // Audit logout
    if (req.user) {
      auditLog("auth", "logout", {
        userId: req.user.id,
        username: req.user.username,
        ip: req.ip,
        userAgent: req.headers["user-agent"]
      });
    }

    // Clear personal locker key from memory
    if (clearLockerKey && req.user?.id) clearLockerKey(req.user.id);

    // Clear auth cookies
    clearAuthCookie(res, req);

    res.json({ ok: true, message: "Logged out successfully" });
  });

  // ---- Refresh Token Endpoint (Tier 1: Auth Hardening) ----
  // AUTH: prod-write-mw — productionWriteAuthMiddleware (server.js:5808) enforces req.user for all writes in production
  // No-token-at-all short-circuits BEFORE authRateLimitMiddleware (2026-08-24,
  // found live during a real-browser load test). authRateLimiter is keyed on
  // IP + identity, and a refresh call carries no username/email — so identity
  // is always blank, meaning EVERY anonymous visitor sharing an IP (any
  // corporate/campus NAT, any mobile carrier CGNAT) shares one 5-per-15-min
  // bucket for this route. The frontend's own background pollers legitimately
  // attempt one refresh per fresh anonymous page load to check for an
  // existing session — that's correct behavior, not abuse — but with no
  // refresh cookie at all it was guaranteed to 401 and (skipSuccessfulRequests
  // counts failures) burn one of the 5 slots anyway. A handful of ordinary
  // anonymous visitors landing on any page from the same shared IP could
  // exhaust the whole budget before any of them ever tried to log in or
  // register — verified live: a fresh browser session with zero prior auth
  // activity hit 429 "Too many authentication attempts" on THIS route within
  // a few page loads. Skipping the limiter entirely for the "nothing to even
  // attempt" case is both more correct (no credentials were tried, so it
  // isn't a failed *attempt* in the sense the limiter exists to catch) and
  // cheaper (skips the limiter's bookkeeping for what is, in practice, the
  // single most common call this route ever receives).
  // The auth here is the httpOnly refresh-token COOKIE itself (same pattern as
  // the reset-token routes below): the inline guard rejects a missing cookie
  // with 401, and the handler calls verifyRefreshToken() before issuing a new
  // access token. There is no session to present at refresh time — that is the
  // point of the endpoint.
  // AUTH: token
  router.post("/refresh", (req, res, next) => {
    if (!req.cookies?.[REFRESH_TOKEN_COOKIE]) {
      return res.status(401).json({ ok: false, error: "No refresh token provided", code: "REFRESH_MISSING" });
    }
    next();
  }, authRateLimitMiddleware, (req, res) => {
    const refreshCookie = req.cookies?.[REFRESH_TOKEN_COOKIE];

    const decoded = verifyToken(refreshCookie);
    if (!decoded || decoded.type !== "refresh") {
      clearAuthCookie(res, req);
      return res.status(401).json({ ok: false, error: "Invalid or expired refresh token", code: "REFRESH_INVALID" });
    }

    // Check token family for theft detection (refresh token rotation)
    const family = _REFRESH_FAMILIES.get(decoded.family);
    if (family && family.currentJti !== decoded.jti) {
      // This refresh token was already used! Possible token theft.
      // Revoke the entire family and force re-login.
      _TOKEN_BLACKLIST.revokeAllForUser(decoded.userId);
      _REFRESH_FAMILIES.delete(decoded.family);
      clearAuthCookie(res, req);
      auditLog("security", "refresh_token_reuse", {
        userId: decoded.userId,
        family: decoded.family,
        ip: req.ip,
        userAgent: req.headers["user-agent"]
      });
      return res.status(401).json({ ok: false, error: "Token reuse detected. All sessions revoked for security.", code: "TOKEN_THEFT_DETECTED" });
    }

    // Revoke old refresh token
    _TOKEN_BLACKLIST.revoke(decoded.jti, decoded.exp ? decoded.exp * 1000 : Date.now() + 30 * 86400000, decoded.userId);

    // Issue new token pair (rotation)
    const user = AuthDB.getUser(decoded.userId);
    if (!user) {
      clearAuthCookie(res, req);
      return res.status(401).json({ ok: false, error: "User not found" });
    }

    const newAccessToken = createToken(user.id);
    const newRefreshToken = createRefreshToken(user.id);

    setAuthCookie(res, newAccessToken, req);
    if (newRefreshToken) setRefreshCookie(res, newRefreshToken, req);

    // Update family tracking
    try {
      const newDecoded = jwt.decode(newRefreshToken);
      if (newDecoded?.family) {
        _REFRESH_FAMILIES.set(newDecoded.family, { userId: user.id, currentJti: newDecoded.jti, rotatedAt: Date.now() });
      }
    } catch (_e) { logger.debug('auth', 'silent catch', { error: _e?.message }); }

    auditLog("auth", "token_refresh", { userId: user.id, ip: req.ip });

    res.json({
      ok: true,
      user: { id: user.id, username: user.username, email: user.email, role: user.role },
      token: newAccessToken
    });
  });

  // ---- Revoke All Sessions (Tier 1: Auth Hardening) ----
  router.post("/revoke-all-sessions", authRateLimitMiddleware, (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Not authenticated" });

    _TOKEN_BLACKLIST.revokeAllForUser(req.user.id);

    // Clear own family entries
    for (const [family, entry] of _REFRESH_FAMILIES) {
      if (entry.userId === req.user.id) _REFRESH_FAMILIES.delete(family);
    }

    auditLog("auth", "revoke_all_sessions", {
      userId: req.user.id,
      ip: req.ip,
      userAgent: req.headers["user-agent"]
    });

    clearAuthCookie(res, req);
    res.json({ ok: true, message: "All sessions revoked. Please log in again." });
  });

  // CSRF Token endpoint - provides token for state-changing requests
  router.get("/csrf-token", (req, res) => {
    const csrfToken = generateCsrfToken(req.user?.id || req.ip);

    // Set CSRF cookie (readable by JS for double-submit pattern)
    // Must use same sameSite policy as auth cookies so the CSRF cookie is
    // present whenever auth cookies are. "lax" ensures it's sent on same-site
    // navigations + fetch requests.
    const cookieDomain = process.env.COOKIE_DOMAIN || undefined;
    // Same Secure resolution as concord_auth / refresh — never bare NODE_ENV.
    // Missing helper must NOT default to Secure on local HTTP prod builds.
    res.cookie("csrf_token", csrfToken, {
      httpOnly: false, // JS needs to read this
      secure: typeof resolveCookieSecure === "function"
        ? resolveCookieSecure(req)
        : false,
      sameSite: process.env.COOKIE_SAME_SITE || "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: "/",
      ...(cookieDomain && { domain: cookieDomain }),
    });

    res.json({ ok: true, csrfToken });
  });

  // Audit log endpoint (admin only) - uses SQLite for persistent logs
  router.get("/audit-log", requireRole("owner", "admin"), (req, res) => {
    const { limit = 100, offset = 0, category, action, userId, startDate, endDate } = req.query;

    // Use AuditDB for SQLite-backed queries (falls back to memory)
    const logs = AuditDB.query({
      limit: Number(limit),
      offset: Number(offset),
      category,
      action,
      userId,
      startDate,
      endDate
    });

    const total = AuditDB.count({ category, userId });

    res.json({
      ok: true,
      total,
      offset: Number(offset),
      limit: Number(limit),
      persistent: db !== null, // Indicates if using SQLite
      logs
    });
  });

  const requirePersonSession = (req, res) => {
    if (!req.user) {
      res.status(401).json({ ok: false, error: "auth_required" });
      return false;
    }
    if (!isPersonSession(req)) {
      res.status(403).json({ ok: false, error: "person_session_required" });
      return false;
    }
    return true;
  };

  router.post("/api-keys", authRateLimitMiddleware, validate("apiKeyCreate"), (req, res) => {
    if (!requirePersonSession(req, res)) return;
    const input = req.validated || req.body || {};
    if (input.expiresAt !== undefined) {
      return res.status(400).json({ ok: false, error: "expiry_not_supported" });
    }
    const normalized = normalizeSelfServeScopes(input.scopes);
    if (!normalized.ok) {
      return res.status(400).json({ ok: false, error: normalized.error });
    }
    const existing = AuthDB.getApiKeysByUser(req.user.id);
    if (existing.length >= SELF_SERVE_API_KEY_LIMIT) {
      return res.status(409).json({
        ok: false,
        error: "max_keys_reached",
        limit: SELF_SERVE_API_KEY_LIMIT,
      });
    }
    const name = String(input.name || "").trim();
    if (!name) return res.status(400).json({ ok: false, error: "invalid_name" });
    const apiKey = generateApiKey();
    const row = {
      id: uid("apikey"),
      userId: req.user.id,
      name,
      keyHash: hashApiKey(apiKey),
      keyPrefix: apiKey.slice(0, 8),
      scopes: normalized.scopes,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    };
    AuthDB.createApiKey(row);
    auditLog("api_key", "created", {
      userId: req.user.id,
      keyId: row.id,
      keyName: name,
      scopes: normalized.scopes,
      ip: req.ip,
      requestId: req.id,
    });
    return res.status(201).json({
      ok: true,
      apiKey,
      key: publicApiKey(row),
      limit: SELF_SERVE_API_KEY_LIMIT,
      remaining: SELF_SERVE_API_KEY_LIMIT - existing.length - 1,
      warning: "Save this API key now. It cannot be retrieved again.",
    });
  });

  router.get("/api-keys", (req, res) => {
    if (!requirePersonSession(req, res)) return;
    const keys = AuthDB.getApiKeysByUser(req.user.id).map(publicApiKey);
    return res.json({
      ok: true,
      apiKeys: keys,
      limit: SELF_SERVE_API_KEY_LIMIT,
      remaining: Math.max(0, SELF_SERVE_API_KEY_LIMIT - keys.length),
    });
  });

  router.delete("/api-keys/:keyId", authRateLimitMiddleware, (req, res) => {
    if (!requirePersonSession(req, res)) return;
    const deleted = AuthDB.deleteApiKey(req.params.keyId, req.user.id);
    if (!deleted) {
      return res.status(404).json({ ok: false, error: "key_not_found" });
    }
    auditLog("api_key", "deleted", {
      userId: req.user.id,
      keyId: req.params.keyId,
      ip: req.ip,
      requestId: req.id,
    });
    return res.json({ ok: true });
  });

  router.post("/api-keys/:keyId/rotate", authRateLimitMiddleware, (req, res) => {
    if (!requirePersonSession(req, res)) return;
    const existingKey = AuthDB.getApiKeysByUser(req.user.id)
      .find((key) => key.id === req.params.keyId);
    if (!existingKey) {
      return res.status(404).json({ ok: false, error: "key_not_found" });
    }
    const normalized = normalizeLegacyKeyScopes(existingKey.scopes);
    if (!normalized.ok) {
      return res.status(409).json({ ok: false, error: "legacy_scopes_not_rotatable" });
    }
    const newApiKey = generateApiKey();
    const baseName = String(existingKey.name || "API key").replace(/ \(rotated\)$/, "");
    const row = {
      id: uid("apikey"),
      userId: req.user.id,
      name: `${baseName} (rotated)`.slice(0, 100),
      keyHash: hashApiKey(newApiKey),
      keyPrefix: newApiKey.slice(0, 8),
      scopes: normalized.scopes,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    };
    let rotated;
    if (typeof AuthDB.rotateApiKey === "function") {
      rotated = AuthDB.rotateApiKey(req.params.keyId, req.user.id, row);
    } else {
      AuthDB.createApiKey(row);
      try {
        rotated = AuthDB.deleteApiKey(req.params.keyId, req.user.id);
      } catch (error) {
        try { AuthDB.deleteApiKey(row.id, req.user.id); } catch { /* surface rotation failure below */ }
        throw error;
      }
      if (!rotated) {
        try { AuthDB.deleteApiKey(row.id, req.user.id); } catch { /* orphan cleanup is best-effort on legacy stores */ }
      }
    }
    if (!rotated) {
      return res.status(409).json({ ok: false, error: "rotation_failed" });
    }
    auditLog("api_key", "rotated", {
      userId: req.user.id,
      oldKeyId: req.params.keyId,
      keyId: row.id,
      scopes: normalized.scopes,
      ip: req.ip,
      requestId: req.id,
    });
    return res.status(201).json({
      ok: true,
      apiKey: newApiKey,
      key: publicApiKey(row),
      warning: "Save this API key now. It cannot be retrieved again. The old key has been invalidated.",
    });
  });

  // Password change endpoint
  router.post("/change-password", authRateLimitMiddleware, validate("changePassword"), async (req, res) => {
    if (!req.user) return res.status(401).json({ ok: false, error: "Not authenticated" });

    const { currentPassword, newPassword } = req.validated || req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ ok: false, error: "Both current and new password required" });
    }

    if (newPassword.length < 12) {
      return res.status(400).json({ ok: false, error: "New password must be at least 12 characters" });
    }

    // Verify current password
    const user = AuthDB.getUser(req.user.id);
    if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
      auditLog("auth", "password_change_failed", {
        userId: req.user.id,
        reason: "invalid_current_password",
        ip: req.ip,
        requestId: req.id
      });
      return res.status(401).json({ ok: false, error: "Current password is incorrect" });
    }

    // Update password in database
    const _newHash = await hashPassword(newPassword);
    if (db) {
      const stmt = db.prepare("UPDATE users SET password_hash = ? WHERE id = ?");
      stmt.run(_newHash, req.user.id);
    } else {
      user.passwordHash = _newHash;
      saveAuthData();
    }
    globalThis.__concordBustUserCache?.(req.user.id);

    auditLog("auth", "password_changed", {
      userId: req.user.id,
      ip: req.ip,
      requestId: req.id
    });

    structuredLog("info", "password_changed", { userId: req.user.id });

    res.json({ ok: true, message: "Password changed successfully" });
  });

  // ── Password recovery: forgot → emailed token → reset ──────────────────────
  // The token machinery lives in lib/email-service.js (1h expiry, single-use).
  // NON-ENUMERATING by design: /forgot-password returns the IDENTICAL 200 body
  // whether or not the email exists, so the endpoint can't be used to discover
  // accounts. HONEST when SMTP isn't configured: `emailConfigured:false` rides
  // the response so the UI tells the user delivery isn't set up (the service
  // console-logs the reset link in dev) instead of pretending an email is on
  // its way — never a fake "sent".
  // AUTH: public — a locked-out user has no session to present; protected by authRateLimitMiddleware + a per-mailbox limiter, and non-enumerating (see the block comment above).
  router.post("/forgot-password", authRateLimitMiddleware, async (req, res) => {
    const email = String(req.body?.email || "").trim().toLowerCase();
    if (!email || !email.includes("@") || email.length > 254) {
      return res.status(400).json({ ok: false, error: "A valid email is required" });
    }
    // Per-mailbox limiter (reuses the per-account bucket) so one address can't
    // be spammed with reset mail even from many IPs.
    if (!checkAccountRateLimit(`pwreset:${email}`)) {
      return res.status(429).json({ ok: false, error: "Too many reset requests — try again later" });
    }
    const generic = {
      ok: true,
      message: "If an account exists for that email, a reset link has been sent.",
      emailConfigured: !!getEmailServiceStatus()?.configured,
    };
    try {
      const user = AuthDB.getUserByEmail(email);
      if (user) {
        await sendPasswordResetEmail(user.id, email, user.username);
        auditLog("auth", "password_reset_requested", { userId: user.id, ip: req.ip, requestId: req.id });
      }
    } catch (e) {
      // Still return the generic body — a provider hiccup must not enumerate.
      structuredLog("error", "password_reset_request_failed", { error: String(e?.message || e) });
    }
    return res.json(generic);
  });

  // AUTH: public — auth here is the single-use reset token itself (verifyResetToken), not a session; protected by authRateLimitMiddleware.
  router.post("/reset-password", authRateLimitMiddleware, async (req, res) => {
    const token = String(req.body?.token || "");
    const newPassword = String(req.body?.newPassword || "");
    if (!token) return res.status(400).json({ ok: false, error: "Reset token required" });
    if (newPassword.length < 12) {
      return res.status(400).json({ ok: false, error: "New password must be at least 12 characters" });
    }
    const entry = verifyResetToken(token); // { valid, userId?, email? } — ALWAYS an object
    const user = entry?.valid ? AuthDB.getUser(entry.userId) : null;
    if (!entry?.valid || !user) {
      // Same message for expired/unknown token and vanished user — no oracle.
      return res.status(400).json({ ok: false, error: "Invalid or expired reset link — request a new one" });
    }
    const _resetHash = await hashPassword(newPassword);
    if (db) {
      db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(_resetHash, user.id);
    } else {
      user.passwordHash = _resetHash;
      saveAuthData();
    }
    globalThis.__concordBustUserCache?.(user.id);
    consumeResetToken(token); // single-use — a leaked link dies on first redemption
    // Security best practice: a password reset invalidates every outstanding
    // session (the attacker who prompted the reset may hold one).
    try {
      _TOKEN_BLACKLIST.revokeAllForUser(user.id);
      for (const [family, fam] of _REFRESH_FAMILIES) {
        if (fam.userId === user.id) _REFRESH_FAMILIES.delete(family);
      }
    } catch { /* revocation is defense-in-depth; the reset itself already succeeded */ }
    auditLog("auth", "password_reset_completed", { userId: user.id, ip: req.ip, requestId: req.id });
    structuredLog("info", "password_reset_completed", { userId: user.id });
    return res.json({ ok: true, message: "Password reset — you can now sign in with your new password." });
  });

  return router;
}
