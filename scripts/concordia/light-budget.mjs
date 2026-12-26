
// PF-P10 light budget. Counts what is countable headless:
//  1. serialized Light components in Unity YAML text (.unity/.prefab)
//     — judged against PF-02 realtime point-light budgets (point+spot
//     enabled vs maxLights; directional is the sun rig, reported).
//  2. code creation sites (AddComponent<Light> + nearby LightType.X)
//     — reported as SITES only. Runtime light count depends on loops
//     and spawners and is NOT MEASURED headless (proof-blocked-editor);
//     this module never presents sites as a runtime count.
import { PROFILES } from "./perf-budget.mjs";
const TYPE = { 0: "spot", 1: "directional", 2: "point" };
export function countSerializedLights(yamlText) {
  const out = { total: 0, enabled: 0, point: 0, spot: 0, directional: 0, other: 0 };
  const blocks = String(yamlText).split(/^--- !u!108 /m).slice(1);
  for (const block of blocks) {
    if (!/^&\d+\nLight:/.test(block)) continue;
    out.total++;
    const enabled = /^\s*m_Enabled:\s*1\s*$/m.test(block);
    if (!enabled) continue;
    out.enabled++;
    const typeMatch = block.match(/^\s*m_Type:\s*(\d+)\s*$/m);
    const kind = typeMatch ? TYPE[typeMatch[1]] : undefined;
    if (kind) out[kind]++; else out.other++;
  }
  return out;
}
export function countCodeLightSites(scripts) {
  const out = { total: 0, point: 0, spot: 0, directional: 0, untyped: 0, byFile: {} };
  for (const { file, text } of scripts) {
    const lines = String(text).split("\n");
    lines.forEach((line, i) => {
      if (!line.includes("AddComponent<Light>()")) return;
      out.total++; out.byFile[file] = (out.byFile[file] ?? 0) + 1;
      const near = lines.slice(i, i + 4).join("\n");
      const m = near.match(/LightType\.(Point|Spot|Directional)/);
      if (m) out[m[1].toLowerCase()]++; else out.untyped++;
    });
  }
  return out;
}
export function lightBudgetReport(serialized, sites) {
  const serializedRealtime = serialized.point + serialized.spot;
  return {
    serialized, codeSites: sites,
    note: "code sites are creation sites, not a runtime light count; runtime NOT MEASURED (editor)",
    profiles: Object.entries(PROFILES).map(([profile, b]) => ({
      profile, budget: b.maxLights, serializedRealtime,
      serializedVerdict: b.maxLights == null ? "unset"
        : serializedRealtime <= b.maxLights ? "pass" : "fail",
      runtimeVerdict: "not-measured",
    })),
  };
}
