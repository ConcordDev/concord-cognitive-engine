import { guardAnonWrites, actorId } from "../lib/lens-authz.js";
import { fetchPublicUrl } from "../lib/public-fetch.js";
import { nwsHeaders } from "../lib/keyless-atmosphere.js";
import { stampIngestedRecord } from "../lib/provenance-ingest.js";
import { moneyOrNull, badNumber } from "../lib/finite-input.js";
import { createPaymentIntent, isStripeSecretConfigured, stripeSecretKey, retrievePaymentIntent, payeeConnectedAccount, destinationChargeFields, PAYEE_NOT_CONNECTED, PAYEE_NOT_CONNECTED_MESSAGE } from "../lib/stripe.js";
import { onlyServicesLive } from "../economy/services-money.js";
import { isAirgapEnabled, airgapOfflineResult } from "../lib/airgap.js";

// api.congress.gov member-list `state` is the full name (swagger example
// "Vermont"), not the postal code. Used to drop members the state-scoped
// endpoint should not have returned.
const CONGRESS_STATE_NAMES = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas",
  CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho",
  IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas",
  KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi",
  MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada",
  NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma",
  OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia",
  WI: "Wisconsin", WY: "Wyoming",
  AS: "American Samoa", GU: "Guam", MP: "Northern Mariana Islands",
  PR: "Puerto Rico", VI: "U.S. Virgin Islands",
};
const CONGRESS_STATE_ALIASES = {
  VI: ["Virgin Islands", "United States Virgin Islands"],
};
// Documented maximum page size. A current delegation fits in one page
// (California is 54); offset still walks `pagination.next` / count so a
// short page is not treated as the full list.
const CONGRESS_MEMBER_PAGE_LIMIT = 250;
const CONGRESS_MEMBER_MAX_PAGES = 6;

function memberRepresentsState(member, code) {
  const codeField = String(member?.stateCode || "").trim().toUpperCase();
  if (codeField === code) return true;
  const raw = String(member?.state || "").trim();
  if (!raw) return false;
  if (raw.toUpperCase() === code) return true;
  const lower = raw.toLowerCase();
  const names = [CONGRESS_STATE_NAMES[code], ...(CONGRESS_STATE_ALIASES[code] || [])];
  return names.some((name) => name && name.toLowerCase() === lower);
}

function congressMemberListUrl(state, apiKey, offset) {
  return `https://api.congress.gov/v3/member/${encodeURIComponent(state)}?currentMember=true&limit=${CONGRESS_MEMBER_PAGE_LIMIT}&offset=${offset}&format=json&api_key=${encodeURIComponent(apiKey)}`;
}

function congressNextOffset(pagination, currentOffset, pageLength) {
  const next = pagination?.next;
  if (typeof next === "string") {
    const match = /[?&]offset=(\d+)/.exec(next);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > currentOffset) return parsed;
    }
  }
  return currentOffset + pageLength;
}

function mapCongressMember(m) {
  // GV-F2: terms.item is the member's FULL term history — item[0] is
  // the FIRST term they ever served, so a senator who began in the
  // House was labelled "U.S. House" (both of a state's senators, in
  // the filed instance). The office comes from the CURRENT term:
  // the one with the greatest startYear, under either list order.
  const termItems = m.terms?.item || [];
  const term = termItems.reduce(
    (latest, t) => ((Number(t?.startYear) || 0) > (Number(latest?.startYear) || 0) ? t : latest),
    termItems[0] || {},
  );
  return {
    bioguideId: m.bioguideId,
    name: m.name || `${m.firstName || ""} ${m.lastName || ""}`.trim(),
    party: m.partyName === "Democratic" ? "D" : m.partyName === "Republican" ? "R" : (m.partyName || "I").charAt(0),
    partyName: m.partyName,
    state: m.state,
    district: m.district != null ? String(m.district) : null,
    office: term.chamber === "Senate" ? "U.S. Senate" : term.chamber === "House of Representatives" ? "U.S. House" : term.chamber || "Congress",
    level: "federal",
    termStart: term.startYear ? String(term.startYear) : null,
    termEnd: term.endYear ? String(term.endYear) : null,
    imageUrl: m.depiction?.imageUrl || null,
    url: m.url || null,
  };
}

// data.gov retired its open CKAN Action API — the catalog.data.gov
// /api/3/action/* endpoints now answer 404 (verified live). GSA's
// CKAN-compatible gateway keeps the same request/response contract
// behind an api.data.gov key, the same keyed-source pattern this domain
// already uses for Congress.gov. The key travels in the X-Api-Key
// header, never the URL, so ingest provenance URLs stay clean.
const DATAGOV_API_BASE = "https://api.gsa.gov/technology/datagov/v3/action";
function dataGovApiKey() {
  return String(process.env.DATA_GOV_API_KEY || "").trim();
}

// Last successful USAspending budget-function aggregate per fiscal year.
// The upstream aggregation is slow even when healthy; the figures are
// annual fiscal-year aggregates, so a per-process cache is honest.
const SPENDING_CACHE = new Map();

// GV-F1: the Spending panel renders a year-over-year change per budget
// function, but budget-breakdown never supplied one — the panel's
// yoyChangePct.toFixed() threw on every real open. The change is real
// or absent: fetch the prior fiscal year from the same USAspending
// endpoint and compute it per function; ANY failure (or a function
// with no prior-year counterpart) leaves yoyChangePct null, which the
// panel renders as "—". Never an estimate, never a fabricated delta.
async function attachYoyChange(categories, fy) {
  for (const c of categories) c.yoyChangePct = null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const r = await fetch("https://api.usaspending.gov/api/v2/spending/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "budget_function", filters: { fy: String(fy - 1), period: "12" } }),
        signal: ctrl.signal,
      });
      if (!r.ok) return;
      const data = await r.json();
      const prevByName = new Map(
        (data?.results || []).map((c) => [c.name, Number(c.amount) || 0]),
      );
      for (const c of categories) {
        const prev = prevByName.get(c.name);
        if (prev != null && prev > 0) {
          const cur = c.amountBillions * 1e9;
          c.yoyChangePct = ((cur - prev) / prev) * 100;
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch { /* prior year unavailable — the nulls stand */ }
}

// USPS ZIP3 sectional ranges (first three ZIP digits → state). Public
// postal geography, used only to resolve the state a ZIP belongs to for
// the representatives lookup; a handful of ZIP3 areas straddle a state
// line, in which case the majority state wins — the lookup result names
// the state it resolved, so a boundary ZIP is visible, never silent.
const ZIP3_STATE_RANGES = [
  [5, 5, "NY"], [6, 9, "PR"], [10, 27, "MA"], [28, 29, "RI"],
  [30, 38, "NH"], [39, 49, "ME"], [50, 59, "VT"], [60, 69, "CT"],
  [70, 89, "NJ"], [100, 149, "NY"], [150, 196, "PA"], [197, 199, "DE"],
  [200, 205, "DC"], [206, 219, "MD"], [220, 246, "VA"], [247, 268, "WV"],
  [270, 289, "NC"], [290, 299, "SC"], [300, 319, "GA"], [320, 349, "FL"],
  [350, 369, "AL"], [370, 385, "TN"], [386, 397, "MS"], [398, 399, "GA"],
  [400, 427, "KY"], [430, 459, "OH"], [460, 479, "IN"], [480, 499, "MI"],
  [500, 528, "IA"], [530, 549, "WI"], [550, 567, "MN"], [570, 577, "SD"],
  [580, 588, "ND"], [590, 599, "MT"], [600, 629, "IL"], [630, 658, "MO"],
  [660, 679, "KS"], [680, 693, "NE"], [700, 715, "LA"], [716, 729, "AR"],
  [730, 749, "OK"], [750, 799, "TX"], [800, 816, "CO"], [820, 831, "WY"],
  [832, 838, "ID"], [840, 847, "UT"], [850, 865, "AZ"], [870, 884, "NM"],
  [885, 885, "TX"], [889, 898, "NV"], [900, 961, "CA"], [967, 968, "HI"],
  [969, 969, "GU"], [970, 979, "OR"], [980, 994, "WA"], [995, 999, "AK"],
];

function stateFromZipOrAddress(input) {
  const text = String(input || "").trim();
  if (!text) return "";
  const zipMatch = /\b(\d{5})(?:-\d{4})?\b/.exec(text);
  if (zipMatch) {
    const zip3 = Number(zipMatch[1].slice(0, 3));
    for (const [lo, hi, st] of ZIP3_STATE_RANGES) {
      if (zip3 >= lo && zip3 <= hi) return st;
    }
    return "";
  }
  // No ZIP: accept a trailing state code ("Albany, NY" / "NY" alone).
  const codeMatch = /\b([A-Za-z]{2})\s*$/.exec(text.replace(/,\s*$/, ""));
  if (codeMatch) {
    const code = codeMatch[1].toUpperCase();
    if (CONGRESS_STATE_NAMES[code]) return code;
  }
  return "";
}

// ── Vault hardening helpers (lens 23): strict, no coercion ──────
// Numbers arrive as numbers or strict decimal strings; "" / "41.7abc"
// / hex / Infinity never coerce to 0 or a truncated value. Dates are
// strict ISO calendar dates — 2026-02-30 refuses, never rolls over.
function gvNum(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(v.trim())) {
    const n = Number(v.trim()); return Number.isFinite(n) ? n : null;
  }
  return null;
}
function gvInt(v) { const n = gvNum(v); return n !== null && Number.isInteger(n) ? n : null; }
function gvText(v, max = 500) {
  if (typeof v !== "string") return null;
  const t = v.trim(); return t && t.length <= max ? t : null;
}
function gvOptText(v, max = 500) {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v !== "string") return null;
  const t = v.trim(); return t.length <= max ? t : null;
}
function gvEmail(v) { return typeof v === "string" && /^[^@\s]+@[^@\s]+$/.test(v.trim()) && v.trim().length <= 254; }
function gvCoords(latV, lngV) {
  const lat = gvNum(latV); const lng = gvNum(lngV);
  if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}
function gvDateOnly(v) {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]
    ? v.trim() : null;
}
function gvDateTime(v) {
  if (typeof v !== "string") return null;
  const t = v.trim();
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(t);
  if (!m || !gvDateOnly(m[1]) || +m[2] > 23 || +m[3] > 59 || (m[4] && +m[4] > 59)) return null;
  return Number.isNaN(new Date(t).getTime()) ? null : t;
}
function gvIso(v) { return gvDateOnly(v) || gvDateTime(v); }
// Upstream-supplied URLs render as hrefs — http(s) only, else null.
// AUDIT-23 pass 3: credential-bearing URLs (userinfo) never travel
// to board/export or get stored — an embedded password in an
// export file is a secret leak, not a link. Pass 4: query/fragment
// credentials (?token=, ?api_key=, #access_token=, signed ?sig=)
// are the same leak; benign params (?page=2) still travel.
// AUDIT-23 pass 7 STRUCTURAL cure: one tokenizer + label
// classifier for assignment labels, header/cookie names,
// sensitive keys, and URL param names (percent-decoded first).
// Labels split on camelCase/snake/kebab/spaces/dots and match
// sensitive tokens or combos, instead of enumerating exact
// spellings per pass. Benign look-alikes stay clean by token
// boundaries: secretary (not secret), author (not auth),
// contactedAt (not contact), monkey/keynote/keyboard (not key),
// tokenType/authProvider/codeName/ticketType (metadata combos).
function gvDecodeLabel(raw) {
  let s = String(raw ?? "");
  for (let i = 0; i < 2; i++) {
    try {
      const d = decodeURIComponent(s.replace(/\+/g, " "));
      if (d === s) break;
      s = d;
    } catch { break; }
  }
  // Pass 8: fullwidth separators/letters fold to ASCII and
  // zero-width characters inside a label are not a disguise.
  return s.normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g, "");
}
function gvTokenizeLabel(raw) {
  return gvDecodeLabel(raw)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/).filter(Boolean).map((t) => t.toLowerCase());
}
// Pass 8 STRUCTURAL: plural stemming as candidate variants — a
// token matches if any stem matches, so backupCodes / apiKeys /
// salaries / cookies classify without enumerating plurals, while
// benign plurals (authors, milestones, codeReviews) stay clean.
function gvTokenVariants(t) {
  const out = new Set([t]);
  if (t.length > 4 && t.endsWith("ies")) {
    out.add(`${t.slice(0, -3)}y`); // salaries -> salary
    out.add(`${t.slice(0, -3)}ie`); // cookies -> cookie
  }
  if (t.length > 4 && /(?:s|x|z|ch|sh)es$/.test(t)) out.add(t.slice(0, -2));
  // Pass 9: irregular -ses -> -sis plurals (diagnoses ->
  // diagnosis, analyses -> analysis) stem to the singular.
  if (t.length > 5 && t.endsWith("ses")) out.add(`${t.slice(0, -3)}sis`);
  if (t.length > 3 && t.endsWith("s") && !/(?:ss|us|is)$/.test(t)) {
    out.add(t.slice(0, -1)); // codes -> code, creds -> cred
  }
  return out;
}
const GV_SECRET_TOKENS = new Set(["password", "passwd", "pwd", "passcode",
  "passphrase", "secret", "token", "key", "auth", "authz", "authn",
  "authorization", "credential", "cred", "session", "cookie", "bearer",
  "jwt", "otp", "totp", "mfa", "csrf", "xsrf", "sig", "signature",
  "private", "encryption", "decryption", "sid", "saml", "assertion",
  "verifier", "oauth", "pin", "refresh", "mnemonic", "seed", "ssh",
  "recovery", "maiden", "biometric", "fingerprint", "keystore",
  "truststore", "salt", "nonce", "kerberos"]);
const GV_PII_TOKENS = new Set(["ssn", "dob", "cvv", "cvc", "iban", "ein",
  "cell", "cellular", "tel", "telephone", "mobile", "phone", "email",
  "address", "passport", "bank", "routing", "salary", "income",
  "compensation", "wage", "wages", "payroll", "medical", "diagnosis",
  "prescription", "medication", "medications", "allergy", "allergies",
  "blood", "insurance", "beneficiary", "dependent", "dependents",
  "marital", "citizenship", "subscriber", "birth", "account", "card",
  "contact", "license", "licence", "driver", "swift", "ethnicity",
  "ethnic", "religion", "religious", "sexual", "orientation",
  "disability", "immigration", "criminal", "mental", "genetic",
  "genetics", "spouse", "kin", "employee", "student", "housing",
  "patient", "political", "voting", "voter", "veteran", "pregnancy",
  "pregnant", "arrest", "conviction", "loan", "mortgage", "debt",
  "gender", "race", "guardian", "dna", "gps", "coordinates", "itin",
  "vin", "dsn", "latitude", "longitude", "pension", "custody",
  "hiv"]);
const GV_BENIGN_JOINED = new Set(["monkey", "turkey", "hockey", "donkey",
  "keynote", "keyboard", "secretary", "author", "passage", "keystone",
  "hashbrown"]);
function gvLabelSensitive(raw) {
  const tokens = gvTokenizeLabel(raw);
  if (!tokens.length) return false;
  const joined = tokens.join("");
  if (GV_BENIGN_JOINED.has(joined)) return false;
  const variants = tokens.map(gvTokenVariants);
  const all = new Set(variants.flatMap((v) => [...v]));
  const has = (...ts) => ts.some((t) => all.has(t));
  const hasPii = [...all].some((t) => GV_PII_TOKENS.has(t));
  // Pass 8 metadata-suffix exemption: a label ending in a
  // metadata word names a count/kind/policy, not a value
  // (tokenCount, keyMilestone, authMethod, sessionCount,
  // keyMetrics, secretSanta, passwordPolicy, cookiePolicy,
  // sessionNotes, authFlow, codeReview, tokenType). Strong
  // suffixes (count/milestone/metrics) exempt outright; weak
  // suffixes never exempt a PII head (bloodType and
  // insurancePolicy still flag). The exemption is for the
  // label only — secret-shaped values under a benign label
  // still flag via the value scan, and tokenCountValue (value
  // suffix) is not exempt.
  if (tokens.length >= 2) {
    const last = variants[variants.length - 1];
    const lastIs = (...ts) => ts.some((t) => last.has(t));
    if (lastIs("count", "milestone", "metric")) return false;
    if (!hasPii && lastIs("method", "flow", "policy", "note",
        "santa", "review")) return false;
    if (!hasPii && lastIs("type", "provider", "name")
        && has("token", "auth", "code", "ticket", "key", "session",
          "cookie", "password", "secret", "credential", "cred",
          "access", "login", "oauth", "saml")) return false;
    // publicKey is published by design; private/secret keys are not.
    if (has("public") && has("key") && !hasPii
        && !has("private", "secret", "password")) return false;
  }
  if ([...all].some((t) => GV_SECRET_TOKENS.has(t)
      || GV_PII_TOKENS.has(t))) {
    return true;
  }
  // Abbreviation combos (pass 8): pass is a credential label
  // alone or qualified (dbPass/userPass/smtpPass/passHash),
  // not a boarding/guest/season pass or pass-through; basic
  // alone or as an auth scheme, not basicInfo; hash only with
  // a credential head, not hashBrown.
  if (has("pass") && !has("boarding", "guest", "visitor", "event",
      "season", "day", "parking", "press", "annual", "monthly",
      "weekly", "transit", "bus", "rail", "ski", "lift", "backstage",
      "vip", "through", "rate")) return true;
  if (has("basic") && (tokens.length === 1
      || has("auth", "credential", "cred", "header", "token"))) return true;
  if (has("hash") && has("pass", "password", "pwd", "secret",
      "token", "credential", "cred", "salt")) return true;
  // Code/ticket/remember are credentials alone or with a
  // qualifier, not as codeName/ticketType metadata (above).
  if (has("code") && (tokens.length === 1 || has("invite", "access",
      "login", "device", "user", "one", "otp", "mfa", "totp", "auth",
      "verification", "reset", "backup", "security", "oauth",
      "confirmation", "recovery"))) return true;
  if (has("ticket") && (tokens.length === 1
      || has("service", "session", "auth"))) return true;
  if (has("remember") && (tokens.length === 1 || has("me"))) return true;
  if (has("magic") && has("link")) return true;
  // PII combos whose head word alone is ordinary civic text.
  if (has("tax") && has("bracket", "return", "id", "identifier")) return true;
  if (has("health") && has("status", "record", "history", "condition")) return true;
  if (has("union") && has("membership", "status", "dues")) return true;
  if (has("connection") && has("string", "url", "uri")) return true;
  if (has("database") && has("url", "uri", "connection")) return true;
  if (has("current") && has("location")) return true;
  if (has("geo") && has("location", "coordinate", "position")) return true;
  if (has("location") && has("home", "exact", "precise", "live",
      "history", "tracking", "trail")) return true;
  if (has("face") && has("id", "identifier", "print", "recognition",
      "embedding", "scan")) return true;
  if (has("voice") && has("print", "id", "identifier", "recognition",
      "embedding", "sample")) return true;
  if (has("security") && has("answer", "question")) return true;
  if (has("credit") && has("score", "card", "limit", "history",
      "report")) return true;
  if (has("policy") && has("number", "holder")) return true;
  if (has("member") && has("id", "number")) return true;
  if (has("national") && has("id", "identifier")) return true;
  if (has("social") && has("security")) return true;
  if ((has("mother") || has("father")) && has("name", "maiden")) return true;
  if (has("death") && has("certificate", "record", "date")) return true;
  if (has("pay") && has("rate", "amount", "scale", "grade", "stub")) return true;
  if (has("filing") && has("status")) return true;
  // Unseparated spellings (apikey, accesstoken, jsessionid):
  // joined suffix match, benign look-alikes already excluded;
  // a trailing plural s does not disguise the suffix (apikeys).
  if (/(?:key|token|secret|password|passwd|passcode|passphrase|credential|signature|sessionid|sessid)$/
      .test(joined.replace(/s$/, ""))) return true;
  return false;
}
function gvUrlHasSecretParam(u) {
  const raw = `${u.search.replace(/^\?/, "")}&${u.hash.replace(/^#\/?/, "")}`;
  for (const pair of raw.split(/[&;]/)) {
    if (!pair) continue;
    // Decode before splitting: accessKey%3Dv is accessKey=v,
    // %61ccessKey / access%4bey are accessKey.
    const name = gvDecodeLabel(pair).split("=")[0];
    if (gvLabelSensitive(name)) return true;
  }
  return false;
}
function gvHttpUrl(v) {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (!/^https?:\/\/[^\s]+$/i.test(t)) return null;
  try {
    const u = new URL(t);
    if (u.username || u.password) return null;
    if (gvUrlHasSecretParam(u)) return null;
  } catch { return null; }
  return t;
}
// AUDIT-23 pass 4: agenda free-text scrub — scheme strings incl.
// tab/newline-obfuscated and spaced forms (java\tscript:, " javascript :")
// and any embedded credential/secret-query URL are withheld whole.
function gvAgendaItem(v) {
  if (typeof v !== "string") return null;
  const item = v.trim();
  if (!item) return null;
  const squashed = item.replace(/[\t\r\n]/g, "");
  if (/^\s*(?:javascript|data|vbscript|file|ftp|blob)\s*:/i.test(squashed)) return "[withheld]";
  for (const m of squashed.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
    if (!gvHttpUrl(m[0].replace(/[),.;]+$/, ""))) return "[withheld]";
  }
  return item;
}
const GV_PLAIN_NOT_CONFIGURED = "not configured on this server (an operator API key is required). Nothing is invented in its place.";

export default function registerGovernmentActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // Vault hardening: per-user records are never readable or writable
  // by anon/guest identities (legacy "anon" bucket unreachable).
  // Public external feeds + artifact bench calculators stay readable;
  // vault-board returns its honest empty register signed-out.
  {
    const PUBLIC_ACTIONS = new Set([
      "representatives-find", "bills-list", "alerts-current", "budget-breakdown",
      "elections-upcoming", "polling-place-lookup", "open-data-search", "open-data-ingest",
      "permitTimeline", "violationEscalation", "resourceStaging", "retentionCheck",
      "budget_report", "citizen_impact_report", "compliance_check", "docket_report",
      "export_record", "fee_collection_status", "fine_calculation", "milestone_update",
      "permit_fee_estimate", "permit_inspection_schedule", "redaction_review", "schedule_hearing",
      "vault-board",
    ]);
    const EMPTY_READS = {
      "departments-list": () => ({ departments: [] }),
      "service-requests-list": () => ({ requests: [], total: 0 }),
      "routing-rules-list": () => ({ rules: [] }),
      "permits-list": () => ({ permits: [] }),
      "inspections-list": () => ({ inspections: [] }),
      "assets-list": () => ({ assets: [] }),
      "fines-list": () => ({ fines: [] }),
      "payments-list": () => ({ payments: [], stripeConfigured: false }),
      "meetings-list": () => ({ meetings: [] }),
      "voter-registration-status": () => ({ registration: null }),
      "advocacy-list": () => ({ actions: [] }),
      // AUDIT-23 pass 4: anon empty-read never echoes a sensitive
      // billId back (email/SSN-shaped input is withheld).
      "advocacy-bill-tally": (_c, _a, params = {}) => ({
        billId: gvScrubText(String(params?.billId || "")),
        total: 0, tally: { support: 0, oppose: 0, comment: 0 } }),
      "documents-list": () => ({ documents: [] }),
      "notifications-list": () => ({ notifications: [], unreadCount: 0, subscriptions: [] }),
      "foia-list": () => ({ requests: [] }),
      "dashboard-summary": () => ({ totalServiceRequests: 0, openRequests: 0, closed30d: 0,
        avgResolutionDays: null, permitCount: 0, permitStatusCounts: {},
        scheduledInspections: 0, departmentCount: 0, assetCount: 0, brokenAssets: 0 }),
    };
    const origRegister = registerLensAction;
    registerLensAction = (domain, name, fn) => origRegister(domain, name, (ctx, artifact, params) => {
      if (PUBLIC_ACTIONS.has(name) || actorId(ctx)) return fn(ctx, artifact, params);
      if (EMPTY_READS[name]) return { ok: true, result: EMPTY_READS[name](ctx, artifact, params) };
      return { ok: false, error: "auth_required", reason: "auth_required", status: 401,
        message: "Sign in to make changes." };
    });
  }
  // Field-alias note (Wave 3 audit, docs/lens-specs/government-capability-
  // map.md): these four macros are driven by the generic "Permit"/
  // "Violation"/"EmergencyPlan"/"Record" case-management artifacts the
  // GovernmentLensPage editor creates (app/lenses/government/page.tsx
  // renderFormFields). The editor's actual field names — submittedDate,
  // retentionYears, a single `zone` string, etc. — didn't match what these
  // macros originally read (applicationDate/approvalDate, retentionPeriod,
  // a `zones` array), so every real click degraded to a null/default
  // result no matter what the user entered. Fixed with backward-compatible
  // aliases (existing callers that pass the original field names, e.g. the
  // behavior tests, are unaffected) plus a single-zone fallback for
  // resourceStaging (the editor has no multi-zone entry UI — an explicit
  // `zones` array, e.g. from an API/MCP caller, still works as before).
  registerLensAction("government", "permitTimeline", (ctx, artifact, params = {}) => {
    const benchmarks = { building: 30, electrical: 14, plumbing: 14, grading: 21, business: 10, general: 21 };
    const rawType = params.permitType ?? artifact.data?.type ?? "general";
    const permitType = typeof rawType === "string" ? rawType.trim().toLowerCase() : "";
    if (!(permitType in benchmarks)) return { ok: false, error: "permitType must be building, electrical, plumbing, grading, business or general" };
    const appRaw = artifact.data?.applicationDate ?? artifact.data?.submittedDate ?? null;
    const apprRaw = artifact.data?.approvalDate ?? null;
    const appIso = appRaw === null ? null : gvIso(appRaw);
    const apprIso = apprRaw === null ? null : gvIso(apprRaw);
    if ((appRaw !== null && !appIso) || (apprRaw !== null && !apprIso)) {
      return { ok: false, error: "application/approval dates must be valid ISO calendar dates" };
    }
    let processingDays = null;
    if (appIso && apprIso) {
      processingDays = Math.ceil((new Date(apprIso) - new Date(appIso)) / 86400000);
      if (processingDays < 0) return { ok: false, error: "approval date is before application date" };
    }
    const benchmark = benchmarks[permitType];
    return { ok: true, result: { permitId: gvScrubText(artifact.id), permitType, processingDays, benchmark,
      estimatedWeeks: Math.max(1, Math.ceil(benchmark / 7)),
      onTime: processingDays !== null ? processingDays <= benchmark : null,
      basis: "Illustrative benchmark only — not an agency timeline or promise." } };
  });

  registerLensAction("government", "violationEscalation", (ctx, artifact, params = {}) => {
    const rawSev = params.severity ?? artifact.data?.severity ?? "";
    const severity = typeof rawSev === "string" ? rawSev.trim().toLowerCase() : "bogus";
    if (severity && !["critical", "high", "medium", "low"].includes(severity)) {
      return { ok: false, error: "severity must be critical, high, medium or low" };
    }
    const tierFromSeverity = { critical: "critical", high: "high", medium: "standard", low: "low" }[severity] || "standard";
    const rawDeadline = artifact.data?.complianceDeadline ?? null;
    const deadlineIso = rawDeadline === null ? null : gvIso(rawDeadline);
    if (rawDeadline !== null && !deadlineIso) {
      return { ok: false, error: "complianceDeadline must be a valid ISO calendar date" };
    }
    const now = new Date();
    if (!deadlineIso) return { ok: true, result: { escalated: false, tier: tierFromSeverity, nextStep: "Set a compliance deadline on the violation to see whether it is past due.", message: "No compliance deadline set" } };
    const deadline = new Date(deadlineIso);
    const pastDeadline = now > deadline;
    const daysPast = pastDeadline ? Math.ceil((now - deadline) / 86400000) : 0;
    // AUDIT-23: pure compute for every caller (anon included) — this
    // bench action never mutates the artifact; "escalated" is the
    // computed status, not a write.
    const tier = pastDeadline ? (daysPast > 30 || severity === "critical" ? "critical" : "high") : tierFromSeverity;
    const nextStep = pastDeadline ? "The compliance deadline has passed." : "Within the compliance deadline.";
    return { ok: true, result: { violationId: gvScrubText(artifact.id), escalated: pastDeadline, daysPast,
      currentStatus: pastDeadline ? "escalated" : gvScrubText(artifact.meta?.status), tier, nextStep,
      basis: "Computed from the recorded deadline only — the violation record was not changed." } };
  });

  registerLensAction("government", "resourceStaging", (ctx, artifact, params = {}) => {
    const rawZones = artifact.data?.zones;
    if (rawZones !== undefined && !Array.isArray(rawZones)) return { ok: false, error: "zones must be an array" };
    let zones;
    if (Array.isArray(rawZones) && rawZones.length > 0) {
      zones = [];
      for (const z of rawZones) {
        if (!z || typeof z !== "object" || Array.isArray(z)) return { ok: false, error: "each zone must be an object" };
        const id = gvText(z.id ?? z.name, 120); const name = gvText(z.name ?? z.id, 120);
        if (!id || !name) return { ok: false, error: "each zone needs an id or name" };
        const population = z.population === undefined || z.population === null ? null : gvInt(z.population);
        if (population !== null && (population === null || population < 0)) return { ok: false, error: "zone population must be a whole number >= 0" };
        if (z.population !== undefined && z.population !== null && population === null) return { ok: false, error: "zone population must be a whole number >= 0" };
        const riskLevel = z.riskLevel === undefined || z.riskLevel === null ? null
          : (typeof z.riskLevel === "string" ? z.riskLevel.trim().toLowerCase() : "bogus");
        if (riskLevel !== null && !["low", "medium", "high", "critical"].includes(riskLevel)) {
          return { ok: false, error: "zone riskLevel must be low, medium, high or critical" };
        }
        zones.push({ id, name, population, riskLevel });
      }
    } else if (artifact.data?.zone !== undefined && artifact.data?.zone !== null && artifact.data?.zone !== "") {
      const zone = gvText(artifact.data.zone, 120);
      if (!zone) return { ok: false, error: "zone must be text" };
      zones = [{ id: zone, name: zone, population: null, riskLevel: null }];
    } else zones = [];
    const rawResources = artifact.data?.resources;
    if (rawResources !== undefined && !Array.isArray(rawResources)) return { ok: false, error: "resources must be an array" };
    const resources = [];
    for (const r of rawResources || []) {
      if (typeof r === "string") {
        const name = gvText(r, 200); if (!name) return { ok: false, error: "resource names must be text" };
        resources.push({ name, type: null, quantity: 1, zone: null }); continue;
      }
      if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, error: "each resource must be text or an object" };
      const name = gvText(r.name, 200); if (!name) return { ok: false, error: "each resource needs a name" };
      const quantity = r.quantity === undefined ? 1 : gvInt(r.quantity);
      if (quantity === null || quantity < 1) return { ok: false, error: "resource quantity must be a whole number >= 1" };
      const type = gvOptText(r.type, 80); if (type === null) return { ok: false, error: "resource type must be text" };
      const zone = gvOptText(r.zone, 120); if (zone === null) return { ok: false, error: "resource zone must be text" };
      resources.push({ name, type: type || null, quantity, zone: zone || null });
    }
    const threatRaw = artifact.data?.type ?? params?.threatType ?? "general";
    const threatType = gvText(threatRaw, 80);
    if (!threatType) return { ok: false, error: "threatType must be text" };
    const activationRaw = artifact.data?.activationLevel ?? "standby";
    const activationLevel = gvText(activationRaw, 80);
    if (!activationLevel) return { ok: false, error: "activationLevel must be text" };
    const staging = zones.map((zone) => ({
      zone: gvScrubText(zone.name), population: zone.population, riskLevel: zone.riskLevel,
      resources: resources.filter((r) => r.zone === zone.id || !r.zone)
        .map((r) => ({ name: gvScrubText(r.name), type: r.type ? gvScrubText(r.type) : r.type, quantity: r.quantity })),
    }));
    return { ok: true, result: { threatType: gvScrubText(threatType), staging, totalZones: zones.length,
      totalResources: resources.length, activationLevel: gvScrubText(activationLevel),
      basis: "Staging view of your recorded zones/resources only — nothing is dispatched." } };
  });

  registerLensAction("government", "retentionCheck", (ctx, artifact, _params) => {
    const rawPeriod = artifact.data?.retentionPeriod ?? artifact.data?.retentionYears ?? null;
    const retentionPeriod = rawPeriod === null ? null : gvNum(rawPeriod);
    if (retentionPeriod === null || retentionPeriod <= 0 || retentionPeriod > 200) {
      return { ok: false, error: "retention period (years) is required and must be a number > 0" };
    }
    const dateSource = artifact.data?.date ?? artifact.data?.filedDate ?? artifact.createdAt ?? null;
    const dateIso = dateSource === null ? null : gvIso(dateSource);
    if (!dateIso) return { ok: false, error: "record date must be a valid ISO calendar date" };
    const classification = gvOptText(artifact.data?.classification ?? "public", 80);
    if (!classification) return { ok: false, error: "classification must be text" };
    const yearsHeld = (Date.now() - new Date(dateIso).getTime()) / (365 * 86400000);
    if (yearsHeld < 0) return { ok: false, error: "record date is in the future" };
    const pastRetention = yearsHeld >= retentionPeriod;
    return { ok: true, result: { recordId: gvScrubText(artifact.id), retentionPeriod,
      yearsHeld: Math.round(yearsHeld * 10) / 10, pastRetention, classification: gvScrubText(classification),
      recommendation: pastRetention ? "eligible_for_disposition" : "retain",
      yearsRemaining: Math.max(0, Math.round((retentionPeriod - yearsHeld) * 10) / 10),
      basis: "Arithmetic on your recorded date and period only — not a legal retention ruling." } };
  });

  function getGovState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.govLens) STATE.govLens = { foiaRequests: new Map() };
    return STATE.govLens;
  }
  function saveStateIfAvailable() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }

  async function districtForAddress(address) {
    const text = String(address || "").trim();
    // A street address has a house number and a street name, not just a ZIP.
    if (!/\d+\s+\S+/.test(text) || /^\d{5}(-\d{4})?$/.test(text)) return null;
    const url = `https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress?address=${encodeURIComponent(text)}&benchmark=Public_AR_Current&vintage=Current_Current&format=json`;
    try {
      const data = await fetchJsonGov(url); // guarded, and gives up after six seconds
      const match = (data?.result?.addressMatches || [])[0];
      if (!match) return { matched: false };
      const geos = match.geographies || {};
      const cdKey = Object.keys(geos).find((k) => /Congressional District/i.test(k));
      const cd = cdKey ? geos[cdKey]?.[0] : null;
      if (!cd) return { matched: true, district: null, matchedAddress: match.matchedAddress || null };
      const code = String(Object.entries(cd).find(([k]) => /^CD\d+$/.test(k))?.[1] ?? cd.BASENAME ?? "").trim();
      // "00" and "98" are at-large / non-voting: the state's one House seat.
      const n = Number(code);
      return {
        matched: true,
        district: Number.isFinite(n) && n > 0 && n < 98 ? String(n) : (/^0+$/.test(code) || code === "98" ? "at-large" : null),
        state: match.addressComponents?.state || null,
        matchedAddress: match.matchedAddress || null,
      };
    } catch { return null; }
  }


  registerLensAction("government", "representatives-find", async (_ctx, _artifact, params = {}) => {
    if (!params || typeof params !== "object" || Array.isArray(params)) {
      return { ok: false, error: "state or address/ZIP required" };
    }
    for (const k of ["state", "zip", "address", "query"]) {
      if (params[k] !== undefined && params[k] !== null && typeof params[k] !== "string") {
        return { ok: false, error: `${k} must be text` };
      }
      if (typeof params[k] === "string" && params[k].length > 300) {
        return { ok: false, error: `${k} is too long` };
      }
    }
    let state = String(params.state || "").trim().toUpperCase();
    if (state && !CONGRESS_STATE_NAMES[state]) {
      return { ok: false, error: "state must be a valid 2-letter US state/territory code" };
    }
    if (!state) {
      state = stateFromZipOrAddress(params.zip || params.address || params.query || "");
    }
    const apiKey = process.env.CONGRESS_GOV_API_KEY;
    if (!apiKey) {
      return { ok: false, error: `Representatives lookup is ${GV_PLAIN_NOT_CONFIGURED}` };
    }
    const where = params.address ? await districtForAddress(params.address) : null;
    if (!state && where?.state) state = String(where.state).toUpperCase();
    if (!state || !CONGRESS_STATE_NAMES[state]) {
      return { ok: false, error: "state required as 2-letter code (e.g. CA, NY, TX), or an address/ZIP that resolves to one" };
    }
    const raw = [];
    const seen = new Set();
    let reportedCount = null;
    let truncated = false;
    let offset = 0;
    for (let page = 0; page < CONGRESS_MEMBER_MAX_PAGES; page++) {
      const url = congressMemberListUrl(state, apiKey, offset);
      let r;
      try {
        r = await globalThis.fetch(url);
      } catch (e) {
        if (raw.length === 0) {
          return { ok: false, error: "Representatives lookup could not reach congress.gov just now. Nothing is invented in its place." };
        }
        truncated = true;
        break;
      }
      if (!r.ok) {
        if (raw.length === 0) {
          // Congress's error body is JSON { error: { code, message } } —
          // surface its message, not just the status (key-sweep).
          let detail = "";
          try {
            const j = await r.json();
            detail = j?.error?.message || "";
          } catch { /* body unreadable — the status alone is reported */ }
          return { ok: false, error: `Representatives lookup was refused by congress.gov (HTTP ${r.status}). Nothing is invented in its place.` };
        }
        truncated = true;
        break;
      }
      let data;
      try {
        data = await r.json();
      } catch (e) {
        if (raw.length === 0) {
          return { ok: false, error: "Representatives lookup could not reach congress.gov just now. Nothing is invented in its place." };
        }
        truncated = true;
        break;
      }
      const members = Array.isArray(data?.members) ? data.members : [];
      const countRaw = data?.pagination?.count;
      if (countRaw != null && Number.isFinite(Number(countRaw))) reportedCount = Number(countRaw);
      let added = 0;
      for (const m of members) {
        const key = m?.bioguideId
          ? `id:${m.bioguideId}`
          : `row:${m?.name || ""}|${m?.state || ""}|${m?.district ?? ""}|${m?.url || ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        raw.push(m);
        added += 1;
      }
      const more = Boolean(data?.pagination?.next)
        || (reportedCount != null && raw.length < reportedCount)
        || (members.length >= CONGRESS_MEMBER_PAGE_LIMIT && reportedCount == null);
      if (!more) break;
      if (members.length === 0 || added === 0) {
        truncated = reportedCount == null || raw.length < reportedCount;
        break;
      }
      const nxt = congressNextOffset(data?.pagination, offset, members.length);
      if (nxt <= offset) {
        truncated = true;
        break;
      }
      offset = nxt;
      if (page === CONGRESS_MEMBER_MAX_PAGES - 1) truncated = true;
    }
    const yourDistrict = where?.district || null;
    const representatives = raw.filter((m) => memberRepresentsState(m, state)).map(mapCongressMember)
      .map((m) => {
        const yours = m.office === "U.S. Senate"
          || (yourDistrict && m.office === "U.S. House" && (yourDistrict === "at-large" ? true : m.district === yourDistrict));
        return yourDistrict ? { ...m, yours: !!yours } : m;
      });
    const partial = truncated || (reportedCount != null && raw.length < reportedCount);
    const notes = partial
      ? `Partial list of current US House + Senate members for ${state}. congress.gov reported ${reportedCount == null ? "more members than were returned" : `${reportedCount} members`} and this response did not receive the full set (${representatives.length} after keeping only ${state}). State + local representatives require OpenStates API (separate integration).`
      : "Returns all current US House + Senate members for the given state. State + local representatives require OpenStates API (separate integration).";
    return {
      ok: true,
      result: {
        representatives,
        state,
        total: representatives.length,
        partial,
        // Set from a street address: the House district it's in, so the
        // member's own representative can be shown first. Null for a ZIP.
        district: yourDistrict,
        matchedAddress: where?.matchedAddress || null,
        addressMatched: where ? where.matched !== false : null,
        source: "api.congress.gov (current Congress)",
        notes,
      },
    };
  });

  /**
   * bills-list — recent congressional bills, optionally filtered by topic.
   * Live from api.congress.gov (free with API key).
   */
  registerLensAction("government", "bills-list", async (_ctx, _artifact, params = {}) => {
    if (!params || typeof params !== "object" || Array.isArray(params)) {
      return { ok: false, error: "invalid bills query" };
    }
    const topic = gvOptText(params.topic ?? "", 200);
    if (topic === null) return { ok: false, error: "topic must be text" };
    const limit = params.limit === undefined || params.limit === null ? 25 : gvInt(params.limit);
    if (limit === null || limit < 1 || limit > 100) {
      return { ok: false, error: "limit must be a whole number between 1 and 100" };
    }
    const congress = params.congress === undefined || params.congress === null ? 119 : gvInt(params.congress);
    if (congress === null || congress < 1 || congress > 200) {
      return { ok: false, error: "congress must be a whole number between 1 and 200" };
    }
    const apiKey = process.env.CONGRESS_GOV_API_KEY;
    if (!apiKey) {
      return { ok: false, error: `Bills lookup is ${GV_PLAIN_NOT_CONFIGURED}` };
    }
    try {
      const url = `https://api.congress.gov/v3/bill/${congress}?limit=${limit}&sort=updateDate+desc&format=json&api_key=${encodeURIComponent(apiKey)}`;
      const r = await globalThis.fetch(url);
      if (!r.ok) {
        let detail = "";
        try {
          const j = await r.json();
          detail = j?.error?.message || "";
        } catch { /* body unreadable — the status alone is reported */ }
        return { ok: false, error: `Bills lookup was refused by congress.gov (HTTP ${r.status}). Nothing is invented in its place.` };
      }
      const data = await r.json();
      let bills = (data?.bills || []).map((b) => ({
        billId: `${b.type}${b.number}-${b.congress}`,
        congress: b.congress,
        type: b.type,
        number: b.number,
        title: b.title || `${b.type}${b.number}`,
        introducedDate: b.introducedDate || null,
        latestAction: b.latestAction?.text || null,
        latestActionDate: b.latestAction?.actionDate || null,
        originChamber: b.originChamber || null,
        url: b.url || null,
      }));
      if (topic) {
        const needle = topic.toLowerCase();
        bills = bills.filter((b) => b.title.toLowerCase().includes(needle));
      }
      return {
        ok: true,
        result: {
          bills: bills.slice(0, limit),
          topic: topic || null,
          congress,
          total: data?.pagination?.count ?? bills.length,
          source: `api.congress.gov (${congress}th Congress)`,
        },
      };
    } catch (e) {
      return { ok: false, error: "Bills lookup could not reach congress.gov just now. Nothing is invented in its place." };
    }
  });

  /**
   * alerts-current — Civic alerts: NWS weather, emergency, public health.
   * Uses NWS api.weather.gov free endpoint (no auth).
   */
  registerLensAction("government", "alerts-current", async (_ctx, _artifact, params = {}) => {
    const coords = gvCoords(params?.lat, params?.lng);
    if (!coords) return { ok: false, error: "lat (-90 to 90) and lng (-180 to 180) required as numbers" };
    const { lat, lng } = coords;
    try {
      const url = `https://api.weather.gov/alerts/active?point=${lat},${lng}`;
      const r = await fetchJsonGov(url, nwsHeaders());
      const features = Array.isArray(r?.features) ? r.features : [];
      const alerts = features.slice(0, 20).map(f => {
        const p = f.properties || {};
        const sev = String(p.severity || "").toLowerCase();
        return {
          id: f.id || `alert_${Math.random().toString(36).slice(2, 10)}`,
          category: "weather",
          severity: ["extreme", "severe", "moderate", "minor"].includes(sev) ? sev : "moderate",
          title: p.event || p.headline || "Weather alert",
          summary: p.description || p.instruction || "",
          area: p.areaDesc || "",
          issuedAt: p.sent || new Date().toISOString(),
          expiresAt: p.expires,
          source: "NWS",
          url: p.uri,
        };
      });
      return { ok: true, result: { alerts, source: "NWS" } };
    } catch (e) {
      return { ok: false, error: "NWS alerts could not be reached from this server just now. Nothing is invented in its place." };
    }
  });

  /**
   * foia-list / -create
   */
  registerLensAction("government", "foia-list", (ctx, _artifact, _params = {}) => {
    const state = getGovState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    return { ok: true, result: { requests: state.foiaRequests.get(userId) || [] } };
  });

  registerLensAction("government", "foia-create", (ctx, _artifact, params = {}) => {
    const state = getGovState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const agency = gvText(params.agency, 200);
    const subject = gvText(params.subject, 300);
    const body = gvText(params.body, 10000);
    if (!agency || !subject || !body) return { ok: false, error: "agency, subject, body all required as text" };
    if (!state.foiaRequests.has(userId)) state.foiaRequests.set(userId, []);
    const req = {
      id: `foia_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      agency, subject, body,
      submittedAt: new Date().toISOString(),
      status: "draft",
    };
    state.foiaRequests.get(userId).push(req);
    saveStateIfAvailable();
    return { ok: true, result: { request: req } };
  });

  /**
   * budget-breakdown — Federal budget rollup from USAspending.gov, the
   * official Treasury-published outlay dataset. Free, no key required.
   * State / local budgets are not centrally aggregated by any single
   * free API and must be wired per-jurisdiction (state DoF open-data
   * portals, OpenGov / Tyler Civic Marketplace for cities). Per
   * "everything must be real" directive: no hardcoded budget tables.
   */
  registerLensAction("government", "budget-breakdown", async (_ctx, _artifact, params = {}) => {
    // Fast, honest input validation BEFORE the network call. This macro's
    // only real fields are `scope` and `year`; a fuzz/adversarial payload's
    // unknown keys (an `artifact` wrapper, `__assassin_garbage`) or a
    // non-object `params` are rejected up front rather than falling through
    // to a network fetch that has no bound on how long it can hang.
    if (params === null || typeof params !== "object" || Array.isArray(params)) {
      return { ok: false, error: "invalid_input", reason: "invalid_input" };
    }
    for (const key of Object.keys(params)) {
      if (key !== "scope" && key !== "year") {
        return { ok: false, error: `unknown_field:${key}`, reason: "invalid_input" };
      }
    }
    const scope = params.scope === undefined || params.scope === null ? "federal" : params.scope;
    if (!["federal", "state", "local"].includes(scope)) {
      return { ok: false, error: "scope must be federal, state or local" };
    }
    const year = params.year === undefined || params.year === null
      ? new Date().getFullYear() - 1 : gvInt(params.year);
    if (year === null || year < 2020 || year > 2030) {
      return { ok: false, error: "year must be a whole fiscal year between 2020 and 2030" };
    }
    if (scope !== "federal") {
      return {
        ok: false,
        error: `${scope} budget data is not centrally aggregated. Wire your state's open-data portal (e.g. CA: data.ca.gov / NY: data.ny.gov) or OpenGov/Tyler Civic for local. Concord does not ship hardcoded budget tables.`,
        meta: { scope, year },
      };
    }
    // USAspending.gov v2: spending by category, fiscal year.
    // Endpoint returns budget functions (Treasury OMB Function Code).
    // The API requires a fiscal `period` (or `quarter`) beside `fy` —
    // without one it answers 400 ("Missing required parameter, provide
    // either \"period\" or \"quarter\""), which is exactly the failure the
    // first pass recorded. A completed fiscal year reads at period 12;
    // the current fiscal year reads at its latest closed period.
    const nowDate = new Date();
    const currentFy = nowDate.getMonth() >= 9 ? nowDate.getFullYear() + 1 : nowDate.getFullYear();
    const period = year < currentFy
      ? 12
      : Math.max(1, ((nowDate.getMonth() + 3) % 12) || 12);
    const cacheKey = `federal:${year}:${period}`;
    const cachedSpending = SPENDING_CACHE.get(cacheKey);
    if (cachedSpending) {
      return { ok: true, result: { ...cachedSpending, fromCache: true } };
    }
    const url = `https://api.usaspending.gov/api/v2/spending/`;
    // Bound the network call under the macro-layer's own timeout budgets
    // (the adversarial/fuzz harness enforces an 8s ceiling) so a slow/blocked
    // upstream returns an honest failure instead of hanging the caller. The
    // aggregation is slow even when healthy, so the bound sits at 7s, still
    // inside the ceiling; a successful answer is cached per fiscal year
    // (annual aggregates — staleness is bounded by the fiscal year itself).
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "budget_function",
          filters: { fy: String(year), period: String(period) },
        }),
        signal: ctrl.signal,
      });
      if (!r.ok) {
        let detail = "";
        try {
          const j = await r.json();
          if (typeof j?.detail === "string") detail = j.detail;
        } catch (_e) { /* body unreadable — the status alone is reported */ }
        if (/submission period/i.test(detail)) {
          const prev = period > 1 ? { fy: year, period: period - 1 } : { fy: Number(year) - 1, period: 12 };
          const again = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ type: "budget_function", filters: { fy: String(prev.fy), period: String(prev.period) } }),
            signal: ctrl.signal,
          });
          if (again.ok) {
            const data = await again.json();
            const results = data?.results || [];
            const totalDollars = results.reduce((s, c) => s + (Number(c.amount) || 0), 0);
            const categories = results.map((c) => ({
              name: c.name,
              amountBillions: (Number(c.amount) || 0) / 1e9,
              pctOfTotal: totalDollars > 0 ? (Number(c.amount) / totalDollars) * 100 : 0,
            })).sort((a, b) => b.amountBillions - a.amountBillions);
            // The fallback already serves a previous-period read
            // under its "not published yet" note; its categories
            // carry an explicit null delta (the panel renders "—")
            // rather than a third fiscal query on a degraded path.
            for (const c of categories) c.yoyChangePct = null;
            const result = {
              scope: "federal", year: prev.fy, period: prev.period, totalBillions: totalDollars / 1e9, categories,
              source: "usaspending.gov",
              note: `Fiscal year ${year} period ${period} is not published yet. Showing fiscal year ${prev.fy} period ${prev.period}.`,
            };
            SPENDING_CACHE.set(`federal:${prev.fy}:${prev.period}`, result);
            return { ok: true, result };
          }
        }
        return {
          ok: false,
          error: detail
            ? "Federal spending data could not be loaded — USAspending refused the request. Try again shortly."
            : `Federal spending data could not be loaded — USAspending returned an error (${r.status}). Try again shortly.`,
        };
      }
      const data = await r.json();
      const results = data?.results || [];
      const totalDollars = results.reduce((s, c) => s + (Number(c.amount) || 0), 0);
      const totalBillions = totalDollars / 1e9;
      const categories = results.map((c) => ({
        name: c.name,
        amountBillions: (Number(c.amount) || 0) / 1e9,
        pctOfTotal: totalDollars > 0 ? (Number(c.amount) / totalDollars) * 100 : 0,
      })).sort((a, b) => b.amountBillions - a.amountBillions);
      await attachYoyChange(categories, year);
      const result = {
        scope: "federal", year, totalBillions, categories,
        source: "usaspending.gov",
      };
      SPENDING_CACHE.set(cacheKey, result);
      return { ok: true, result };
    } catch (e) {
      const timedOut = e?.name === "AbortError";
      return {
        ok: false,
        error: timedOut
          ? "Federal spending data is taking too long to answer — USAspending did not respond in time. Try again shortly."
          : "Federal spending data is unavailable right now — USAspending could not be reached. Try again shortly.",
      };
    } finally {
      clearTimeout(timer);
    }
  });

  // ─── Full-app parity: SeeClickFix 311 + Accela Civic 2026 ─────────

  function uidGov(p) { return `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
  function govActor(ctx) { return ctx?.actor?.userId || ctx?.userId || "anon"; }
  function ensureGovState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.governmentLens) STATE.governmentLens = {};
    return STATE.governmentLens;
  }
  function saveGovState() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  function ensureGovBucket(state, key, userId) {
    if (!state[key]) state[key] = new Map();
    if (!state[key].has(userId)) state[key].set(userId, []);
    return state[key].get(userId);
  }

  // Append a case-status notification; honours active subscriptions so
  // the notification carries the channel + contact the citizen chose.
  function queueGovNotification(state, userId, { kind, subjectKind, subjectId, message }) {
    const list = ensureGovBucket(state, "notifications", userId);
    let channel = "in_app";
    let contact = "";
    if (state.notificationSubs instanceof Map) {
      const subs = state.notificationSubs.get(userId) || [];
      const sub = subs.find(x => x.subjectKind === subjectKind && x.subjectId === subjectId);
      if (sub) { channel = sub.channel; contact = sub.contact; }
    }
    const notification = {
      id: `notif_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      kind, subjectKind, subjectId, message,
      channel, contact,
      read: false,
      createdAt: new Date().toISOString(),
    };
    list.push(notification);
    return notification;
  }

  // Deterministic non-cryptographic fingerprint for e-signature
  // tamper-evidence (FNV-1a over the canonicalised payload).
  function signatureFingerprint(input) {
    let h = 0x811c9dc5;
    const str = String(input);
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return `sig-${h.toString(16).padStart(8, "0")}`;
  }

  // ── Departments ──────────────────────────────────────────────

  registerLensAction("government", "departments-list", (ctx, _a, _p = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const depts = ensureGovBucket(s, "departments", userId);
    return { ok: true, result: { departments: depts } };
  });

  registerLensAction("government", "departments-add", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const name = gvText(params.name, 160);
    if (!name) return { ok: false, error: "name required as text" };
    const existing = ensureGovBucket(s, "departments", userId);
    if (existing.some((d) => String(d.name || "").trim().toLowerCase() === name.toLowerCase())) {
      return { ok: false, error: "a department with that name already exists in your register" };
    }
    const shortCode = gvOptText(params.shortCode ?? "", 8);
    const email = gvOptText(params.email ?? "", 254);
    const phone = gvOptText(params.phone ?? "", 40);
    const head = gvOptText(params.head ?? "", 160);
    if (shortCode === null || email === null || phone === null || head === null) {
      return { ok: false, error: "department fields must be text within length limits" };
    }
    if (email && !gvEmail(email)) return { ok: false, error: "department email must be an email address" };
    let categories = [];
    if (params.categories !== undefined && params.categories !== null) {
      if (!Array.isArray(params.categories)
          || params.categories.some((c) => typeof c !== "string" || !SR_CATEGORIES.includes(c))) {
        return { ok: false, error: "department categories must be 311 category names" };
      }
      categories = [...new Set(params.categories)];
    }
    const dept = {
      id: uidGov("dept"), name,
      shortCode: shortCode.toUpperCase(), email, phone, head, categories,
      createdAt: new Date().toISOString(),
    };
    ensureGovBucket(s, "departments", userId).push(dept);
    saveGovState();
    return { ok: true, result: { department: dept } };
  });

  registerLensAction("government", "departments-delete", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const list = ensureGovBucket(s, "departments", userId);
    const idx = list.findIndex(d => d.id === id);
    if (idx < 0) return { ok: false, error: "department not found" };
    list.splice(idx, 1);
    // Routing rules pointing at a deleted department must not keep
    // auto-assigning new requests to a department that no longer exists.
    const rules = ensureGovBucket(s, "routingRules", userId);
    for (let i = rules.length - 1; i >= 0; i--) {
      if (rules[i].departmentId === id) rules.splice(i, 1);
    }
    saveGovState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── 311 service requests ─────────────────────────────────────

  const SR_CATEGORIES = ["pothole", "streetlight_out", "graffiti", "trash_missed", "tree_down", "noise_complaint", "abandoned_vehicle", "sidewalk_damage", "traffic_signal", "water_leak", "illegal_dumping", "park_maintenance", "animal_control", "other"];

  registerLensAction("government", "service-requests-list", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const status = params.status === undefined || params.status === null || params.status === "" ? null : params.status;
    const category = params.category === undefined || params.category === null || params.category === "" ? null : params.category;
    if (status !== null && !["submitted", "assigned", "in_progress", "needs_more_info",
      "closed_resolved", "closed_duplicate", "closed_invalid"].includes(status)) {
      return { ok: false, error: "invalid status filter" };
    }
    if (category !== null && !SR_CATEGORIES.includes(category)) {
      return { ok: false, error: "invalid category filter" };
    }
    const all = ensureGovBucket(s, "serviceRequests", userId);
    let requests = all;
    if (status) requests = requests.filter(r => r.status === status);
    if (category) requests = requests.filter(r => r.category === category);
    return { ok: true, result: { requests: requests.slice().reverse(), total: all.length } };
  });

  registerLensAction("government", "service-requests-create", (ctx, _a, params = {}) => {
  try {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const category = typeof params.category === "string" ? params.category.trim() : "";
    const description = gvText(params.description, 2000);
    if (!SR_CATEGORIES.includes(category)) return { ok: false, error: `category must be one of: ${SR_CATEGORIES.join(", ")}` };
    if (!description) return { ok: false, error: "description required as text" };
    const coords = gvCoords(params.lat, params.lng);
    if (!coords) return { ok: false, error: "lat (-90 to 90) and lng (-180 to 180) required as numbers" };
    const { lat, lng } = coords;
    const priority = params.priority === undefined || params.priority === null ? "medium" : params.priority;
    if (!["low", "medium", "high", "urgent"].includes(priority)) {
      return { ok: false, error: "priority must be low, medium, high or urgent" };
    }
    const address = gvOptText(params.address ?? "", 300);
    const reporterName = gvOptText(params.reporterName ?? "", 160);
    const reporterEmail = gvOptText(params.reporterEmail ?? "", 254);
    const reporterPhone = gvOptText(params.reporterPhone ?? "", 40);
    if (address === null || reporterName === null || reporterEmail === null || reporterPhone === null) {
      return { ok: false, error: "request fields must be text within length limits" };
    }
    if (reporterEmail && !gvEmail(reporterEmail)) return { ok: false, error: "reporter email must be an email address" };
    let photoUrls = [];
    if (params.photoUrls !== undefined && params.photoUrls !== null) {
      if (!Array.isArray(params.photoUrls) || params.photoUrls.length > 10
          || params.photoUrls.some((u) => typeof u !== "string" || u.length > 500 || !gvHttpUrl(u))) {
        return { ok: false, error: "photoUrls must be up to 10 http(s) URLs" };
      }
      photoUrls = params.photoUrls;
    }
    // Auto-route by routing rules
    const rules = ensureGovBucket(s, "routingRules", userId);
    const matchedRule = rules.find(r => r.category === category);
    const all = ensureGovBucket(s, "serviceRequests", userId);
    const seqNum = (all.length + 1).toString().padStart(6, "0");
    const request = {
      id: uidGov("sr"),
      referenceNumber: `SR-${seqNum}`,
      category, description, lat, lng,
      address, reporterName, reporterEmail, reporterPhone, photoUrls,
      assignedDepartmentId: matchedRule?.departmentId || null,
      assignedDepartmentName: matchedRule?.departmentName || null,
      status: matchedRule ? "assigned" : "submitted",
      priority,
      createdAt: new Date().toISOString(),
      updates: [],
    };
    all.push(request);
    saveGovState();
    return { ok: true, result: { request } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  registerLensAction("government", "service-requests-assign", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const departmentId = String(params.departmentId || "");
    const dept = ensureGovBucket(s, "departments", userId).find(d => d.id === departmentId);
    if (!dept) return { ok: false, error: "department not found" };
    const req = ensureGovBucket(s, "serviceRequests", userId).find(r => r.id === id);
    if (!req) return { ok: false, error: "request not found" };
    // AUDIT-23 pass 4: allowlist — only an open request assigns; a
    // bogus-status legacy row mints no assigned stamp.
    if (!["submitted", "assigned", "in_progress", "needs_more_info"].includes(req.status)) {
      return { ok: false, error: "only an open request can be assigned" };
    }
    req.assignedDepartmentId = departmentId;
    req.assignedDepartmentName = dept.name;
    req.status = "assigned";
    req.updates.push({ kind: "assigned", departmentId, departmentName: dept.name, at: new Date().toISOString() });
    saveGovState();
    return { ok: true, result: { request: req } };
  });

  registerLensAction("government", "service-requests-update-status", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const status = String(params.status || "");
    if (!["submitted", "assigned", "in_progress", "needs_more_info", "closed_resolved", "closed_duplicate", "closed_invalid"].includes(status)) {
      return { ok: false, error: "invalid status" };
    }
    const req = ensureGovBucket(s, "serviceRequests", userId).find(r => r.id === id);
    if (!req) return { ok: false, error: "request not found" };
    // AUDIT-23 pass 4: allowlist — only an open request changes
    // status (closed is terminal; bogus legacy mints no resolution).
    if (!["submitted", "assigned", "in_progress", "needs_more_info"].includes(req.status)) {
      return { ok: false, error: "only an open request can change status" };
    }
    const note = gvOptText(params.note ?? "", 1000);
    if (note === null) return { ok: false, error: "note must be text" };
    if (!Array.isArray(req.updates)) req.updates = [];
    req.status = status;
    req.updates.push({ kind: status, note, at: new Date().toISOString() });
    if (status.startsWith("closed_")) {
      req.closedAt = new Date().toISOString();
      req.resolution = note;
    }
    queueGovNotification(s, userId, {
      kind: "status_update", subjectKind: "service_request", subjectId: req.id,
      message: `${req.referenceNumber} status changed to "${status.replace(/_/g, " ")}".`,
    });
    saveGovState();
    return { ok: true, result: { request: req } };
  });

  // ── Routing rules (auto-assign 311 requests by category) ────

  registerLensAction("government", "routing-rules-list", (ctx, _a, _p = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const rules = ensureGovBucket(s, "routingRules", userId);
    return { ok: true, result: { rules } };
  });

  registerLensAction("government", "routing-rules-set", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const category = String(params.category || "");
    const departmentId = String(params.departmentId || "");
    if (!SR_CATEGORIES.includes(category)) return { ok: false, error: "invalid category" };
    if (!departmentId) return { ok: false, error: "departmentId required" };
    const dept = ensureGovBucket(s, "departments", userId).find(d => d.id === departmentId);
    if (!dept) return { ok: false, error: "department not found" };
    const rules = ensureGovBucket(s, "routingRules", userId);
    const existing = rules.find(r => r.category === category);
    if (existing) {
      existing.departmentId = departmentId;
      existing.departmentName = dept.name;
    } else {
      rules.push({ id: uidGov("rule"), category, departmentId, departmentName: dept.name, createdAt: new Date().toISOString() });
    }
    saveGovState();
    return { ok: true, result: { rules } };
  });

  registerLensAction("government", "routing-rules-delete", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const list = ensureGovBucket(s, "routingRules", userId);
    const idx = list.findIndex(r => r.id === id);
    if (idx < 0) return { ok: false, error: "rule not found" };
    list.splice(idx, 1);
    saveGovState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Permits + licensing (Accela-shape) ──────────────────────

  registerLensAction("government", "permits-list", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const status = params.status === undefined || params.status === null || params.status === "" ? null : params.status;
    if (status !== null && !["applied", "under_review", "approved", "issued", "denied", "cancelled"].includes(status)) {
      return { ok: false, error: "invalid status filter" };
    }
    const all = ensureGovBucket(s, "permits", userId);
    const permits = status ? all.filter(p => p.status === status) : all;
    return { ok: true, result: { permits } };
  });

  registerLensAction("government", "permits-apply", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const applicantName = gvText(params.applicantName, 160);
    const applicantEmail = gvText(params.applicantEmail, 254);
    const kind = gvText(params.kind, 80);
    const description = gvOptText(params.description ?? "", 2000);
    const applicantPhone = gvOptText(params.applicantPhone ?? "", 40);
    const siteAddress = gvOptText(params.siteAddress ?? "", 300);
    if (!applicantName || !applicantEmail || !kind || description === null
        || applicantPhone === null || siteAddress === null) {
      return { ok: false, error: "applicantName, applicantEmail, kind required as text" };
    }
    if (!gvEmail(applicantEmail)) return { ok: false, error: "applicantEmail must be an email address" };
    if (moneyOrNull(params.feeUsd, 0) === null) return badNumber("feeUsd", "must be a finite amount >= 0");
    const all = ensureGovBucket(s, "permits", userId);
    const seqNum = (all.length + 1).toString().padStart(6, "0");
    const permit = {
      id: uidGov("permit"),
      recordNumber: `PMT-${new Date().getFullYear()}-${seqNum}`,
      kind, description,
      applicantName, applicantEmail, applicantPhone, siteAddress,
      feeUsd: Math.max(0, Number(params.feeUsd) || 0),
      paid: false,
      status: "applied",
      inspectionIds: [],
      submittedAt: new Date().toISOString(),
    };
    all.push(permit);
    saveGovState();
    return { ok: true, result: { permit } };
  });

  registerLensAction("government", "permits-pay-fee", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const permit = ensureGovBucket(s, "permits", userId).find(p => p.id === id);
    if (!permit) return { ok: false, error: "permit not found" };
    // AUDIT-23 pass 4: allowlist payable statuses — denied/
    // cancelled/issued and bogus-status legacy rows record no fee.
    if (!["applied", "under_review", "approved"].includes(permit.status)) {
      return { ok: false, error: `a ${permit.status} permit cannot record a fee` };
    }
    if (permit.paid) return { ok: false, error: "fee already paid" };
    // A bare call used to set paid=true with no tender at all, which then
    // unlocked permits-approve. This action is an explicit clerk/owner
    // offline record (cash, check, money order). It is never a card charge.
    const method = String(params.method || "").trim().toLowerCase();
    if (method !== "offline") {
      return {
        ok: false,
        error: "offline_method_required",
        message: "permits-pay-fee records an offline payment by the permit owner or clerk. Pass method \"offline\". It does not charge a card.",
      };
    }
    permit.paid = true;
    permit.paidAt = new Date().toISOString();
    permit.paymentMethod = "offline";
    if (permit.status === "applied") permit.status = "under_review";
    saveGovState();
    return { ok: true, result: { permit, method: "offline" } };
  });

  registerLensAction("government", "permits-approve", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const permit = ensureGovBucket(s, "permits", userId).find(p => p.id === id);
    if (!permit) return { ok: false, error: "permit not found" };
    if (!["applied", "under_review"].includes(permit.status)) {
      return { ok: false, error: `a ${permit.status} permit cannot be approved` };
    }
    if (!permit.paid) return { ok: false, error: "fee must be paid before approval" };
    permit.status = "approved";
    permit.approvedAt = new Date().toISOString();
    queueGovNotification(s, userId, {
      kind: "status_update", subjectKind: "permit", subjectId: permit.id,
      message: `Permit ${permit.recordNumber} was approved.`,
    });
    saveGovState();
    return { ok: true, result: { permit } };
  });

  registerLensAction("government", "permits-deny", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const reason = String(params.reason || "").trim();
    if (!reason) return { ok: false, error: "A denial reason is required." };
    if (reason.length > 500) return { ok: false, error: "Denial reason must be at most 500 characters." };
    const permit = ensureGovBucket(s, "permits", userId).find(p => p.id === id);
    if (!permit) return { ok: false, error: "permit not found" };
    if (!["applied", "under_review"].includes(permit.status)) {
      return { ok: false, error: `a ${permit.status} permit cannot be denied` };
    }
    permit.status = "denied";
    permit.deniedAt = new Date().toISOString();
    permit.denialReason = reason;
    queueGovNotification(s, userId, {
      kind: "status_update", subjectKind: "permit", subjectId: permit.id,
      message: `Permit ${permit.recordNumber} was denied: ${permit.denialReason}`,
    });
    saveGovState();
    return { ok: true, result: { permit } };
  });

  registerLensAction("government", "permits-issue", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const permit = ensureGovBucket(s, "permits", userId).find(p => p.id === id);
    if (!permit) return { ok: false, error: "permit not found" };
    if (permit.status !== "approved") return { ok: false, error: "permit must be approved before issuance" };
    // AUDIT-23: validate before any mutation — a refused issue must
    // leave the permit approved so a valid retry can still issue.
    const expiresDays = params.validForDays === undefined || params.validForDays === null
      ? 365 : gvInt(params.validForDays);
    if (expiresDays === null || expiresDays < 1 || expiresDays > 3650) {
      return { ok: false, error: "validForDays must be a whole number between 1 and 3650" };
    }
    permit.status = "issued";
    permit.issuedAt = new Date().toISOString();
    permit.expiresAt = new Date(Date.now() + expiresDays * 86400000).toISOString();
    queueGovNotification(s, userId, {
      kind: "status_update", subjectKind: "permit", subjectId: permit.id,
      message: `Permit ${permit.recordNumber} has been issued — valid until ${permit.expiresAt.slice(0, 10)}.`,
    });
    saveGovState();
    return { ok: true, result: { permit } };
  });

  // ── Inspections (linked to permits) ─────────────────────────

  registerLensAction("government", "inspections-list", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const permitId = params.permitId ? String(params.permitId) : null;
    const all = ensureGovBucket(s, "inspections", userId);
    const items = permitId ? all.filter(i => i.permitId === permitId) : all;
    return { ok: true, result: { inspections: items } };
  });

  registerLensAction("government", "inspections-schedule", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const permitId = String(params.permitId || "");
    const kind = gvText(params.kind, 80);
    const date = gvDateOnly(typeof params.date === "string" ? params.date.slice(0, 10) : params.date);
    const inspectorName = gvOptText(params.inspectorName ?? "", 160);
    const timeSlot = gvOptText(params.timeSlot ?? "morning", 40);
    if (!permitId || !kind || !date || inspectorName === null || !timeSlot) {
      return { ok: false, error: "permitId, kind and a valid ISO calendar date required" };
    }
    const permit = ensureGovBucket(s, "permits", userId).find(p => p.id === permitId);
    if (!permit) return { ok: false, error: "permit not found" };
    // AUDIT-23 pass 4: allowlist schedulable statuses (issued may —
    // final inspection); denied/cancelled/bogus take none.
    if (!["applied", "under_review", "approved", "issued"].includes(permit.status)) {
      return { ok: false, error: `a ${permit.status} permit cannot schedule inspections` };
    }
    const inspection = {
      id: uidGov("insp"), permitId, kind, date,
      inspectorName, timeSlot,
      status: "scheduled",
      result: null,
      notes: "",
      createdAt: new Date().toISOString(),
    };
    ensureGovBucket(s, "inspections", userId).push(inspection);
    if (!Array.isArray(permit.inspectionIds)) permit.inspectionIds = [];
    permit.inspectionIds.push(inspection.id);
    saveGovState();
    return { ok: true, result: { inspection } };
  });

  registerLensAction("government", "inspections-complete", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const result = String(params.result || "");
    if (!["pass", "fail", "needs_followup"].includes(result)) return { ok: false, error: "result must be pass/fail/needs_followup" };
    const insp = ensureGovBucket(s, "inspections", userId).find(i => i.id === id);
    if (!insp) return { ok: false, error: "inspection not found" };
    // AUDIT-23 pass 3: fail closed — only a scheduled inspection on
    // an existing linked permit can complete. A legacy cancelled/
    // bogus-status row, or an orphan whose permit row is gone, must
    // not mint a pass stamp (pass 2 guarded denied/cancelled only).
    if (insp.status !== "scheduled") {
      return { ok: false, error: `a ${insp.status || "non-scheduled"} inspection cannot change result` };
    }
    const linkedPermit = ensureGovBucket(s, "permits", userId)
      .find(p => p.id === insp.permitId);
    if (!linkedPermit) {
      return { ok: false, error: "linked permit no longer exists — inspection cannot complete" };
    }
    // AUDIT-23 pass 4: allowlist completable permit statuses
    // (issued final still completes; bogus mints no pass stamp).
    if (!["applied", "under_review", "approved", "issued"].includes(linkedPermit.status)) {
      return { ok: false, error: `a ${linkedPermit.status} permit cannot complete inspections` };
    }
    const notes = gvOptText(params.notes ?? "", 2000);
    if (notes === null) return { ok: false, error: "notes must be text" };
    insp.status = "completed";
    insp.result = result;
    insp.notes = notes;
    insp.completedAt = new Date().toISOString();
    saveGovState();
    return { ok: true, result: { inspection: insp } };
  });

  function dropGovRow(bucket, ctx, id) {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = ensureGovBucket(s, bucket, govActor(ctx));
    const i = arr.findIndex((row) => row.id === String(id || ""));
    if (i < 0) return { ok: false, error: "not found" };
    const [removed] = arr.splice(i, 1);
    saveGovState();
    return { ok: true, result: { deleted: removed.id } };
  }

  registerLensAction("government", "inspections-delete", (ctx, _a, params = {}) => dropGovRow("inspections", ctx, params.id));
  registerLensAction("government", "fines-delete", (ctx, _a, params = {}) => dropGovRow("fines", ctx, params.id));
  registerLensAction("government", "service-requests-delete", (ctx, _a, params = {}) => dropGovRow("serviceRequests", ctx, params.id));

  registerLensAction("government", "foia-delete", (ctx, _a, params = {}) => {
    const state = getGovState(); if (!state) return { ok: false, error: "STATE unavailable" };
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const arr = state.foiaRequests.get(userId) || [];
    const i = arr.findIndex((row) => row.id === String(params.id || ""));
    if (i < 0) return { ok: false, error: "not found" };
    const [removed] = arr.splice(i, 1);
    saveGovState();
    return { ok: true, result: { deleted: removed.id } };
  });

  registerLensAction("government", "permits-cancel", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const arr = ensureGovBucket(s, "permits", govActor(ctx));
    const permit = arr.find((p) => p.id === String(params.id || ""));
    if (!permit) return { ok: false, error: "permit not found" };
    // AUDIT-23 pass 4: allowlist cancellable statuses.
    if (!["applied", "under_review", "approved"].includes(permit.status)) {
      return { ok: false, error: `a ${permit.status} permit cannot be cancelled here` };
    }
    permit.status = "cancelled";
    permit.cancelledAt = new Date().toISOString();
    saveGovState();
    return { ok: true, result: { permit } };
  });

  registerLensAction("government", "voter-registration-withdraw", (ctx, _a, _params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (!(s.voterRegistrations instanceof Map)) return { ok: false, error: "not found" };
    const userId = govActor(ctx);
    if (!s.voterRegistrations.has(userId)) return { ok: false, error: "not found" };
    s.voterRegistrations.delete(userId);
    saveGovState();
    return { ok: true, result: { withdrawn: true } };
  });

  // ── Assets (streetlights, hydrants, signs, road segments) ────

  registerLensAction("government", "assets-list", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const kind = params.kind ? String(params.kind) : null;
    const all = ensureGovBucket(s, "assets", userId);
    const items = kind ? all.filter(a => a.kind === kind) : all;
    return { ok: true, result: { assets: items } };
  });

  registerLensAction("government", "assets-add", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const kind = typeof params.kind === "string" ? params.kind.trim() : "";
    const allowed = ["streetlight", "hydrant", "sign", "road_segment", "park_bench", "bus_stop", "trash_can", "traffic_signal", "manhole"];
    if (!allowed.includes(kind)) return { ok: false, error: `kind must be one of: ${allowed.join(", ")}` };
    const coords = gvCoords(params.lat, params.lng);
    if (!coords) return { ok: false, error: "lat (-90 to 90) and lng (-180 to 180) required as numbers" };
    const { lat, lng } = coords;
    const label = gvOptText(params.label ?? "", 200);
    if (label === null) return { ok: false, error: "label must be text" };
    const condition = params.condition === undefined || params.condition === null ? "good" : params.condition;
    if (!["good", "fair", "poor", "broken"].includes(condition)) {
      return { ok: false, error: "condition must be good, fair, poor or broken" };
    }
    const installedAt = params.installedAt === undefined || params.installedAt === null || params.installedAt === ""
      ? null : gvIso(params.installedAt);
    if (params.installedAt && !installedAt) {
      return { ok: false, error: "installedAt must be a valid ISO calendar date" };
    }
    const asset = {
      id: uidGov("asset"), kind, label, lat, lng, installedAt,
      lastInspectedAt: null, condition,
      maintenanceLog: [],
      addedAt: new Date().toISOString(),
    };
    ensureGovBucket(s, "assets", userId).push(asset);
    saveGovState();
    return { ok: true, result: { asset } };
  });

  registerLensAction("government", "assets-log-maintenance", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const work = gvText(params.work, 1000);
    if (!work) return { ok: false, error: "work description required as text" };
    const crew = gvOptText(params.crew ?? "", 160);
    if (crew === null) return { ok: false, error: "crew must be text" };
    if (params.condition !== undefined && params.condition !== null
        && !["good", "fair", "poor", "broken"].includes(params.condition)) {
      return { ok: false, error: "condition must be good, fair, poor or broken" };
    }
    const asset = ensureGovBucket(s, "assets", userId).find(a => a.id === id);
    if (!asset) return { ok: false, error: "asset not found" };
    if (!Array.isArray(asset.maintenanceLog)) asset.maintenanceLog = [];
    asset.maintenanceLog.push({
      id: uidGov("mlog"), work, crew,
      condition: params.condition || asset.condition,
      at: new Date().toISOString(),
    });
    if (params.condition) asset.condition = params.condition;
    asset.lastInspectedAt = new Date().toISOString();
    saveGovState();
    return { ok: true, result: { asset } };
  });

  registerLensAction("government", "assets-delete", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const list = ensureGovBucket(s, "assets", userId);
    const idx = list.findIndex(a => a.id === id);
    if (idx < 0) return { ok: false, error: "asset not found" };
    list.splice(idx, 1);
    saveGovState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── Open data datasets (real data.gov CKAN search) ──────────

  registerLensAction("government", "open-data-search", async (_ctx, _a, params = {}) => {
    const query = gvText(params?.query, 200);
    if (!query) return { ok: false, error: "query required as text" };
    const apiKey = dataGovApiKey();
    if (!apiKey) {
      return { ok: false, error: `Open data search is ${GV_PLAIN_NOT_CONFIGURED}` };
    }
    try {
      const url = `${DATAGOV_API_BASE}/package_search?q=${encodeURIComponent(query)}&rows=20`;
      // FIX-government-008: a transient gateway refusal (502/503/504) or a
      // dropped connection is retried once after a short pause — the 503
      // "no healthy upstream" the walk hit clears on its own, and one retry
      // is what turns it into results instead of a dead end. A 4xx (bad
      // key, bad query) is not retried: it will not clear.
      let data;
      let lastErr = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          data = await fetchJsonGov(url, { "X-Api-Key": apiKey });
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
          const msg = e instanceof Error ? e.message : "";
          const transient = /^HTTP (502|503|504)\b/.test(msg) || /abort|ECONNRESET|ETIMEDOUT|fetch failed|network/i.test(msg);
          if (!transient || attempt === 1) break;
          await new Promise((r) => { setTimeout(r, 1000); });
        }
      }
      if (lastErr) throw lastErr;
      const results = (data?.result?.results || []).map(r => ({
        id: r.id, name: r.name, title: r.title,
        organization: r.organization?.title || "",
        notes: r.notes ? String(r.notes).slice(0, 300) : "",
        resourceCount: (r.resources || []).length,
        firstResourceUrl: gvHttpUrl(r.resources?.[0]?.url),
        firstResourceFormat: r.resources?.[0]?.format || null,
        lastModified: r.metadata_modified || null,
      }));
      return {
        ok: true,
        result: {
          query, total: data?.result?.count || 0,
          results,
          source: "data.gov CKAN API",
        },
      };
    } catch (e) {
      // A refusal is not unreachability: when the gateway answered
      // with a status and its own message, say so in its words —
      // the blanket "could not reach" misdescribed an invalid-key
      // 403 as a network failure (key-sweep, 2026-12-01; the same
      // genus as urban-planning's "census unreachable").
      const msg = e instanceof Error ? e.message : "";
      const http = /^HTTP (\d+):\s*(.+)$/.exec(msg);
      if (http) {
        return { ok: false, error: `Open data search was refused by data.gov (HTTP ${http[1]}). Nothing is invented in its place.` };
      }
      return { ok: false, error: "Open data search could not reach data.gov just now. Try again shortly." };
    }
  });

  // ── Provenance-stamped open-data ingest (P-A) ───────────────
  // Fetch ONE real data.gov record (by dataset id, or the top search hit for a
  // query) and wrap it in a provenance-stamped Ingest DTU — a C2PA-style
  // assertion recording sourceUrl + contentSha256 + fetchedAt. The returned
  // `dtu` is ready to hand to `dtu.create`. Unlike `open-data-search` (which
  // returns a result LIST and mints no DTU), this is the ingest consumer: it
  // proves the fetch → stamp → validate → verify path end-to-end.
  registerLensAction("government", "open-data-ingest", async (_ctx, _a, params = {}) => {
    const datasetId = gvOptText(params?.id ?? params?.datasetId ?? "", 200);
    const query = gvOptText(params?.query ?? "", 200);
    if (datasetId === null || query === null) return { ok: false, error: "id/query must be text" };
    if (datasetId && !/^[A-Za-z0-9._-]+$/.test(datasetId)) return { ok: false, error: "dataset id has invalid characters" };
    if (!datasetId && !query) return { ok: false, error: "id or query required" };
    const apiKey = dataGovApiKey();
    if (!apiKey) {
      return { ok: false, error: `Open data ingest is ${GV_PLAIN_NOT_CONFIGURED}` };
    }
    try {
      const url = datasetId
        ? `${DATAGOV_API_BASE}/package_show?id=${encodeURIComponent(datasetId)}`
        : `${DATAGOV_API_BASE}/package_search?q=${encodeURIComponent(query)}&rows=1`;
      const data = await fetchJsonGov(url, { "X-Api-Key": apiKey });
      const record = datasetId ? data?.result : data?.result?.results?.[0];
      if (!record || typeof record !== "object") {
        return { ok: false, error: "no data.gov record found for that id/query" };
      }
      // Shape a stable, minimal subset (deterministic content → deterministic hash).
      const shaped = {
        id: record.id || datasetId || null,
        name: record.name || null,
        title: record.title || null,
        organization: record.organization?.title || null,
        notes: record.notes ? String(record.notes).slice(0, 500) : null,
        resourceCount: Array.isArray(record.resources) ? record.resources.length : 0,
        firstResourceUrl: gvHttpUrl(record.resources?.[0]?.url),
        lastModified: record.metadata_modified || null,
      };
      const dtu = stampIngestedRecord({
        sourceUrl: url,
        sourceId: shaped.id,
        record: shaped,
        recordName: shaped.title || shaped.name || "data.gov record",
        ingestKind: "open-data",
        fetchedAt: new Date().toISOString(),
      });
      return {
        ok: true,
        result: {
          dtu,
          readyForDtuCreate: true,
          source: "data.gov CKAN API",
          provenance: dtu.metadata?.provenance || null,
        },
      };
    } catch (e) {
      return { ok: false, error: "Open data ingest could not reach data.gov just now. Try again shortly." };
    }
  });

  // ─────────────────────────────────────────────────────────────
  // Parity backlog — 7 buildable civic-portal features.
  // All persist in globalThis._concordSTATE.governmentLens, per-user.
  // ─────────────────────────────────────────────────────────────

  // ── (1) Online payment processing — permit fees / fines ─────
  // A checkout row is only a pending ledger entry. payments-confirm
  // marks it succeeded, issues a receipt, sets the target paid, and
  // queues "payment received" only after Stripe reports the
  // PaymentIntent status succeeded. A payment-method token is not a
  // charge. Placeholder STRIPE_SECRET_KEY values are not configured.

  function findPayableAcrossBuckets(s, userId, kind, refId) {
    if (kind === "permit") {
      return ensureGovBucket(s, "permits", userId).find(p => p.id === refId) || null;
    }
    if (kind === "fine") {
      // fines live on violations the operator logged via the artifact
      // store; we keep a lightweight fine ledger keyed by refId.
      const fines = ensureGovBucket(s, "fines", userId);
      return fines.find(f => f.id === refId) || null;
    }
    return null;
  }

  // AUDIT-23 pass 4: allowlist payable statuses on every leg of
  // the checkout chain (mirrors permits-pay-fee). Issued decided
  // explicitly: the fee is due before approval, so an issued-unpaid
  // legacy row records no new fee here; bogus-status neither.
  function permitNotPayable(kind, target) {
    return kind === "permit" && target
      && !["applied", "under_review", "approved"].includes(target.status)
      ? `a ${target.status} permit cannot record a fee` : null;
  }

  registerLensAction("government", "fines-list", (ctx, _a, _p = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    return { ok: true, result: { fines: ensureGovBucket(s, "fines", userId) } };
  });

  registerLensAction("government", "fines-create", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const payerName = gvText(params.payerName, 160);
    const reason = gvText(params.reason, 500);
    const rawAmount = gvNum(params.amountUsd);
    const amountUsd = rawAmount === null ? null : Math.round(rawAmount * 100) / 100;
    const caseNumber = gvOptText(params.caseNumber ?? "", 80);
    if (!payerName || !reason || caseNumber === null) {
      return { ok: false, error: "payerName and reason required as text" };
    }
    if (amountUsd === null || !(amountUsd > 0)) return { ok: false, error: "amountUsd must be positive" };
    if (moneyOrNull(amountUsd, null) === null) return badNumber("amountUsd", "must be a finite amount > 0");
    const fine = {
      id: uidGov("fine"),
      payerName, reason, amountUsd,
      caseNumber,
      paid: false,
      issuedAt: new Date().toISOString(),
    };
    ensureGovBucket(s, "fines", userId).push(fine);
    saveGovState();
    return { ok: true, result: { fine } };
  });

  registerLensAction("government", "payments-list", (ctx, _a, _p = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    return {
      ok: true,
      result: {
        payments: ensureGovBucket(s, "payments", userId).slice().reverse(),
        stripeConfigured: isStripeSecretConfigured(),
      },
    };
  });

  registerLensAction("government", "payments-checkout", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const kind = String(params.kind || "");
    const refId = String(params.refId || "");
    if (!["permit", "fine"].includes(kind)) return { ok: false, error: "kind must be permit or fine" };
    const target = findPayableAcrossBuckets(s, userId, kind, refId);
    if (!target) return { ok: false, error: `${kind} not found` };
    const notPayable = permitNotPayable(kind, target);
    if (notPayable) return { ok: false, error: notPayable };
    if (target.paid) return { ok: false, error: `${kind} already paid` };
    const amountUsd = kind === "permit"
      ? Math.max(0, Number(target.feeUsd) || 0)
      : Math.max(0, Number(target.amountUsd) || 0);
    if (!(amountUsd > 0)) return { ok: false, error: "nothing to pay (amount is zero)" };
    if (ensureGovBucket(s, "payments", userId).some(
      (pay) => pay.kind === kind && pay.refId === refId && pay.status === "pending")) {
      return { ok: false, error: "a pending checkout already exists for this record" };
    }
    const intent = {
      id: uidGov("pay"),
      kind, refId,
      amountUsd,
      description: kind === "permit"
        ? `Permit fee — ${target.recordNumber || refId}`
        : `Fine — ${target.reason || refId}`,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    ensureGovBucket(s, "payments", userId).push(intent);
    saveGovState();
    return { ok: true, result: { payment: intent, stripeConfigured: isStripeSecretConfigured() } };
  });

  registerLensAction("government", "payments-create-intent", async (ctx, _a, params = {}) => {
    try {
      const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = govActor(ctx);
      // Bucket lookup first — another account must get "payment not found"
      // (same shape as payments-confirm), not a Stripe-config signal.
      const paymentId = String(params.paymentId || "");
      const payment = ensureGovBucket(s, "payments", userId).find(p => p.id === paymentId);
      if (!payment) return { ok: false, error: "payment not found" };
      if (isAirgapEnabled()) return airgapOfflineResult("stripe");
      // AUDIT-23 pass 3: fail closed before any Stripe leg, mirroring
      // payments-confirm — a non-pending payment, or one whose target
      // is missing / kind is bogus, must never mint a PaymentIntent
      // for a ghost record confirm would then refuse.
      if (payment.status === "succeeded") return { ok: false, error: "payment already confirmed" };
      if (payment.status !== "pending") return { ok: false, error: "payment is not pending" };
      const intentTarget = findPayableAcrossBuckets(s, userId, payment.kind, payment.refId);
      if (!intentTarget) return { ok: false, error: "payable record no longer exists" };
      const intentNotPayable = permitNotPayable(payment.kind, intentTarget);
      if (intentNotPayable) return { ok: false, error: intentNotPayable };
      // AUDIT-23 pass 2: already-paid guard on every checkout leg,
      // before any Stripe call (offline pay after checkout must not
      // become a second card charge).
      if (intentTarget.paid) return { ok: false, error: `${payment.kind} already paid` };
      if (onlyServicesLive()) return { ok: false, error: "payments_off", message: "Card payments for fees aren't open yet." };
      if (!isStripeSecretConfigured()) {
        return { ok: false, error: "stripe_not_configured", message: "payment capture not wired" };
      }
      const amountCents = Math.round(Number(payment.amountUsd) * 100);
      if (amountCents < 50) return { ok: false, error: "amount below Stripe minimum ($0.50 USD)" };

      if (payment.stripePaymentIntentId) {
        try {
          const existing = await retrievePaymentIntent(payment.stripePaymentIntentId);
          if (!existing?.client_secret) return { ok: false, error: "stripe_intent_failed", message: "Stripe did not return a client secret" };
          return {
            ok: true,
            result: { clientSecret: existing.client_secret, paymentIntentId: existing.id, paymentId: payment.id, status: existing.status },
          };
        } catch (e) {
          return { ok: false, error: "payment_intent_unverified", message: e instanceof Error ? e.message : "stripe payment-intent fetch failed" };
        }
      }

      // The fee is the operator's: it settles in their connected Stripe
      // account, not Concord's (lib/stripe.js destinationChargeFields).
      const payee = payeeConnectedAccount(ctx, userId);
      if (!payee) return { ok: false, error: PAYEE_NOT_CONNECTED, message: PAYEE_NOT_CONNECTED_MESSAGE };

      let pi;
      try {
        pi = await createPaymentIntent({
          ...destinationChargeFields(payee, amountCents),
          amount: String(amountCents),
          currency: "usd",
          "automatic_payment_methods[enabled]": "true",
          description: String(payment.description || "Government fee"),
          "metadata[concord_user_id]": userId,
          "metadata[concord_purpose]": "government_fee",
          "metadata[concord_payment_id]": payment.id,
          "metadata[concord_kind]": String(payment.kind || ""),
          "metadata[concord_ref_id]": String(payment.refId || ""),
        });
      } catch (e) {
        return { ok: false, error: "stripe_intent_failed", message: e instanceof Error ? e.message : "stripe payment-intent creation failed" };
      }
      if (!pi?.id || !pi.client_secret) {
        return { ok: false, error: "stripe_intent_failed", message: "Stripe did not return a PaymentIntent" };
      }
      payment.stripePaymentIntentId = pi.id;
      saveGovState();
      return {
        ok: true,
        result: { clientSecret: pi.client_secret, paymentIntentId: pi.id, paymentId: payment.id, status: pi.status },
      };
    } catch (e) {
      return { ok: false, error: "handler_error", message: String(e?.message || e) };
    }
  });

  registerLensAction("government", "payments-confirm", async (ctx, _a, params = {}) => {
    try {
      const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
      const userId = govActor(ctx);
      const paymentId = String(params.paymentId || "");
      const payment = ensureGovBucket(s, "payments", userId).find(p => p.id === paymentId);
      if (!payment) return { ok: false, error: "payment not found" };
      if (payment.status === "succeeded") return { ok: false, error: "payment already confirmed" };
      if (payment.status !== "pending") return { ok: false, error: "payment is not pending" };
      const target = findPayableAcrossBuckets(s, userId, payment.kind, payment.refId);
      if (!target) return { ok: false, error: "payable record no longer exists" };
      const confirmNotPayable = permitNotPayable(payment.kind, target);
      if (confirmNotPayable) return { ok: false, error: confirmNotPayable };
      if (target.paid) return { ok: false, error: `${payment.kind} already paid` };

      // No mutation past this point unless Stripe has a succeeded charge.
      if (isAirgapEnabled()) return airgapOfflineResult("stripe");
      if (!isStripeSecretConfigured()) {
        return { ok: false, error: "stripe_not_configured", message: "payment capture not wired" };
      }
      const explicit = String(params.paymentIntentId || "").trim();
      const token = String(params.methodToken || "").trim();
      const paymentIntentId = explicit || (token.startsWith("pi_") ? token : "");
      if (!/^pi_[A-Za-z0-9_]+$/.test(paymentIntentId)) {
        return {
          ok: false,
          error: "payment_intent_required",
          message: "A Stripe PaymentIntent id is required. A payment-method token is not a charge.",
        };
      }
      if (payment.stripePaymentIntentId && payment.stripePaymentIntentId !== paymentIntentId) {
        return { ok: false, error: "payment_intent_mismatch" };
      }

      let pi;
      try {
        pi = await retrievePaymentIntent(paymentIntentId);
      } catch (e) {
        return { ok: false, error: "payment_intent_unverified", message: e instanceof Error ? e.message : "stripe payment-intent fetch failed" };
      }
      if (!pi || pi.status !== "succeeded") {
        return { ok: false, error: "payment_not_succeeded", message: `payment not succeeded (status=${pi?.status || "unknown"})` };
      }
      const expectedCents = Math.round(Number(payment.amountUsd) * 100);
      if (Number(pi.amount) !== expectedCents || String(pi.currency || "").toLowerCase() !== "usd") {
        return { ok: false, error: "payment_amount_mismatch" };
      }
      const meta = pi.metadata || {};
      if (meta.concord_user_id !== userId || meta.concord_payment_id !== payment.id || meta.concord_purpose !== "government_fee") {
        return { ok: false, error: "payment_intent_metadata_mismatch" };
      }

      payment.status = "succeeded";
      payment.confirmedAt = new Date().toISOString();
      payment.stripePaymentIntentId = paymentIntentId;
      payment.stripeChargeId = pi.latest_charge || null;
      payment.receiptNumber = `RCPT-${new Date().getFullYear()}-${payment.id.slice(-6).toUpperCase()}`;
      target.paid = true;
      target.paidAt = payment.confirmedAt;
      target.paymentId = payment.id;
      target.paymentMethod = "card";
      if (payment.kind === "permit" && target.status === "applied") target.status = "under_review";
      queueGovNotification(s, userId, {
        kind: "payment_received",
        subjectKind: payment.kind, subjectId: payment.refId,
        message: `Payment of $${payment.amountUsd.toFixed(2)} received — receipt ${payment.receiptNumber}.`,
      });
      saveGovState();
      return { ok: true, result: { payment } };
    } catch (e) {
      return { ok: false, error: "handler_error", message: String(e?.message || e) };
    }
  });

  registerLensAction("government", "payments-refund", async (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const paymentId = String(params.paymentId || "");
    const reason = gvOptText(params.reason ?? "", 500);
    if (reason === null) return { ok: false, error: "reason must be text" };
    const payment = ensureGovBucket(s, "payments", userId).find(p => p.id === paymentId);
    if (!payment) return { ok: false, error: "payment not found" };
    if (payment.status !== "succeeded") return { ok: false, error: "only succeeded payments can be refunded" };
    // A refund is real only when Stripe says so. A succeeded ledger row
    // with no PaymentIntent cannot be verified, so nothing is marked
    // refunded and no money claim is made.
    if (!payment.stripePaymentIntentId || !/^pi_[A-Za-z0-9_]+$/.test(payment.stripePaymentIntentId)) {
      return { ok: false, error: "refund_unverifiable",
        message: "This payment has no verifiable card charge on record, so no refund was recorded. Nothing was marked refunded." };
    }
    if (!isStripeSecretConfigured()) {
      return { ok: false, error: "stripe_not_configured", message: "payment capture not wired" };
    }
    let refund;
    try {
      const body = new URLSearchParams({
        payment_intent: payment.stripePaymentIntentId,
        reverse_transfer: "true",
      });
      const r = await globalThis.fetch("https://api.stripe.com/v1/refunds", {
        method: "POST",
        headers: { Authorization: `Bearer ${stripeSecretKey()}`,
          "Content-Type": "application/x-www-form-urlencoded",
          // Two presses at once are one refund.
          "Idempotency-Key": `gov-refund-${payment.id}` },
        body: body.toString(),
      });
      refund = await r.json().catch(() => ({}));
      if (!r.ok || !refund?.id) {
        return { ok: false, error: "stripe_refund_failed",
          message: "Stripe did not confirm a refund. Nothing was marked refunded." };
      }
    } catch {
      return { ok: false, error: "stripe_refund_failed",
        message: "Stripe could not be reached to refund. Nothing was marked refunded." };
    }
    if (refund.status !== "succeeded" && refund.status !== "pending") {
      return { ok: false, error: "stripe_refund_failed",
        message: `Stripe refund status is ${refund.status || "unknown"}. Nothing was marked refunded.` };
    }
    payment.status = refund.status === "succeeded" ? "refunded" : "refund_pending";
    payment.stripeRefundId = refund.id;
    payment.refundedAt = new Date().toISOString();
    payment.refundReason = reason || "no reason provided";
    if (payment.status === "refunded") {
      const target = findPayableAcrossBuckets(s, userId, payment.kind, payment.refId);
      if (target) { target.paid = false; target.paymentId = null; }
    }
    saveGovState();
    return { ok: true, result: { payment } };
  });

  // ── (2) Public meeting calendar + agenda / minutes ──────────

  registerLensAction("government", "meetings-list", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    if (params.upcoming !== undefined && typeof params.upcoming !== "boolean") {
      return { ok: false, error: "upcoming must be true or false" };
    }
    const upcoming = params.upcoming === true;
    let meetings = ensureGovBucket(s, "meetings", userId).slice();
    if (upcoming) {
      const now = Date.now();
      meetings = meetings.filter(m => new Date(m.scheduledAt).getTime() >= now);
    }
    meetings.sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());
    return { ok: true, result: { meetings } };
  });

  registerLensAction("government", "meetings-schedule", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const title = gvText(params.title, 300);
    const body = typeof params.body === "string" ? params.body.trim() : "";
    const scheduledAt = gvDateTime(params.scheduledAt) || gvDateOnly(params.scheduledAt);
    if (!title || !body || !scheduledAt) {
      return { ok: false, error: "title, body and a valid ISO scheduledAt calendar date/time required" };
    }
    const location = gvOptText(params.location ?? "", 300);
    const virtualUrl = gvOptText(params.virtualUrl ?? "", 500);
    if (location === null || virtualUrl === null) return { ok: false, error: "meeting fields must be text" };
    if (virtualUrl && !gvHttpUrl(virtualUrl)) {
      return { ok: false, error: "virtualUrl must be an http(s) URL without embedded credentials" };
    }
    let agenda = [];
    if (params.agenda !== undefined && params.agenda !== null) {
      if (!Array.isArray(params.agenda) || params.agenda.length > 50
          || params.agenda.some((a) => typeof a !== "string" || a.length > 500)) {
        return { ok: false, error: "agenda must be an array of text items" };
      }
      agenda = params.agenda.map((a) => gvAgendaItem(a)).filter(Boolean);
    }
    const allowedBodies = ["city_council", "planning_commission", "school_board", "zoning_board", "budget_committee", "public_hearing", "special_session", "other"];
    if (!allowedBodies.includes(body)) return { ok: false, error: `body must be one of: ${allowedBodies.join(", ")}` };
    const meeting = {
      id: uidGov("mtg"),
      title, body, scheduledAt, location, virtualUrl, agenda,
      minutes: "",
      status: "scheduled",
      createdAt: new Date().toISOString(),
    };
    ensureGovBucket(s, "meetings", userId).push(meeting);
    saveGovState();
    return { ok: true, result: { meeting } };
  });

  registerLensAction("government", "meetings-set-agenda", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const meeting = ensureGovBucket(s, "meetings", userId).find(m => m.id === id);
    if (!meeting) return { ok: false, error: "meeting not found" };
    if (!Array.isArray(params.agenda) || params.agenda.length > 50
        || params.agenda.some((a) => typeof a !== "string" || a.length > 500)) {
      return { ok: false, error: "agenda must be an array of strings" };
    }
    // AUDIT-23 pass 4: scheduled-only agenda (published locked;
    // bogus-status legacy rows take no agenda stamp).
    if (meeting.status !== "scheduled") {
      return { ok: false, error: "agenda is locked once minutes are published" };
    }
    meeting.agenda = params.agenda.map((a) => gvAgendaItem(a)).filter(Boolean);
    saveGovState();
    return { ok: true, result: { meeting } };
  });

  registerLensAction("government", "meetings-publish-minutes", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const minutes = gvText(params.minutes, 20000);
    if (!minutes) return { ok: false, error: "minutes text required" };
    const meeting = ensureGovBucket(s, "meetings", userId).find(m => m.id === id);
    if (!meeting) return { ok: false, error: "meeting not found" };
    // AUDIT-23 pass 4: scheduled-only publish — bogus-status legacy
    // rows mint no minutes_published stamp.
    if (meeting.status !== "scheduled") {
      return { ok: false, error: "minutes are already published for this meeting" };
    }
    meeting.minutes = minutes;
    meeting.status = "minutes_published";
    meeting.minutesPublishedAt = new Date().toISOString();
    saveGovState();
    return { ok: true, result: { meeting } };
  });

  registerLensAction("government", "meetings-delete", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const list = ensureGovBucket(s, "meetings", userId);
    const idx = list.findIndex(m => m.id === id);
    if (idx < 0) return { ok: false, error: "meeting not found" };
    list.splice(idx, 1);
    saveGovState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── (3) Voter registration / election info + polling place ──
  // Election dates pulled live from Google's free Civic Information
  // election list when GOOGLE_CIVIC_API_KEY is set; voter-registration
  // status is a real per-user record the citizen self-files.

  registerLensAction("government", "voter-registration-status", (ctx, _a, _p = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const reg = s.voterRegistrations instanceof Map ? s.voterRegistrations.get(userId) : null;
    return { ok: true, result: { registration: reg || null } };
  });

  registerLensAction("government", "voter-registration-submit", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const fullName = gvText(params.fullName, 160);
    const residentialAddress = gvText(params.residentialAddress, 300);
    const dateOfBirth = gvDateOnly(params.dateOfBirth);
    const stateCode = typeof params.stateCode === "string" ? params.stateCode.trim().toUpperCase() : "";
    if (!fullName || !residentialAddress || !dateOfBirth) {
      return { ok: false, error: "fullName, residentialAddress and a valid ISO dateOfBirth required" };
    }
    if (stateCode.length !== 2) return { ok: false, error: "stateCode must be a 2-letter code" };
    if (!CONGRESS_STATE_NAMES[stateCode]) {
      return { ok: false, error: "stateCode must be a valid US state/territory code" };
    }
    const partyPreference = gvOptText(params.partyPreference ?? "unaffiliated", 80);
    if (!partyPreference) return { ok: false, error: "partyPreference must be text" };
    if (params.mailInRequested !== undefined && typeof params.mailInRequested !== "boolean") {
      return { ok: false, error: "mailInRequested must be true or false" };
    }
    const ageYears = (Date.now() - new Date(`${dateOfBirth}T00:00:00Z`).getTime()) / (365.25 * 86400000);
    if (ageYears < 18) return { ok: false, error: "registrant must be at least 18 years old" };
    if (ageYears > 130) return { ok: false, error: "dateOfBirth is not plausible" };
    if (!(s.voterRegistrations instanceof Map)) s.voterRegistrations = new Map();
    const registration = {
      id: uidGov("voter"),
      fullName, residentialAddress, dateOfBirth, stateCode,
      partyPreference,
      mailInRequested: params.mailInRequested === true,
      status: "submitted",
      submittedAt: new Date().toISOString(),
    };
    s.voterRegistrations.set(userId, registration);
    saveGovState();
    return { ok: true, result: { registration } };
  });

  registerLensAction("government", "elections-upcoming", async (_ctx, _a, params = {}) => {
    const stateCode = gvOptText(params?.stateCode ?? "", 2);
    if (stateCode === null || (stateCode && !CONGRESS_STATE_NAMES[stateCode.toUpperCase()])) {
      return { ok: false, error: "stateCode must be a valid US state/territory code" };
    }
    const apiKey = process.env.GOOGLE_CIVIC_API_KEY;
    if (!apiKey) {
      return { ok: false, error: `Live election dates are ${GV_PLAIN_NOT_CONFIGURED} Concord ships no hardcoded election calendar.` };
    }
    try {
      const url = `https://www.googleapis.com/civicinfo/v2/elections?key=${encodeURIComponent(apiKey)}`;
      const data = await fetchJsonGov(url);
      const elections = (data?.elections || []).map(e => ({
        id: e.id,
        name: e.name,
        electionDay: e.electionDay,
        ocdDivisionId: e.ocdDivisionId,
      }));
      const stateCode = String(params.stateCode || "").trim().toUpperCase(); // validated above
      const filtered = stateCode
        ? elections.filter(e => String(e.ocdDivisionId || "").includes(`/state:${stateCode.toLowerCase()}`) || String(e.name || "").toUpperCase().includes(stateCode))
        : elections;
      return { ok: true, result: { elections: filtered, total: filtered.length, source: "Google Civic Information API" } };
    } catch (e) {
      return { ok: false, error: "Election lookup could not be reached just now. Nothing is invented in its place." };
    }
  });

  registerLensAction("government", "polling-place-lookup", async (_ctx, _a, params = {}) => {
    const address = gvText(params?.address, 300);
    const electionId = gvOptText(params?.electionId ?? "", 40);
    if (!address) return { ok: false, error: "address required as text" };
    if (electionId === null || (electionId && !/^\d+$/.test(electionId))) {
      return { ok: false, error: "electionId must be numeric" };
    }
    const apiKey = process.env.GOOGLE_CIVIC_API_KEY;
    if (!apiKey) {
      return { ok: false, error: `Polling-place lookup is ${GV_PLAIN_NOT_CONFIGURED} No hardcoded polling data is shipped.` };
    }
    try {
      let url = `https://www.googleapis.com/civicinfo/v2/voterinfo?key=${encodeURIComponent(apiKey)}&address=${encodeURIComponent(address)}`;
      if (electionId) url += `&electionId=${encodeURIComponent(electionId)}`;
      const data = await fetchJsonGov(url);
      const pollingLocations = (data?.pollingLocations || []).map(p => ({
        name: p.address?.locationName || "",
        line1: p.address?.line1 || "",
        city: p.address?.city || "",
        state: p.address?.state || "",
        zip: p.address?.zip || "",
        pollingHours: p.pollingHours || "",
        notes: p.notes || "",
      }));
      const earlyVoteSites = (data?.earlyVoteSites || []).map(p => ({
        name: p.address?.locationName || "",
        line1: p.address?.line1 || "",
        city: p.address?.city || "",
        state: p.address?.state || "",
      }));
      return {
        ok: true,
        result: {
          address,
          election: data?.election || null,
          pollingLocations,
          earlyVoteSites,
          source: "Google Civic Information API",
        },
      };
    } catch (e) {
      return { ok: false, error: "Polling-place lookup could not be reached just now. Nothing is invented in its place." };
    }
  });

  // ── (5) Bill comment / call-your-rep advocacy actions ───────

  registerLensAction("government", "advocacy-list", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const billId = params.billId ? String(params.billId) : null;
    let actions = ensureGovBucket(s, "advocacyActions", userId).slice().reverse();
    if (billId) actions = actions.filter(a => a.billId === billId);
    return { ok: true, result: { actions } };
  });

  registerLensAction("government", "advocacy-record", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const billId = gvText(params.billId, 80);
    const billTitle = gvOptText(params.billTitle ?? "", 300);
    const stance = typeof params.stance === "string" ? params.stance.trim() : "";
    const channel = typeof params.channel === "string" ? params.channel.trim() : "";
    const representative = gvOptText(params.representative ?? "", 200);
    const bioguideId = gvOptText(params.bioguideId ?? "", 40);
    if (billTitle === null || representative === null || bioguideId === null) {
      return { ok: false, error: "advocacy fields must be text" };
    }
    if (!billId) return { ok: false, error: "billId required" };
    if (!["support", "oppose", "comment"].includes(stance)) return { ok: false, error: "stance must be support, oppose, or comment" };
    if (!["comment", "call", "email", "letter"].includes(channel)) return { ok: false, error: "channel must be comment, call, email, or letter" };
    const message = gvOptText(params.message ?? "", 5000);
    if (message === null) return { ok: false, error: "message must be text" };
    if ((channel === "comment" || channel === "email" || channel === "letter") && !message) {
      return { ok: false, error: "message required for comment/email/letter channels" };
    }
    const action = {
      id: uidGov("adv"),
      billId, billTitle, stance, channel, message,
      representative, bioguideId,
      contactedAt: new Date().toISOString(),
    };
    ensureGovBucket(s, "advocacyActions", userId).push(action);
    saveGovState();
    return { ok: true, result: { action } };
  });

  registerLensAction("government", "advocacy-bill-tally", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const billId = String(params.billId || "").trim();
    if (!billId) return { ok: false, error: "billId required" };
    const actions = ensureGovBucket(s, "advocacyActions", userId).filter(a => a.billId === billId);
    const tally = { support: 0, oppose: 0, comment: 0 };
    for (const a of actions) if (a.stance in tally) tally[a.stance] += 1;
    return { ok: true, result: { billId: gvScrubText(billId), total: actions.length, tally } };
  });

  registerLensAction("government", "advocacy-delete", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const list = ensureGovBucket(s, "advocacyActions", userId);
    const idx = list.findIndex(a => a.id === id);
    if (idx < 0) return { ok: false, error: "advocacy action not found" };
    list.splice(idx, 1);
    saveGovState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── (6) Document / form library with e-signature ────────────

  registerLensAction("government", "documents-list", (ctx, _a, _p = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    return { ok: true, result: { documents: ensureGovBucket(s, "documents", userId) } };
  });

  registerLensAction("government", "documents-publish", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const title = gvText(params.title, 300);
    const category = typeof params.category === "string" ? params.category.trim() : "";
    const bodyText = gvText(params.bodyText, 50000);
    const fileUrl = gvOptText(params.fileUrl ?? "", 500);
    if (!title || !bodyText || fileUrl === null) return { ok: false, error: "title and bodyText required as text" };
    if (fileUrl && !gvHttpUrl(fileUrl)) return { ok: false, error: "fileUrl must be an http(s) URL without embedded credentials" };
    if (params.requiresSignature !== undefined && typeof params.requiresSignature !== "boolean") {
      return { ok: false, error: "requiresSignature must be true or false" };
    }
    const allowed = ["application_form", "permit_form", "tax_form", "policy", "ordinance", "notice", "agreement", "other"];
    if (!allowed.includes(category)) return { ok: false, error: `category must be one of: ${allowed.join(", ")}` };
    const document = {
      id: uidGov("doc"),
      title, category, bodyText,
      fileUrl,
      requiresSignature: params.requiresSignature !== false,
      signatures: [],
      publishedAt: new Date().toISOString(),
    };
    ensureGovBucket(s, "documents", userId).push(document);
    saveGovState();
    return { ok: true, result: { document } };
  });

  registerLensAction("government", "documents-sign", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const signerName = gvText(params.signerName, 160);
    const signerEmail = gvText(params.signerEmail, 254);
    const typedSignature = gvText(params.typedSignature, 160);
    const doc = ensureGovBucket(s, "documents", userId).find(d => d.id === id);
    if (!doc) return { ok: false, error: "document not found" };
    if (!doc.requiresSignature) return { ok: false, error: "this document does not require a signature" };
    if (!signerName || !signerEmail || !typedSignature) {
      return { ok: false, error: "signerName, signerEmail, typedSignature all required" };
    }
    if (!gvEmail(signerEmail)) return { ok: false, error: "signerEmail must be an email address" };
    if (typedSignature.trim().toLowerCase() !== signerName.trim().toLowerCase()) {
      return { ok: false, error: "typed signature must exactly match the signer's full name" };
    }
    if (!Array.isArray(doc.signatures)) doc.signatures = [];
    if (doc.signatures.some((sig) => String(sig.signerEmail || "").toLowerCase() === signerEmail.toLowerCase())) {
      return { ok: false, error: "this signer has already signed this document" };
    }
    const now = new Date().toISOString();
    // tamper-evident signature hash over the document body + signer + time
    const fingerprint = signatureFingerprint(`${doc.id}|${doc.bodyText}|${signerName}|${signerEmail}|${now}`);
    const signature = {
      id: uidGov("sig"),
      signerName, signerEmail,
      signedAt: now,
      fingerprint,
    };
    doc.signatures.push(signature);
    saveGovState();
    return { ok: true, result: { document: doc, signature } };
  });

  registerLensAction("government", "documents-delete", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const id = String(params.id || "");
    const list = ensureGovBucket(s, "documents", userId);
    const idx = list.findIndex(d => d.id === id);
    if (idx < 0) return { ok: false, error: "document not found" };
    list.splice(idx, 1);
    saveGovState();
    return { ok: true, result: { id, deleted: true } };
  });

  // ── (7) Case-status notifications ────────────────────────────

  registerLensAction("government", "notifications-list", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    if (params.unreadOnly !== undefined && typeof params.unreadOnly !== "boolean") {
      return { ok: false, error: "unreadOnly must be true or false" };
    }
    const unreadOnly = params.unreadOnly === true;
    let notifications = ensureGovBucket(s, "notifications", userId).slice().reverse();
    if (unreadOnly) notifications = notifications.filter(n => !n.read);
    const unreadCount = ensureGovBucket(s, "notifications", userId).filter(n => !n.read).length;
    if (!(s.notificationSubs instanceof Map)) s.notificationSubs = new Map();
    const subscriptions = (s.notificationSubs.get(userId) || []).slice();
    return { ok: true, result: { notifications, unreadCount, subscriptions } };
  });

  registerLensAction("government", "notifications-subscribe", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const subjectKind = String(params.subjectKind || "");
    const subjectId = String(params.subjectId || "");
    const channel = String(params.channel || "email");
    if (!["permit", "service_request", "fine", "court_case"].includes(subjectKind)) {
      return { ok: false, error: "subjectKind must be permit, service_request, fine, or court_case" };
    }
    if (!subjectId) return { ok: false, error: "subjectId required" };
    if (!["email", "sms", "both"].includes(channel)) return { ok: false, error: "channel must be email, sms, or both" };
    const contact = gvText(params.contact, 254);
    if (!contact) return { ok: false, error: "contact (email/phone) required" };
    if (channel === "email" && !gvEmail(contact)) {
      return { ok: false, error: "email contact must be an email address" };
    }
    if (channel === "sms" && !/^[+\d][\d\s().-]{6,}$/.test(contact)) {
      return { ok: false, error: "sms contact must be a phone number" };
    }
    if (!(s.notificationSubs instanceof Map)) s.notificationSubs = new Map();
    if (!s.notificationSubs.has(userId)) s.notificationSubs.set(userId, []);
    const subs = s.notificationSubs.get(userId);
    const existing = subs.find(x => x.subjectKind === subjectKind && x.subjectId === subjectId);
    if (existing) {
      existing.channel = channel;
      existing.contact = contact;
      saveGovState();
      return { ok: true, result: { subscription: existing, updated: true } };
    }
    const subscription = {
      id: uidGov("sub"),
      subjectKind, subjectId, channel, contact,
      createdAt: new Date().toISOString(),
    };
    subs.push(subscription);
    saveGovState();
    return { ok: true, result: { subscription, updated: false } };
  });

  registerLensAction("government", "notifications-mark-read", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const list = ensureGovBucket(s, "notifications", userId);
    if (params.id !== undefined && params.id !== null && params.id !== "") {
      if (typeof params.id !== "string") return { ok: false, error: "notification id must be text" };
      const n = list.find(x => x.id === params.id);
      if (!n) return { ok: false, error: "notification not found" };
      n.read = true;
      saveGovState();
      return { ok: true, result: { id: n.id, read: true } };
    }
    // mark all
    let count = 0;
    for (const n of list) { if (!n.read) { n.read = true; count++; } }
    saveGovState();
    return { ok: true, result: { markedRead: count } };
  });

  // emit a case-status notification when a permit / SR / fine changes.
  registerLensAction("government", "notifications-emit", (ctx, _a, params = {}) => {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const subjectKind = String(params.subjectKind || "");
    const subjectId = String(params.subjectId || "");
    const message = gvText(params.message, 1000);
    if (!["permit", "service_request", "fine", "court_case"].includes(subjectKind)) {
      return { ok: false, error: "subjectKind must be permit, service_request, fine, or court_case" };
    }
    if (!subjectId || !message) return { ok: false, error: "subjectId and message required" };
    const notification = queueGovNotification(s, userId, {
      kind: "status_update", subjectKind, subjectId, message,
    });
    saveGovState();
    return { ok: true, result: { notification } };
  });

  // ── Dashboard summary ────────────

  registerLensAction("government", "dashboard-summary", (ctx, _a, _p = {}) => {
  try {
    const s = ensureGovState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const userId = govActor(ctx);
    const requests = ensureGovBucket(s, "serviceRequests", userId);
    const permits = ensureGovBucket(s, "permits", userId);
    const inspections = ensureGovBucket(s, "inspections", userId);
    const departments = ensureGovBucket(s, "departments", userId);
    const assets = ensureGovBucket(s, "assets", userId);
    const today = Date.now();
    const day = 86400000;
    const openRequests = requests.filter(r => !String(r.status || "").startsWith("closed_"));
    const closed30d = requests.filter((r) => {
      const t = r.closedAt ? new Date(r.closedAt).getTime() : NaN;
      return Number.isFinite(t) && t <= today && (today - t) < 30 * day;
    });
    const resolved = requests.filter((r) => {
      const c = r.closedAt ? new Date(r.closedAt).getTime() : NaN;
      const o = r.createdAt ? new Date(r.createdAt).getTime() : NaN;
      return Number.isFinite(c) && Number.isFinite(o) && c >= o;
    });
    const avgResolutionDays = resolved.length > 0
      ? Math.round((resolved.reduce((sum, r) => sum + (new Date(r.closedAt).getTime() - new Date(r.createdAt).getTime()), 0) / resolved.length / day) * 10) / 10
      : null;
    // Permits by status
    const permitStatusCounts = {};
    for (const p of permits) permitStatusCounts[p.status] = (permitStatusCounts[p.status] || 0) + 1;
    return {
      ok: true,
      result: {
        totalServiceRequests: requests.length,
        openRequests: openRequests.length,
        closed30d: closed30d.length,
        avgResolutionDays,
        permitCount: permits.length,
        permitStatusCounts,
        scheduledInspections: inspections.filter(i => i.status === "scheduled").length,
        departmentCount: departments.length,
        assetCount: assets.length,
        brokenAssets: assets.filter(a => a.condition === "broken" || a.condition === "poor").length,
      },
    };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── Civic dashboard action macros (deterministic; artifact-based) ──────────
  // Real compute over the dashboard artifact's data (the government lens persists
  // permits/cases/projects/budgets/documents in the artifact store). These surface
  // the dashboard buttons that previously hit no macro. Generic <pre>JSON</pre>
  // result panel renders them. No STATE / no network.
  const _arr = (v) => Array.isArray(v) ? v : null;
  const _money = (v) => { const n = gvNum(v); return n !== null && n >= 0 && n <= 1e12 ? Math.round(n * 100) / 100 : null; };
  // AUDIT-23 (+pass 2): shared sensitive-key/value detection for
  // export_record + redaction_review + docket_report (anon-reachable
  // bench actions). Keys are tokenized (camelCase/snake_case) so
  // short classes (pwd/cvv/iban/ein/otp/cell/contact) match without
  // false-positiving look-alikes (contactedAt, cancelledAt, author).
  // Values cover dashed/spaced/undashed SSN, grouped + undashed
  // card numbers, formatted phones, emails, and DOBs (labelled, or
  // unlabelled dates old enough to be a birth date — recent record
  // dates still export).
  // Pass 7: sensitive keys use the same tokenized classifier
  // (gvLabelSensitive) as assignment labels and URL params.
  const gvSensitiveKey = (k) => gvLabelSensitive(k);
  // Alternation order matters: card/SSN consume before phone so one
  // span counts once in redaction_review.
  // AUDIT-23 pass 3: dotted/grouped cards (incl. Diners 4-6-4),
  // 14-19 digit cards, underscore SSN, bare 10-digit + international
  // phones, and known secret-value shapes (Stripe/AWS/Bearer/JWT/
  // GitHub/Slack/Google/private-key/credential-URL) in free text.
  // Pass 4: slash SSN, 13-digit + underscore cards, (555)010-9999
  // phone, ASIA/Basic/glpat-/npm_/ya29. secrets, query-token URLs.
  // Pass 5: sk-ant-/sk-proj- (generic sk-), SG. SendGrid, xapp-,
  // hf_/gsk_/r8_/xai-/pplx-/dop_v1_/shpat_/sq0 keys, IBAN values
  // (compact + spaced groups), and free-text URLs carrying
  // x-api-key/code/otp/jwt/session secret params.
  // Pass 6: labelled assignments (password:/api_key=), Cookie/
  // AccountKey, Slack/Discord/Teams webhook URLs, vendor keys
  // (lin_api_/ntn_/pat…./sbp_/dapi/shpca_), EIN + Medicare MBI
  // values, ETH addresses, generic scheme://user:pass@ URLs,
  // and free-text URLs carrying accessKey/csrf/ticket/etc.
  const GV_SENSITIVE_VALUE_G = /\b(?:password|passwd|pwd|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key|client[-_ ]?secret|auth[-_ ]?token|sessionid|phpsessid|authorization|cookie|set-cookie|accountkey|sharedaccesskey|sharedaccesssignature)["']?\s*[:=]\s*["']?\S+|\b(?:secret|token)\s*[:=]\s*\S+|https?:\/\/(?:hooks\.slack\.com|discord(?:app)?\.com\/api\/webhooks|[^/\s]*\.webhook\.office\.com)\/\S+|\blin_api_[A-Za-z0-9]{8,}|\bntn_[A-Za-z0-9]{8,}|\bpat[A-Za-z0-9]{14,}\.[A-Za-z0-9]{16,}|\bsbp_[A-Za-z0-9]{8,}|\bdapi[A-Za-z0-9]{16,}|\bshp(?:at|ca|pa|ss)_[A-Za-z0-9]{8,}|\b0x[0-9a-f]{40}\b|\b\d{2}-\d{7}\b|\b[1-9][A-Z][A-Z0-9]\d-[A-Z][A-Z0-9]\d-[A-Z]{2}\d{2}\b|\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]*:[^\s/@]+@|\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{8,}|\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|\bwhsec_[A-Za-z0-9_]{8,}|\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bglpat-[A-Za-z0-9_-]{10,}|\bnpm_[A-Za-z0-9]{20,}|\b(?:hf|gsk|r8)_[A-Za-z0-9]{20,}|\b(?:xai|pplx)-[A-Za-z0-9_-]{16,}|\bdop_v1_[a-f0-9]{32,}|\bshpat_[a-f0-9]{16,}|\bsq0(?:atp|csp)-[A-Za-z0-9_-]{10,}|\bxox[baprs]-[A-Za-z0-9-]{10,}|\bxapp-[A-Za-z0-9-]{10,}|\bAIza[A-Za-z0-9_-]{20,}|\bya29\.[A-Za-z0-9_-]{10,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|\bBearer\s+[A-Za-z0-9._~+/=-]{8,}|\bBasic\s+[A-Za-z0-9+/]{12,}={0,2}|-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|https?:\/\/[^\s/@]+(?::[^\s/@]*)?@|https?:\/\/[^\s]*[?&#;][A-Za-z0-9_.-]*(?:token|secret|api[-_]?key|access[-_]?key|signing[-_]?key|master[-_]?key|service[-_]?key|encryption[-_]?key|anon[-_]?key|signature|sig|auth|password|credential|session|phpsessid|jwt|otp|code|csrf|xsrf|ticket|assertion|auth[-_]?code|verification[-_]?code|reset[-_]?code|client[-_]?assertion|saml[-_]?response|magic[-_]?link)[A-Za-z0-9_.-]*=[^\s&;]*|\bfigd_[A-Za-z0-9_-]{16,}|\bGOCSPX-[A-Za-z0-9_-]{16,}|\b1\/\/[A-Za-z0-9_-]{20,}|\bdckr_pat_[A-Za-z0-9_-]{12,}|\bpypi-[A-Za-z0-9_-]{16,}|\bHRKU-[A-Za-z0-9-]{16,}|\bNRAK-[A-Za-z0-9_-]{16,}|\bglsa_[A-Za-z0-9_-]{16,}|\bCFPAT-[A-Za-z0-9_-]{16,}|\b(?:ck|cs)_[A-Za-z0-9]{24,}|\baccess-(?:production|sandbox)-[A-Za-z0-9-]{12,}|A21AA\s?[A-Za-z0-9_-]{20,}|\bdt0c01\.[A-Za-z0-9_-]{16,}|\bsec-c-[A-Za-z0-9-]{16,}|\bsb_secret_[A-Za-z0-9_-]{16,}|\bsecret-token-(?:live|test)-[A-Za-z0-9_-]{8,}|\bsecret_[A-Za-z0-9]{24,}|\bsk_[A-Za-z0-9]{24,}|\bre_[A-Za-z0-9_]{24,}|\bpcsk_[A-Za-z0-9_-]{16,}|\blsv2_pt_[A-Za-z0-9_-]{16,}|\bpscale_tkn_[A-Za-z0-9_-]{12,}|\brnd_[A-Za-z0-9]{24,}|\bnfp_[A-Za-z0-9_-]{24,}|\bfw_[A-Za-z0-9]{24,}|\bcsk-[A-Za-z0-9_-]{20,}|\bsdk-[A-Za-z0-9-]{16,}|\bpk_[A-Za-z0-9]{24,}|\bprivate_[A-Za-z0-9]{20,}|\b[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}|\bkey-[a-f0-9]{32}\b|\bbc1[a-z0-9]{25,}|\b\d{3}[- ]\d{3}[- ]\d{3}\b|\b[A-Z]{2}\d{6}[A-D]\b|\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b|\b[A-Z]{2}\d{2}(?: [A-Z0-9]{4}){2,7}(?: [A-Z0-9]{1,3})?\b|\b\d{4}[- ._]\d{4}[- ._]\d{4}[- ._]\d{1,4}\b|\b\d{4}[- ._]\d{6}[- ._]\d{4,5}\b|\b\d{13,19}\b|\b\d{3}[- ._/]\d{2}[- ._/]\d{4}\b|\b\d{9}\b|[\w.+-]+@[\w-]+\.\w+|\+\d{1,3}(?:[- .]\d{1,4}){2,4}\b|(?:\(\d{3}\)\s*[- .]?|\b\d{3}[- .])\d{3}[- .]\d{4}\b|\bhvs\.[A-Za-z0-9_-]{16,}|\bAGE-SECRET-KEY-1[A-Z0-9]{20,}|\bATCTT3xFfGN0[A-Za-z0-9_-]{16,}|\brzp_(?:live|test)_[A-Za-z0-9]{10,}|\bFLWSECK_(?:TEST|LIVE)-[A-Za-z0-9_-]{16,}|\bsntrys_[A-Za-z0-9_-]{16,}|\bglrt-[A-Za-z0-9_-]{16,}|\bdoo_v1_[A-Za-z0-9_-]{16,}|\bxnd_(?:development|production)_[A-Za-z0-9_-]{16,}|\bpul-[A-Za-z0-9_-]{16,}|\bdp\.[a-z]{2}\.[A-Za-z0-9_-]{16,}|\bphx_[A-Za-z0-9_-]{16,}|\bglc_[A-Za-z0-9_-]{16,}|\bops_eyJ[A-Za-z0-9_-]{16,}|\baccess_token\$(?:production|sandbox)\$[A-Za-z0-9_-]{8,}|\bEAACEdEose0cBA[A-Za-z0-9_-]{16,}|\bapi-(?=[A-Za-z0-9-]*\d)[A-Za-z0-9-]{24,}|\$2[aby]\$\d{2}\$[./A-Za-z0-9]{20,}|\$argon2(?:id|i|d)\$[^\s]{10,}|\$apr1\$[./A-Za-z0-9]+\$[./A-Za-z0-9]{10,}|\$[156]\$(?:rounds=\d+\$)?[./A-Za-z0-9]+\$[./A-Za-z0-9]{16,}|\bsk\.eyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]{8,})?|\b\d{10}\b/gi;
  const GV_MONTHS = "january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec";
  const gvSensitiveDateCount = (text) => {
    let count = 0;
    const dobYearMax = new Date().getFullYear() - 13;
    const labelled = (idx) => /\b(?:dob|date of birth|born|birth)\b[^0-9A-Za-z]{0,20}$/i
      .test(text.slice(Math.max(0, idx - 40), idx));
    const scan = (re, yearOf) => {
      for (const m of text.matchAll(re)) {
        if (labelled(m.index) || yearOf(m) <= dobYearMax) count++;
      }
    };
    scan(/\b(\d{4})-\d{1,2}-\d{1,2}\b/g, (m) => +m[1]);
    scan(/\b\d{1,2}\/\d{1,2}\/(\d{4})\b/g, (m) => +m[1]);
    // AUDIT-23 pass 3: US dashed + slash-ISO (+ dotted) DOBs.
    scan(/\b\d{1,2}-\d{1,2}-(\d{4})\b/g, (m) => +m[1]);
    scan(/\b(\d{4})\/\d{1,2}\/\d{1,2}\b/g, (m) => +m[1]);
    scan(/\b\d{1,2}\.\d{1,2}\.(\d{4})\b/g, (m) => +m[1]);
    scan(/\b(\d{4})\.\d{1,2}\.\d{1,2}\b/g, (m) => +m[1]);
    // AUDIT-23 pass 4: labelled 2-digit-year DOBs (unlabelled recent
    // short dates stay clean) + compact YYYYMMDD (old-year rule).
    scan(/\b\d{1,2}\/\d{1,2}\/\d{2}\b/g, () => 9999);
    scan(/\b\d{1,2}-\d{1,2}-\d{2}\b/g, () => 9999);
    scan(/\b((?:19|20)\d{2})(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\b/g, (m) => +m[1]);
    scan(new RegExp(`\\b(?:${GV_MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "gi"),
      (m) => +m[1]);
    scan(new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${GV_MONTHS})\\.?,?\\s+(\\d{4})\\b`, "gi"),
      (m) => +m[1]);
    return count;
  };
  // Pass 7: labelled assignments in free text are found
  // structurally — any label (camel/snake/kebab/spaced, quoted
  // JSON keys, headers, cookie pairs, prose "password is ...")
  // whose tokens classify sensitive, followed by : / = / is
  // and a value. Benign labels (secretary:, tokenType:,
  // codeName:, author:) classify clean and never count.
  const gvAssignmentCount = (s) => {
    let count = 0;
    // Pass 8 syntax: fullwidth separators fold, zero-width
    // characters strip, escaped quotes (JSON-stringified
    // {\"password\":...}) unescape, backtick-quoted labels
    // count, and prose "the creds are ..." is an assignment.
    const text = String(s).normalize("NFKC")
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/\\(["'`])/g, "$1");
    const re = /(?<![A-Za-z0-9_.-])["'`]?((?:[A-Za-z][A-Za-z0-9_.-]*)(?:[ ][A-Za-z][A-Za-z0-9_.-]*){0,3})["'`]?\s*(:|=|\bis\b|\bare\b)\s*["'`]?([^\s,;&}\]"'`]+)/gi;
    // Pass 9 STRUCTURAL: overlapping scan — an outer label's
    // value span must not swallow a nested assignment
    // (budget: session=…, cookiePolicy: session=…,
    // tokenCount: creds=…). Advancing one character past each
    // match start rescans every inner label=value pair
    // regardless of the outer label or its metadata exemption;
    // benign inner labels (city=Hall, tokenCount=42,
    // sessionCount=3) still classify clean.
    let m;
    while ((m = re.exec(text)) !== null) {
      re.lastIndex = m.index + 1;
      if (/^(?:is|are)$/i.test(m[2]) && m[3].length < 6) continue;
      if (gvLabelSensitive(m[1])) count++;
    }
    return count;
  };
  // Pass 9: common syntax variants, classified through the
  // same shared label classifier (never label enumeration):
  // XML elements, CSV header+row columns, CLI --label value
  // (space and = forms), curl -u/--user user:pass, netrc
  // machine/login/password, multipart form fields, and SQL
  // INSERT column lists. Benign syntax (name/city columns,
  // --env prod, tokenCount anywhere) classifies clean.
  const gvSyntaxCount = (s) => {
    const text = String(s).normalize("NFKC")
      .replace(/[\u200B-\u200D\uFEFF]/g, "");
    let count = 0;
    for (const m of text.matchAll(/<([A-Za-z][\w.-]*)(?:\s[^>]*)?>([^<]+)<\/\1>/g)) {
      if (m[2].trim() && gvLabelSensitive(m[1])) count++;
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i + 1 < lines.length; i++) {
      const delim = lines[i].includes("\t") ? "\t" : ",";
      const head = lines[i].split(delim)
        .map((c) => c.trim().replace(/^["']|["']$/g, ""));
      if (head.length < 2
          || !head.every((c) => /^[A-Za-z][\w .-]*$/.test(c))) continue;
      const row = lines[i + 1].split(delim);
      if (row.length < 2) continue;
      head.forEach((c, j) => {
        if (row[j] && row[j].trim() && gvLabelSensitive(c)) count++;
      });
    }
    for (const m of text.matchAll(/(?:^|\s)--([A-Za-z][\w-]*)(?:=|\s+)([^\s]+)/g)) {
      if (gvLabelSensitive(m[1])) count++;
    }
    if (/(?:^|\s)(?:-u\s*|--user(?:=|\s+))[^\s:]+:[^\s]+/.test(text)) count++;
    if (/\bmachine\s+[^\s]*\.[^\s]*\s+(?:login|account)\s+\S+\s+password\s+\S+/i
        .test(text)) count++;
    for (const m of text.matchAll(
        /content-disposition:\s*form-data;[^\n]*\bname=["']([^"']+)["'][^\n]*(?:\n[^\n]*)?\n\s*\n\s*(\S+)/gi)) {
      if (gvLabelSensitive(m[1])) count++;
    }
    for (const m of text.matchAll(
        /\binsert\s+into\s+[\w."`]+\s*\(([^)]*)\)\s*values\s*\(([^)]*)\)/gi)) {
      const cols = m[1].split(",").map((c) => c.trim().replace(/^[`"[]|[`"\]]$/g, ""));
      const vals = m[2].split(",");
      cols.forEach((c, j) => {
        if (vals[j] && vals[j].trim() && gvLabelSensitive(c)) count++;
      });
    }
    return count;
  };
  // Pass 7: free-text URLs — param names percent-decoded then
  // tokenized with the same classifier (generic *Key params
  // and encoded names like %61ccessKey / accessKey%3Dv).
  const gvFreeTextUrlCount = (s) => {
    let count = 0;
    for (const m of s.matchAll(/https?:\/\/[^\s"'<>]+/gi)) {
      const q = m[0].replace(/[),.;]+$/, "").split(/[?#]/).slice(1).join("&");
      if (!q) continue;
      for (const pair of gvDecodeLabel(q).split(/[&;]/)) {
        if (pair && gvLabelSensitive(pair.split("=")[0])) count++;
      }
    }
    return count;
  };
  const gvSensitiveMatchCount = (text) => {
    const s = String(text ?? "");
    return (s.match(GV_SENSITIVE_VALUE_G) || []).length
      + gvAssignmentCount(s) + gvSyntaxCount(s)
      + gvFreeTextUrlCount(s) + gvSensitiveDateCount(s);
  };
  const gvSensitiveValue = (text) => gvSensitiveMatchCount(text) > 0;
  const gvScrubTitle = (title) => {
    const t = typeof title === "string" && title ? title : "Untitled";
    return gvSensitiveValue(t) ? "Untitled (title withheld — sensitive pattern)" : t;
  };
  // AUDIT-23 pass 3: shared scrub for every projected title and
  // free-text field across the anon bench (docket siblings included).
  const gvBenchTitle = (title, fallback) => {
    const t = typeof title === "string" && title ? title : fallback;
    return gvSensitiveValue(t) ? `${fallback} (withheld — sensitive pattern)` : t;
  };
  const gvScrubText = (v) => (gvSensitiveValue(String(v ?? "")) ? "[withheld]" : v);

  registerLensAction("government", "budget_report", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    const rawLines = d.lineItems ?? d.expenses ?? d.allocations ?? null;
    const lines = rawLines === null ? [] : _arr(rawLines);
    if (lines === null) return { ok: false, error: "line items must be an array" };
    let lineBudget = 0; let lineSpent = 0; const byCategory = {};
    for (const l of lines) {
      if (!l || typeof l !== "object" || Array.isArray(l)) return { ok: false, error: "each line item must be an object" };
      const budgeted = _money(l.budgeted ?? l.amount ?? 0);
      const spentLine = _money(l.spent ?? l.actual ?? l.amount ?? 0);
      if (budgeted === null || spentLine === null) return { ok: false, error: "line amounts must be numbers >= 0" };
      const rawCategory = gvOptText(l.category ?? l.name ?? "general", 120);
      if (!rawCategory) return { ok: false, error: "line category must be text" };
      const category = gvScrubText(rawCategory);
      lineBudget += budgeted; lineSpent += spentLine;
      byCategory[category] = Math.round(((byCategory[category] || 0) + spentLine) * 100) / 100;
    }
    const totalBudget = (d.budget ?? d.totalBudget) !== undefined && (d.budget ?? d.totalBudget) !== null
      ? _money(d.budget ?? d.totalBudget) : Math.round(lineBudget * 100) / 100;
    const spent = lines.length > 0 ? Math.round(lineSpent * 100) / 100
      : ((d.spent ?? d.actualSpent) !== undefined && (d.spent ?? d.actualSpent) !== null
        ? _money(d.spent ?? d.actualSpent) : 0);
    if (totalBudget === null || spent === null) return { ok: false, error: "budget/spent must be numbers >= 0" };
    return { ok: true, result: { entity: gvBenchTitle(artifact.title, "budget"), totalBudget, spent,
      remaining: Math.round((totalBudget - spent) * 100) / 100,
      utilizationPct: totalBudget > 0 ? Math.round((spent / totalBudget) * 1000) / 10 : null,
      lineCount: lines.length, byCategory } };
  });

  registerLensAction("government", "citizen_impact_report", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    const rawAffected = d.affectedPopulation ?? d.population ?? d.citizensImpacted ?? null;
    const affected = rawAffected === null ? null : gvInt(rawAffected);
    if (rawAffected !== null && (affected === null || affected < 0)) {
      return { ok: false, error: "affected population must be a whole number >= 0" };
    }
    const rawAreas = d.impactAreas ?? d.areas ?? d.neighborhoods ?? [];
    if (!Array.isArray(rawAreas)) return { ok: false, error: "impact areas must be an array" };
    const areas = [];
    for (const a of rawAreas) {
      const name = gvText(typeof a === "string" ? a : a?.name, 160);
      if (!name) return { ok: false, error: "each impact area needs a name" };
      areas.push(gvScrubText(name));
    }
    if (d.citizenImpact !== undefined && typeof d.citizenImpact !== "string") {
      return { ok: false, error: "citizen impact narrative must be text" };
    }
    const rawNarrative = typeof d.citizenImpact === "string" ? d.citizenImpact.trim() : "";
    const narrative = rawNarrative ? gvScrubText(rawNarrative) : "";
    let severity;
    if (d.severity !== undefined && d.severity !== null && d.severity !== "") {
      severity = typeof d.severity === "string" ? d.severity.trim().toLowerCase() : "bogus";
      if (!["low", "moderate", "high"].includes(severity)) {
        return { ok: false, error: "severity must be low, moderate or high" };
      }
    } else {
      severity = affected === null ? "unspecified" : affected > 10000 ? "high" : affected > 1000 ? "moderate" : "low";
    }
    const summary = affected !== null
      ? `${gvBenchTitle(artifact.title, "This action")} affects ~${affected.toLocaleString()} resident(s) across ${areas.length} area(s) [${severity}].`
      : narrative
        ? `${gvBenchTitle(artifact.title, "This action")}: ${narrative}`
        : `${gvBenchTitle(artifact.title, "This action")} — no impact data recorded.`;
    return { ok: true, result: { subject: gvBenchTitle(artifact.title, "initiative"),
      affectedPopulation: affected, impactAreas: areas, areaCount: areas.length,
      severity, narrativeImpact: narrative || null, summary } };
  });

  registerLensAction("government", "compliance_check", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    const rawReqs = d.requirements ?? d.checklist ?? d.codes ?? [];
    if (!Array.isArray(rawReqs)) return { ok: false, error: "requirements must be an array" };
    const reqs = [];
    for (const r of rawReqs) {
      if (!r || typeof r !== "object" || Array.isArray(r)) return { ok: false, error: "each requirement must be an object" };
      const name = gvText(r.name ?? r.code, 200);
      if (!name) return { ok: false, error: "each requirement needs a name or code" };
      if (r.met !== undefined && typeof r.met !== "boolean") return { ok: false, error: "requirement met must be true or false" };
      if (r.compliant !== undefined && typeof r.compliant !== "boolean") return { ok: false, error: "requirement compliant must be true or false" };
      if (r.status !== undefined && !["met", "unmet", "pending"].includes(r.status)) {
        return { ok: false, error: "requirement status must be met, unmet or pending" };
      }
      reqs.push({ name, met: r.met === true || r.status === "met" || r.compliant === true });
    }
    if (reqs.length === 0) {
      return { ok: true, result: { subject: gvBenchTitle(artifact.title, "item"), requirementCount: 0, metCount: 0,
        violations: [], compliancePct: null, compliant: null, verdict: "unchecked",
        note: "No structured compliance checklist recorded for this item." } };
    }
    const met = reqs.filter((r) => r.met);
    const violations = reqs.filter((r) => !r.met).map((r) => gvScrubText(r.name));
    const score = Math.round((met.length / reqs.length) * 100);
    return { ok: true, result: { subject: gvBenchTitle(artifact.title, "item"), requirementCount: reqs.length,
      metCount: met.length, violations, compliancePct: score, compliant: violations.length === 0,
      verdict: score === 100 ? "compliant" : score >= 80 ? "minor_issues" : "non_compliant",
      basis: "Counts your recorded checklist only — not an official compliance ruling." } };
  });

  registerLensAction("government", "docket_report", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    const rawHearings = d.hearings ?? d.events ?? [];
    if (!Array.isArray(rawHearings)) return { ok: false, error: "hearings must be an array" };
    const hearings = [];
    for (const h of rawHearings) {
      if (!h || typeof h !== "object" || Array.isArray(h)) return { ok: false, error: "each hearing must be an object" };
      const date = gvIso(h.date);
      if (!date) return { ok: false, error: "each hearing date must be a valid ISO calendar date" };
      // AUDIT-23: allowlist projection — nested secrets/contact
      // fields on a hearing never travel to anon callers.
      const hearing = { date };
      for (const k of ["type", "title", "location", "courtroom", "status"]) {
        const v = gvOptText(h[k] ?? "", 200);
        if (v === null) return { ok: false, error: `hearing ${k} must be text` };
        // AUDIT-23 pass 2: projected free-text carrying a sensitive
        // value (email/SSN/phone in a hearing title) never travels.
        if (v && !gvSensitiveValue(v)) hearing[k] = v;
        else if (v) hearing[k] = "[withheld]";
      }
      hearings.push(hearing);
    }
    hearings.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const rawParties = d.parties ?? [];
    if (!Array.isArray(rawParties)) return { ok: false, error: "parties must be an array" };
    const parties = [];
    for (const party of rawParties) {
      const name = gvText(typeof party === "string" ? party : party?.name, 200);
      if (!name) return { ok: false, error: "each party needs a name" };
      parties.push(gvSensitiveValue(name) ? "[withheld]" : name);
    }
    const rawStatus = gvOptText(d.status ?? (hearings.length ? "active" : "filed"), 80);
    if (!rawStatus) return { ok: false, error: "status must be text" };
    const status = gvSensitiveValue(rawStatus) ? "[withheld]" : rawStatus;
    const rawCaseId = gvOptText(d.caseId ?? "", 120);
    if (rawCaseId === null) return { ok: false, error: "caseId must be text" };
    const caseId = rawCaseId && !gvSensitiveValue(rawCaseId) ? rawCaseId : "";
    const upcoming = hearings.filter((h) => new Date(h.date).getTime() >= Date.now());
    return { ok: true, result: { caseId: caseId || gvScrubTitle(artifact.title) || "case", status,
      hearingCount: hearings.length, nextHearing: upcoming[0]?.date || null,
      parties, hearings: hearings.slice(0, 20) } };
  });

  registerLensAction("government", "export_record", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    // AUDIT-23 pass 2: the title itself is scrubbed (SSN/email in a
    // title exported verbatim before), and recordId never derives
    // from a sensitive id/title.
    const title = gvScrubTitle(artifact.title);
    const idSource = artifact.id && !gvSensitiveValue(String(artifact.id))
      ? String(artifact.id) : "rec";
    const recordId = `REC-${idSource.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase()}`;
    const fields = [];
    let withheld = title !== (artifact.title || "Untitled") ? 1 : 0;
    for (const [k, v] of Object.entries(d)) {
      if (typeof v === "object" && v !== null) continue;
      // AUDIT-23 pass 4: a sensitive value as the key NAME itself
      // (party@example.com: x) is withheld like a sensitive value.
      if (gvSensitiveKey(k) || gvSensitiveValue(k) || gvSensitiveValue(String(v))) {
        withheld++; continue;
      }
      fields.push(`${k}: ${v}`);
    }
    const recordType = artifact.type && !gvSensitiveValue(String(artifact.type))
      ? artifact.type : "record";
    return { ok: true, result: { recordId, recordType,
      title, format: "text", fieldCount: fields.length,
      withheldSensitiveFields: withheld,
      content: [`PRACTICE RECORD  ${recordId} — practice copy, not an official record`,
        `Title: ${title}`, ...fields,
        ...(withheld ? [`(${withheld} sensitive field(s) withheld)`] : [])].join("\n"),
      exportedAt: new Date().toISOString() } };
  });

  registerLensAction("government", "fee_collection_status", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    const rawFees = d.fees ?? d.charges ?? null;
    const fees = rawFees === null ? [] : _arr(rawFees);
    if (fees === null) return { ok: false, error: "fees must be an array" };
    if (fees.length === 0 && (d.feesCollected !== undefined && d.feesCollected !== null
        || d.feesOwed !== undefined && d.feesOwed !== null)) {
      const collected = _money(d.feesCollected ?? 0);
      const owed = _money(d.feesOwed ?? 0);
      if (collected === null || owed === null) return { ok: false, error: "fees collected/owed must be numbers >= 0" };
      const totalDue = Math.round((collected + owed) * 100) / 100;
      return { ok: true, result: { account: gvBenchTitle(artifact.title, "account"), feeCount: null, totalDue,
        collected, outstanding: owed,
        collectionRatePct: totalDue > 0 ? Math.round((collected / totalDue) * 1000) / 10 : null,
        status: totalDue === 0 ? "no_fees_on_record" : owed <= 0 ? "paid_in_full" : collected > 0 ? "partial" : "unpaid" } };
    }
    if (fees.length === 0) {
      return { ok: true, result: { account: gvBenchTitle(artifact.title, "account"), feeCount: 0, totalDue: 0,
        collected: 0, outstanding: 0, collectionRatePct: null, status: "no_fees_on_record" } };
    }
    let totalDue = 0; let collected = 0;
    for (const f of fees) {
      if (!f || typeof f !== "object" || Array.isArray(f)) return { ok: false, error: "each fee must be an object" };
      const amount = _money(f.amount ?? f.due);
      const paid = f.paid !== undefined && f.paid !== null ? _money(f.paid)
        : (f.status === "paid" ? amount : 0);
      if (amount === null || paid === null) return { ok: false, error: "fee amounts must be numbers >= 0" };
      if (f.status !== undefined && !["paid", "unpaid", "pending"].includes(f.status)) {
        return { ok: false, error: "fee status must be paid, unpaid or pending" };
      }
      totalDue += amount; collected += paid;
    }
    totalDue = Math.round(totalDue * 100) / 100; collected = Math.round(collected * 100) / 100;
    return { ok: true, result: { account: gvBenchTitle(artifact.title, "account"), feeCount: fees.length,
      totalDue, collected, outstanding: Math.round((totalDue - collected) * 100) / 100,
      collectionRatePct: totalDue > 0 ? Math.round((collected / totalDue) * 1000) / 10 : null,
      status: totalDue === 0 ? "no_fees_on_record" : collected > totalDue ? "overpaid"
        : collected >= totalDue ? "paid_in_full" : collected > 0 ? "partial" : "unpaid" } };
  });

  registerLensAction("government", "fine_calculation", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    const rawBase = d.baseFine ?? d.fineAmount ?? null;
    const base = rawBase === null ? null : _money(rawBase);
    if (base === null || base <= 0) return { ok: false, error: "base fine is required and must be a number > 0" };
    const rawViolations = d.violationCount ?? (Array.isArray(d.violations) ? d.violations.length : null);
    const violations = rawViolations === null ? null : gvInt(rawViolations);
    if (violations === null || violations < 1) {
      return { ok: false, error: "violation count is required and must be a whole number >= 1" };
    }
    const daysPast = gvInt(d.daysPastDue ?? d.daysLate ?? 0);
    if (daysPast === null || daysPast < 0) return { ok: false, error: "days past due must be a whole number >= 0" };
    const lateRate = gvNum(d.lateFeeRate ?? 0.02);
    if (lateRate === null || lateRate < 0 || lateRate > 1) {
      return { ok: false, error: "late fee rate must be a number between 0 and 1" };
    }
    const lateFee = Math.round(base * lateRate * daysPast * 100) / 100;
    const total = Math.round((base * violations + lateFee) * 100) / 100;
    return { ok: true, result: { subject: gvBenchTitle(artifact.title, "violation"), baseFine: base,
      violationCount: violations, daysPastDue: daysPast, lateFee, total,
      breakdown: `${violations}×$${base} base + $${lateFee} late (${daysPast}d) = $${total}`,
      basis: "Arithmetic on your recorded inputs only — not an official fine assessment." } };
  });

  registerLensAction("government", "milestone_update", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    const rawMilestones = d.milestones ?? d.phases ?? [];
    if (!Array.isArray(rawMilestones)) return { ok: false, error: "milestones must be an array" };
    const milestones = [];
    for (const m of rawMilestones) {
      const name = gvText(typeof m === "string" ? m : m?.name, 200);
      if (!name) return { ok: false, error: "each milestone needs a name" };
      milestones.push(gvScrubText(name));
    }
    const cur = gvInt(d.currentMilestone ?? d.completedMilestones ?? 0);
    if (cur === null || cur < 0 || cur > milestones.length) {
      return { ok: false, error: "current milestone must be a whole number within the milestone list" };
    }
    const next = Math.min(milestones.length, cur + 1);
    const complete = milestones.length > 0 && next >= milestones.length;
    return { ok: true, result: { project: gvBenchTitle(artifact.title, "project"),
      currentMilestone: milestones.length ? next : 0, totalMilestones: milestones.length,
      currentName: milestones.length ? milestones[next - 1] : null,
      status: complete ? "complete" : milestones.length ? "in_progress" : "no_milestones",
      percentComplete: milestones.length ? Math.round((next / milestones.length) * 100) : null } };
  });

  registerLensAction("government", "permit_fee_estimate", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    const rawValuation = d.valuation ?? d.projectValue ?? null;
    const valuation = rawValuation === null ? 0 : _money(rawValuation);
    if (valuation === null) return { ok: false, error: "valuation must be a number >= 0" };
    const rawType = d.permitType ?? d.type ?? "general";
    const type = typeof rawType === "string" ? rawType.trim().toLowerCase() : "";
    const baseFees = { building: 250, electrical: 120, plumbing: 110, mechanical: 130, demolition: 200, general: 100 };
    if (!(type in baseFees)) {
      return { ok: false, error: "permit type must be building, electrical, plumbing, mechanical, demolition or general" };
    }
    const baseFee = baseFees[type];
    const valuationFee = Math.round(valuation * 0.005 * 100) / 100;
    const planReview = Math.round(baseFee * 0.65 * 100) / 100;
    const total = Math.round((baseFee + valuationFee + planReview) * 100) / 100;
    return { ok: true, result: { permitType: type, valuation, baseFee, valuationFee,
      planReviewFee: planReview, totalEstimate: total,
      breakdown: `base $${baseFee} + valuation $${valuationFee} + plan review $${planReview} = $${total}`,
      basis: "Illustrative estimate only — not an official fee quote." } };
  });

  registerLensAction("government", "permit_inspection_schedule", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    const rawStage = d.stage ?? d.lastInspection ?? "none";
    const stage = typeof rawStage === "string" ? rawStage.trim().toLowerCase() : "";
    const sequence = ["footing", "foundation", "framing", "rough_in", "insulation", "final"];
    if (stage !== "none" && !sequence.includes(stage)) {
      return { ok: false, error: `stage must be none or one of: ${sequence.join(", ")}` };
    }
    const idx = sequence.indexOf(stage);
    const nextStage = idx + 1 < sequence.length ? sequence[idx + 1] : null;
    const proposedDate = nextStage
      ? new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) : null;
    return { ok: true, result: { permit: gvBenchTitle(artifact.title, "permit"), currentStage: stage,
      nextInspection: nextStage, proposedDate,
      inspectionId: nextStage ? `INSP-${Date.now().toString(36).toUpperCase()}` : null,
      remainingStages: sequence.slice(idx + 1),
      status: nextStage ? "next_stage_proposed" : "sequence_complete",
      basis: "Proposed next stage only — no inspector is scheduled from here." } };
  });

  registerLensAction("government", "redaction_review", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    for (const k of ["content", "body", "description", "reviewNotes", "notes", "redactionNotes"]) {
      if (d[k] === undefined || d[k] === null || d[k] === "") continue;
      if (typeof d[k] !== "string") return { ok: false, error: `${k} must be text` };
    }
    // AUDIT-23 pass 2: recurse nested keys and scan every string
    // field (summary/title/arrays included) — a "clean" verdict on
    // nested {apiSecret} or phone/card/spaced-SSN was false
    // assurance. Values under sensitive keys are flagged once as
    // fields, not double-counted as inline matches.
    const fields = [];
    const textParts = [];
    // Pass 8: a supplied numeric/boolean field was reviewed
    // (its key classified, no text to scan) — clean, not
    // "unchecked". Only a truly empty record is unchecked.
    let supplied = 0;
    const seen = new Set();
    const walk = (value, path, depth) => {
      if (depth > 8 || value === null || value === undefined) return;
      if (typeof value === "string") {
        if (value) { textParts.push(value); supplied++; }
        return;
      }
      if (typeof value !== "object") { supplied++; return; }
      if (typeof value !== "object" || seen.has(value)) return;
      seen.add(value);
      if (Array.isArray(value)) {
        value.forEach((item, i) => walk(item, `${path}[${i}]`, depth + 1));
        return;
      }
      for (const [k, v] of Object.entries(value)) {
        // AUDIT-23 pass 4: sensitive key-NAME values flag once and
        // the reported path never echoes the sensitive key itself.
        if (gvSensitiveValue(k)) {
          fields.push(path ? `${path}.[withheld-key]` : "[withheld-key]"); continue;
        }
        const childPath = path ? `${path}.${k}` : k;
        if (gvSensitiveKey(k)) { fields.push(childPath); continue; }
        walk(v, childPath, depth + 1);
      }
    };
    walk(d, "", 0);
    const titleMatches = gvSensitiveMatchCount(artifact.title || "");
    const document = gvScrubTitle(artifact.title);
    if (supplied === 0 && fields.length === 0 && titleMatches === 0) {
      return { ok: true, result: { document, sensitiveFields: [],
        inlinePiiMatches: 0, redactionCount: 0, status: "unchecked",
        recommendation: "No record text was supplied to review — not cleared for release." } };
    }
    const inlineMatches = textParts.reduce(
      (sum, part) => sum + gvSensitiveMatchCount(part), titleMatches);
    const flags = fields.length + inlineMatches;
    return { ok: true, result: { document, sensitiveFields: fields,
      inlinePiiMatches: inlineMatches, redactionCount: flags,
      status: flags === 0 ? "clean" : "needs_redaction",
      recommendation: flags === 0
        ? "No sensitive fields or inline PII patterns found in the supplied text. Human review still applies before release."
        : `Redact ${flags} item(s) before release.` } };
  });

  registerLensAction("government", "schedule_hearing", (ctx, artifact, _p = {}) => {
    const d = artifact.data || {};
    const rawType = d.caseType ?? d.type ?? "general";
    if (typeof rawType !== "string" || !rawType.trim()) return { ok: false, error: "case type must be text" };
    const caseType = rawType.trim().toLowerCase();
    const leadTable = { criminal: 21, civil: 30, traffic: 14, zoning: 45, appeal: 60, general: 28 };
    const leadDays = leadTable[caseType] ?? leadTable[caseType.split(/[\s-]/)[0]];
    if (leadDays === undefined) {
      return { ok: false, error: "case type must be criminal, civil, traffic, zoning, appeal or general" };
    }
    const rawParties = d.parties ?? null;
    let parties = [];
    if (Array.isArray(rawParties) && rawParties.length > 0) {
      for (const party of rawParties) {
        const name = gvText(typeof party === "string" ? party : party?.name, 200);
        if (!name) return { ok: false, error: "each party needs a name" };
        parties.push(gvScrubText(name));
      }
    } else if (rawParties !== null && !Array.isArray(rawParties)) {
      return { ok: false, error: "parties must be an array" };
    } else {
      for (const v of [d.plaintiff, d.defendant]) {
        if (v === undefined || v === null || v === "") continue;
        const name = gvText(v, 200);
        if (!name) return { ok: false, error: "party names must be text" };
        parties.push(gvScrubText(name));
      }
    }
    const rawLocation = gvOptText(d.courtroom ?? d.location ?? "Courtroom TBD", 200);
    if (!rawLocation) return { ok: false, error: "location must be text" };
    const location = gvScrubText(rawLocation);
    const date = new Date(Date.now() + leadDays * 86400000).toISOString().slice(0, 10);
    return { ok: true, result: { caseType, hearingId: `HRG-${Date.now().toString(36).toUpperCase()}`,
      proposedDate: date, leadTimeDays: leadDays, location, parties,
      basis: "Proposed date from illustrative lead time only — no hearing is scheduled or filed here." } };
  });

  // ── Town Clerk's Vault (approved concept, 2026-12-22) ──
  // Practice register over the actor's own civic records. Nothing
  // here is filed with any agency; stamps derive from real record
  // status, counts reconcile to the register, export strips
  // contact/payment secrets, import dedupes by natural key.
  const VAULT_SANDBOX_NOTE = "Practice space — not an official government site. Nothing here is filed with any agency. Records are practice copies in your Concord account; review and send anything real yourself on the official site.";
  function vaultSections(ctx) {
    const s = ensureGovState(); if (!s) return null;
    const userId = govActor(ctx);
    const foiaState = getGovState();
    // Allowlist projection: legacy/imported rows may carry contact,
    // payment or arbitrary extra fields — none travel to board/export.
    // AUDIT-23 deep scrub: pick copies scalars only (a legacy object
    // parked in a scalar field never travels), and every nested
    // array is projected field-by-field below.
    const pick = (row, keys) => {
      const out = {};
      for (const k of keys) {
        const v = row ? row[k] : undefined;
        if (v === null || ["string", "number", "boolean"].includes(typeof v)) out[k] = v;
      }
      return out;
    };
    const pStr = (v, max) => (typeof v === "string" && v.length <= max ? v : undefined);
    const pObj = (row, spec) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) return null;
      const out = {};
      for (const [k, max] of Object.entries(spec)) {
        const v = pStr(row[k], max);
        if (v !== undefined) out[k] = v;
      }
      return Object.keys(out).length ? out : null;
    };
    const pList = (v, proj) => (Array.isArray(v) ? v.map(proj).filter(Boolean) : []);
    const departments = ensureGovBucket(s, "departments", userId)
      .map((d) => ({ ...pick(d, ["id", "name", "shortCode", "head", "createdAt"]),
        categories: [...new Set(pList(d?.categories,
          (c) => (SR_CATEGORIES.includes(c) ? c : null)))] }));
    const serviceRequests = ensureGovBucket(s, "serviceRequests", userId)
      .map((r) => ({ ...pick(r, ["id", "referenceNumber", "category", "description", "lat", "lng",
          "address", "assignedDepartmentId", "assignedDepartmentName", "status", "priority",
          "createdAt", "closedAt", "resolution"]),
        updates: pList(r?.updates, (u) => pObj(u,
          { kind: 80, note: 1000, departmentId: 120, departmentName: 160, at: 40 })) }));
    const permits = ensureGovBucket(s, "permits", userId)
      .map((r) => ({ ...pick(r, ["id", "recordNumber", "kind", "description", "applicantName",
          "siteAddress", "feeUsd", "paid", "paidAt", "paymentMethod", "status",
          "submittedAt", "approvedAt", "issuedAt", "expiresAt", "deniedAt", "denialReason", "cancelledAt"]),
        inspectionIds: pList(r?.inspectionIds, (i) => pStr(i, 120) || null) }));
    const documents = ensureGovBucket(s, "documents", userId).map((d) => ({
      ...pick(d, ["id", "title", "category", "bodyText", "requiresSignature", "publishedAt"]),
      // AUDIT-23 pass 2: legacy javascript: URLs never travel to
      // board/export — http(s) only, else blank.
      fileUrl: gvHttpUrl(d?.fileUrl) || "",
      signatures: pList(d?.signatures, (sig) => pObj(sig,
        { signerName: 160, signedAt: 40, fingerprint: 40 })),
    }));
    const payments = ensureGovBucket(s, "payments", userId).map((pay) => pick(pay,
      ["id", "kind", "refId", "amountUsd", "description", "status", "createdAt", "receiptNumber"]));
    const notifications = ensureGovBucket(s, "notifications", userId)
      .map((n) => pick(n, ["id", "kind", "subjectKind", "subjectId", "message", "channel", "read", "createdAt"]));
    return {
      state: s, userId, departments, serviceRequests, permits, documents, payments, notifications,
      routingRules: ensureGovBucket(s, "routingRules", userId)
        .map((r) => pick(r, ["id", "category", "departmentId", "departmentName", "createdAt"])),
      inspections: ensureGovBucket(s, "inspections", userId)
        .map((i) => pick(i, ["id", "permitId", "kind", "date", "inspectorName", "timeSlot",
          "status", "result", "notes", "createdAt", "completedAt"])),
      assets: ensureGovBucket(s, "assets", userId)
        .map((a) => ({ ...pick(a, ["id", "kind", "label", "lat", "lng", "installedAt",
            "lastInspectedAt", "condition", "addedAt"]),
          maintenanceLog: pList(a?.maintenanceLog, (m) => {
            const entry = pObj(m, { id: 120, work: 1000, crew: 160, at: 40 });
            if (!entry) return null;
            if (["good", "fair", "poor", "broken"].includes(m.condition)) {
              entry.condition = m.condition;
            }
            return entry;
          }) })),
      fines: ensureGovBucket(s, "fines", userId)
        .map((f) => pick(f, ["id", "payerName", "reason", "amountUsd", "caseNumber",
          "paid", "paidAt", "issuedAt"])),
      meetings: ensureGovBucket(s, "meetings", userId)
        .map((m) => ({ ...pick(m, ["id", "title", "body", "scheduledAt", "location",
            "minutes", "status", "createdAt", "minutesPublishedAt"]),
          virtualUrl: gvHttpUrl(m?.virtualUrl) || "",
          // AUDIT-23 pass 3+4: agenda scheme strings (incl.
          // tab-obfuscated/spaced) and credential/secret-query
          // URLs are withheld in board/export.
          agenda: pList(m?.agenda, (a) => {
            const item = pStr(a, 500);
            return item ? gvAgendaItem(item) : null;
          }).slice(0, 50) })),
      advocacy: ensureGovBucket(s, "advocacyActions", userId)
        .map((a) => pick(a, ["id", "billId", "billTitle", "stance", "channel", "message",
          "representative", "bioguideId", "contactedAt"])),
      foia: (foiaState?.foiaRequests?.get(userId) || [])
        .map((f) => pick(f, ["id", "agency", "subject", "body", "submittedAt", "status"])),
    };
  }
  function vaultRegister(sec) {
    const entries = [];
    const push = (e) => entries.push({ overdue: false, flag: null, closedAt: null, ...e });
    for (const r of sec.serviceRequests) {
      const stamp = r.status === "submitted" ? "Received"
        : r.status === "needs_more_info" ? "Waiting on you"
        : String(r.status).startsWith("closed_") ? "Closed" : "In review";
      push({ id: r.id, kind: "service_request", recordNo: r.referenceNumber || r.id,
        title: r.description, subtitle: `311 · ${String(r.category).replace(/_/g, " ")}${r.address ? ` · ${r.address}` : ""}`,
        rawStatus: r.status, stamp, date: r.createdAt, closedAt: r.closedAt || null,
        detail: `${r.priority} priority${r.assignedDepartmentName ? ` · assigned to ${r.assignedDepartmentName}` : " · unassigned"} · practice copy, not filed with city/county 311` });
    }
    for (const p of sec.permits) {
      const stamp = ["denied", "cancelled", "issued"].includes(p.status) ? "Closed"
        : p.status === "applied" && !p.paid ? "Waiting on you"
        : p.status === "applied" ? "Received" : "In review";
      const expired = p.status === "issued" && p.expiresAt && new Date(p.expiresAt).getTime() < Date.now();
      push({ id: p.id, kind: "permit", recordNo: p.recordNumber || p.id,
        title: p.description || `${p.kind} permit`,
        subtitle: `Permit · ${p.kind}${p.siteAddress ? ` · ${p.siteAddress}` : ""}`,
        rawStatus: p.status, stamp, date: p.submittedAt,
        closedAt: p.issuedAt || p.deniedAt || p.cancelledAt || null,
        overdue: Boolean(expired), flag: expired ? "Expired" : null,
        detail: `Fee $${Number(p.feeUsd || 0).toFixed(2)} · ${p.paid ? `offline fee recorded${p.paymentMethod ? ` (${p.paymentMethod})` : ""}` : "fee not recorded"}${p.denialReason ? ` · denied: ${p.denialReason}` : ""}${p.expiresAt ? ` · expires ${String(p.expiresAt).slice(0, 10)}` : ""} · practice copy, not a real permit` });
    }
    for (const f of sec.foia) {
      push({ id: f.id, kind: "foia", recordNo: `FOIA-${String(f.id).slice(-6).toUpperCase()}`,
        title: f.subject, subtitle: `FOIA draft · ${f.agency} · draft, not sent`,
        rawStatus: f.status || "draft", stamp: "Waiting on you", date: f.submittedAt,
        detail: "Draft practice copy — not filed with the agency. Review and send it yourself through the agency's official channel." });
    }
    for (const i of sec.inspections) {
      const permit = sec.permits.find((p) => p.id === i.permitId);
      const past = i.date && new Date(`${i.date}T23:59:59`).getTime() < Date.now();
      const overdue = i.status === "scheduled" && Boolean(past);
      push({ id: i.id, kind: "inspection", recordNo: `INSP-${String(i.id).slice(-6).toUpperCase()}`,
        title: `${i.kind} inspection${permit ? ` — ${permit.recordNumber}` : ""}`,
        subtitle: `Inspection · ${i.date} ${i.timeSlot || ""}${i.inspectorName ? ` · ${i.inspectorName}` : ""}`,
        rawStatus: i.status, stamp: i.status === "completed" ? "Closed" : "In review",
        date: i.createdAt, closedAt: i.completedAt || null, overdue,
        flag: overdue ? "Overdue — inspection date passed" : i.result === "fail" ? "Failed inspection" : null,
        detail: i.status === "completed" ? `Result: ${i.result}${i.notes ? ` · ${i.notes}` : ""}` : "Scheduled practice inspection; no inspector is dispatched from here." });
    }
    for (const f of sec.fines) {
      push({ id: f.id, kind: "fine", recordNo: f.caseNumber || f.id,
        title: f.reason, subtitle: `Fine · ${f.payerName}`,
        rawStatus: f.paid ? "paid" : "unpaid", stamp: f.paid ? "Closed" : "Waiting on you",
        date: f.issuedAt, closedAt: f.paidAt || null,
        detail: `$${Number(f.amountUsd || 0).toFixed(2)} practice fine record — payments are not open here; nothing is owed to Concord.` });
    }
    for (const m of sec.meetings) {
      push({ id: m.id, kind: "meeting", recordNo: `MTG-${String(m.id).slice(-6).toUpperCase()}`,
        title: m.title, subtitle: `Meeting · ${String(m.body).replace(/_/g, " ")}${m.location ? ` · ${m.location}` : ""}`,
        rawStatus: m.status, stamp: m.status === "minutes_published" ? "Closed" : "In review",
        date: m.scheduledAt, closedAt: m.minutesPublishedAt || null,
        detail: `${(m.agenda || []).length} agenda item(s)${m.status === "minutes_published" ? " · minutes published in this practice register" : m.minutes ? " · draft minutes text, not published" : " · no minutes yet"} · practice calendar copy` });
    }
    for (const d of sec.documents) {
      const signed = (d.signatures || []).length > 0;
      push({ id: d.id, kind: "document", recordNo: `DOC-${String(d.id).slice(-6).toUpperCase()}`,
        title: d.title, subtitle: `Document · ${String(d.category).replace(/_/g, " ")}`,
        rawStatus: signed ? "signed" : d.requiresSignature ? "awaiting_signature" : "published",
        stamp: signed ? "Closed" : d.requiresSignature ? "Waiting on you" : "Received",
        date: d.publishedAt, closedAt: signed ? d.signatures[d.signatures.length - 1].signedAt : null,
        detail: `${(d.signatures || []).length} practice signature(s) recorded with tamper-evident fingerprint — not a legal e-signature service.` });
    }
    entries.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    return entries;
  }
  function vaultBoard(ctx) {
    const userId = govActor(ctx);
    if (!actorId(ctx)) {
      return { viewer: { signedIn: false }, sandboxNote: VAULT_SANDBOX_NOTE, register: [],
        queue: { received: 0, inReview: 0, waiting: 0, closed: 0, closedThisWeek: 0, total: 0 },
        counts: { register: 0, serviceRequests: 0, permits: 0, foia: 0, inspections: 0, fines: 0,
          meetings: 0, documents: 0, departments: 0, assets: 0, advocacy: 0, notifications: 0, unreadNotifications: 0 },
        books: { foia: 0, advocacy: 0, requests311: 0, permits: 0, caseFiles: 0, documents: 0 },
        departments: [], routingRules: [], serviceRequests: [], permits: [], inspections: [],
        assets: [], fines: [], payments: [], meetings: [], advocacy: [], documents: [],
        notifications: [], foia: [], registration: null };
    }
    const sec = vaultSections(ctx);
    if (!sec) return null;
    const register = vaultRegister(sec);
    const weekAgo = Date.now() - 7 * 86400000;
    const queue = {
      received: register.filter((e) => e.stamp === "Received").length,
      inReview: register.filter((e) => e.stamp === "In review").length,
      waiting: register.filter((e) => e.stamp === "Waiting on you").length,
      closed: register.filter((e) => e.stamp === "Closed").length,
      closedThisWeek: register.filter((e) => e.stamp === "Closed" && e.closedAt
        && new Date(e.closedAt).getTime() >= weekAgo).length,
      total: register.length,
    };
    const reg = sec.state.voterRegistrations instanceof Map
      ? sec.state.voterRegistrations.get(userId) : null;
    return {
      viewer: { signedIn: true }, sandboxNote: VAULT_SANDBOX_NOTE, register, queue,
      counts: { register: register.length, serviceRequests: sec.serviceRequests.length,
        permits: sec.permits.length, foia: sec.foia.length, inspections: sec.inspections.length,
        fines: sec.fines.length, meetings: sec.meetings.length, documents: sec.documents.length,
        departments: sec.departments.length, assets: sec.assets.length,
        advocacy: sec.advocacy.length, notifications: sec.notifications.length,
        unreadNotifications: sec.notifications.filter((n) => !n.read).length },
      books: { foia: sec.foia.length, advocacy: sec.advocacy.length,
        requests311: sec.serviceRequests.length, permits: sec.permits.length,
        caseFiles: register.length, documents: sec.documents.length },
      departments: sec.departments, routingRules: sec.routingRules,
      serviceRequests: sec.serviceRequests, permits: sec.permits,
      inspections: sec.inspections, assets: sec.assets, fines: sec.fines,
      payments: sec.payments, meetings: sec.meetings, advocacy: sec.advocacy,
      documents: sec.documents, notifications: sec.notifications, foia: sec.foia,
      registration: reg ? { status: reg.status, stateCode: reg.stateCode,
        submittedAt: reg.submittedAt, mailInRequested: Boolean(reg.mailInRequested) } : null,
    };
  }
  registerLensAction("government", "vault-board", (ctx) => {
    const board = vaultBoard(ctx);
    if (!board) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: board };
  });
  registerLensAction("government", "vault-export", (ctx) => {
    const board = vaultBoard(ctx);
    if (!board) return { ok: false, error: "STATE unavailable" };
    if (!board.viewer.signedIn) return { ok: false, error: "Sign in to export your practice register." };
    const payload = {
      kind: "concord-townclerk-vault", version: 1, exportedAt: new Date().toISOString(),
      provenance: "Practice-copy register exported from Concord Government (Town Clerk's Vault). Nothing in this file was filed with any agency — not filed, practice copy only; contact details, dates of birth and payment secrets are stripped.",
      counts: board.counts, queue: board.queue,
      records: { departments: board.departments, routingRules: board.routingRules,
        serviceRequests: board.serviceRequests, permits: board.permits,
        inspections: board.inspections, assets: board.assets, fines: board.fines,
        meetings: board.meetings, advocacy: board.advocacy, documents: board.documents,
        foia: board.foia },
    };
    return { ok: true, result: { filename: "town-clerk-vault.json",
      content: JSON.stringify(payload),
      note: "Vault export ready — practice copies only, nothing filed, secrets stripped." } };
  });
  registerLensAction("government", "vault-import", (ctx, _a, params = {}) => {
    const sec = vaultSections(ctx);
    if (!sec) return { ok: false, error: "STATE unavailable" };
    if (!actorId(ctx)) return { ok: false, error: "Sign in to import a practice register." };
    if (typeof params.content !== "string" || !params.content.trim()) {
      return { ok: false, error: "Import file content is required." };
    }
    if (params.content.length > 1000000) {
      return { ok: false, error: "Import file is too large (1 MB limit). Nothing was imported." };
    }
    let payload;
    try { payload = JSON.parse(params.content); } catch { return { ok: false, error: "Import file is not valid JSON." }; }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)
        || payload.kind !== "concord-townclerk-vault"
        || !payload.records || typeof payload.records !== "object" || Array.isArray(payload.records)) {
      return { ok: false, error: "Import file is not a Town Clerk's Vault export (kind concord-townclerk-vault)." };
    }
    if (payload.version !== undefined && payload.version !== 1) {
      return { ok: false, error: "Unsupported vault export version." };
    }
    const rec = payload.records;
    const SECTIONS = ["departments", "routingRules", "serviceRequests", "permits",
      "inspections", "assets", "fines", "meetings", "advocacy", "documents", "foia"];
    for (const key of Object.keys(rec)) {
      if (!SECTIONS.includes(key)) return { ok: false, error: `Unknown import section: ${key}` };
      if (!Array.isArray(rec[key])) return { ok: false, error: `Import section ${key} must be an array.` };
      if (rec[key].length > 500) {
        return { ok: false, error: `Import section ${key} has more than 500 records. Nothing was imported.` };
      }
    }
    const rows = (k) => rec[k] || [];
    let added = 0; let skipped = 0; let downgraded = 0;
    // AUDIT-23 import policy: record content restores, but paid /
    // approved / issued / signed / minutes-published / inspection
    // completed-pass stamps never
    // mint from a file edit — they downgrade and must be re-earned
    // through the real actions. Denied/cancelled/closed restore
    // as-is (terminal, no privilege). Every date field badDate-
    // refuses its row; nothing is silently nulled.
    const s = sec.state; const userId = sec.userId;
    const nowIso = new Date().toISOString();
    const optDate = (v) => (v === undefined || v === null || v === "" ? null : gvIso(v));
    const badDate = (v) => v !== undefined && v !== null && v !== "" && !gvIso(v);

    const deptByName = new Map(ensureGovBucket(s, "departments", userId)
      .map((d) => [String(d.name || "").toLowerCase(), d]));
    for (const d of rows("departments")) {
      const name = d && typeof d === "object" ? gvText(d.name, 160) : null;
      const shortCode = d ? gvOptText(d.shortCode ?? "", 8) : null;
      const head = d ? gvOptText(d.head ?? "", 160) : null;
      const categoriesOk = d && (d.categories === undefined
        || (Array.isArray(d.categories) && d.categories.every((c) => SR_CATEGORIES.includes(c))));
      if (!name || shortCode === null || head === null || !categoriesOk || badDate(d.createdAt)
          || deptByName.has(name.toLowerCase())) { skipped++; continue; }
      const dept = { id: uidGov("dept"), name, shortCode: shortCode.toUpperCase(),
        email: "", phone: "", head, categories: [...new Set(d.categories || [])],
        createdAt: optDate(d.createdAt) || nowIso, importedAt: nowIso };
      ensureGovBucket(s, "departments", userId).push(dept);
      deptByName.set(name.toLowerCase(), dept); added++;
    }
    const rules = ensureGovBucket(s, "routingRules", userId);
    for (const r of rows("routingRules")) {
      const dept = r && typeof r.departmentName === "string"
        ? deptByName.get(r.departmentName.toLowerCase()) : null;
      if (!r || !SR_CATEGORIES.includes(r.category) || !dept || badDate(r.createdAt)
          || rules.some((x) => x.category === r.category)) { skipped++; continue; }
      rules.push({ id: uidGov("rule"), category: r.category, departmentId: dept.id,
        departmentName: dept.name, createdAt: optDate(r.createdAt) || nowIso }); added++;
    }
    const srs = ensureGovBucket(s, "serviceRequests", userId);
    for (const r of rows("serviceRequests")) {
      const description = r ? gvText(r.description, 2000) : null;
      const coords = r ? gvCoords(r.lat, r.lng) : null;
      const status = r?.status ?? "submitted";
      const priority = r?.priority ?? "medium";
      const referenceNumber = r ? gvOptText(r.referenceNumber ?? "", 40) : null;
      const address = r ? gvOptText(r.address ?? "", 300) : null;
      if (!description || !coords || !SR_CATEGORIES.includes(r.category)
          || !["submitted", "assigned", "in_progress", "needs_more_info",
            "closed_resolved", "closed_duplicate", "closed_invalid"].includes(status)
          || !["low", "medium", "high", "urgent"].includes(priority)
          || referenceNumber === null || address === null || badDate(r.createdAt) || badDate(r.closedAt)
          || srs.some((x) => x.referenceNumber === referenceNumber && x.description === description)) {
        skipped++; continue;
      }
      const dept = r.assignedDepartmentName
        ? deptByName.get(String(r.assignedDepartmentName).toLowerCase()) : null;
      srs.push({ id: uidGov("sr"),
        referenceNumber: referenceNumber || `SR-IMP-${srs.length + 1}`,
        category: r.category, description, lat: coords.lat, lng: coords.lng, address,
        reporterName: "", reporterEmail: "", reporterPhone: "", photoUrls: [],
        assignedDepartmentId: dept?.id || null, assignedDepartmentName: dept?.name || null,
        status, priority, createdAt: optDate(r.createdAt) || nowIso,
        closedAt: optDate(r.closedAt), updates: [], importedAt: nowIso }); added++;
    }
    const permits = ensureGovBucket(s, "permits", userId);
    const permitIdByOld = new Map();
    for (const p of rows("permits")) {
      const existing = p?.recordNumber
        ? permits.find((x) => x.recordNumber === p.recordNumber) : null;
      if (existing && p?.id) permitIdByOld.set(p.id, existing.id);
      const recordNumber = p ? gvText(p.recordNumber, 40) : null;
      const kind = p ? gvText(p.kind, 80) : null;
      const feeUsd = p ? gvNum(p.feeUsd ?? 0) : null;
      const status = p?.status ?? "applied";
      const applicantName = p ? gvOptText(p.applicantName ?? "", 160) : null;
      const description = p ? gvOptText(p.description ?? "", 2000) : null;
      const siteAddress = p ? gvOptText(p.siteAddress ?? "", 300) : null;
      const denialReason = p ? gvOptText(p.denialReason ?? "", 500) : null;
      if (!recordNumber || !kind || feeUsd === null || feeUsd < 0 || moneyOrNull(feeUsd, null) === null
          || !["applied", "under_review", "approved", "issued", "denied", "cancelled"].includes(status)
          || (p.paid !== undefined && typeof p.paid !== "boolean")
          || applicantName === null || description === null || siteAddress === null
          || denialReason === null
          || badDate(p.submittedAt) || badDate(p.expiresAt) || badDate(p.paidAt)
          || badDate(p.approvedAt) || badDate(p.issuedAt) || badDate(p.deniedAt)
          || badDate(p.cancelledAt) || existing) { skipped++; continue; }
      const minted = p.paid === true
        || ["under_review", "approved", "issued"].includes(status);
      if (minted) downgraded++;
      const permit = { id: uidGov("permit"), recordNumber, kind, description,
        applicantName, applicantEmail: "", applicantPhone: "", siteAddress,
        feeUsd: Math.round(feeUsd * 100) / 100, paid: false,
        paidAt: null, paymentMethod: undefined,
        status: ["under_review", "approved", "issued"].includes(status) ? "applied" : status,
        inspectionIds: [], submittedAt: optDate(p.submittedAt) || nowIso,
        approvedAt: null, issuedAt: null, expiresAt: null,
        deniedAt: status === "denied" ? optDate(p.deniedAt) : null,
        // AUDIT-23 pass 3: denial text only rides a denied permit —
        // forged denialReason on applied/cancelled never prints
        // "denied: ..." for a permit that was never denied.
        denialReason: status === "denied" ? (denialReason || undefined) : undefined,
        cancelledAt: status === "cancelled" ? optDate(p.cancelledAt) : null,
        importedAt: nowIso };
      permits.push(permit);
      if (p.id) permitIdByOld.set(p.id, permit.id);
      added++;
    }
    const inspections = ensureGovBucket(s, "inspections", userId);
    for (const i of rows("inspections")) {
      const permitId = i ? permitIdByOld.get(i.permitId) : null;
      const kind = i ? gvText(i.kind, 80) : null;
      const dateIso = i ? gvIso(i.date) : null;
      const date = dateIso ? dateIso.slice(0, 10) : null;
      const status = i?.status ?? "scheduled";
      const result = i?.result ?? null;
      const inspectorName = i ? gvOptText(i.inspectorName ?? "", 160) : null;
      const timeSlot = i ? gvOptText(i.timeSlot ?? "morning", 40) : null;
      const notes = i ? gvOptText(i.notes ?? "", 2000) : null;
      const linkedPermit = permitId
        ? permits.find((x) => x.id === permitId) : null;
      if (!kind || !permitId || !date || !["scheduled", "completed"].includes(status)
          || (result !== null && !["pass", "fail", "needs_followup"].includes(result))
          || inspectorName === null || !timeSlot || notes === null
          || badDate(i.createdAt) || badDate(i.completedAt)
          // AUDIT-23 pass 2: no inspection (any status) imports onto
          // a denied/cancelled permit — mirrors inspections-schedule.
          || (linkedPermit && ["denied", "cancelled"].includes(linkedPermit.status))
          || inspections.some((x) => x.permitId === permitId && x.kind === kind && x.date === date)) {
        skipped++; continue;
      }
      // AUDIT-23 pass 2: a completed/pass stamp is the same class as
      // paid/signed — it never mints from a file edit. Restore
      // scheduled/result null, completedAt + inspector attribution
      // cleared, and count it in the downgraded total.
      const mintedStamp = status === "completed" || result !== null
        || Boolean(optDate(i.completedAt));
      if (mintedStamp) downgraded++;
      // AUDIT-23 pass 3: forged result text clears with the stamp —
      // "passed in spirit" notes never ride a downgraded row.
      const insp = { id: uidGov("insp"), permitId, kind, date,
        inspectorName: mintedStamp ? "" : inspectorName, timeSlot,
        status: "scheduled", result: null, notes: mintedStamp ? "" : notes,
        createdAt: optDate(i.createdAt) || nowIso, completedAt: null,
        importedAt: nowIso };
      inspections.push(insp);
      const permit = permits.find((x) => x.id === permitId);
      if (permit && Array.isArray(permit.inspectionIds)) permit.inspectionIds.push(insp.id);
      added++;
    }
    const foiaState = getGovState();
    if (!foiaState.foiaRequests.has(userId)) foiaState.foiaRequests.set(userId, []);
    const foia = foiaState.foiaRequests.get(userId);
    for (const f of rows("foia")) {
      const agency = f ? gvText(f.agency, 200) : null;
      const subject = f ? gvText(f.subject, 300) : null;
      const body = f ? gvText(f.body, 10000) : null;
      if (!agency || !subject || !body || badDate(f.submittedAt)
          || foia.some((x) => x.subject === subject && x.agency === agency
            && x.submittedAt === optDate(f.submittedAt))) { skipped++; continue; }
      foia.push({ id: uidGov("foia"), agency, subject, body,
        submittedAt: optDate(f.submittedAt) || nowIso, status: "draft", importedAt: nowIso });
      added++;
    }
    const ASSET_KINDS = ["streetlight", "hydrant", "sign", "road_segment", "park_bench",
      "bus_stop", "trash_can", "traffic_signal", "manhole"];
    const assets = ensureGovBucket(s, "assets", userId);
    for (const a of rows("assets")) {
      const coords = a ? gvCoords(a.lat, a.lng) : null;
      const label = a ? gvOptText(a.label ?? "", 200) : null;
      const condition = a?.condition ?? "good";
      if (!a || !ASSET_KINDS.includes(a.kind) || !coords || label === null
          || !["good", "fair", "poor", "broken"].includes(condition) || badDate(a.installedAt)
          || badDate(a.lastInspectedAt) || badDate(a.addedAt)
          || assets.some((y) => y.kind === a.kind && y.label === label && y.lat === coords.lat && y.lng === coords.lng)) {
        skipped++; continue;
      }
      // AUDIT-23 pass 4: lastInspectedAt is an inspection stamp with
      // no record behind it once the maintenance log is dropped —
      // cleared and counted downgraded, re-earned by logging here.
      if (optDate(a.lastInspectedAt)
          || (Array.isArray(a.maintenanceLog) && a.maintenanceLog.length > 0)) downgraded++;
      assets.push({ id: uidGov("asset"), kind: a.kind, label, lat: coords.lat, lng: coords.lng,
        installedAt: optDate(a.installedAt), lastInspectedAt: null,
        condition, maintenanceLog: [], addedAt: optDate(a.addedAt) || nowIso, importedAt: nowIso });
      added++;
    }
    const fines = ensureGovBucket(s, "fines", userId);
    for (const f of rows("fines")) {
      const payerName = f ? gvText(f.payerName, 160) : null;
      const reason = f ? gvText(f.reason, 500) : null;
      const amount = f ? gvNum(f.amountUsd) : null;
      const caseNumber = f ? gvOptText(f.caseNumber ?? "", 80) : null;
      if (!payerName || !reason || amount === null || amount <= 0 || caseNumber === null
          || (f.paid !== undefined && typeof f.paid !== "boolean")
          || badDate(f.issuedAt) || badDate(f.paidAt)
          || fines.some((y) => y.caseNumber === caseNumber && y.reason === reason
            && y.amountUsd === Math.round(amount * 100) / 100)) { skipped++; continue; }
      if (f.paid === true) downgraded++;
      fines.push({ id: uidGov("fine"), payerName, reason,
        amountUsd: Math.round(amount * 100) / 100, caseNumber, paid: false,
        paidAt: null, issuedAt: optDate(f.issuedAt) || nowIso, importedAt: nowIso });
      added++;
    }
    const meetings = ensureGovBucket(s, "meetings", userId);
    const MEETING_BODIES = ["city_council", "planning_commission", "school_board", "zoning_board",
      "budget_committee", "public_hearing", "special_session", "other"];
    for (const m of rows("meetings")) {
      const title = m ? gvText(m.title, 300) : null;
      const scheduledAt = m ? (gvDateTime(m.scheduledAt) || gvDateOnly(m.scheduledAt)) : null;
      const status = m?.status ?? "scheduled";
      const agendaOk = m && (m.agenda === undefined
        || (Array.isArray(m.agenda) && m.agenda.length <= 50
          && m.agenda.every((a) => typeof a === "string" && a.length <= 500)));
      const location = m ? gvOptText(m.location ?? "", 300) : null;
      const virtualUrl = m ? gvOptText(m.virtualUrl ?? "", 500) : null;
      const minutes = m ? gvOptText(m.minutes ?? "", 20000) : null;
      if (!title || !scheduledAt || !MEETING_BODIES.includes(m.body) || !agendaOk
          || !["scheduled", "minutes_published"].includes(status)
          || location === null || virtualUrl === null || minutes === null
          || (virtualUrl && !gvHttpUrl(virtualUrl))
          || badDate(m.createdAt) || badDate(m.minutesPublishedAt)
          || meetings.some((y) => y.title === title && y.scheduledAt === scheduledAt)) {
        skipped++; continue;
      }
      if (status === "minutes_published") downgraded++;
      meetings.push({ id: uidGov("mtg"), title, body: m.body, scheduledAt,
        location, virtualUrl,
        agenda: (m.agenda || []).map((a) => gvAgendaItem(a)).filter(Boolean),
        minutes, status: "scheduled", createdAt: optDate(m.createdAt) || nowIso,
        minutesPublishedAt: null, importedAt: nowIso });
      added++;
    }
    const advocacy = ensureGovBucket(s, "advocacyActions", userId);
    for (const a of rows("advocacy")) {
      const billId = a ? gvText(a.billId, 80) : null;
      const message = a ? gvOptText(a.message ?? "", 5000) : null;
      const billTitle = a ? gvOptText(a.billTitle ?? "", 300) : null;
      const representative = a ? gvOptText(a.representative ?? "", 200) : null;
      const bioguideId = a ? gvOptText(a.bioguideId ?? "", 40) : null;
      if (!billId || message === null || billTitle === null
          || representative === null || bioguideId === null
          || !["support", "oppose", "comment"].includes(a.stance)
          || !["comment", "call", "email", "letter"].includes(a.channel)
          || badDate(a.contactedAt)
          || advocacy.some((y) => y.billId === billId && y.contactedAt === optDate(a.contactedAt)
            && y.message === message)) { skipped++; continue; }
      advocacy.push({ id: uidGov("adv"), billId,
        billTitle, stance: a.stance, channel: a.channel,
        message, representative, bioguideId,
        contactedAt: optDate(a.contactedAt) || nowIso, importedAt: nowIso });
      added++;
    }
    const documents = ensureGovBucket(s, "documents", userId);
    const DOC_CATEGORIES = ["application_form", "permit_form", "tax_form", "policy",
      "ordinance", "notice", "agreement", "other"];
    for (const d of rows("documents")) {
      const title = d ? gvText(d.title, 300) : null;
      const bodyText = d ? gvText(d.bodyText, 50000) : null;
      if (!title || !bodyText || !DOC_CATEGORIES.includes(d.category) || badDate(d.publishedAt)
          || (d.requiresSignature !== undefined && typeof d.requiresSignature !== "boolean")
          || (d.signatures !== undefined && !Array.isArray(d.signatures))
          || documents.some((y) => y.title === title && y.publishedAt === optDate(d.publishedAt))) {
        skipped++; continue;
      }
      // Signatures never import: export strips signerEmail, so the
      // fingerprint can never be recomputed — an imported signature
      // is unverifiable by construction and must be re-signed here.
      if (Array.isArray(d.signatures) && d.signatures.length > 0) downgraded++;
      documents.push({ id: uidGov("doc"), title, category: d.category, bodyText,
        fileUrl: "", requiresSignature: d.requiresSignature !== false, signatures: [],
        publishedAt: optDate(d.publishedAt) || nowIso, importedAt: nowIso });
      added++;
    }
    saveGovState(); saveStateIfAvailable();
    return { ok: true, result: { added, skipped, downgraded, deduped: added === 0, board: vaultBoard(ctx),
      note: added === 0
        ? "Same vault file already imported — no duplicate practice records added."
        : `Imported ${added} practice record(s); ${skipped} duplicate/invalid skipped`
          + (downgraded ? `; ${downgraded} paid/approved/issued/signed/minutes/inspection stamp(s) downgraded — re-record them here, stamps never import` : "")
          + ". Nothing was filed with any agency." } };
  });

  registerLensAction("government", "vault-calendar", async (ctx, _a, params = {}) => {
    const sec = vaultSections(ctx);
    if (!sec) return { ok: false, error: "STATE unavailable" };
    const meeting = sec.meetings.find((m) => m.id === String(params.meetingId || ""));
    if (!meeting) return { ok: false, error: "meeting not found in your practice register" };
    const receipts = ensureGovBucket(sec.state, "vaultCalendarReceipts", sec.userId);
    if (receipts.includes(meeting.id)) {
      return { ok: true, result: { confirmed: true, deduped: true,
        note: "Already in Calendar — hearing reminder not duplicated." } };
    }
    const create = globalThis.__concordLensActions?.get?.("calendar.events-create");
    if (typeof create !== "function") {
      return { ok: true, result: { confirmed: false, recordOnly: true,
        note: "Calendar dispatch unavailable — meeting stays in the practice register only." } };
    }
    const start = new Date(meeting.scheduledAt);
    const end = new Date(start.getTime() + 3600000);
    try {
      const r = await create(ctx, { data: {} }, {
        title: `Hearing: ${meeting.title}`,
        description: `Practice-register meeting (${String(meeting.body).replace(/_/g, " ")})${meeting.location ? ` at ${meeting.location}` : ""}. Not an official notice — confirm on the official site. /lenses/government`,
        start: start.toISOString(), end: end.toISOString(),
      });
      if (r?.ok === false) {
        return { ok: true, result: { confirmed: false, recordOnly: true,
          note: "Calendar did not confirm — meeting stays in the practice register only." } };
      }
    } catch {
      return { ok: true, result: { confirmed: false, recordOnly: true,
        note: "Calendar did not confirm — meeting stays in the practice register only." } };
    }
    receipts.push(meeting.id); saveGovState();
    return { ok: true, result: { confirmed: true, deduped: false,
      note: `Hearing reminder in Calendar for ${meeting.title} — practice copy, confirm officially.` } };
  });

};

async function fetchJsonGov(url, headers = {}, opts = {}) {
  // Route through the SSRF-guarded keyless fetch (public-fetch.js) instead of a
  // bare fetch(). This closes the prior bypass: the URL is now validated
  // (scheme allowlist + private-IP block + DNS-rebinding pin) before any
  // egress. Signature/behavior (headers, 6s timeout, JSON parse, error
  // propagation) are unchanged — only the transport is guarded now.
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 6000);
  try {
    const r = await fetchPublicUrl(url, { signal: ac.signal, headers }, opts);
    if (!r.ok) {
      // Carry the service's own error text where it sends one — GSA and
      // Google error bodies are JSON carrying a message, NWS answers
      // problem+json with a detail — because a bare "HTTP 403" cannot
      // tell an invalid key from a rate limit (key-sweep, 2026-12-01).
      let detail = "";
      if (typeof r.text === "function") {
        try {
          const t = (await r.text()).trim().replace(/\s+/g, " ");
          if (t) {
            try {
              const j = JSON.parse(t);
              detail = j?.error?.message || j?.detail || j?.message || "";
            } catch { /* not JSON — fall through to the raw slice */ }
            if (!detail) detail = t.slice(0, 160);
          }
        } catch { /* body unreadable — the status alone is reported */ }
      }
      throw new Error(detail ? `HTTP ${r.status}: ${detail}` : `HTTP ${r.status}`);
    }
    return await r.json();
  } finally {
    clearTimeout(t);
  }
}

// Note: prior versions held SAMPLE_NAMES + SAMPLE_BILLS arrays used to
// synthesize fake representatives + bills. Per the "everything must be
// real" directive, those have been removed — both macros now hit
// api.congress.gov directly with CONGRESS_GOV_API_KEY.
