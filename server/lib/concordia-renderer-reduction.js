
// PF-P08 renderer reduction plan over real scene text. Unity
// scenes are YAML: MeshRenderer / SkinnedMeshRenderer / Light
// component blocks and m_Mesh guid references are countable in
// text without the editor. Instancing candidates are mesh GUIDs
// referenced by >= 2 renderers; the draw-call saving is an
// ESTIMATE (real batching depends on materials/shaders/editor
// state) and is labelled as such. No scene is edited here;
// applying instancing/static-batching flags is editor work,
// proof-blocked-editor. Behind cf.perf.rendererReduction (OFF).
export function analyzeSceneText(text = "") {
  const count = (re) => (text.match(re) || []).length;
  const meshRenderers = count(/^MeshRenderer:/gm);
  const skinnedRenderers = count(/^SkinnedMeshRenderer:/gm);
  const lights = count(/^Light:/gm);
  const meshRefs = new Map();
  for (const m of text.matchAll(/m_Mesh:\s*\{[^}]*guid:\s*([0-9a-f]{32})/g))
    {meshRefs.set(m[1], (meshRefs.get(m[1]) || 0) + 1);}
  const candidates = [...meshRefs.entries()]
    .filter(([, n]) => n >= 2)
    .map(([guid, refs]) => ({ guid, refs,
      estimatedSavedDrawCalls: refs - 1 }))
    .sort((a, b) => b.refs - a.refs);
  const renderers = meshRenderers + skinnedRenderers;
  const estimatedSaved = candidates
    .reduce((s, c) => s + c.estimatedSavedDrawCalls, 0);
  return { meshRenderers, skinnedRenderers, lights, renderers,
    distinctMeshes: meshRefs.size, instancingCandidates: candidates,
    estimatedDrawCallsBefore: renderers,
    estimatedDrawCallsAfter: renderers - estimatedSaved,
    estimateNote: "estimate from scene text; real draw calls depend on materials/batching and are measured by PF-01 in editor/runner" };
}
export function reductionPlan(analysis, profileCap) {
  return { renderers: analysis.renderers, profileCap: profileCap ?? null,
    overCap: profileCap != null && analysis.renderers > profileCap,
    estimatedDrawCallsAfter: analysis.estimatedDrawCallsAfter,
    actions: analysis.instancingCandidates.map((c) =>
      `instance mesh ${c.guid} x${c.refs} (est. -${c.estimatedSavedDrawCalls} draw calls)`),
    proof: "proof-blocked-editor (applying instancing/batching in scenes)" };
}
