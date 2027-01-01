// server/lib/conkay/sculpt/fit.js
//
// Pieces that never move against each other may be drawn overlapping. Here the
// bigger one gets a hollow for the smaller, a hair wider, so they fit together
// the way an inlay does. Pieces that do move against each other are left alone:
// for those an overlap is a mistake the checks should name.

import { compile } from "./shapes.js";
import { overlapOf, placeOf, rides } from "./checks.js";

const GAP = 0.15, TOO_LITTLE = 0.1;

/** @returns {{ pieces: object[], fitted: string[], buried: string[] }} */
export function fitFixed(pieces, joints) {
  const solid = pieces.map((p) => compile(p.shape, p.name)), size = solid.map((s) => s.hi.reduce((v, h, a) => v * (h - s.lo[a]), 1)), ride = pieces.map((p) => rides(p.name, joints)), here = placeOf("", [], {});
  const takes = pieces.map(() => []), fitted = [], inside = new Map();
  for (let i = 0; i < pieces.length; i += 1) {
    for (let j = i + 1; j < pieces.length; j += 1) {
      if (ride[i] !== ride[j]) { continue; }
      const { deep } = overlapOf(solid[i], here, solid[j], here); if (deep <= TOO_LITTLE) { continue; }
      const [big, small] = size[i] >= size[j] ? [i, j] : [j, i], s = solid[small];
      // Out of sight altogether: every side of it is inside the other.
      const sides = [0, 1, 2].flatMap((a) => [s.lo[a], s.hi[a]].map((v) => [0, 1, 2].map((b) => (b === a ? v : (s.lo[b] + s.hi[b]) / 2)))); if (sides.every((p) => solid[big].f(...p) < -0.5)) { inside.set(big, [...(inside.get(big) || []), pieces[small].name]); }
      takes[big].push({ is: "grow", by: GAP, of: pieces[small].shape }); fitted.push(`${pieces[small].name} into ${pieces[big].name}`);
    }
  }
  const buried = [...inside].map(([big, names]) => `${names.slice(0, 6).join(", ")}${names.length > 6 ? ` and ${names.length - 6} more` : ""} ${names.length > 1 ? "are" : "is"} buried inside ${pieces[big].name}, out of sight. If ${pieces[big].name} is meant to be a shell, hollow it and cut an opening`);
  return { pieces: pieces.map((p, i) => (takes[i].length ? { ...p, shape: { is: "cut", from: p.shape, take: takes[i] } } : p)), fitted, buried };
}
