
// AN-04 optional animation sources (UAL2, KCC Ethan turns):
// importer/mapping TOOLING ONLY. Q9 (animation source route) is
// Ramaj's undecided gate: this module downloads nothing, fetches
// nothing, and a plan without explicit route approval reports
// blocked-q9. Licence class is asserted only from declared
// metadata in the input manifest — UAL2 is commonly CC0 but this
// code never assumes it; undeclared = unknown and blocks import.
// Mapping previews validate verb->clip against the declared clip
// list; absent clips stay missing by name (no substitution).
export function licenceClass(manifest) {
  const declared = manifest?.declaredLicence;
  if (!declared || typeof declared !== "string") return "unknown-undeclared";
  if (/^CC0(-1\.0)?$/i.test(declared.trim())) return "CC0";
  return `declared-other:${declared.trim()}`;
}
export function planOptionalImport(manifest, verbToClip = {}, { routeApproved = false } = {}) {
  const clips = new Set(manifest?.clips ?? []);
  const mapped = [], missing = [];
  for (const [verb, clip] of Object.entries(verbToClip))
    (clip && clips.has(clip) ? mapped : missing).push(verb);
  const licence = licenceClass(manifest);
  const status = !routeApproved ? "blocked-q9"
    : licence === "unknown-undeclared" ? "blocked-licence-undeclared"
    : "ready-dry-run";
  return {
    source: manifest?.source ?? "unknown-source",
    provenance: manifest?.provenance ?? "undeclared",
    licenceClass: licence,
    status,
    download: "none-tooling-only",
    dryRun: true,
    mapped, missing,
    note: status === "blocked-q9"
      ? "Q9 undecided (UAL2 download / generator route is Ramaj's call); mapping preview only"
      : status === "blocked-licence-undeclared"
        ? "licence not declared in metadata; CC0 is never assumed"
        : "dry-run plan only; actual import runs in editor after Q9 route approval",
  };
}
