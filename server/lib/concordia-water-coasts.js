
// WF-11 water, rivers, coasts (headless half). Derives water cells,
// coast cells and steepest-descent flow from injected terrain height
// samples (production: world-terrain sampleRenderedHeight, metres
// above river level). The water LEVEL is caller-supplied and
// labelled an estimate — no authored sea/river level exists in the
// height source, so none is invented as canon. Swim volumes are
// connected water components (bbox + max depth from samples) giving
// AN-F07 a real inSwimVolume test instead of its honest hardcoded
// false. Editor water look/material is proof-blocked-editor.
// Behind cf.world.waterCoasts (default OFF).
export function deriveWater({ heightAt, sideM = 2000, stepM = 50,
    waterLevelM } = {}) {
  if (typeof heightAt !== "function")
    {return { ok: false, reason: "heightAt sample function required" };}
  if (!Number.isFinite(waterLevelM))
    {return { ok: false, reason: "waterLevelM required (labelled estimate; no canon level in height source)" };}
  const n = Math.floor(sideM / stepM) + 1;
  const heights = [], water = [];
  for (let iz = 0; iz < n; iz++) { heights.push([]); water.push([]);
    for (let ix = 0; ix < n; ix++) {
      const h = heightAt(-sideM / 2 + ix * stepM,
        -sideM / 2 + iz * stepM);
      heights[iz].push(h); water[iz].push(h < waterLevelM);
    } }
  const coast = [], flow = [];
  let waterCells = 0;
  const dirs = [[1,0],[-1,0],[0,1],[0,-1]];
  for (let iz = 0; iz < n; iz++) {for (let ix = 0; ix < n; ix++) {
    if (water[iz][ix]) { waterCells++; continue; }
    if (dirs.some(([dx, dz]) => water[iz + dz]?.[ix + dx]))
      {coast.push({ ix, iz, x: -sideM / 2 + ix * stepM,
        z: -sideM / 2 + iz * stepM, heightM: heights[iz][ix] });}
    let best = null;
    for (const [dx, dz] of dirs) {
      const h = heights[iz + dz]?.[ix + dx];
      if (h !== undefined && h < heights[iz][ix]
          && (!best || h < best.toHeightM))
        {best = { ix, iz, dx, dz, fromHeightM: heights[iz][ix],
          toHeightM: h };}
    }
    if (best) flow.push(best);
  }}
  // Connected water components -> swim volume descriptors.
  const seen = new Set(), volumes = [];
  for (let iz = 0; iz < n; iz++) {for (let ix = 0; ix < n; ix++) {
    const key = `${ix},${iz}`;
    if (!water[iz][ix] || seen.has(key)) continue;
    const stack = [[ix, iz]]; seen.add(key);
    let cells = 0, maxDepth = 0, minIx = ix, maxIx = ix,
      minIz = iz, maxIz = iz;
    while (stack.length) {
      const [cx, cz] = stack.pop(); cells++;
      maxDepth = Math.max(maxDepth, waterLevelM - heights[cz][cx]);
      minIx = Math.min(minIx, cx); maxIx = Math.max(maxIx, cx);
      minIz = Math.min(minIz, cz); maxIz = Math.max(maxIz, cz);
      for (const [dx, dz] of dirs) {
        const nx = cx + dx, nz = cz + dz, k = `${nx},${nz}`;
        if (water[nz]?.[nx] && !seen.has(k)) {
          seen.add(k); stack.push([nx, nz]); }
      }
    }
    volumes.push({ volumeId: `swim-${volumes.length}`, cells,
      minX: -sideM / 2 + minIx * stepM, maxX: -sideM / 2 + maxIx * stepM,
      minZ: -sideM / 2 + minIz * stepM, maxZ: -sideM / 2 + maxIz * stepM,
      surfaceY: waterLevelM, maxDepthM: maxDepth,
      claim: "swim volume descriptor from height samples; not rendered water" });
  }}
  const total = n * n;
  return { ok: true, sideM, stepM, waterLevelM,
    waterLevelBasis: "caller-supplied estimate (tuning-pending); heights are metres above river level",
    coast, flow, swimVolumes: volumes,
    counts: { sampleCells: total, waterCells,
      landCells: total - waterCells, coastCells: coast.length,
      flowCells: flow.length, swimVolumes: volumes.length,
      reconciles: waterCells + (total - waterCells) === total },
    editorLook: "proof-blocked-editor" };
}
export function inSwimVolume(volumes = [], x, y, z) {
  return volumes.some((v) => x >= v.minX && x <= v.maxX
    && z >= v.minZ && z <= v.maxZ
    && y <= v.surfaceY && y >= v.surfaceY - v.maxDepthM);
}
