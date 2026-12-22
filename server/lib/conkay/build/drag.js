// server/lib/conkay/build/drag.js
//
// Drag-parts / in-scene parameter edit: a pointer drag on a part in
// the 3D view becomes a typed parameter edit through the same
// applyEdits path as typed edits (build/edit.js) — solvers re-run,
// nothing is edited cosmetically. The drag intent is validated
// server-side: the parameter must be a listed length parameter, the
// delta is a typed length, the result is snapped/bounded as stated
// and refused (not clamped silently) outside stated bounds.

import { listParameters, applyEdits } from "./edit.js";
import { parseAmount } from "../units/universal.js";

const invalid = (errors) => ({
  ok: false, error: "invalid",
  message: (Array.isArray(errors) ? errors : [errors]).join("; "),
  errors: Array.isArray(errors) ? errors : [String(errors)],
});

/**
 * dragEdit(ir, { parameterId, delta, snap?, min?, max? })
 * delta/snap/min/max are typed lengths ("12 mm", "-0.5 in").
 * Returns { ok, ir, applied, drag: {parameterId, from, to, deltaMm} }
 * or a named refusal. Bounds refuse; snap rounds to the stated grid
 * and says so in the applied value.
 */
export function dragEdit(ir, { parameterId, delta, snap = null, min = null, max = null } = {}) {
  const params = listParameters(ir);
  const param = params.find((p) => p.id === parameterId);
  if (!param) {
    return invalid([`parameter "${parameterId}" is not an editable parameter of this build (editable: ${params.map((p) => p.id).join(", ") || "none"})`]);
  }
  if (param.dim !== "length") {
    return invalid([`parameter ${parameterId} is a ${param.dim}, not a length — dragging edits lengths; use a typed edit for ${param.dim}`]);
  }
  const errors = [];
  const parseLen = (v, name) => {
    if (v == null) return null;
    // Bare numbers are SI in parseAmount — a drag delta of 5 must not
    // silently mean 5 metres. Typed lengths only.
    if (typeof v === "number" || (typeof v === "string" && !/[a-zA-Z]/.test(v))) {
      errors.push(`${name}: bare value ${v} refused — state the unit (e.g. "${v} mm")`);
      return null;
    }
    const r = parseAmount(typeof v === "object" ? `${v.value} ${v.unit || ""}` : String(v), { expectDim: "length" });
    if (!r.ok) { errors.push(`${name}: ${r.error} (typed length required, e.g. "12 mm")`); return null; }
    return r.si; // metres
  };
  const current = parseLen(param.value, "current");
  const deltaM = parseLen(delta, "delta");
  const snapM = parseLen(snap, "snap");
  const minM = parseLen(min, "min");
  const maxM = parseLen(max, "max");
  if (deltaM == null && !errors.length) errors.push('delta is required (typed length, e.g. "12 mm")');
  if (snapM != null && !(snapM > 0)) errors.push("snap must be positive");
  if (minM != null && maxM != null && minM > maxM) errors.push("min is above max");
  if (errors.length) return invalid(errors);

  let nextM = current + deltaM;
  let snapped = false;
  if (snapM) {
    const snappedM = Math.round(nextM / snapM) * snapM;
    snapped = snappedM !== nextM;
    nextM = snappedM;
  }
  if (!(nextM > 0)) {
    return invalid([`drag would make ${param.label} ${nextM * 1000} mm — a length of zero or less is refused, not clamped`]);
  }
  if (minM != null && nextM < minM) {
    return invalid([`drag would make ${param.label} ${nextM * 1000} mm, below the stated minimum ${minM * 1000} mm — refused, not clamped`]);
  }
  if (maxM != null && nextM > maxM) {
    return invalid([`drag would make ${param.label} ${nextM * 1000} mm, above the stated maximum ${maxM * 1000} mm — refused, not clamped`]);
  }
  const value = `${Math.round(nextM * 1e9) / 1e6} mm`;
  const applied = applyEdits(ir, [{ id: parameterId, value }]);
  if (!applied.ok) return applied;
  return {
    ok: true, ir: applied.ir, applied: applied.applied,
    drag: {
      parameterId, label: param.label, node: param.node,
      from: param.value, to: value, deltaMm: deltaM * 1000,
      snapped, ...(snapM ? { snapMm: snapM * 1000 } : {}),
      note: "Drag edit applied through applyEdits; solvers must re-run on the returned IR (checkBuild) — the drag itself claims no verdict.",
    },
  };
}
