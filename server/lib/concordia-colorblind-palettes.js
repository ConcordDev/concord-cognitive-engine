
// AU-P13 colorblind palettes. Palette data is the Okabe-Ito
// colourblind-safe categorical palette (published data set, cited
// here as data provenance). Modes are named by palette choice
// ("default", "okabe-ito", "high-contrast") — no medical claims,
// no diagnosis inference about the player. Contrast uses the WCAG
// 2.x relative-luminance formula; apply code maps semantic roles
// to palette entries and reports the computed contrast of each
// role colour against the UI background so a failing pair is
// named, not shipped silently. SY-C24 (HUD colour roles)
// dependency labelled; editor look proof-blocked-editor.
// Behind cf.ui.colorblindPalettes (default OFF).
export const OKABE_ITO = Object.freeze({
  orange: "#E69F00", skyBlue: "#56B4E9", bluishGreen: "#009E73",
  yellow: "#F0E442", blue: "#0072B2", vermillion: "#D55E00",
  reddishPurple: "#CC79A7", black: "#000000" });
export const PALETTES = Object.freeze({
  "okabe-ito": Object.freeze({ hostile: OKABE_ITO.vermillion,
    friendly: OKABE_ITO.bluishGreen, neutral: OKABE_ITO.skyBlue,
    loot: OKABE_ITO.orange, objective: OKABE_ITO.yellow,
    player: OKABE_ITO.blue }),
  "high-contrast": Object.freeze({ hostile: "#FF3B30",
    friendly: "#00E676", neutral: "#FFFFFF", loot: "#FFD600",
    objective: "#00E5FF", player: "#2979FF" }) });
export function hexToRgb(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
export function relativeLuminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const lin = (v) => { const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g)
    + 0.0722 * lin(rgb.b);
}
export function contrastRatio(hexA, hexB) {
  const la = relativeLuminance(hexA), lb = relativeLuminance(hexB);
  if (la === null || lb === null) return null;
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
/** Apply a palette mode; unknown mode = honest refusal, no fallback
 *  silently substituted. Reports per-role contrast vs background. */
export function applyPalette(mode, { background = "#101418",
  minRatio = 3 } = {}) {
  const palette = PALETTES[mode];
  if (!palette) {return { ok: false, reason: "unknown-palette-mode:" + mode,
    modes: Object.keys(PALETTES) };}
  const roles = {};
  const failing = [];
  for (const [role, hex] of Object.entries(palette)) {
    const ratio = contrastRatio(hex, background);
    roles[role] = { hex, contrastVsBackground: ratio,
      meetsMinRatio: ratio !== null && ratio >= minRatio };
    if (!roles[role].meetsMinRatio) failing.push(role);
  }
  return { ok: true, mode, background, minRatio, roles, failing,
    syC24: "HUD colour-role dependency labelled",
    editorLook: "proof-blocked-editor",
    note: "palette choice only; no medical claim" };
}
