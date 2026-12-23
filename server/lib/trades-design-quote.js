// server/lib/trades-design-quote.js
//
// A ConKay design as a Trades quote: what the lines are, what was quoted, and
// what has changed in the design since (docs/PRODUCT_CONNECTIONS_PLAN.md).
// ConKay knows the material and its rough price by weight. It does not know
// labour, markup or the price of bought parts, so those lines are left for the
// tradesperson and the quote cannot be sent until each has a price.

import crypto from "node:crypto";
import { loadBuild, makePackForBuild, openBuild } from "./conkay/build/index.js";
import { blueprintOf } from "./conkay/build/blueprint.js";
import { HOW_TEXT } from "./conkay/build/make.js";

export const LABOUR = "Labour";
export const fingerprint = (build) => crypto.createHash("sha256").update(JSON.stringify(build.plan.ir)).digest("hex").slice(0, 16);

/** A part as one line. `only` names some of its copies, when just those changed. */
export function partLine(p, only) {
  const what = [HOW_TEXT[p.how], p.stock, p.size, p.material].filter(Boolean).join(", ");
  const priced = p.costUsd > 0;
  const of = only || p.names, names = of.slice(0, 3).join(", ") + (of.length > 3 ? ` and ${of.length - 3} more` : "");
  return { desc: what ? `${names} (${what})` : names, source: "ConKay design", qty: p.qty, unitPrice: priced ? p.costUsd : 0, ...(priced ? {} : { needsPrice: true }) };
}

/** The design as it is now: the lines it would quote, and what to keep with the quote. */
export async function designForQuote(db, { buildId, userId }) {
  const r = await makePackForBuild(db, { id: buildId, userId });
  if (!r.ok) return r.error === "not_found" ? { ok: false, error: "design_not_found", message: "That design wasn't found in your account." } : { ok: false, error: r.error, message: r.message || "This design can't be opened yet. Ask Kay to finish it first." };
  const { parts, stock, steps, test, missing, cost, verdict, headline, ready, name, origin, totalMass } = r.pack;
  const lines = parts.map((p) => partLine(p));
  const version = crypto.createHash("sha256").update(JSON.stringify([lines, stock, steps, verdict])).digest("hex").slice(0, 12);
  return {
    ok: true,
    lines: [...lines, { desc: LABOUR, source: "You set this", qty: 1, unitPrice: 0, needsPrice: true }],
    design: {
      product: "conkay", id: r.id, version, drawn: fingerprint(loadBuild(db, r.id, userId)), name, verdict, headline, ready,
      lines, priceBasis: cost.basis, currency: "USD",
      sheet: { parts, stock, steps, origin, test, missing, totalMass },
    },
  };
}

/**
 * The design's own line work with the quoted lines placed on it. It is drawn
 * from the design as saved now, and `changed` says when that is no longer
 * the one that was agreed.
 */
export function drawingForQuote(db, { design, userId }) {
  const { build, artifact } = openBuild(db, design.id, userId) || {};
  const sheet = build && blueprintOf(artifact);
  if (!sheet) return null;
  const pins = design.lines.map((l, i) => ({ desc: l.desc, at: (design.sheet.parts[i]?.ids || []).map((id) => sheet.pins[id]).filter(Boolean) })).filter((l) => l.at.length);
  return { ...sheet, pins, changed: design.drawn !== fingerprint(build) };
}

/** Lines that still have no price. */
export const unpriced = (lines) => (lines || []).filter((l) => l.needsPrice && !(Number(l.unitPrice) > 0));

/** Edited lines keep where they came from, and "needs a price" until they have one, even when the editor sends only the text and numbers. */
export function keepNeedsPrice(before, after) {
  const open = new Set(unpriced(before).map((l) => l.desc));
  const from = new Map((before || []).filter((l) => l.source).map((l) => [l.desc, l.source]));
  return after.map((l) => {
    const { needsPrice: _n, ...given } = l || {};
    const rest = { ...(from.has(given.desc) ? { source: from.get(given.desc) } : {}), ...given };
    return open.has(rest.desc) && !(Number(rest.unitPrice) > 0) ? { ...rest, needsPrice: true } : rest;
  });
}

const byText = (lines) => {
  const m = new Map();
  for (const l of lines) { const e = m.get(l.desc); if (e) e.qty += l.qty; else m.set(l.desc, { ...l }); }
  return m;
};
const cents = (n) => Math.round(n * 100) / 100;
const material = (lines) => cents(lines.reduce((t, l) => t + l.qty * l.unitPrice, 0));

/** What changed between the design that was quoted and the design now. */
export function designDiff(quoted, now) {
  const a = byText(quoted.lines), b = byText(now.lines);
  const added = [...b.values()].filter((l) => !a.has(l.desc)).map((l) => ({ desc: l.desc, qty: l.qty }));
  const removed = [...a.values()].filter((l) => !b.has(l.desc)).map((l) => ({ desc: l.desc, qty: l.qty }));
  const quantity = [...b.values()].filter((l) => a.has(l.desc) && a.get(l.desc).qty !== l.qty).map((l) => ({ desc: l.desc, from: a.get(l.desc).qty, to: l.qty }));
  return {
    changed: quoted.version !== now.version,
    added, removed, quantity,
    materialUsd: { from: material(quoted.lines), to: material(now.lines) },
    check: { from: quoted.headline, to: now.headline, ready: now.ready },
  };
}
