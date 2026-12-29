// server/lib/local-business-site.js
// Reusable local-business website template model (barbers, detailers,
// tattoo studios, gyms, contractors, and similar appointment trades).
// Pure validation/normalisation: no storage, no invented content.
// Empty sections stay empty so the UI can show honest empty states.

export const BUSINESS_KINDS = Object.freeze([
  "barber", "detailer", "tattoo", "gym", "contractor", "other",
]);

const MAX = { name: 80, tagline: 160, about: 2000, serviceName: 80,
  serviceDesc: 300, faqQ: 200, faqA: 1000, hours: 120 };

function str(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

export function slugify(name) {
  return String(name || "").toLowerCase().normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
}

function safeUrl(v) {
  const s = str(v, 500);
  if (!s) return "";
  try {
    const u = new URL(s);
    return (u.protocol === "https:" || u.protocol === "http:") ? u.href : "";
  } catch { return ""; }
}

function safePhone(v) {
  const s = str(v, 32);
  return /^[+()\-.\s\d]{5,32}$/.test(s) ? s : "";
}

/** Validate + normalise a site config. Returns {ok, site} or {ok:false, errors}. */
export function normalizeSite(input = {}) {
  const errors = [];
  const name = str(input.name, MAX.name);
  if (!name) errors.push("name_required");
  const kind = BUSINESS_KINDS.includes(input.kind) ? input.kind : "other";
  const services = (Array.isArray(input.services) ? input.services : [])
    .slice(0, 50).map((s) => ({
      name: str(s?.name, MAX.serviceName),
      description: str(s?.description, MAX.serviceDesc),
      // Price is owner-entered display text only; no payment is taken here.
      priceText: str(s?.priceText, 40),
      durationMin: Number.isFinite(s?.durationMin)
        ? Math.min(1440, Math.max(0, Math.round(s.durationMin))) : null,
    })).filter((s) => s.name);
  const faqs = (Array.isArray(input.faqs) ? input.faqs : [])
    .slice(0, 30).map((f) => ({
      question: str(f?.question, MAX.faqQ), answer: str(f?.answer, MAX.faqA),
    })).filter((f) => f.question && f.answer);
  const site = {
    name, kind, slug: slugify(input.slug || name),
    tagline: str(input.tagline, MAX.tagline),
    about: str(input.about, MAX.about),
    phone: safePhone(input.phone),
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(input.email, 200))
      ? str(input.email, 200) : "",
    address: str(input.address, 300),
    hoursText: str(input.hoursText, MAX.hours),
    bookingUrl: safeUrl(input.bookingUrl),
    services, faqs,
    accent: /^#[0-9a-fA-F]{6}$/.test(input.accent || "") ? input.accent : "#2563eb",
  };
  if (!site.slug) errors.push("slug_required");
  return errors.length ? { ok: false, errors } : { ok: true, site };
}

/** Which sections have real content (drives honest empty states). */
export function siteSections(site) {
  return {
    services: site.services.length > 0,
    faqs: site.faqs.length > 0,
    about: Boolean(site.about),
    contact: Boolean(site.phone || site.email || site.address),
    booking: Boolean(site.bookingUrl || site.phone),
  };
}
