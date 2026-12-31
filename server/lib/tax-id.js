// server/lib/tax-id.js
// Tax identifier isolation (Phase 1 slice 10, §K.4 — BLOCKER before real
// tax IDs). Full SSNs/EINs are NEVER stored in lens state or returned by
// read macros: only a last-4 mask + on-file flag persist. Filing
// generation (FIRE/W-2) takes TINs transiently per filing from the
// owner and stores nothing. The isolated encrypted store + W-9 flow is
// Phase 2/3 (counsel-gated); until then this is the safe posture.

export function maskTaxId(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  const last4 = digits.slice(-4);
  // SSN-shaped (9 digits, entered with dashes in SSN positions) vs EIN.
  return String(raw).includes("-") && String(raw).indexOf("-") === 3
    ? `***-**-${last4}`
    : `**-***${last4}`;
}

/** Convert an incoming taxId param into storable fields. */
export function taxIdFields(raw) {
  const masked = maskTaxId(raw);
  return { taxIdMasked: masked, taxIdOnFile: Boolean(masked) };
}

/** Scrub a stored record in place: legacy plaintext taxId -> mask. */
export function scrubTaxIdRecord(rec) {
  if (rec && typeof rec.taxId === "string") {
    if (rec.taxId && !rec.taxIdMasked) Object.assign(rec, taxIdFields(rec.taxId));
    delete rec.taxId;
  }
  return rec;
}

// Macros that handle tax identity/documents: excluded from ordinary
// agent access (§K.4). Agent surfaces must not call these; the owner
// drives them in the lens. Enforced at the agent dispatch surface
// (lib/mcp-execution-bridge.js run/list, lib/chat-agent.js discovery,
// server.js runMacro agent fence — Audit 1 D5); this list is the
// canonical registry.
export const AGENT_EXCLUDED_TAX_MACROS = Object.freeze([
  "accounting.summary-1099",
  "accounting.efile-1099-fire",
  "accounting.efile-w2-export",
  "accounting.payroll-tax-efile",
  "accounting.vendors-create",
  "accounting.vendors-update",
  "accounting.customers-create",
  "accounting.customers-update",
  // Tax Center lens macros (owner-driven; agents must not read tax
  // position/documents or drive accountant grants).
  "billing.tax-center-position",
  "billing.tax-center-documents",
  "billing.tax-center-document-deliver",
  "billing.tax-center-document-acknowledge",
  "billing.tax-center-item-resolve",
  "billing.tax-center-accountant-grants",
  "billing.tax-center-accountant-grant",
  "billing.tax-center-accountant-revoke",
  "billing.tax-center-accountant-log",
  "billing.tax-center-w9-status",
]);

const AGENT_EXCLUDED_TAX_MACRO_SET = new Set(AGENT_EXCLUDED_TAX_MACROS);

/** Is (domain, action) an agent-excluded tax macro? (Audit 1 D5) */
export function isAgentExcludedTaxMacro(domain, action) {
  return AGENT_EXCLUDED_TAX_MACRO_SET.has(`${domain}.${action}`);
}
