
// AN-F24 animation validation pass (headless validator; the editor
// play-mode pass remains proof-blocked-editor, labelled on report).
// Inputs are the real artifacts: AN-05 coverage rows
// {verb, clip, status} from scripts/concordia/anim-coverage-matrix
// over interact-clip-map x docs/concordia/mixamo-clips-manifest.json,
// plus animator controller YAML text. Rules: counts reconcile
// (total = mapped+missing+broken); broken (clip claimed, absent
// from manifest) fails; missing is a named gap, never substituted
// and never silently dropped; a mapped clip no controller state
// references is reported unreferenced (warning, editor to wire).
// Behind cf.anim.validationPass (default OFF).
export function validateAnimation({ rows = [], manifestClips = [],
  controllerTexts = [] } = {}) {
  const manifest = new Set(manifestClips);
  const mapped = [], missing = [], broken = [], unreferenced = [];
  const controllerBlob = controllerTexts.join("\n");
  for (const row of rows) {
    if (!row?.verb) { broken.push({ verb: null, clip: row?.clip ?? null,
      reason: "row-without-verb" }); continue; }
    if (row.clip == null) { missing.push(row.verb); continue; }
    if (!manifest.has(row.clip)) {
      broken.push({ verb: row.verb, clip: row.clip,
        reason: "clip-absent-from-manifest" }); continue; }
    mapped.push(row.verb);
    if (controllerTexts.length && !controllerBlob.includes(row.clip))
      {unreferenced.push({ verb: row.verb, clip: row.clip });}
  }
  const total = rows.length;
  const reconciles = total === mapped.length + missing.length + broken.length;
  return { ok: reconciles && broken.length === 0, reconciles,
    total, mapped, missing, broken, unreferenced,
    coverageRatio: total ? mapped.length / total : null,
    editorPass: "proof-blocked-editor",
    note: "missing = named gap, never substituted; broken fails" };
}
export function validationReport(v) {
  return ["animation validation: " + v.mapped.length + "/" + v.total
    + " mapped, " + v.missing.length + " missing (named gaps), "
    + v.broken.length + " broken, " + v.unreferenced.length
    + " unreferenced-in-controller",
    ...v.missing.map((verb) => "  missing: " + verb),
    ...v.broken.map((b) => "  broken: " + b.verb + " -> " + b.clip
      + " (" + b.reason + ")"),
    "editor play pass: " + v.editorPass].join("\n");
}
