// AR-P15 shot-gate numeric grading: luminance, near-black share, and
// framing (rule-of-thirds energy share) from raw RGBA pixels. Numbers
// only — pass/fail judgement against the reference plate is Ramaj/editor
// seat. Thresholds below are REPORTING bands from the plan's grading
// description, not a visual verdict: a shot inside every band can still
// fail the eye, and the tool says so in its output.
export function gradePixels(rgba, width, height) {
  if (!rgba || rgba.length < width * height * 4 || width <= 0 || height <= 0)
    return { ok: false, reason: "pixel buffer smaller than width*height*4" };
  let lumSum = 0, nearBlack = 0, thirdsEnergy = 0, totalEnergy = 0;
  let lumMin = Infinity, lumMax = -Infinity;
  const x0 = width / 3, x1 = (2 * width) / 3, y0 = height / 3, y1 = (2 * height) / 3;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    // Rec. 709 luma, 0..1
    const lum = (0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]) / 255;
    lumSum += lum;
    if (lum < lumMin) lumMin = lum;
    if (lum > lumMax) lumMax = lum;
    if (lum < 0.04) nearBlack++;
    const energy = Math.abs(lum - 0.5);
    totalEnergy += energy;
    const onThirds = Math.abs(x - x0) < width * 0.06 || Math.abs(x - x1) < width * 0.06
      || Math.abs(y - y0) < height * 0.06 || Math.abs(y - y1) < height * 0.06;
    if (onThirds) thirdsEnergy += energy;
  }
  const n = width * height;
  const meanLuminance = lumSum / n;
  const nearBlackShare = nearBlack / n;
  const thirdsShare = totalEnergy > 0 ? thirdsEnergy / totalEnergy : 0;
  const flags = [];
  if (meanLuminance < 0.08) flags.push("very_dark: mean luminance < 0.08");
  if (meanLuminance > 0.92) flags.push("blown_out: mean luminance > 0.92");
  if (nearBlackShare > 0.6) flags.push("mostly_near_black: >60% of pixels under 0.04 luma");
  if (lumMax - lumMin < 1e-6) flags.push("flat: zero luminance variance (blank frame?)");
  return { ok: true, width, height, meanLuminance, nearBlackShare, thirdsShare,
    flags, verdict: "numbers only — shot judgement is Ramaj/editor seat vs the reference plate" };
}

/** Grade a binary PPM (P6) — the dependency-free interchange format the
 * editor capture step can emit; PNG decode stays in the editor tool. */
export function gradePpm(buf) {
  const text = buf.toString("latin1");
  const m = text.match(/^P6\s+(\d+)\s+(\d+)\s+(\d+)\s/);
  if (!m) return { ok: false, reason: "not a P6 PPM" };
  const [, w, h, max] = m.map(Number);
  if (max !== 255) return { ok: false, reason: `unsupported PPM maxval ${max}` };
  const start = m[0].length;
  const rgb = buf.subarray(start, start + w * h * 3);
  if (rgb.length < w * h * 3) return { ok: false, reason: "truncated PPM pixel data" };
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = rgb[i * 3]; rgba[i * 4 + 1] = rgb[i * 3 + 1];
    rgba[i * 4 + 2] = rgb[i * 3 + 2]; rgba[i * 4 + 3] = 255;
  }
  return gradePixels(rgba, w, h);
}
