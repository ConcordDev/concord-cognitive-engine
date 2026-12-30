import { guardAnonWrites } from "../lib/lens-authz.js";
import { fetchJsonWithTimeout } from "../lib/external-fetch.js";

// secFin — fail-CLOSED numeric coercion for the threat/incident scoring
// calculators. A poisoned input ("Infinity"/"1e999"/NaN/"abc") must NEVER leak
// a non-finite number into a rendered risk score. parseFloat("Infinity") is
// Infinity and `Infinity || fallback` keeps Infinity, so the bare `|| 3`
// patterns the scorers used were poisonable. This clamps to the 1..5 rating
// band the UI inputs are bounded to, falling back to `def` for anything
// non-finite or out of range.
function secFin(v, def, lo = 1, hi = 5) {
  const n = typeof v === "number" ? v : parseFloat(v);
  if (!Number.isFinite(n)) return def;
  if (n < lo) return lo;
  if (n > hi) return hi;
  return n;
}

export default function registerSecurityActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // Params are always a plain object by the time a handler reads them:
  // null/array/primitive params become {} so handlers refuse plainly
  // on their required fields instead of throwing on a dereference.
  const registerRaw = registerLensAction;
  registerLensAction = (domain, name, handler) => registerRaw(domain, name,
    (ctx, artifact, params) => handler(ctx, artifact,
      params && typeof params === "object" && !Array.isArray(params) ? params : {}));
  registerLensAction("security", "incidentTrend", (ctx, artifact, _params) => {
    const rawIncidents = artifact?.data?.incidents ?? artifact?.data;
    const incidents = (Array.isArray(rawIncidents) ? rawIncidents : [rawIncidents])
      .filter((x) => x && typeof x === "object");
    const byType = {};
    const byLocation = {};
    const byMonth = {};
    incidents.forEach(inc => {
      const type = inc.type || 'unknown';
      const location = inc.location || 'unknown';
      const month = (typeof inc.date === 'string' ? inc.date : '').substring(0, 7) || 'unknown';
      byType[type] = (byType[type] || 0) + 1;
      byLocation[location] = (byLocation[location] || 0) + 1;
      byMonth[month] = (byMonth[month] || 0) + 1;
    });
    return { ok: true, result: { byType, byLocation, byMonth, totalIncidents: incidents.length, analyzedAt: new Date().toISOString() } };
  });

  registerLensAction("security", "patrolCoverage", (ctx, artifact, _params) => {
    const checkpoints = (Array.isArray(artifact?.data?.checkpoints) ? artifact.data.checkpoints : [])
      .filter((x) => x && typeof x === "object");
    if (checkpoints.length === 0) return { ok: true, result: { coverage: 0, completed: 0, total: 0 } };
    const completed = checkpoints.filter(cp => cp.status === 'completed' || cp.checkedAt).length;
    const coverage = Math.round((completed / checkpoints.length) * 100);
    const missed = checkpoints.filter(cp => cp.status !== 'completed' && !cp.checkedAt).map(cp => ({ location: cp.location, scheduledTime: cp.time }));
    return { ok: true, result: { patrol: artifact?.title, coverage, completed, total: checkpoints.length, missed } };
  });

  registerLensAction("security", "threatMatrix", (ctx, artifact, _params) => {
    const rawThreats = artifact?.data?.threats ?? artifact?.data;
    const threats = (Array.isArray(rawThreats) ? rawThreats : [rawThreats])
      .filter((x) => x && typeof x === "object");
    const matrix = threats.map(t => {
      const severity = secFin(t.severity, 3);
      const likelihood = secFin(t.probability != null ? t.probability : t.likelihood, 3);
      const riskScore = severity * likelihood;
      return {
        name: t.name || artifact?.title,
        type: t.type || 'unknown',
        severity,
        likelihood,
        riskScore,
        riskLevel: riskScore >= 15 ? 'critical' : riskScore >= 10 ? 'high' : riskScore >= 5 ? 'medium' : 'low',
        mitigations: t.mitigations || [],
      };
    }).sort((a, b) => b.riskScore - a.riskScore);
    return { ok: true, result: { matrix, totalThreats: matrix.length, criticalCount: matrix.filter(m => m.riskLevel === 'critical').length } };
  });

  registerLensAction("security", "incidentEscalate", (ctx, artifact, params) => {
  try {
    const incident = artifact?.data || {};
    // severity may arrive as a P1..P5 string (page artifact) or a 1..5 number
    // (escalate panel). Map the P-scale to a numeric 1..5 (P1 = highest = 5),
    // then fail-closed so a poisoned "Infinity"/NaN can't leak into the score.
    const P_SCALE = { P1: 5, P2: 4, P3: 3, P4: 2, P5: 1 };
    const rawSeverity = incident.severity != null ? incident.severity : params.severity;
    const severity = typeof rawSeverity === "string" && P_SCALE[rawSeverity] != null
      ? P_SCALE[rawSeverity]
      : secFin(rawSeverity, 3);
    const impact = incident.impact || params.impact || 'medium';
    const type = incident.type || params.type || 'unknown';

    const impactScore = { critical: 5, high: 4, medium: 3, low: 2, minimal: 1 }[impact] || 3;
    const escalationScore = severity * impactScore;

    let level, responseTime, notifyRoles;
    if (escalationScore >= 20) {
      level = 'critical';
      responseTime = '15 minutes';
      notifyRoles = ['security_director', 'ciso', 'executive_team', 'incident_commander', 'legal'];
    } else if (escalationScore >= 12) {
      level = 'high';
      responseTime = '1 hour';
      notifyRoles = ['security_manager', 'incident_commander', 'team_lead'];
    } else if (escalationScore >= 6) {
      level = 'medium';
      responseTime = '4 hours';
      notifyRoles = ['security_manager', 'team_lead'];
    } else {
      level = 'low';
      responseTime = '24 hours';
      notifyRoles = ['team_lead'];
    }

    const notifications = notifyRoles.map(role => ({
      role,
      method: escalationScore >= 20 ? 'phone_and_email' : escalationScore >= 12 ? 'email_and_slack' : 'email',
      priority: level,
    }));

    return {
      ok: true,
      result: {
        incidentId: artifact?.id,
        title: artifact?.title,
        type,
        severity,
        impact,
        escalationScore,
        escalationLevel: level,
        requiredResponseTime: responseTime,
        notifications,
        escalatedAt: new Date().toISOString(),
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("security", "threatAssessment", (ctx, artifact, _params) => {
  try {
    const rawThreats = artifact?.data?.threats ?? artifact?.data;
    const threats = (Array.isArray(rawThreats) ? rawThreats : [rawThreats])
      .filter((x) => x && typeof x === "object");
    const assessments = threats.map(t => {
      const probability = secFin(t.probability != null ? t.probability : t.likelihood, 3);
      const impact = secFin(t.impact != null ? t.impact : t.severity, 3);
      const riskScore = Math.round(probability * impact * 100) / 100;
      const vulnerabilities = t.vulnerabilities || [];
      const existingControls = t.controls || t.mitigations || [];
      const controlEffectiveness = existingControls.length > 0
        ? Math.round(existingControls.filter(c => c.status === 'active' || c.effective).length / existingControls.length * 100)
        : 0;
      const residualRisk = Math.round(riskScore * (1 - controlEffectiveness / 100) * 100) / 100;

      const mitigations = [];
      if (residualRisk >= 15) mitigations.push('Implement immediate containment measures');
      if (vulnerabilities.length > 0) mitigations.push(`Address ${vulnerabilities.length} identified vulnerabilit${vulnerabilities.length === 1 ? 'y' : 'ies'}`);
      if (controlEffectiveness < 50) mitigations.push('Strengthen existing security controls');
      if (probability >= 4) mitigations.push('Deploy proactive monitoring and early warning systems');
      if (impact >= 4) mitigations.push('Develop and test business continuity plan');

      return {
        name: t.name || artifact?.title,
        type: t.type || 'unknown',
        probability,
        impact,
        riskScore,
        riskLevel: riskScore >= 20 ? 'critical' : riskScore >= 12 ? 'high' : riskScore >= 6 ? 'medium' : 'low',
        vulnerabilities: vulnerabilities.length,
        existingControls: existingControls.length,
        controlEffectiveness,
        residualRisk,
        mitigations,
      };
    }).sort((a, b) => b.riskScore - a.riskScore);

    const overallRisk = assessments.length > 0 ? Math.round(assessments.reduce((s, a) => s + a.riskScore, 0) / assessments.length * 100) / 100 : 0;

    return {
      ok: true,
      result: {
        assessedAt: new Date().toISOString(),
        threatsAssessed: assessments.length,
        overallRiskScore: overallRisk,
        overallRiskLevel: overallRisk >= 20 ? 'critical' : overallRisk >= 12 ? 'high' : overallRisk >= 6 ? 'medium' : 'low',
        criticalCount: assessments.filter(a => a.riskLevel === 'critical').length,
        highCount: assessments.filter(a => a.riskLevel === 'high').length,
        assessments,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("security", "vulnerabilityScan", (ctx, artifact, _params) => {
  try {
    const rawSystems = artifact?.data?.systems ?? artifact?.data?.assets ?? artifact?.data;
    const systems = (Array.isArray(rawSystems) ? rawSystems : [rawSystems])
      .filter((x) => x && typeof x === "object");
    const findings = [];

    for (const sys of systems) {
      const sysName = sys.name || sys.hostname || artifact?.title;

      // Check configurations
      const configs = sys.configurations || sys.config || {};
      if (configs.firewall === false || configs.firewallEnabled === false) {
        findings.push({ system: sysName, type: 'configuration', severity: 'critical', detail: 'Firewall disabled' });
      }
      if (configs.defaultCredentials || configs.defaultPassword) {
        findings.push({ system: sysName, type: 'weak_password', severity: 'critical', detail: 'Default credentials in use' });
      }
      if (configs.encryption === false || configs.encryptionEnabled === false) {
        findings.push({ system: sysName, type: 'configuration', severity: 'high', detail: 'Encryption disabled' });
      }
      if (configs.mfa === false || configs.mfaEnabled === false) {
        findings.push({ system: sysName, type: 'configuration', severity: 'high', detail: 'Multi-factor authentication disabled' });
      }

      // Expired certificates
      const certs = (Array.isArray(sys.certificates) ? sys.certificates : []).filter((x) => x && typeof x === 'object');
      const now = new Date();
      for (const cert of certs) {
        const expiry = cert.expiryDate ? new Date(cert.expiryDate) : null;
        if (expiry && expiry < now) {
          findings.push({ system: sysName, type: 'expired_cert', severity: 'high', detail: `Certificate '${cert.name || cert.domain || 'unknown'}' expired ${cert.expiryDate}` });
        } else if (expiry) {
          const daysLeft = Math.ceil((expiry - now) / (1000 * 60 * 60 * 24));
          if (daysLeft <= 30) {
            findings.push({ system: sysName, type: 'expiring_cert', severity: 'medium', detail: `Certificate '${cert.name || cert.domain || 'unknown'}' expires in ${daysLeft} days` });
          }
        }
      }

      // Open ports
      const openPorts = Array.isArray(sys.openPorts) ? sys.openPorts : (Array.isArray(sys.ports) ? sys.ports : []);
      const riskyPorts = [21, 23, 25, 135, 139, 445, 3389];
      for (const port of openPorts) {
        const portNum = port && typeof port === 'object' ? port.port : port;
        if (riskyPorts.includes(portNum)) {
          findings.push({ system: sysName, type: 'open_port', severity: 'medium', detail: `Risky port ${portNum} is open` });
        }
      }

      // Weak passwords
      const accounts = (Array.isArray(sys.accounts) ? sys.accounts : (Array.isArray(sys.users) ? sys.users : [])).filter((x) => x && typeof x === 'object');
      for (const acct of accounts) {
        if (acct.passwordAge && acct.passwordAge > 90) {
          findings.push({ system: sysName, type: 'weak_password', severity: 'medium', detail: `Account '${acct.name || acct.username}' password age: ${acct.passwordAge} days` });
        }
        if (acct.weakPassword || acct.passwordStrength === 'weak') {
          findings.push({ system: sysName, type: 'weak_password', severity: 'high', detail: `Account '${acct.name || acct.username}' has weak password` });
        }
      }
    }

    findings.sort((a, b) => {
      const sev = { critical: 0, high: 1, medium: 2, low: 3 };
      // `sev[x] ?? 4` — NOT `|| 4`: critical's rank is 0, and `0 || 4` collapses
      // to 4, which sorted criticals LAST. Use nullish coalescing so rank 0 is
      // honored and criticals sort first (the order the findings card renders).
      return (sev[a.severity] ?? 4) - (sev[b.severity] ?? 4);
    });

    const criticalCount = findings.filter(f => f.severity === 'critical').length;
    const highCount = findings.filter(f => f.severity === 'high').length;
    const mediumCount = findings.filter(f => f.severity === 'medium').length;
    const lowCount = findings.filter(f => f.severity === 'low').length;
    return {
      ok: true,
      result: {
        scannedAt: new Date().toISOString(),
        systemsScanned: systems.length,
        totalFindings: findings.length,
        criticalCount,
        highCount,
        mediumCount,
        // bySeverity — the ThreatVulnPanel "Vulnerability findings" card renders
        // Object.entries(scanResult.bySeverity) as severity-count chips. Without
        // this object the chips silently render nothing (the dead-card class).
        // Only non-zero buckets are surfaced so the chip row stays uncluttered.
        bySeverity: Object.fromEntries(
          Object.entries({ critical: criticalCount, high: highCount, medium: mediumCount, low: lowCount })
            .filter(([, n]) => n > 0),
        ),
        findings,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("security", "evidenceChain", (ctx, artifact, _params) => {
    const evidenceLog = Array.isArray(artifact?.data?.evidenceLog) ? artifact.data.evidenceLog : [];
    let intact = true;
    const issues = [];
    for (let i = 0; i < evidenceLog.length; i++) {
      const entry = evidenceLog[i];
      if (!entry || typeof entry !== "object" || !entry.handler || !entry.date) {
        intact = false;
        issues.push({ position: i, issue: 'Missing handler or date', entry });
      }
      if (i > 0 && entry && typeof entry.date === "string"
        && typeof evidenceLog[i - 1]?.date === "string" && entry.date < evidenceLog[i - 1].date) {
        intact = false;
        issues.push({ position: i, issue: 'Date out of sequence', entry });
      }
    }
    return { ok: true, result: { investigationId: artifact?.id, intact, transfers: evidenceLog.length, issues, verifiedAt: new Date().toISOString() } };
  });

  // ─── Vulnerability management + Night Watch substrate ─────────────
  // Hardening (lens 25 refinement): placeholder identities never reach
  // a per-user bucket; inputs are strict (no coercion, no silent enum
  // defaults, no truncation); refused writes validate before mutating;
  // terminal records stay terminal; board/export/list project typed
  // allowlists so legacy extra fields never travel; import validates
  // every row, reconciles added/skipped/rejected and refuses over-cap
  // files whole instead of truncating them.
  function getSecurityState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.securityLens) STATE.securityLens = {};
    const s = STATE.securityLens;
    for (const k of ["assets", "vulns", "events", "rules", "incidents", "cameras", "badgeEvents", "patrols", "evidence", "watchCalendarReceipts"]) {
      if (!(s[k] instanceof Map)) s[k] = new Map();
    }
    return s;
  }
  const getSecState = getSecurityState;
  const getWatchState = getSecurityState;
  function saveSecurity() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const secId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  // Placeholder identities never reach a per-user bucket, in any
  // spelling: surrounding whitespace and case are stripped before the
  // check, so " anon" is signed out, not a bucket of its own.
  const PLACEHOLDER_IDS = new Set(["anon", "anonymous", "guest"]);
  const secActor = (ctx) => {
    const raw = ctx?.actor?.userId ?? ctx?.userId ?? null;
    // A non-string actor id (object/array/boolean/number) is not an
    // identity — never String() it into a bucket of its own.
    if (typeof raw !== "string") return null;
    const id = raw.trim();
    if (!id || PLACEHOLDER_IDS.has(id.toLowerCase())) return null;
    return id;
  };
  const signInRefusal = () => ({ ok: false, error: "sign in to use the watch desk" });
  const bad = (error) => ({ ok: false, error });
  const rows = (s, key, u) => {
    // A malformed (non-array) bucket is replaced with a real stored
    // list, like malformed calendar receipts — returning a detached
    // [] would report writes as filed while the row vanishes.
    if (!Array.isArray(s[key].get(u))) s[key].set(u, []);
    return s[key].get(u);
  };
  const secAssets = (s, u) => rows(s, "assets", u);
  const secVulns = (s, u) => rows(s, "vulns", u);
  const secEvents = (s, u) => rows(s, "events", u);
  const secRules = (s, u) => rows(s, "rules", u);
  const secIncidents = (s, u) => rows(s, "incidents", u);
  const secCameras = (s, u) => rows(s, "cameras", u);
  const secBadgeEvents = (s, u) => rows(s, "badgeEvents", u);
  const secPatrols = (s, u) => rows(s, "patrols", u);
  const secEvidence = (s, u) => rows(s, "evidence", u);

  // Strict field readers: undefined/null means absent; anything else
  // must already be the right type and within bounds.
  function fStr(v, max, label) {
    if (v === undefined || v === null) return { value: "" };
    if (typeof v !== "string") return { error: `${label} must be text` };
    if (v.length > max) return { error: `${label} is too long (max ${max} characters)` };
    return { value: v.trim() };
  }
  function fBool(v, label) {
    if (v === undefined || v === null) return { value: false };
    if (typeof v !== "boolean") return { error: `${label} must be true or false` };
    return { value: v };
  }
  function fEnum(v, allowed, label, fallback) {
    // Absent (undefined/null) defaults; an empty string is a supplied
    // value and refuses instead of silently defaulting.
    if (v === undefined || v === null) return { value: fallback };
    if (!allowed.includes(v)) return { error: `${label} must be one of: ${allowed.join(", ")}` };
    return { value: v };
  }
  function fInt(v, label, lo, hi, fallback) {
    // Absent defaults; an empty string is a supplied value and
    // refuses instead of silently defaulting (same as fEnum).
    if (v === undefined || v === null) return { value: fallback };
    if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) {
      return { error: `${label} must be a whole number from ${lo} to ${hi}` };
    }
    return { value: v };
  }
  // Strict ISO date-times only, with the calendar day verified:
  // 2026-02-30 refuses instead of rolling over to March 2, and
  // free-text dates refuse instead of being guessed at.
  function parseDateStrict(v) {
    if (typeof v !== "string") return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(?:[Zz]|[+-]\d{2}:?\d{2})?)?$/.exec(v.trim());
    if (!m) return null;
    const [, y, mo, d, hh, mm, ss] = m;
    const Y = +y, Mo = +mo, D = +d;
    const day = new Date(Date.UTC(Y, Mo - 1, D));
    if (day.getUTCFullYear() !== Y || day.getUTCMonth() !== Mo - 1 || day.getUTCDate() !== D) return null;
    if (hh !== undefined && (+hh > 23 || +mm > 59 || (ss !== undefined && +ss > 59))) return null;
    const parsed = new Date(v.trim());
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  function fDate(v, label) {
    if (v === undefined || v === null || v === "") return { value: null };
    if (typeof v !== "string") return { error: `${label} must be a date-time text value` };
    const d = parseDateStrict(v);
    if (!d) return { error: `${label} is not a valid date-time` };
    return { value: d.toISOString() };
  }
  function fIdList(v, label, max = 50) {
    if (v === undefined || v === null) return { value: [] };
    if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== "string" || !x.trim() || x.length > 120)) {
      return { error: `${label} must be a list of up to ${max} ids` };
    }
    return { value: [...new Set(v.map((x) => x.trim()))] };
  }
  function fStreamUrl(v) {
    const r = fStr(v, 600, "stream URL");
    if (r.error || !r.value) return r;
    let u;
    try { u = new URL(r.value); } catch { return { error: "stream URL is not a valid URL" }; }
    if (u.protocol !== "http:" && u.protocol !== "https:") return { error: "stream URL must start with http:// or https://" };
    if (u.username || u.password) return { error: "stream URL must not contain a username or password" };
    return { value: r.value };
  }
  const firstError = (...rs) => rs.find((r) => r && r.error)?.error || null;

  const VULN_STATUS = ["open", "triaged", "in_progress", "remediated", "accepted"];
  const EVENT_SEVERITY = ["info", "low", "medium", "high", "critical"];
  const sevRankE = (sv) => ({ info: 0, low: 1, medium: 2, high: 3, critical: 4 }[sv] ?? 0);
  const IR_PHASES = ["detected", "triaged", "investigating", "contained", "eradicated", "recovered", "closed"];
  const EVIDENCE_STATES = ["sealed", "logged", "handed_over"];
  function severityOf(cvss) {
    if (cvss == null || typeof cvss !== "number" || !Number.isFinite(cvss)) return "unknown";
    if (cvss >= 9) return "critical";
    if (cvss >= 7) return "high";
    if (cvss >= 4) return "medium";
    return "low";
  }
  const isOpenVuln = (v) => v && v.status !== "remediated" && v.status !== "accepted";
  const cleanLegacy = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const legacyDate = (v) => {
    const d = parseDateStrict(v);
    return d ? d.toISOString() : null;
  };
  // CVE identity is case-canonical: the validator accepts any case,
  // so cve-2026-77771 and CVE-2026-77771 are one CVE everywhere —
  // feed claims, stored vulns, projections and import identity.
  // The full id is validated as supplied and never truncated: a
  // long id is accepted whole (within a plain length bound) or
  // refused/skipped whole, so distinct CVEs sharing a prefix can
  // never collide into one identity. Non-CVE text is not a CVE id.
  const canonCve = (v) => {
    if (typeof v !== "string") return "";
    const t = v.trim();
    return t.length <= 64 && /^CVE-\d{4}-\d{4,}$/i.test(t) ? t.toUpperCase() : "";
  };
  const fCveId = (v) => {
    const r = fStr(v, 64, "CVE id");
    if (r.error || !r.value) return r;
    const c = canonCve(r.value);
    return c ? { value: c } : { error: "CVE id must look like CVE-YYYY-NNNN" };
  };

  // Typed allowlist projections. Legacy rows with extra fields,
  // wrong types or null entries project safely; nothing else travels.
  const projAsset = (a) => (!a || typeof a !== "object" || !cleanLegacy(a.id, 120) || !cleanLegacy(a.name, 160)) ? null : ({
    id: cleanLegacy(a.id, 120), name: cleanLegacy(a.name, 160),
    type: cleanLegacy(a.type, 60) || "service",
    vendor: cleanLegacy(a.vendor, 120) || null, version: cleanLegacy(a.version, 60) || null,
    critical: a.critical === true, createdAt: legacyDate(a.createdAt),
  });
  const projVuln = (v) => {
    if (!v || typeof v !== "object" || !cleanLegacy(v.id, 120) || !cleanLegacy(v.title, 240)) return null;
    const cvss = (typeof v.cvss === "number" && Number.isFinite(v.cvss) && v.cvss >= 0 && v.cvss <= 10) ? v.cvss : null;
    return {
      id: cleanLegacy(v.id, 120), cveId: canonCve(v.cveId) || null,
      title: cleanLegacy(v.title, 240), cvss,
      severity: cvss != null ? severityOf(cvss)
        : (["critical", "high", "medium", "low"].includes(v.severity) ? v.severity : "unknown"),
      status: VULN_STATUS.includes(v.status) ? v.status : "open",
      affectedAssetIds: Array.isArray(v.affectedAssetIds)
        ? [...new Set(v.affectedAssetIds.filter((x) => typeof x === "string").map((x) => x.slice(0, 120)))].slice(0, 50) : [],
      kev: v.kev === true, notes: cleanLegacy(v.notes, 2000), createdAt: legacyDate(v.createdAt),
    };
  };
  const projTimeline = (t) => (Array.isArray(t) ? t : [])
    .filter((e) => e && typeof e === "object" && legacyDate(e.at) && cleanLegacy(e.action, 80))
    .slice(0, 200)
    .map((e) => ({ at: legacyDate(e.at), action: cleanLegacy(e.action, 80), actor: cleanLegacy(e.actor, 120), detail: cleanLegacy(e.detail, 600) }));
  const projIncident = (i) => {
    if (!i || typeof i !== "object" || !cleanLegacy(i.id, 120) || !cleanLegacy(i.title, 240)) return null;
    const phase = IR_PHASES.includes(i.phase) ? i.phase : (IR_PHASES.includes(i.status) ? i.status : "detected");
    return {
      id: cleanLegacy(i.id, 120), title: cleanLegacy(i.title, 240),
      severity: ["P1", "P2", "P3", "P4", "P5"].includes(i.severity) ? i.severity : "P3",
      status: phase, phase,
      origin: cleanLegacy(i.origin, 40) || "manual",
      ruleId: cleanLegacy(i.ruleId, 120) || null,
      eventIds: Array.isArray(i.eventIds) ? i.eventIds.filter((x) => typeof x === "string").slice(0, 200) : [],
      matchCount: Number.isInteger(i.matchCount) && i.matchCount >= 0 ? i.matchCount : 0,
      assignee: cleanLegacy(i.assignee, 120) || null,
      playbookId: cleanLegacy(i.playbookId, 60) || null,
      playbookSteps: Array.isArray(i.playbookSteps) ? i.playbookSteps
        .map((st, idx) => ({ st, idx }))
        .filter(({ st }) => st && typeof st === "object" && cleanLegacy(st.text, 300))
        .slice(0, 30)
        .map(({ st, idx }) => ({ idx: Number.isInteger(st.idx) && st.idx >= 0 ? st.idx : idx, text: cleanLegacy(st.text, 300), done: st.done === true, doneAt: st.done === true ? legacyDate(st.doneAt) : null })) : undefined,
      playbookStepIndex: Array.isArray(i.playbookSteps) ? i.playbookSteps.filter((st) => st && st.done === true).length : 0,
      notes: cleanLegacy(i.notes, 2000), timeline: projTimeline(i.timeline),
      createdAt: legacyDate(i.createdAt), closedAt: phase === "closed" ? legacyDate(i.closedAt) : null,
    };
  };
  const projPatrol = (p) => {
    if (!p || typeof p !== "object" || !cleanLegacy(p.id, 120) || !cleanLegacy(p.name, 160)) return null;
    const checkpoints = (Array.isArray(p.checkpoints) ? p.checkpoints : [])
      .filter((c) => c && typeof c === "object" && cleanLegacy(c.id, 120) && cleanLegacy(c.label, 120))
      .slice(0, 50)
      .map((c) => ({ id: cleanLegacy(c.id, 120), label: cleanLegacy(c.label, 120), clockedAt: legacyDate(c.clockedAt), note: cleanLegacy(c.note, 400) || null }));
    return {
      id: cleanLegacy(p.id, 120), name: cleanLegacy(p.name, 160), site: cleanLegacy(p.site, 160) || null,
      scheduledAt: legacyDate(p.scheduledAt), checkpoints, createdAt: legacyDate(p.createdAt),
      clocked: checkpoints.filter((c) => c.clockedAt).length, total: checkpoints.length,
      complete: checkpoints.length > 0 && checkpoints.every((c) => c.clockedAt),
    };
  };
  const projEvidence = (e) => {
    if (!e || typeof e !== "object" || !cleanLegacy(e.id, 120) || !cleanLegacy(e.label, 200)) return null;
    const history = (Array.isArray(e.history) ? e.history : [])
      .filter((h) => h && typeof h === "object" && EVIDENCE_STATES.includes(h.state) && legacyDate(h.at) && cleanLegacy(h.handler, 120))
      .slice(0, 50)
      .map((h) => ({ state: h.state, at: legacyDate(h.at), handler: cleanLegacy(h.handler, 120) }));
    const state = EVIDENCE_STATES.includes(e.state) ? e.state : "sealed";
    return {
      id: cleanLegacy(e.id, 120), label: cleanLegacy(e.label, 200),
      incidentId: cleanLegacy(e.incidentId, 120) || null, state,
      // The custody history is the record: the current handler is
      // whoever the last entry names, not a stale legacy field.
      handler: history.length ? history[history.length - 1].handler : cleanLegacy(e.handler, 120),
      history, createdAt: legacyDate(e.createdAt),
    };
  };
  const projCamera = (c) => {
    if (!c || typeof c !== "object" || !cleanLegacy(c.id, 120) || !cleanLegacy(c.name, 120)) return null;
    const stream = fStreamUrl(typeof c.streamUrl === "string" ? c.streamUrl : "");
    return {
      id: cleanLegacy(c.id, 120), name: cleanLegacy(c.name, 120),
      zone: cleanLegacy(c.zone, 120) || "unassigned",
      streamUrl: stream.error ? null : (stream.value || null),
      kind: ["indoor", "outdoor", "ptz", "thermal"].includes(c.kind) ? c.kind : "indoor",
      status: ["online", "offline", "maintenance"].includes(c.status) ? c.status : "offline",
      motionDetection: c.motionDetection === true, lastMotionAt: legacyDate(c.lastMotionAt),
      createdAt: legacyDate(c.createdAt),
    };
  };
  const projRule = (r) => (!r || typeof r !== "object" || !cleanLegacy(r.id, 120) || !cleanLegacy(r.name, 160) || !cleanLegacy(r.pattern, 240)) ? null : ({
    id: cleanLegacy(r.id, 120), name: cleanLegacy(r.name, 160), pattern: cleanLegacy(r.pattern, 240),
    field: ["message", "srcIp", "user", "host", "category", "source"].includes(r.field) ? r.field : "message",
    minSeverity: EVENT_SEVERITY.includes(r.minSeverity) ? r.minSeverity : "info",
    threshold: Number.isInteger(r.threshold) && r.threshold >= 1 ? Math.min(r.threshold, 1000) : 1,
    windowMin: Number.isInteger(r.windowMin) && r.windowMin >= 1 ? Math.min(r.windowMin, 1440) : 60,
    incidentSeverity: ["P1", "P2", "P3", "P4", "P5"].includes(r.incidentSeverity) ? r.incidentSeverity : "P3",
    enabled: r.enabled !== false, createdAt: legacyDate(r.createdAt),
    lastFiredAt: legacyDate(r.lastFiredAt),
    fireCount: Number.isInteger(r.fireCount) && r.fireCount >= 0 ? r.fireCount : 0,
  });
  const projBadge = (e) => (!e || typeof e !== "object" || !cleanLegacy(e.id, 120) || !cleanLegacy(e.badgeId, 64) || !cleanLegacy(e.zone, 120) || !legacyDate(e.ts)) ? null : ({
    id: cleanLegacy(e.id, 120), badgeId: cleanLegacy(e.badgeId, 64),
    holder: cleanLegacy(e.holder, 120) || null, zone: cleanLegacy(e.zone, 120),
    result: e.result === "denied" ? "denied" : "granted", ts: legacyDate(e.ts),
    door: cleanLegacy(e.door, 80) || null,
  });
  const projEvent = (e) => (!e || typeof e !== "object" || !cleanLegacy(e.id, 120) || !cleanLegacy(e.message, 1000) || !legacyDate(e.ts)) ? null : ({
    id: cleanLegacy(e.id, 120), source: cleanLegacy(e.source, 120) || "manual",
    category: cleanLegacy(e.category, 60) || "log",
    severity: EVENT_SEVERITY.includes(e.severity) ? e.severity : "info",
    message: cleanLegacy(e.message, 1000), srcIp: cleanLegacy(e.srcIp, 64) || null,
    user: cleanLegacy(e.user, 120) || null, host: cleanLegacy(e.host, 160) || null,
    ts: legacyDate(e.ts), ingestedAt: legacyDate(e.ingestedAt),
    correlationId: cleanLegacy(e.correlationId, 120) || null,
  });
  const projected = (arr, fn) => (Array.isArray(arr) ? arr : []).map(fn).filter(Boolean);
  const findRow = (arr, id) => (typeof id === "string" ? arr.find((r) => r && typeof r === "object" && r.id === id) : undefined);

  registerLensAction("security", "asset-add", (ctx, _a, params = {}) => {
    const s = getSecurityState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const name = fStr(params.name, 160, "asset name");
    const type = fStr(params.type, 60, "asset type");
    const vendor = fStr(params.vendor, 120, "asset vendor");
    const version = fStr(params.version, 60, "asset version");
    const critical = fBool(params.critical, "critical");
    const err = firstError(name, type, vendor, version, critical);
    if (err) return bad(err);
    if (!name.value) return bad("asset name required");
    const asset = {
      id: secId("ast"), name: name.value, type: type.value || "service",
      vendor: vendor.value || null, version: version.value || null,
      critical: critical.value, createdAt: new Date().toISOString(),
    };
    secAssets(s, u).push(asset);
    saveSecurity();
    return { ok: true, result: { asset: projAsset(asset) } };
  });

  registerLensAction("security", "asset-list", (ctx) => {
    const s = getSecurityState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx);
    if (!u) return { ok: true, result: { assets: [], count: 0 } };
    const vulns = projected(secVulns(s, u), projVuln);
    const assets = projected(secAssets(s, u), projAsset).map((a) => ({
      ...a, openVulnCount: vulns.filter((v) => v.affectedAssetIds.includes(a.id) && isOpenVuln(v)).length,
    }));
    return { ok: true, result: { assets, count: assets.length } };
  });

  registerLensAction("security", "asset-delete", (ctx, _a, params = {}) => {
    const s = getSecurityState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const arr = secAssets(s, u);
    const i = typeof params.id === "string" ? arr.findIndex((a) => a && a.id === params.id) : -1;
    if (i < 0) return bad("asset not found");
    arr.splice(i, 1);
    for (const v of secVulns(s, u)) {
      if (v && Array.isArray(v.affectedAssetIds)) v.affectedAssetIds = v.affectedAssetIds.filter((id) => id !== params.id);
    }
    saveSecurity();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("security", "vuln-add", (ctx, _a, params = {}) => {
    const s = getSecurityState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const title = fStr(params.title, 240, "vulnerability title");
    const cveId = fCveId(params.cveId);
    const notes = fStr(params.notes, 2000, "vulnerability notes");
    const status = fEnum(params.status, VULN_STATUS, "vulnerability status", "open");
    const kev = fBool(params.kev, "known exploited");
    const affected = fIdList(params.affectedAssetIds, "affected assets");
    const err = firstError(title, cveId, notes, status, kev, affected);
    if (err) return bad(err);
    if (!title.value) return bad("vulnerability title required");
    let cvss = null;
    if (params.cvss !== undefined && params.cvss !== null && params.cvss !== "") {
      if (typeof params.cvss !== "number" || !Number.isFinite(params.cvss) || params.cvss < 0 || params.cvss > 10) {
        return { ok: false, error: "invalid_input", field: "cvss", message: "cvss must be a number from 0 to 10" };
      }
      cvss = params.cvss;
    }
    const assetIds = new Set(projected(secAssets(s, u), projAsset).map((a) => a.id));
    if (affected.value.some((id) => !assetIds.has(id))) return bad("affected asset not found");
    const vuln = {
      id: secId("vln"), cveId: canonCve(cveId.value) || null, title: title.value, cvss,
      severity: severityOf(cvss), status: status.value,
      affectedAssetIds: affected.value, kev: kev.value, notes: notes.value,
      createdAt: new Date().toISOString(),
    };
    secVulns(s, u).push(vuln);
    saveSecurity();
    return { ok: true, result: { vuln: projVuln(vuln) } };
  });

  registerLensAction("security", "vuln-list", (ctx, _a, params = {}) => {
    const s = getSecurityState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx);
    if (!u) return { ok: true, result: { vulns: [], count: 0 } };
    const status = fEnum(params.status, VULN_STATUS, "vulnerability status", null);
    const severity = fEnum(params.severity, ["critical", "high", "medium", "low", "unknown"], "severity", null);
    const kev = fBool(params.kev, "known exploited");
    const err = firstError(status, severity, kev);
    if (err) return bad(err);
    let vulns = projected(secVulns(s, u), projVuln);
    if (status.value) vulns = vulns.filter((v) => v.status === status.value);
    if (severity.value) vulns = vulns.filter((v) => v.severity === severity.value);
    if (kev.value) vulns = vulns.filter((v) => v.kev);
    const sevRank = { critical: 0, high: 1, medium: 2, low: 3, unknown: 4 };
    vulns.sort((a, b) => (sevRank[a.severity] - sevRank[b.severity]) || ((b.cvss || 0) - (a.cvss || 0)));
    return { ok: true, result: { vulns, count: vulns.length } };
  });

  registerLensAction("security", "vuln-update", (ctx, _a, params = {}) => {
    const s = getSecurityState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const vuln = findRow(secVulns(s, u), params.id);
    if (!vuln || !projVuln(vuln)) return bad("vulnerability not found");
    const patch = {};
    if (params.status !== undefined) {
      const r = fEnum(params.status, VULN_STATUS, "vulnerability status", null);
      if (r.error || !r.value) return bad(r.error || "vulnerability status required");
      patch.status = r.value;
    }
    if (params.notes !== undefined) {
      const r = fStr(params.notes, 2000, "vulnerability notes");
      if (r.error) return bad(r.error);
      patch.notes = r.value;
    }
    if (params.cvss !== undefined) {
      if (params.cvss === null) { patch.cvss = null; patch.severity = "unknown"; }
      else if (typeof params.cvss !== "number" || !Number.isFinite(params.cvss) || params.cvss < 0 || params.cvss > 10) {
        return bad("cvss must be a number from 0 to 10");
      } else { patch.cvss = params.cvss; patch.severity = severityOf(params.cvss); }
    }
    if (params.affectedAssetIds !== undefined) {
      const r = fIdList(params.affectedAssetIds, "affected assets");
      if (r.error) return bad(r.error);
      const assetIds = new Set(projected(secAssets(s, u), projAsset).map((a) => a.id));
      if (r.value.some((id) => !assetIds.has(id))) return bad("affected asset not found");
      patch.affectedAssetIds = r.value;
    }
    if (params.kev !== undefined) {
      const r = fBool(params.kev, "known exploited");
      if (r.error) return bad(r.error);
      patch.kev = r.value;
    }
    if (Object.keys(patch).length === 0) return bad("no valid update supplied");
    Object.assign(vuln, patch);
    saveSecurity();
    return { ok: true, result: { vuln: projVuln(vuln) } };
  });

  registerLensAction("security", "vuln-delete", (ctx, _a, params = {}) => {
    const s = getSecurityState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const arr = secVulns(s, u);
    const i = typeof params.id === "string" ? arr.findIndex((v) => v && v.id === params.id) : -1;
    if (i < 0) return bad("vulnerability not found");
    arr.splice(i, 1);
    saveSecurity();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("security", "security-dashboard", (ctx) => {
    const s = getSecurityState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx);
    if (!u) return { ok: true, result: { signedIn: false, assets: 0, totalVulns: 0, openVulns: 0, bySeverity: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 }, kev: 0, riskScore: 0, posture: "unknown" } };
    const vulns = projected(secVulns(s, u), projVuln);
    const open = vulns.filter(isOpenVuln);
    const bySeverity = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
    for (const v of open) bySeverity[v.severity] += 1;
    const riskScore = Math.min(100, bySeverity.critical * 25 + bySeverity.high * 12 + bySeverity.medium * 4 + bySeverity.low * 1);
    return {
      ok: true,
      result: {
        assets: projected(secAssets(s, u), projAsset).length,
        totalVulns: vulns.length, openVulns: open.length, bySeverity,
        kev: open.filter((v) => v.kev).length, riskScore,
        posture: riskScore >= 50 ? "at-risk" : riskScore >= 20 ? "needs-attention" : "healthy",
      },
    };
  });

  // feed — ingest the latest published CVEs as DTUs. External failure
  // is plain and sanitised: no status code, host or upstream message.
  // Validation refusals are plain synchronous results; only the
  // fetch/create below is async.
  registerLensAction("security", "feed", (ctx, _a, params = {}) => {
    const s = getSecurityState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const limit = fInt(params.limit, "limit", 1, 20, 10);
    if (limit.error) return bad(limit.error);
    // Normalise claims already on file (a legacy lower-case claim
    // dedupes the canonical id) before claiming anything new. A
    // legacy non-Set shape (array, or an object keyed by id after a
    // JSON round-trip) still carries its claims — honour them
    // instead of resetting and reminting.
    const priorClaims = s.feedSeen instanceof Set ? [...s.feedSeen]
      : Array.isArray(s.feedSeen) ? s.feedSeen
      : (s.feedSeen && typeof s.feedSeen === "object" ? Object.keys(s.feedSeen) : []);
    s.feedSeen = new Set(priorClaims.map((x) => canonCve(x)).filter(Boolean));
    return (async () => {
    try {
      const r = await fetch("https://cve.circl.lu/api/last");
      if (!r.ok) return bad("CVE feed unavailable — the source did not answer successfully. Nothing is invented in its place.");
      const data = await r.json();
      const cves = (Array.isArray(data) ? data : []).slice(0, limit.value);
      let ingested = 0, skipped = 0;
      const dtuIds = [];
      for (const c of cves) {
        // A non-string or non-CVE id falls back to the metadata id;
        // the full id validates whole or the row skips plainly.
        const cveId = canonCve(c?.id) || canonCve(c?.cveMetadata?.cveId);
        if (!cveId || s.feedSeen.has(cveId)) { skipped++; continue; }
        // Claim before any await: a parallel feed call resuming while
        // this create is in flight sees the claim and skips, so one
        // CVE can never mint two DTUs. Released if the create fails.
        s.feedSeen.add(cveId);
        const summary = cleanLegacy(c?.summary || c?.containers?.cna?.descriptions?.[0]?.value, 800) || "(no summary)";
        const cvss = (typeof c?.cvss === "number" && Number.isFinite(c.cvss) && c.cvss >= 0 && c.cvss <= 10) ? c.cvss : null;
        const title = `${cveId} — ${severityOf(cvss)} (CVSS ${cvss ?? "?"})`;
        let res;
        try {
          res = await ctx.macro.run("dtu", "create", {
            title,
            creti: `${cveId}\nCVSS: ${cvss ?? "unscored"} (${severityOf(cvss)})\n\n${summary}`,
            tags: ["security", "feed", "cve", severityOf(cvss)],
            source: "circl-cve-feed",
            visibility: "public", visibilityScope: "global",
            meta: { cveId, cvss, severity: severityOf(cvss) },
          });
        } catch { res = null; }
        if (res?.ok && res.dtu) { ingested++; dtuIds.push(res.dtu.id); }
        else { s.feedSeen.delete(cveId); skipped++; }
      }
      saveSecurity();
      return { ok: true, result: { ingested, skipped, source: "circl-cve-search", dtuIds } };
    } catch {
      return bad("CVE feed unavailable — the source did not answer successfully. Nothing is invented in its place.");
    }
    })();
  });

  registerLensAction("security", "event-ingest", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const message = fStr(params.message, 1000, "event message");
    const source = fStr(params.source, 120, "event source");
    const category = fStr(params.category, 60, "event category");
    const severity = fEnum(params.severity, EVENT_SEVERITY, "event severity", "info");
    const srcIp = fStr(params.srcIp, 64, "source IP");
    const user = fStr(params.user, 120, "event user");
    const host = fStr(params.host, 160, "event host");
    const ts = fDate(params.ts, "event time");
    const err = firstError(message, source, category, severity, srcIp, user, host, ts);
    if (err) return bad(err);
    if (!message.value) return bad("event message required");
    const ev = {
      id: secId("evt"), source: source.value || "manual", category: category.value || "log",
      severity: severity.value, message: message.value,
      srcIp: srcIp.value || null, user: user.value || null, host: host.value || null,
      ts: ts.value || new Date().toISOString(), ingestedAt: new Date().toISOString(),
      correlationId: null,
    };
    const arr = secEvents(s, u);
    arr.push(ev);
    if (arr.length > 5000) arr.splice(0, arr.length - 5000);
    saveSecurity();
    return { ok: true, result: { event: projEvent(ev) } };
  });

  registerLensAction("security", "event-list", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx);
    if (!u) return { ok: true, result: { events: [], count: 0 } };
    const severity = fEnum(params.severity, EVENT_SEVERITY, "event severity", null);
    const source = fStr(params.source, 120, "event source");
    const query = fStr(params.query, 240, "search query");
    const limit = fInt(params.limit, "limit", 1, 500, 200);
    const err = firstError(severity, source, query, limit);
    if (err) return bad(err);
    let events = projected(secEvents(s, u), projEvent);
    if (severity.value) events = events.filter((e) => e.severity === severity.value);
    if (source.value) events = events.filter((e) => e.source === source.value);
    if (query.value) {
      const q = query.value.toLowerCase();
      events = events.filter((e) => e.message.toLowerCase().includes(q) || (e.srcIp || "").includes(q) || (e.user || "").toLowerCase().includes(q));
    }
    events.sort((a, b) => (b.ts > a.ts ? 1 : -1));
    return { ok: true, result: { events: events.slice(0, limit.value), count: events.length } };
  });

  registerLensAction("security", "event-correlate", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const windowMin = fInt(params.windowMin, "window minutes", 1, 1440, 60);
    const minEvents = fInt(params.minEvents, "minimum events", 2, 1000, 3);
    const err = firstError(windowMin, minEvents);
    if (err) return bad(err);
    const stored = secEvents(s, u);
    const events = projected(stored, projEvent);
    const cutoff = Date.now() - windowMin.value * 60_000;
    const recent = events.filter((e) => new Date(e.ts).getTime() >= cutoff);
    const groups = new Map();
    for (const e of recent) {
      for (const key of [e.srcIp && `ip:${e.srcIp}`, e.user && `user:${e.user}`, e.host && `host:${e.host}`].filter(Boolean)) {
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(e);
      }
    }
    const correlations = [];
    for (const [key, evs] of groups) {
      if (evs.length < minEvents.value) continue;
      const maxSev = evs.reduce((m, e) => Math.max(m, sevRankE(e.severity)), 0);
      const cid = secId("cor");
      for (const e of evs) {
        const row = findRow(stored, e.id);
        if (row) row.correlationId = cid;
      }
      correlations.push({
        correlationId: cid, pivot: key, eventCount: evs.length,
        peakSeverity: EVENT_SEVERITY[maxSev],
        firstSeen: evs.reduce((a, e) => (e.ts < a ? e.ts : a), evs[0].ts),
        lastSeen: evs.reduce((a, e) => (e.ts > a ? e.ts : a), evs[0].ts),
        eventIds: evs.map((e) => e.id),
        categories: [...new Set(evs.map((e) => e.category))],
      });
    }
    correlations.sort((a, b) => sevRankE(b.peakSeverity) - sevRankE(a.peakSeverity) || b.eventCount - a.eventCount);
    saveSecurity();
    return { ok: true, result: { correlations, windowMin: windowMin.value, eventsAnalyzed: recent.length } };
  });

  const RULE_FIELDS = ["message", "srcIp", "user", "host", "category", "source"];
  function readRuleFields(params, partial) {
    const out = {};
    const checks = [];
    const take = (key, reader) => {
      if (partial && params[key] === undefined) return;
      checks.push(reader);
      if (!reader.error) out[key] = reader.value;
    };
    take("name", fStr(params.name, 160, "rule name"));
    take("pattern", fStr(params.pattern, 240, "rule pattern"));
    take("field", fEnum(params.field, RULE_FIELDS, "rule field", "message"));
    take("minSeverity", fEnum(params.minSeverity, EVENT_SEVERITY, "minimum severity", "info"));
    take("threshold", fInt(params.threshold, "threshold", 1, 1000, 1));
    take("windowMin", fInt(params.windowMin, "window minutes", 1, 1440, 60));
    take("incidentSeverity", fEnum(params.incidentSeverity, ["P1", "P2", "P3", "P4", "P5"], "incident severity", "P3"));
    if (!partial || params.enabled !== undefined) {
      const r = fBool(params.enabled, "enabled");
      checks.push(r);
      out.enabled = params.enabled === undefined ? true : r.value;
    }
    const err = firstError(...checks);
    if (err) return { error: err };
    if ((!partial || params.name !== undefined) && !out.name) return { error: "rule name required" };
    if ((!partial || params.pattern !== undefined) && !out.pattern) return { error: "rule pattern required" };
    return { value: out };
  }

  registerLensAction("security", "rule-add", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const fields = readRuleFields(params, false);
    if (fields.error) return bad(fields.error);
    const rule = {
      id: secId("rul"), ...fields.value,
      createdAt: new Date().toISOString(), lastFiredAt: null, fireCount: 0,
    };
    secRules(s, u).push(rule);
    saveSecurity();
    return { ok: true, result: { rule: projRule(rule) } };
  });

  registerLensAction("security", "rule-list", (ctx) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx);
    if (!u) return { ok: true, result: { rules: [], count: 0 } };
    const rules = projected(secRules(s, u), projRule);
    return { ok: true, result: { rules, count: rules.length } };
  });

  registerLensAction("security", "rule-delete", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const arr = secRules(s, u);
    const i = typeof params.id === "string" ? arr.findIndex((r) => r && r.id === params.id) : -1;
    if (i < 0) return bad("rule not found");
    arr.splice(i, 1);
    saveSecurity();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("security", "rule-update", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const rule = findRow(secRules(s, u), params.id);
    if (!rule || !projRule(rule)) return bad("rule not found");
    const fields = readRuleFields(params, true);
    if (fields.error) return bad(fields.error);
    if (Object.keys(fields.value).length === 0) return bad("no valid update supplied");
    Object.assign(rule, fields.value);
    saveSecurity();
    return { ok: true, result: { rule: projRule(rule) } };
  });

  registerLensAction("security", "rule-toggle", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const rule = findRow(secRules(s, u), params.id);
    if (!rule || !projRule(rule)) return bad("rule not found");
    rule.enabled = rule.enabled === false ? true : false;
    saveSecurity();
    return { ok: true, result: { rule: projRule(rule) } };
  });

  // Evaluating a rule opens at most one open incident per qualifying
  // match set: re-evaluating the same events dedupes instead of
  // stacking duplicate incidents.
  registerLensAction("security", "rule-evaluate", (ctx) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const events = projected(secEvents(s, u), projEvent);
    const storedRules = secRules(s, u);
    const rules = projected(storedRules, projRule);
    const incidents = secIncidents(s, u);
    const now = Date.now();
    const triggered = [];
    for (const rule of rules) {
      if (!rule.enabled) continue;
      const cutoff = now - rule.windowMin * 60_000;
      const pat = rule.pattern.toLowerCase();
      const matches = events.filter((e) => {
        if (new Date(e.ts).getTime() < cutoff) return false;
        if (sevRankE(e.severity) < sevRankE(rule.minSeverity)) return false;
        return String(e[rule.field] ?? "").toLowerCase().includes(pat);
      });
      if (matches.length < rule.threshold) continue;
      const matchIds = matches.map((m) => m.id).sort();
      const already = projected(incidents, projIncident).some((i) =>
        i.ruleId === rule.id && i.phase !== "closed"
        && JSON.stringify([...i.eventIds].sort()) === JSON.stringify(matchIds));
      if (already) continue;
      const stored = findRow(storedRules, rule.id);
      if (stored) {
        stored.lastFiredAt = new Date().toISOString();
        stored.fireCount = (Number.isInteger(stored.fireCount) ? stored.fireCount : 0) + 1;
      }
      const incident = {
        id: secId("inc"), title: `[Auto] ${rule.name}`,
        severity: rule.incidentSeverity, status: "detected", phase: "detected",
        origin: "alert-rule", ruleId: rule.id, eventIds: matchIds,
        matchCount: matches.length, assignee: null, playbookId: null, playbookStepIndex: 0,
        notes: `Rule "${rule.name}" matched ${matches.length} event(s) in ${rule.windowMin}m window.`,
        timeline: [{ at: new Date().toISOString(), action: "detected", actor: "alert-engine", detail: `${matches.length} events` }],
        createdAt: new Date().toISOString(), closedAt: null,
      };
      incidents.push(incident);
      triggered.push({ ruleId: rule.id, ruleName: rule.name, incidentId: incident.id, matchCount: matches.length });
    }
    saveSecurity();
    return { ok: true, result: { triggered, rulesEvaluated: rules.filter((r) => r.enabled).length, incidentsCreated: triggered.length } };
  });

  registerLensAction("security", "incident-list", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx);
    if (!u) return { ok: true, result: { incidents: [], count: 0 } };
    const status = fEnum(params.status, IR_PHASES, "incident state", null);
    const open = fBool(params.open, "open only");
    const err = firstError(status, open);
    if (err) return bad(err);
    let incidents = projected(secIncidents(s, u), projIncident);
    if (status.value) incidents = incidents.filter((i) => i.phase === status.value);
    if (open.value) incidents = incidents.filter((i) => i.phase !== "closed");
    incidents.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    return { ok: true, result: { incidents, count: incidents.length } };
  });

  registerLensAction("security", "incident-open", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const title = fStr(params.title, 240, "incident title");
    const severity = fEnum(params.severity, ["P1", "P2", "P3", "P4", "P5"], "incident severity", "P3");
    const assignee = fStr(params.assignee, 120, "assignee");
    const notes = fStr(params.notes, 2000, "incident notes");
    const eventIds = fIdList(params.eventIds, "event ids", 200);
    const err = firstError(title, severity, assignee, notes, eventIds);
    if (err) return bad(err);
    if (!title.value) return bad("incident title required");
    const knownEvents = new Set(projected(secEvents(s, u), projEvent).map((e) => e.id));
    if (eventIds.value.some((id) => !knownEvents.has(id))) return bad("event not found");
    const incident = {
      id: secId("inc"), title: title.value, severity: severity.value,
      status: "detected", phase: "detected", origin: "manual", ruleId: null,
      eventIds: eventIds.value, matchCount: 0, assignee: assignee.value || null,
      playbookId: null, playbookStepIndex: 0, notes: notes.value,
      timeline: [{ at: new Date().toISOString(), action: "opened", actor: u, detail: "manual" }],
      createdAt: new Date().toISOString(), closedAt: null,
    };
    secIncidents(s, u).push(incident);
    saveSecurity();
    return { ok: true, result: { incident: projIncident(incident) } };
  });

  const PLAYBOOKS = {
    malware: { name: "Malware / Ransomware Response", steps: ["Isolate affected host from network", "Capture memory & disk image for forensics", "Identify malware family & IOCs", "Eradicate — remove persistence, clean systems", "Restore from known-good backup", "Document root cause & lessons learned"] },
    phishing: { name: "Phishing Response", steps: ["Quarantine the reported email org-wide", "Identify all recipients & click-throughs", "Reset credentials for compromised accounts", "Block sender domain & malicious URLs", "Notify affected users & run awareness reminder", "Close & record indicators"] },
    intrusion: { name: "Unauthorized Access / Intrusion", steps: ["Confirm the intrusion & scope affected assets", "Contain — revoke sessions, block source IPs", "Investigate lateral movement & data access", "Eradicate attacker foothold & patch entry vector", "Recover affected services & monitor", "Post-incident review"] },
    dos: { name: "DDoS / Availability Incident", steps: ["Confirm attack vs. legitimate traffic spike", "Enable upstream filtering / rate limiting", "Scale capacity & failover where possible", "Identify attack signature & block at edge", "Verify service recovery", "Capacity & resilience review"] },
    physical: { name: "Physical Security Breach", steps: ["Dispatch guard & verify the breach location", "Secure the area & account for personnel", "Review surveillance footage & access logs", "Identify how access was gained", "Remediate — repair, re-key, update badge access", "File report & update procedures"] },
  };

  // Own-property lookup only: PLAYBOOKS is a plain object, so
  // "constructor"/"toString"/"__proto__" would otherwise resolve
  // through the prototype chain and pass as known playbooks with
  // no steps. Prototype-key ids are unknown playbooks, plainly.
  const playbookOf = (id) => (typeof id === "string" && Object.hasOwn(PLAYBOOKS, id) ? PLAYBOOKS[id] : undefined);

  registerLensAction("security", "playbook-list", () => {
    const playbooks = Object.entries(PLAYBOOKS).map(([id, p]) => ({ id, name: p.name, stepCount: p.steps.length, steps: p.steps }));
    return { ok: true, result: { playbooks, count: playbooks.length } };
  });

  registerLensAction("security", "incident-attach-playbook", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const incident = findRow(secIncidents(s, u), params.incidentId);
    if (!incident) return bad("incident not found");
    const pb = playbookOf(params.playbookId);
    if (!pb) return bad("unknown playbook");
    const view = projIncident(incident);
    if (!view) return bad("incident record is incomplete — it cannot be updated from the desk");
    if (view.phase === "closed") return bad("incident is closed — its record is final");
    // Any recorded steps — including legacy steps with no playbookId
    // — are the record; attaching would overwrite them, so refuse.
    if (view.playbookId || (incident.playbookSteps != null && !Array.isArray(incident.playbookSteps))
      || (Array.isArray(incident.playbookSteps) && incident.playbookSteps.length > 0)) {
      return bad("playbook steps are already recorded — confirmed steps are never reset");
    }
    incident.playbookId = params.playbookId;
    incident.playbookSteps = pb.steps.map((text, idx) => ({ idx, text, done: false, doneAt: null }));
    incident.playbookStepIndex = 0;
    if (!Array.isArray(incident.timeline)) incident.timeline = [];
    incident.timeline.push({ at: new Date().toISOString(), action: "playbook-attached", actor: u, detail: pb.name });
    saveSecurity();
    return { ok: true, result: { incident: projIncident(incident) } };
  });

  registerLensAction("security", "incident-advance", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const incident = findRow(secIncidents(s, u), params.incidentId);
    if (!incident) return bad("incident not found");
    const view = projIncident(incident);
    if (!view) return bad("incident record is incomplete — it cannot be updated from the desk");
    if (view.phase === "closed") return bad("incident is closed — its record is final");
    // Validate everything before mutating anything.
    const patch = {};
    const timelineAdds = [];
    const updates = [];
    if (params.assignee !== undefined) {
      const r = fStr(params.assignee, 120, "assignee");
      if (r.error) return bad(r.error);
      patch.assignee = r.value || null;
      updates.push("assigned");
    }
    if (params.note !== undefined) {
      const r = fStr(params.note, 600, "log note");
      if (r.error) return bad(r.error);
      if (!r.value) return bad("log note required");
      timelineAdds.push({ at: new Date().toISOString(), action: "note", actor: u, detail: r.value });
      updates.push("note");
    }
    let stepPatch = null;
    if (params.completeStep !== undefined) {
      if (!Number.isInteger(params.completeStep)) return bad("playbook step must be a whole number");
      const steps = view.playbookSteps || [];
      const step = steps.find((st) => st.idx === params.completeStep);
      if (!step) return bad("playbook step not found");
      if (step.done) return bad("playbook step already confirmed");
      stepPatch = params.completeStep;
      timelineAdds.push({ at: new Date().toISOString(), action: "step-complete", actor: u, detail: step.text });
      updates.push("step");
    }
    if (params.phase !== undefined) {
      const r = fEnum(params.phase, IR_PHASES, "incident state", null);
      if (r.error || !r.value) return bad(r.error || "incident state required");
      if (IR_PHASES.indexOf(r.value) < IR_PHASES.indexOf(view.phase)) {
        return bad(`incident state moves forward only: ${view.phase} cannot go back to ${r.value}`);
      }
      if (r.value === view.phase) return bad(`incident is already ${r.value}`);
      patch.phase = r.value;
      patch.status = r.value;
      patch.closedAt = r.value === "closed" ? new Date().toISOString() : null;
      timelineAdds.push({ at: new Date().toISOString(), action: `phase:${r.value}`, actor: u, detail: "" });
      updates.push("phase");
    }
    if (updates.length === 0) return bad("no valid update supplied");
    Object.assign(incident, patch);
    if (stepPatch !== null && Array.isArray(incident.playbookSteps)) {
      const rawIdx = incident.playbookSteps.findIndex((st, i) => (Number.isInteger(st?.idx) ? st.idx : i) === stepPatch);
      const step = rawIdx >= 0 ? incident.playbookSteps[rawIdx] : undefined;
      if (step) { step.done = true; step.doneAt = new Date().toISOString(); }
      incident.playbookStepIndex = incident.playbookSteps.filter((st) => st && st.done === true).length;
    }
    if (!Array.isArray(incident.timeline)) incident.timeline = [];
    incident.timeline.push(...timelineAdds);
    saveSecurity();
    return { ok: true, result: { incident: projIncident(incident), updates } };
  });

  registerLensAction("security", "cve-asset-match", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    if (params.vulnId !== undefined && typeof params.vulnId !== "string") return bad("vulnerability id must be text");
    const assets = projected(secAssets(s, u), projAsset);
    const storedVulns = secVulns(s, u);
    let candidates = projected(storedVulns, projVuln).filter(isOpenVuln);
    if (params.vulnId) {
      candidates = candidates.filter((v) => v.id === params.vulnId);
      if (candidates.length === 0) return bad("open vulnerability not found");
    }
    const norm = (v) => String(v || "").toLowerCase().trim();
    const matches = [];
    for (const v of candidates) {
      const hay = norm(`${v.title} ${v.cveId || ""} ${v.notes || ""}`);
      const hits = assets.filter((a) => {
        const vendor = norm(a.vendor), name = norm(a.name), ver = norm(a.version), type = norm(a.type);
        return (vendor && hay.includes(vendor))
          || (name.length >= 3 && hay.includes(name))
          || (type.length >= 3 && hay.includes(type))
          || (ver.length >= 2 && hay.includes(ver));
      });
      if (hits.length === 0) continue;
      const stored = findRow(storedVulns, v.id);
      if (stored) {
        const existing = Array.isArray(stored.affectedAssetIds) ? stored.affectedAssetIds.filter((x) => typeof x === "string") : [];
        stored.affectedAssetIds = [...new Set([...existing, ...hits.map((a) => a.id)])];
      }
      matches.push({
        vulnId: v.id, cveId: v.cveId, title: v.title, severity: v.severity, cvss: v.cvss,
        affectedAssets: hits.map((a) => ({ id: a.id, name: a.name, vendor: a.vendor, version: a.version, critical: a.critical })),
      });
    }
    saveSecurity();
    return { ok: true, result: { matches, vulnsScanned: candidates.length, assetsRegistered: assets.length, totalMatches: matches.length } };
  });

  registerLensAction("security", "badge-event-add", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const badgeId = fStr(params.badgeId, 64, "badge id");
    const holder = fStr(params.holder, 120, "badge holder");
    const zone = fStr(params.zone, 120, "zone");
    const result = fEnum(params.result, ["granted", "denied"], "badge result", "granted");
    const door = fStr(params.door, 80, "door");
    const ts = fDate(params.ts, "badge event time");
    const err = firstError(badgeId, holder, zone, result, door, ts);
    if (err) return bad(err);
    if (!badgeId.value || !zone.value) return bad("badgeId and zone required");
    const ev = {
      id: secId("bdg"), badgeId: badgeId.value, holder: holder.value || null,
      zone: zone.value, result: result.value,
      ts: ts.value || new Date().toISOString(), door: door.value || null,
    };
    const arr = secBadgeEvents(s, u);
    arr.push(ev);
    if (arr.length > 5000) arr.splice(0, arr.length - 5000);
    saveSecurity();
    return { ok: true, result: { event: projBadge(ev) } };
  });

  function badgeAnomalies(events) {
    const sorted = [...events].sort((a, b) => (a.ts > b.ts ? 1 : -1));
    const anomalies = [];
    const denyByBadge = new Map();
    for (const d of sorted.filter((e) => e.result === "denied")) {
      denyByBadge.set(d.badgeId, (denyByBadge.get(d.badgeId) || 0) + 1);
    }
    for (const [badgeId, count] of denyByBadge) {
      if (count >= 3) anomalies.push({ kind: "repeated-denial", badgeId, count, detail: `${count} denied access attempts` });
    }
    for (const e of sorted) {
      if (e.result !== "granted") continue;
      const hr = new Date(e.ts).getHours();
      if (hr >= 0 && hr < 5) anomalies.push({ kind: "after-hours", badgeId: e.badgeId, holder: e.holder, zone: e.zone, ts: e.ts, detail: `Access at ${String(hr).padStart(2, "0")}:00 in ${e.zone}` });
    }
    const tail = new Map();
    for (const e of sorted) {
      const prev = tail.get(e.badgeId);
      if (prev && prev.zone !== e.zone) {
        const gap = (new Date(e.ts).getTime() - new Date(prev.ts).getTime()) / 1000;
        if (gap >= 0 && gap < 60) anomalies.push({ kind: "rapid-zone-change", badgeId: e.badgeId, from: prev.zone, to: e.zone, gapSeconds: Math.round(gap), ts: e.ts, detail: `${prev.zone} → ${e.zone} in ${Math.round(gap)}s` });
      }
      tail.set(e.badgeId, e);
    }
    return anomalies;
  }

  registerLensAction("security", "badge-audit", (ctx) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx);
    if (!u) return { ok: true, result: { anomalies: [], eventsAudited: 0, denialCount: 0, anomalyCount: 0 } };
    const events = projected(secBadgeEvents(s, u), projBadge);
    const anomalies = badgeAnomalies(events);
    return {
      ok: true,
      result: {
        anomalies, eventsAudited: events.length,
        denialCount: events.filter((e) => e.result === "denied").length,
        anomalyCount: anomalies.length,
      },
    };
  });

  registerLensAction("security", "camera-add", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const name = fStr(params.name, 120, "camera name");
    const zone = fStr(params.zone, 120, "camera zone");
    const streamUrl = fStreamUrl(params.streamUrl);
    const kind = fEnum(params.kind, ["indoor", "outdoor", "ptz", "thermal"], "camera kind", "indoor");
    const motion = fBool(params.motionDetection, "motion detection");
    const err = firstError(name, zone, streamUrl, kind, motion);
    if (err) return bad(err);
    if (!name.value) return bad("camera name required");
    const camera = {
      id: secId("cam"), name: name.value, zone: zone.value || "unassigned",
      streamUrl: streamUrl.value || null, kind: kind.value,
      // Recorded status starts offline: nothing has probed this camera.
      status: "offline", motionDetection: motion.value,
      lastMotionAt: null, createdAt: new Date().toISOString(),
    };
    secCameras(s, u).push(camera);
    saveSecurity();
    return { ok: true, result: { camera: projCamera(camera) } };
  });

  registerLensAction("security", "camera-list", (ctx) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx);
    if (!u) return { ok: true, result: { cameras: [], count: 0, online: 0 } };
    const cameras = projected(secCameras(s, u), projCamera);
    return { ok: true, result: { cameras, count: cameras.length, online: cameras.filter((c) => c.status === "online").length } };
  });

  registerLensAction("security", "camera-update", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const cam = findRow(secCameras(s, u), params.id);
    if (!cam || !projCamera(cam)) return bad("camera not found");
    const patch = {};
    if (params.status !== undefined) {
      const r = fEnum(params.status, ["online", "offline", "maintenance"], "camera status", null);
      if (r.error || !r.value) return bad(r.error || "camera status required");
      patch.status = r.value;
    }
    if (params.streamUrl !== undefined) {
      const r = fStreamUrl(params.streamUrl);
      if (r.error) return bad(r.error);
      patch.streamUrl = r.value || null;
    }
    if (params.zone !== undefined) {
      const r = fStr(params.zone, 120, "camera zone");
      if (r.error) return bad(r.error);
      patch.zone = r.value || "unassigned";
    }
    if (params.motionDetection !== undefined) {
      const r = fBool(params.motionDetection, "motion detection");
      if (r.error) return bad(r.error);
      patch.motionDetection = r.value;
    }
    if (params.recordMotion !== undefined) {
      const r = fBool(params.recordMotion, "record motion");
      if (r.error) return bad(r.error);
      if (r.value) patch.lastMotionAt = new Date().toISOString();
    }
    if (Object.keys(patch).length === 0) return bad("no valid update supplied");
    Object.assign(cam, patch);
    saveSecurity();
    return { ok: true, result: { camera: projCamera(cam) } };
  });

  registerLensAction("security", "camera-delete", (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const arr = secCameras(s, u);
    const i = typeof params.id === "string" ? arr.findIndex((c) => c && c.id === params.id) : -1;
    if (i < 0) return bad("camera not found");
    arr.splice(i, 1);
    saveSecurity();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("security", "threat-enrich", async (ctx, _a, params = {}) => {
    const s = getSecState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const cveId = fCveId(params.cveId);
    const ioc = fStr(params.ioc, 256, "indicator");
    const err = firstError(cveId, ioc);
    if (err) return bad(err);
    if (!cveId.value && !ioc.value) return bad("cveId or ioc required");
    const result = { cveId: cveId.value || null, ioc: ioc.value || null, enrichedAt: new Date().toISOString() };
    if (cveId.value) {
      try {
        const data = await fetchJsonWithTimeout(`https://api.first.org/data/v1/epss?cve=${encodeURIComponent(cveId.value)}`);
        const row = data?.data?.[0];
        const score = row ? Number(row.epss) : NaN;
        const percentile = row ? Number(row.percentile) : NaN;
        if (row && Number.isFinite(score) && score >= 0 && score <= 1) {
          result.epss = {
            score,
            percentile: Number.isFinite(percentile) ? percentile : null,
            date: legacyDate(row.date) ? String(row.date).slice(0, 10) : null,
            exploitability: score >= 0.5 ? "high" : score >= 0.1 ? "moderate" : "low",
          };
        } else {
          result.epss = { score: null, note: "no EPSS data for this CVE" };
        }
      } catch {
        result.epssError = "EPSS unavailable — the source did not answer successfully. Nothing is invented in its place.";
      }
    }
    if (ioc.value) {
      const events = projected(secEvents(s, u), projEvent);
      const needle = ioc.value.toLowerCase();
      const sightings = events.filter((e) =>
        (e.srcIp || "").toLowerCase() === needle
        || (e.host || "").toLowerCase().includes(needle)
        || e.message.toLowerCase().includes(needle));
      const peak = sightings.reduce((m, e) => Math.max(m, sevRankE(e.severity)), 0);
      result.iocIntel = {
        value: ioc.value, sightings: sightings.length,
        peakSeverity: sightings.length ? EVENT_SEVERITY[peak] : null,
        firstSeen: sightings.length ? sightings.reduce((a, e) => (e.ts < a ? e.ts : a), sightings[0].ts) : null,
        lastSeen: sightings.length ? sightings.reduce((a, e) => (e.ts > a ? e.ts : a), sightings[0].ts) : null,
        reputation: sightings.length >= 5 || peak >= 3 ? "malicious" : sightings.length > 0 ? "suspicious" : "unknown",
      };
    }
    return { ok: true, result };
  });

  // accessAudit — posture over OPEN vulnerabilities only
  // (remediated/accepted excluded from every term of the formula).
  registerLensAction("security", "accessAudit", (ctx) => {
    const s = getSecurityState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const assets = projected(secAssets(s, u), projAsset);
    const vulns = projected(secVulns(s, u), projVuln);
    const open = vulns.filter(isOpenVuln);
    const bySeverity = { critical: 0, high: 0, medium: 0, low: 0 };
    for (const v of open) if (bySeverity[v.severity] !== undefined) bySeverity[v.severity] += 1;
    const openCritical = bySeverity.critical;
    const openHigh = bySeverity.high;
    const postureScore = Math.max(0, 100 - openCritical * 20 - openHigh * 8 - bySeverity.medium * 2);
    const recommendations = [];
    if (openCritical > 0) recommendations.push(`Remediate ${openCritical} open critical vulnerability(ies) immediately.`);
    if (openHigh > 0) recommendations.push(`Schedule patching for ${openHigh} high-severity finding(s).`);
    if (assets.length === 0) recommendations.push("No assets inventoried — add assets to scope the attack surface.");
    if (recommendations.length === 0) recommendations.push("No open critical/high findings — maintain monitoring cadence.");
    return {
      ok: true,
      result: {
        assetCount: assets.length,
        vulnerabilityCount: vulns.length,
        vulnsBySeverity: bySeverity,
        openCritical,
        criticalFindings: open.filter((v) => v.severity === "critical").slice(0, 10)
          .map((v) => ({ cve: v.cveId, title: v.title, cvss: v.cvss })),
        postureScore,
        rating: postureScore >= 90 ? "strong" : postureScore >= 70 ? "moderate" : postureScore >= 40 ? "weak" : "critical",
        recommendations,
      },
    };
  });

  // ── The Night Watch Desk ──────────────────────────────────────────
  const playbookStageOf = (phase) => ({
    detected: "Assign", triaged: "Assign", investigating: "Investigate",
    contained: "Contain", eradicated: "Contain", recovered: "Resolve", closed: "Resolve",
  }[phase] || "Assign");

  registerLensAction("security", "nightwatch-patrol-create", (ctx, _a, params = {}) => {
    const s = getWatchState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const name = fStr(params.name, 160, "patrol name");
    const site = fStr(params.site, 160, "patrol site");
    const scheduledAt = fDate(params.scheduledAt, "scheduled start");
    const err = firstError(name, site, scheduledAt);
    if (err) return bad(err);
    if (!name.value) return bad("patrol name required");
    if (!Array.isArray(params.checkpoints) || params.checkpoints.length === 0 || params.checkpoints.length > 50) {
      return bad("at least one checkpoint required (max 50)");
    }
    const labels = [];
    for (const c of params.checkpoints) {
      const r = fStr(typeof c === "string" ? c : c?.label, 120, "checkpoint label");
      if (r.error) return bad(r.error);
      if (!r.value) return bad("checkpoint label required");
      labels.push(r.value);
    }
    const patrol = {
      id: secId("pat"), name: name.value, site: site.value || null,
      scheduledAt: scheduledAt.value,
      checkpoints: labels.map((label) => ({ id: secId("chk"), label, clockedAt: null, note: null })),
      createdAt: new Date().toISOString(),
    };
    secPatrols(s, u).push(patrol);
    saveSecurity();
    return { ok: true, result: { patrol: projPatrol(patrol) } };
  });

  registerLensAction("security", "nightwatch-patrol-clock", (ctx, _a, params = {}) => {
    const s = getWatchState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const note = fStr(params.note, 400, "clock-in note");
    if (note.error) return bad(note.error);
    const patrol = findRow(secPatrols(s, u), params.patrolId);
    if (!patrol || !projPatrol(patrol)) return bad("patrol not found");
    const chk = Array.isArray(patrol.checkpoints)
      ? patrol.checkpoints.find((c) => c && typeof params.checkpointId === "string" && c.id === params.checkpointId) : undefined;
    if (!chk || !cleanLegacy(chk.label, 120)) return bad("checkpoint not found");
    if (legacyDate(chk.clockedAt)) {
      return bad(`checkpoint "${cleanLegacy(chk.label, 120)}" already clocked at ${legacyDate(chk.clockedAt)} — the log entry stands, no double entry`);
    }
    chk.clockedAt = new Date().toISOString();
    chk.note = note.value || null;
    saveSecurity();
    const view = projPatrol(patrol);
    return {
      ok: true,
      result: {
        patrol: view,
        note: view.complete
          ? `Round complete — ${view.clocked} of ${view.total} checkpoints clocked, each entry confirmed.`
          : `Checkpoint "${cleanLegacy(chk.label, 120)}" clocked — ${view.clocked} of ${view.total} on this round.`,
      },
    };
  });

  registerLensAction("security", "nightwatch-patrol-delete", (ctx, _a, params = {}) => {
    const s = getWatchState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const arr = secPatrols(s, u);
    const i = typeof params.id === "string" ? arr.findIndex((p) => p && p.id === params.id) : -1;
    if (i < 0) return bad("patrol not found");
    const view = projPatrol(arr[i]);
    const rawClocked = Array.isArray(arr[i]?.checkpoints)
      && arr[i].checkpoints.some((c) => c && legacyDate(c.clockedAt));
    if ((view && view.clocked > 0) || rawClocked) return bad("a round with clocked checkpoints is watch-log history and cannot be deleted");
    arr.splice(i, 1);
    saveSecurity();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("security", "nightwatch-evidence-add", (ctx, _a, params = {}) => {
    const s = getWatchState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const label = fStr(params.label, 200, "evidence label");
    const handler = fStr(params.handler, 120, "handler");
    const incidentId = fStr(params.incidentId, 120, "incident id");
    const err = firstError(label, handler, incidentId);
    if (err) return bad(err);
    if (!label.value) return bad("evidence label required");
    if (!handler.value) return bad("handler required — custody is never anonymous");
    if (incidentId.value && !findRow(secIncidents(s, u), incidentId.value)) return bad("incident not found");
    const evidence = {
      id: secId("evd"), label: label.value, incidentId: incidentId.value || null,
      state: "sealed", handler: handler.value,
      history: [{ state: "sealed", at: new Date().toISOString(), handler: handler.value }],
      createdAt: new Date().toISOString(),
    };
    secEvidence(s, u).push(evidence);
    saveSecurity();
    return { ok: true, result: { evidence: projEvidence(evidence) } };
  });

  registerLensAction("security", "nightwatch-evidence-advance", (ctx, _a, params = {}) => {
    const s = getWatchState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const handler = fStr(params.handler, 120, "handler");
    if (handler.error) return bad(handler.error);
    const evidence = findRow(secEvidence(s, u), params.evidenceId);
    if (!evidence) return bad("evidence not found");
    if (!handler.value) return bad("handler required — custody is never anonymous");
    const view = projEvidence(evidence);
    if (!view) return bad("evidence record is incomplete — it cannot be updated from the desk");
    const idx = EVIDENCE_STATES.indexOf(view.state);
    if (idx >= EVIDENCE_STATES.length - 1) return bad("evidence already handed over — custody chain is final");
    // The recorded history must prove the claimed state before it
    // can move: a sealed label over a full sealed→logged→handed-over
    // history (or no history at all) cannot append another entry and
    // leave a chain that can never prove its hand-over.
    if (JSON.stringify(view.history.map((h) => h.state)) !== JSON.stringify(EVIDENCE_STATES.slice(0, idx + 1))
      || view.history.some((h, i) => i > 0 && h.at < view.history[i - 1].at)) {
      return bad("custody history does not prove the current state — the record stands, nothing appended");
    }
    const next = EVIDENCE_STATES[idx + 1];
    if (params.to !== undefined && params.to !== next) {
      return bad(`custody moves forward one step: ${view.state} → ${next}, not ${typeof params.to === "string" ? params.to.slice(0, 40) : "that state"}`);
    }
    evidence.state = next;
    evidence.handler = handler.value;
    if (!Array.isArray(evidence.history)) evidence.history = view.history;
    evidence.history.push({ state: next, at: new Date().toISOString(), handler: handler.value });
    saveSecurity();
    return { ok: true, result: { evidence: projEvidence(evidence), note: `Evidence "${view.label}" is now ${next.replace("_", " ")} with ${handler.value}.` } };
  });

  registerLensAction("security", "nightwatch-evidence-delete", (ctx, _a, params = {}) => {
    const s = getWatchState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const arr = secEvidence(s, u);
    const i = typeof params.id === "string" ? arr.findIndex((e) => e && e.id === params.id) : -1;
    if (i < 0) return bad("evidence not found");
    const view = projEvidence(arr[i]);
    if (!view || view.state !== "handed_over") return bad("evidence can be removed only after it is handed over");
    // Handed over on the label is not proof: the custody history
    // must show the full sealed → logged → handed-over chain.
    if (JSON.stringify(view.history.map((h) => h.state)) !== JSON.stringify(EVIDENCE_STATES)) {
      return bad("custody history does not prove the hand-over — the record stands");
    }
    arr.splice(i, 1);
    saveSecurity();
    return { ok: true, result: { deleted: params.id } };
  });

  function watchBoard(s, ctx) {
    const u = secActor(ctx);
    const emptyCounts = {
      assets: 0, openVulns: 0, openVulnsBySeverity: { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 },
      openKev: 0, incidents: 0, openIncidents: 0, incidentsByPhase: {},
      patrols: 0, checkpointsClocked: 0, checkpointsTotal: 0,
      cameras: 0, camerasOnlineRecorded: 0, badgeEvents: 0, anomalies: 0,
      events: 0, rules: 0, rulesEnabled: 0, evidence: 0,
    };
    if (!u) {
      return {
        viewer: { signedIn: false }, counts: emptyCounts, incidents: [], assets: [], vulns: [],
        patrols: [], evidence: [], cameras: [], badgeEvents: [], anomalies: [], events: [], rules: [],
        log: [], logTotal: 0, needsPerson: [],
      };
    }
    const vulns = projected(secVulns(s, u), projVuln);
    const openVulns = vulns.filter(isOpenVuln);
    const openBySeverity = { critical: 0, high: 0, medium: 0, low: 0, unknown: 0 };
    for (const v of openVulns) openBySeverity[v.severity] += 1;
    const assets = projected(secAssets(s, u), projAsset).map((a) => ({
      ...a, openVulnCount: vulns.filter((v) => v.affectedAssetIds.includes(a.id) && isOpenVuln(v)).length,
    }));
    const incidents = projected(secIncidents(s, u), projIncident)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const openIncidents = incidents.filter((i) => i.phase !== "closed");
    const incidentsByPhase = {};
    for (const i of openIncidents) incidentsByPhase[i.phase] = (incidentsByPhase[i.phase] || 0) + 1;
    const patrols = projected(secPatrols(s, u), projPatrol);
    const evidence = projected(secEvidence(s, u), projEvidence);
    const cameras = projected(secCameras(s, u), projCamera);
    const badgeEvents = projected(secBadgeEvents(s, u), projBadge).sort((a, b) => (b.ts > a.ts ? 1 : -1));
    const anomalies = badgeAnomalies(badgeEvents);
    const events = projected(secEvents(s, u), projEvent).sort((a, b) => (b.ts > a.ts ? 1 : -1));
    const rules = projected(secRules(s, u), projRule);

    const log = [];
    for (const inc of incidents) {
      for (const t of inc.timeline) {
        const human = t.action.startsWith("phase:") ? `state changed to ${t.action.slice(6)}`
          : t.action === "step-complete" ? "playbook step confirmed"
          : t.action === "playbook-attached" ? "playbook attached"
          : t.action;
        log.push({ at: t.at, source: "incident", label: `${inc.title} — ${human}${t.detail ? `: ${t.detail}` : ""}` });
      }
    }
    for (const p of patrols) {
      for (const c of p.checkpoints) {
        if (c.clockedAt) log.push({ at: c.clockedAt, source: "patrol", label: `${p.name} — checkpoint ${c.label} clocked${c.note ? `: ${c.note}` : ""}` });
      }
    }
    for (const e of badgeEvents) {
      log.push({ at: e.ts, source: "access", label: `Badge ${e.badgeId}${e.holder ? ` (${e.holder})` : ""} ${e.result} at ${e.zone}` });
    }
    for (const ev of evidence) {
      for (const h of ev.history) {
        log.push({ at: h.at, source: "evidence", label: `Evidence "${ev.label}" ${h.state.replace("_", " ")} — handler ${h.handler}` });
      }
    }
    log.sort((a, b) => (b.at > a.at ? 1 : -1));

    const needsPerson = [
      ...openIncidents.map((i) => ({
        kind: "incident", id: i.id, label: i.title,
        detail: `${i.severity} · ${i.phase}${i.assignee ? ` · ${i.assignee}` : " · unassigned"}`,
      })),
      ...anomalies.map((a) => ({ kind: "anomaly", label: `Badge ${a.badgeId} — ${a.kind.replaceAll("-", " ")}`, detail: a.detail })),
      ...openVulns.filter((v) => v.kev || v.severity === "critical" || v.severity === "high")
        .map((v) => ({
          kind: "vulnerability", id: v.id, label: v.title,
          detail: `${v.severity}${v.cvss != null ? ` · CVSS ${v.cvss}` : " · unscored"}${v.kev ? " · known exploited (KEV flag on file)" : ""} · ${v.status.replace("_", " ")}`,
        })),
    ];

    return {
      viewer: { signedIn: true },
      counts: {
        assets: assets.length,
        openVulns: openVulns.length, openVulnsBySeverity: openBySeverity,
        openKev: openVulns.filter((v) => v.kev).length,
        incidents: incidents.length, openIncidents: openIncidents.length, incidentsByPhase,
        patrols: patrols.length,
        checkpointsClocked: patrols.reduce((n, p) => n + p.clocked, 0),
        checkpointsTotal: patrols.reduce((n, p) => n + p.total, 0),
        cameras: cameras.length,
        camerasOnlineRecorded: cameras.filter((c) => c.status === "online").length,
        badgeEvents: badgeEvents.length, anomalies: anomalies.length,
        events: events.length, rules: rules.length,
        rulesEnabled: rules.filter((r) => r.enabled).length,
        evidence: evidence.length,
      },
      incidents: incidents.map((i) => ({
        ...i, state: i.phase, playbookStage: playbookStageOf(i.phase),
        playbookStepIndex: (i.playbookSteps || []).filter((st) => st.done).length,
      })),
      assets,
      vulns: [...vulns].sort((a, b) => ((b.cvss || 0) - (a.cvss || 0))),
      patrols, evidence, cameras,
      badgeEvents: badgeEvents.slice(0, 50), anomalies,
      events: events.slice(0, 50), rules,
      log: log.slice(0, 60), logTotal: log.length, needsPerson,
    };
  }

  registerLensAction("security", "nightwatch-board", (ctx) => {
    const s = getWatchState(); if (!s) return bad("STATE unavailable");
    return { ok: true, result: watchBoard(s, ctx) };
  });

  registerLensAction("security", "nightwatch-export", (ctx) => {
    const s = getWatchState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return bad("sign in to export the watch log");
    const badgeAll = projected(secBadgeEvents(s, u), projBadge);
    const eventsAll = projected(secEvents(s, u), projEvent);
    const badgeExported = badgeAll.slice(-500);
    const eventsExported = eventsAll.slice(-500);
    const payload = {
      kind: "concord-nightwatch", version: 1, exportedAt: new Date().toISOString(),
      provenance: "Night Watch Desk export from Concord Security: your assets, vulnerabilities, incidents, patrols, evidence custody, cameras, rules, badge and SIEM events as recorded. Camera stream URLs you supplied travel with the file — keep it private."
        + ` Badge events: latest ${badgeExported.length} of ${badgeAll.length} exported (500 cap).`
        + ` SIEM events: latest ${eventsExported.length} of ${eventsAll.length} exported (500 cap).`,
      truncation: {
        badgeEvents: { exported: badgeExported.length, total: badgeAll.length, cap: 500, truncated: badgeExported.length < badgeAll.length },
        events: { exported: eventsExported.length, total: eventsAll.length, cap: 500, truncated: eventsExported.length < eventsAll.length },
      },
      assets: projected(secAssets(s, u), projAsset),
      vulns: projected(secVulns(s, u), projVuln),
      incidents: projected(secIncidents(s, u), projIncident),
      patrols: projected(secPatrols(s, u), projPatrol),
      evidence: projected(secEvidence(s, u), projEvidence),
      cameras: projected(secCameras(s, u), projCamera),
      rules: projected(secRules(s, u), projRule),
      badgeEvents: badgeExported,
      events: eventsExported,
    };
    return {
      ok: true,
      result: {
        filename: "nightwatch.json", content: JSON.stringify(payload),
        note: "Watch log exported. Camera stream URLs you supplied are in the file — keep it private.",
      },
    };
  });

  // Import: every section is allowlisted and validated row by row.
  // Over-cap sections refuse the whole file; the result reconciles
  // added + skipped (already filed) + rejected (invalid) = offered.
  registerLensAction("security", "nightwatch-import", (ctx, _a, params = {}) => {
    const s = getWatchState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return bad("sign in to import a watch log");
    if (typeof params.content !== "string" || params.content.length > 2_000_000) {
      return bad("import file must be JSON text under 2 MB");
    }
    let payload;
    try { payload = JSON.parse(params.content); } catch { return bad("import file is not valid JSON"); }
    if (!payload || typeof payload !== "object" || payload.kind !== "concord-nightwatch") {
      return bad("not a Concord nightwatch file");
    }
    const CAPS = { assets: 500, vulns: 500, incidents: 500, patrols: 200, evidence: 500, cameras: 200, rules: 200, badgeEvents: 1000, events: 1000 };
    for (const [key, cap] of Object.entries(CAPS)) {
      if (payload[key] !== undefined && !Array.isArray(payload[key])) return bad(`import section ${key} must be a list`);
      if (Array.isArray(payload[key]) && payload[key].length > cap) {
        return bad(`import section ${key} has more than ${cap} rows — refused whole, nothing truncated`);
      }
    }
    // Atomic: snapshot this user's buckets before filing anything.
    // Any unexpected failure mid-file rolls every section back and
    // refuses plainly — a watch log never partially imports.
    let snapshot = null;
    try {
    snapshot = Object.keys(CAPS).map((key) => {
      const had = s[key].has(u);
      const bucket = s[key].get(u);
      return { key, had, bucket: Array.isArray(bucket) ? bucket.slice() : bucket,
        fields: key === "incidents" && Array.isArray(bucket)
          ? bucket.filter((r) => r && typeof r === "object")
            .map((r) => [r, r.playbookId, r.playbookSteps, r.playbookStepIndex]) : [] };
    });
    const added = { assets: 0, vulns: 0, incidents: 0, patrols: 0, evidence: 0, cameras: 0, rules: 0, badgeEvents: 0, events: 0 };
    let skipped = 0, rejected = 0;
    const assetIdMap = new Map();
    for (const pa of payload.assets || []) {
      const name = pa && typeof pa === "object" ? fStr(pa.name, 160, "asset name") : { error: "row" };
      const type = pa && typeof pa === "object" ? fStr(pa.type, 60, "asset type") : { error: "row" };
      const vendor = pa && typeof pa === "object" ? fStr(pa.vendor, 120, "asset vendor") : { error: "row" };
      const version = pa && typeof pa === "object" ? fStr(pa.version, 60, "asset version") : { error: "row" };
      const critical = pa && typeof pa === "object" ? fBool(pa.critical, "critical") : { error: "row" };
      if (firstError(name, type, vendor, version, critical) || !name.value) { rejected++; continue; }
      const existing = projected(secAssets(s, u), projAsset).find((a) => a.name === name.value);
      if (existing) { if (typeof pa.id === "string") assetIdMap.set(pa.id, existing.id); skipped++; continue; }
      const asset = {
        id: secId("ast"), name: name.value, type: type.value || "service",
        vendor: vendor.value || null, version: version.value || null,
        critical: critical.value, createdAt: legacyDate(pa.createdAt) || new Date().toISOString(),
      };
      secAssets(s, u).push(asset);
      if (typeof pa.id === "string") assetIdMap.set(pa.id, asset.id);
      added.assets++;
    }
    for (const pv of payload.vulns || []) {
      if (!pv || typeof pv !== "object") { rejected++; continue; }
      const title = fStr(pv.title, 240, "vulnerability title");
      const cveId = fCveId(pv.cveId);
      const notes = fStr(pv.notes, 2000, "vulnerability notes");
      const status = fEnum(pv.status, VULN_STATUS, "vulnerability status", "open");
      const kev = fBool(pv.kev, "known exploited");
      const affected = fIdList(pv.affectedAssetIds, "affected assets");
      const cvssOk = pv.cvss === undefined || pv.cvss === null
        || (typeof pv.cvss === "number" && Number.isFinite(pv.cvss) && pv.cvss >= 0 && pv.cvss <= 10);
      if (firstError(title, cveId, notes, status, kev, affected) || !title.value || !cvssOk) { rejected++; continue; }
      if (projected(secVulns(s, u), projVuln).some((v) => v.title === title.value && (v.cveId || null) === (canonCve(cveId.value) || null))) { skipped++; continue; }
      const cvss = typeof pv.cvss === "number" ? pv.cvss : null;
      secVulns(s, u).push({
        id: secId("vln"), cveId: canonCve(cveId.value) || null, title: title.value, cvss,
        severity: severityOf(cvss), status: status.value,
        affectedAssetIds: affected.value.map((id) => assetIdMap.get(id)).filter(Boolean),
        kev: kev.value, notes: notes.value,
        createdAt: legacyDate(pv.createdAt) || new Date().toISOString(),
      });
      added.vulns++;
    }
    for (const pi of payload.incidents || []) {
      if (!pi || typeof pi !== "object") { rejected++; continue; }
      const title = fStr(pi.title, 240, "incident title");
      const severity = fEnum(pi.severity, ["P1", "P2", "P3", "P4", "P5"], "incident severity", "P3");
      const phase = fEnum(pi.phase ?? pi.status, IR_PHASES, "incident state", "detected");
      const assignee = fStr(pi.assignee, 120, "assignee");
      const notes = fStr(pi.notes, 2000, "incident notes");
      const createdAt = legacyDate(pi.createdAt);
      if (firstError(title, severity, phase, assignee, notes) || !title.value) { rejected++; continue; }
      // Identity is the recorded content, with an absent/null
      // createdAt normalised to null on both sides — re-importing
      // the same file (including own export of a legacy row with no
      // recorded creation time) dedupes instead of duplicating.
      // Playbook and steps are recorded content too: confirmed
      // steps are preserved with or without a known playbookId
      // (the legacy steps-only shape), and a playbook-bearing twin
      // of a filed incident is never silently skipped.
      if (pi.playbookId != null && typeof pi.playbookId !== "string") { rejected++; continue; }
      const playbookId = playbookOf(pi.playbookId) ? pi.playbookId : null;
      let recorded = null;
      if (pi.playbookSteps != null) {
        if (!Array.isArray(pi.playbookSteps) || pi.playbookSteps.length > 30) { rejected++; continue; }
        recorded = [];
        let badSteps = false;
        for (const st of pi.playbookSteps) {
          const text = st && typeof st === "object" ? fStr(st.text, 300, "playbook step") : { error: "row" };
          const doneOk = Boolean(st) && (st.done === undefined || typeof st.done === "boolean");
          const doneAtOk = !st || st.doneAt == null || legacyDate(st.doneAt) !== null;
          const idxOk = !st || st.idx == null || (Number.isInteger(st.idx) && st.idx >= 0 && st.idx <= 99);
          const resolvedIdx = st?.idx ?? recorded.length;
          if (firstError(text) || !text.value || !doneOk || !doneAtOk || !idxOk
            || recorded.some((x) => x.idx === resolvedIdx)) { badSteps = true; break; }
          // A confirmed step stays confirmed even with no recorded
          // doneAt; doneAt is only ever the recorded time or null.
          // A recorded idx is the step's identity — preserved, not
          // renumbered to its position in the file.
          recorded.push({ idx: resolvedIdx, text: text.value, done: st.done === true, doneAt: st.done === true ? legacyDate(st.doneAt) : null });
        }
        if (badSteps) { rejected++; continue; }
      }
      // Normalised steps exactly as stored/projected: a known
      // playbook fills unrecorded steps from its canonical list
      // (recorded text/done state wins, extra recorded steps are
      // kept); without one, recorded steps stand as recorded.
      let steps;
      if (playbookId) {
        const canon = playbookOf(playbookId).steps;
        const placed = new Map((recorded || []).map((st, i) => [st.idx ?? i, st]));
        const lastIdx = placed.size ? Math.max(...placed.keys()) : -1;
        steps = Array.from({ length: Math.max(canon.length, lastIdx + 1) }, (_, idx) => {
          const src = placed.get(idx);
          return { idx, text: src?.text || canon[idx], done: src?.done === true, doneAt: src?.done ? src.doneAt : null };
        }).filter((st) => st.text);
      } else if (recorded?.length) {
        steps = recorded.map((st, i) => ({ idx: st.idx ?? i, text: st.text, done: st.done, doneAt: st.doneAt }));
      } else steps = undefined;
      const stepKey = (list) => (list || []).map((st) => [st.idx, st.text, st.done === true, st.done === true ? (st.doneAt || null) : null]);
      const normPb = (id) => (playbookOf(id) ? id : null);
      // closedAt is recorded content too: a twin closed at a
      // different recorded time is a different record, never a
      // silent skip; an absent closedAt stays null, never invented.
      const closedAt = phase.value === "closed" ? legacyDate(pi.closedAt) : null;
      const baseOf = (t, sev, ph, asg, nts, tl, cat, cl) => JSON.stringify([t, sev, ph, asg, nts, tl, cat, cl]);
      const baseKey = baseOf(title.value, severity.value, phase.value, assignee.value || null, notes.value, projTimeline(pi.timeline), createdAt, closedAt);
      const incKey = JSON.stringify([baseKey, playbookId, stepKey(steps)]);
      const twins = projected(secIncidents(s, u), projIncident)
        .map((view) => {
          const base = baseOf(view.title, view.severity, view.phase, view.assignee, view.notes, view.timeline, view.createdAt, view.closedAt);
          return { view, base, key: JSON.stringify([base, normPb(view.playbookId), stepKey(view.playbookSteps)]) };
        })
        .filter((x) => x.base === baseKey);
      if (twins.some((x) => x.key === incKey)) { skipped++; continue; }
      const hasSteps = Boolean(steps?.length);
      // A richer twin upgrades the filed incident in place when it
      // has no playbook/steps of its own to lose; a poorer twin of
      // a steps-bearing incident is already filed richer and adds
      // nothing. Differing recorded steps on both sides file as a
      // second row — neither record is reset or dropped.
      // Eligible for upgrade: no recorded steps to lose, and either
      // no known playbook or the same playbook the twin carries.
      // Every such duplicate upgrades — none is left poorer.
      const upgrades = hasSteps
        ? twins.filter((x) => !x.view.playbookSteps?.length
          && (!normPb(x.view.playbookId) || normPb(x.view.playbookId) === playbookId)) : [];
      if (upgrades.length) {
        let upgraded = 0;
        for (const up of upgrades) {
          const row = findRow(secIncidents(s, u), up.view.id);
          if (!row) continue;
          row.playbookId = playbookId;
          row.playbookSteps = steps.map((st) => ({ ...st }));
          row.playbookStepIndex = steps.filter((st) => st.done).length;
          upgraded++;
        }
        if (upgraded) { added.incidents++; continue; }
      }
      if (!hasSteps && twins.some((x) => x.view.playbookSteps?.length || normPb(x.view.playbookId))) { skipped++; continue; }
      secIncidents(s, u).push({
        id: secId("inc"), title: title.value, severity: severity.value,
        status: phase.value, phase: phase.value,
        origin: cleanLegacy(pi.origin, 40) || "imported",
        ruleId: null, eventIds: [], matchCount: 0,
        assignee: assignee.value || null, playbookId, playbookSteps: steps,
        playbookStepIndex: steps ? steps.filter((st) => st.done).length : 0,
        notes: notes.value, timeline: projTimeline(pi.timeline),
        createdAt,
        closedAt,
      });
      added.incidents++;
    }
    for (const pp of payload.patrols || []) {
      if (!pp || typeof pp !== "object") { rejected++; continue; }
      const name = fStr(pp.name, 160, "patrol name");
      const site = fStr(pp.site, 160, "patrol site");
      const scheduledAt = fDate(pp.scheduledAt, "scheduled start");
      const createdAt = legacyDate(pp.createdAt);
      if (firstError(name, site, scheduledAt) || !name.value || !Array.isArray(pp.checkpoints) || pp.checkpoints.length === 0 || pp.checkpoints.length > 50) { rejected++; continue; }
      const checkpoints = [];
      let badRow = false;
      for (const c of pp.checkpoints) {
        const label = c && typeof c === "object" ? fStr(c.label, 120, "checkpoint label") : { error: "row" };
        const note = c && typeof c === "object" ? fStr(c.note, 400, "clock-in note") : { error: "row" };
        if (firstError(label, note) || !label.value) { badRow = true; break; }
        checkpoints.push({
          id: secId("chk"), label: label.value,
          clockedAt: legacyDate(c.clockedAt), note: note.value || null,
        });
      }
      if (badRow) { rejected++; continue; }
      const patKey = JSON.stringify([name.value, site.value || null, scheduledAt.value,
        checkpoints.map((c) => [c.label, c.clockedAt, c.note]), createdAt]);
      if (projected(secPatrols(s, u), projPatrol).some((p) => JSON.stringify(
        [p.name, p.site, p.scheduledAt, p.checkpoints.map((c) => [c.label, c.clockedAt, c.note]), p.createdAt]) === patKey)) { skipped++; continue; }
      secPatrols(s, u).push({
        id: secId("pat"), name: name.value, site: site.value || null,
        scheduledAt: scheduledAt.value, checkpoints,
        createdAt,
      });
      added.patrols++;
    }
    for (const pe of payload.evidence || []) {
      if (!pe || typeof pe !== "object") { rejected++; continue; }
      const label = fStr(pe.label, 200, "evidence label");
      const handler = fStr(pe.handler, 120, "handler");
      const state = fEnum(pe.state, EVIDENCE_STATES, "custody state", "sealed");
      const createdAt = legacyDate(pe.createdAt);
      if (firstError(label, handler, state) || !label.value || !handler.value) { rejected++; continue; }
      // Custody history must prove the state: sealed needs a sealed
      // entry, logged needs sealed→logged, handed over the full chain.
      const history = (Array.isArray(pe.history) ? pe.history : [])
        .filter((h) => h && typeof h === "object" && EVIDENCE_STATES.includes(h.state) && legacyDate(h.at) && cleanLegacy(h.handler, 120))
        .map((h) => ({ state: h.state, at: legacyDate(h.at), handler: cleanLegacy(h.handler, 120) }));
      const need = EVIDENCE_STATES.slice(0, EVIDENCE_STATES.indexOf(state.value) + 1);
      if (JSON.stringify(history.map((h) => h.state)) !== JSON.stringify(need)) { rejected++; continue; }
      // The chain must also run forward in time and end with the
      // handler the row claims currently holds the evidence.
      if (history.some((h, i) => i > 0 && h.at < history[i - 1].at)) { rejected++; continue; }
      if (history[history.length - 1].handler !== handler.value) { rejected++; continue; }
      const evKey = JSON.stringify([label.value, handler.value, state.value,
        history.map((h) => [h.state, h.at, h.handler]), createdAt]);
      if (projected(secEvidence(s, u), projEvidence).some((e) => JSON.stringify(
        [e.label, e.handler, e.state, e.history.map((h) => [h.state, h.at, h.handler]), e.createdAt]) === evKey)) { skipped++; continue; }
      secEvidence(s, u).push({
        id: secId("evd"), label: label.value, incidentId: null, state: state.value,
        handler: handler.value, history,
        createdAt,
      });
      added.evidence++;
    }
    for (const pc of payload.cameras || []) {
      if (!pc || typeof pc !== "object") { rejected++; continue; }
      const name = fStr(pc.name, 120, "camera name");
      const zone = fStr(pc.zone, 120, "camera zone");
      const streamUrl = fStreamUrl(pc.streamUrl);
      const kind = fEnum(pc.kind, ["indoor", "outdoor", "ptz", "thermal"], "camera kind", "indoor");
      const status = fEnum(pc.status, ["online", "offline", "maintenance"], "camera status", "offline");
      const motion = fBool(pc.motionDetection, "motion detection");
      if (firstError(name, zone, streamUrl, kind, status, motion) || !name.value) { rejected++; continue; }
      if (projected(secCameras(s, u), projCamera).some((c) => c.name === name.value)) { skipped++; continue; }
      secCameras(s, u).push({
        id: secId("cam"), name: name.value, zone: zone.value || "unassigned",
        streamUrl: streamUrl.value || null, kind: kind.value, status: status.value,
        motionDetection: motion.value, lastMotionAt: legacyDate(pc.lastMotionAt),
        createdAt: legacyDate(pc.createdAt) || new Date().toISOString(),
      });
      added.cameras++;
    }
    for (const pr of payload.rules || []) {
      if (!pr || typeof pr !== "object") { rejected++; continue; }
      const fields = readRuleFields(pr, false);
      if (fields.error) { rejected++; continue; }
      if (projected(secRules(s, u), projRule).some((r) => r.name === fields.value.name && r.pattern === fields.value.pattern)) { skipped++; continue; }
      secRules(s, u).push({
        id: secId("rul"), ...fields.value,
        createdAt: legacyDate(pr.createdAt) || new Date().toISOString(),
        lastFiredAt: null, fireCount: 0,
      });
      added.rules++;
    }
    for (const pb of payload.badgeEvents || []) {
      if (!pb || typeof pb !== "object") { rejected++; continue; }
      const badgeId = fStr(pb.badgeId, 64, "badge id");
      const holder = fStr(pb.holder, 120, "badge holder");
      const zone = fStr(pb.zone, 120, "zone");
      const result = fEnum(pb.result, ["granted", "denied"], "badge result", "granted");
      const door = fStr(pb.door, 80, "door");
      const ts = fDate(pb.ts, "badge event time");
      if (firstError(badgeId, holder, zone, result, door, ts) || !badgeId.value || !zone.value || !ts.value) { rejected++; continue; }
      if (projected(secBadgeEvents(s, u), projBadge).some((e) => e.badgeId === badgeId.value && e.ts === ts.value && e.zone === zone.value && e.result === result.value)) { skipped++; continue; }
      secBadgeEvents(s, u).push({
        id: secId("bdg"), badgeId: badgeId.value, holder: holder.value || null,
        zone: zone.value, result: result.value, ts: ts.value, door: door.value || null,
      });
      added.badgeEvents++;
    }
    for (const pe of payload.events || []) {
      if (!pe || typeof pe !== "object") { rejected++; continue; }
      const message = fStr(pe.message, 1000, "event message");
      const source = fStr(pe.source, 120, "event source");
      const category = fStr(pe.category, 60, "event category");
      const severity = fEnum(pe.severity, EVENT_SEVERITY, "event severity", "info");
      const srcIp = fStr(pe.srcIp, 64, "source IP");
      const user = fStr(pe.user, 120, "event user");
      const host = fStr(pe.host, 160, "event host");
      const ts = fDate(pe.ts, "event time");
      if (firstError(message, source, category, severity, srcIp, user, host, ts) || !message.value || !ts.value) { rejected++; continue; }
      const src = source.value || "imported";
      if (projected(secEvents(s, u), projEvent).some((e) => e.message === message.value && e.ts === ts.value && e.source === src)) { skipped++; continue; }
      secEvents(s, u).push({
        id: secId("evt"), source: src, category: category.value || "log",
        severity: severity.value, message: message.value,
        srcIp: srcIp.value || null, user: user.value || null, host: host.value || null,
        ts: ts.value, ingestedAt: new Date().toISOString(), correlationId: null,
      });
      added.events++;
    }
    saveSecurity();
    const addedTotal = Object.values(added).reduce((n, x) => n + x, 0);
    return {
      ok: true,
      result: {
        added, deduped: addedTotal === 0 && rejected === 0,
        reconcile: { added: addedTotal, skipped, rejected },
        board: watchBoard(s, ctx),
        note: addedTotal === 0
          ? (rejected > 0
            ? `Nothing filed — ${skipped} row(s) already on file, ${rejected} invalid row(s) rejected.`
            : "Same watch log already filed — nothing duplicated.")
          : `Filed ${addedTotal} row(s); ${skipped} already on file, ${rejected} invalid row(s) rejected.`,
      },
    };
    } catch {
      // Rollback is failure-proof per entry: a frozen or
      // non-writable legacy row must not throw here, block later
      // sections, or turn the plain refusal into a TypeError.
      // Each bucket and each field restores under its own guard,
      // and only fields that actually changed are assigned —
      // writing an unchanged value to a frozen row throws in
      // strict mode even though nothing needs restoring.
      if (snapshot) {
        for (const e of snapshot) {
          try {
            if (e.had) s[e.key].set(u, e.bucket); else s[e.key].delete(u);
          } catch { /* keep rolling back the remaining entries */ }
          for (const [row, pb, st, ix] of e.fields) {
            for (const [field, value] of [["playbookId", pb], ["playbookSteps", st], ["playbookStepIndex", ix]]) {
              try {
                if (row[field] !== value) row[field] = value;
              } catch { /* frozen row: unchanged fields need no restore */ }
            }
          }
        }
      }
      return bad("import could not be filed — nothing was imported, no partial watch log");
    }
  });

  // In-flight calendar claims, keyed per user+patrol. The claim is
  // taken synchronously before any await, so parallel calls share
  // one dispatch and one honest outcome; the receipt is written
  // before the claim is released, and a failed dispatch releases
  // the claim so a later retry can still confirm.
  const calendarInflight = new Map();
  registerLensAction("security", "nightwatch-calendar", async (ctx, _a, params = {}) => {
    const s = getWatchState(); if (!s) return bad("STATE unavailable");
    const u = secActor(ctx); if (!u) return signInRefusal();
    const patrolRow = findRow(secPatrols(s, u), params.patrolId);
    const patrol = patrolRow ? projPatrol(patrolRow) : null;
    if (!patrol) return bad("patrol not found");
    if (!Array.isArray(s.watchCalendarReceipts.get(u))) s.watchCalendarReceipts.set(u, []);
    const receipts = s.watchCalendarReceipts.get(u);
    if (receipts.includes(patrol.id)) {
      return { ok: true, result: { confirmed: true, deduped: true, note: "Already in Calendar — one shift reminder per patrol." } };
    }
    const claimKey = `${u}\n${patrol.id}`;
    const inflight = calendarInflight.get(claimKey);
    if (inflight) {
      const shared = await inflight;
      return { ok: true, result: { ...shared, deduped: shared.confirmed === true } };
    }
    const dispatch = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (typeof dispatch !== "function") {
      return { ok: true, result: { confirmed: false, recordOnly: true, note: "Calendar dispatch unavailable — shift stays a desk record only, no reminder claimed." } };
    }
    const start = patrol.scheduledAt ? new Date(patrol.scheduledAt)
      : (() => { const d = new Date(Date.now() + 86400000); d.setHours(22, 0, 0, 0); return d; })();
    const task = (async () => {
      try {
        const calParams = {
          title: `Patrol: ${patrol.name}`,
          description: `Night Watch patrol${patrol.site ? ` at ${patrol.site}` : ""} — ${patrol.checkpoints.length} checkpoint(s). Clock each checkpoint in Concord Security; entries are written only when confirmed. /lenses/security`,
          start: start.toISOString(),
          end: new Date(start.getTime() + 3600000).toISOString(),
          source: { product: "security", kind: "patrol", id: patrol.id },
        };
        const r = await dispatch(ctx, { id: null, data: calParams, meta: {} }, calParams);
        if (r?.ok !== true) throw new Error("calendar refused");
      } catch {
        return { confirmed: false, recordOnly: true, note: "Calendar did not confirm — no reminder claimed." };
      }
      receipts.push(patrol.id);
      saveSecurity();
      return { confirmed: true, deduped: false, note: "Shift reminder in Calendar — confirmed once, deduped on repeat." };
    })();
    calendarInflight.set(claimKey, task);
    try {
      return { ok: true, result: await task };
    } finally {
      if (calendarInflight.get(claimKey) === task) calendarInflight.delete(claimKey);
    }
  });

};
