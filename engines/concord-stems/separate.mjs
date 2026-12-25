#!/usr/bin/env node
// Split a WAV into vocals, drums, bass and other with Demucs (htdemucs, Meta,
// MIT), using the onnxruntime-node the backend already ships. No Python.
//
//   node separate.mjs <input.wav> <out_dir> --model <model.onnx> [--threads N]
//
// Same contract as separate.py: each stem is a 32-bit float WAV with the
// input's rate, channel count and length, and the last line printed is
// {"ok":true,"stems":{...}} or {"ok":false,"reason","detail"}. Before that it
// prints {"progress":0..1} after every segment really finished.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readWav, resample, writeWav } from "./wav.mjs";

export const MODEL_RATE = 44100;
/** The model's fixed input: 7.8 s of stereo. */
export const SEGMENT = 343980;
export const STEMS = ["drums", "bass", "other", "vocals"];
const OVERLAP = SEGMENT >> 2;
const HOP = SEGMENT - OVERLAP;

/**
 * Run the model over a whole song in overlapping segments.
 * `run(input)` takes [2 × SEGMENT] samples and resolves to [4 stems × 2 × SEGMENT].
 */
export async function separate(left, right, run, onProgress = () => {}) {
  const total = left.length;
  // Levelled the way the model was trained, and put back afterwards.
  let mean = 0;
  for (let i = 0; i < total; i++) mean += (left[i] + right[i]) / 2;
  mean /= total || 1;
  let dev = 0;
  for (let i = 0; i < total; i++) dev += ((left[i] + right[i]) / 2 - mean) ** 2;
  dev = Math.sqrt(dev / (total || 1)) || 1;

  const out = STEMS.map(() => [new Float32Array(total), new Float32Array(total)]);
  const weight = new Float32Array(total);
  const fade = (i) => Math.min(1, (i + 1) / OVERLAP, (SEGMENT - i) / OVERLAP);
  const starts = [];
  for (let s = 0; s === 0 || s < total - OVERLAP; s += HOP) starts.push(s);
  for (const [k, start] of starts.entries()) {
    const n = Math.min(SEGMENT, total - start);
    const input = new Float32Array(SEGMENT * 2);
    for (let i = 0; i < n; i++) {
      input[i] = (left[start + i] - mean) / dev;
      input[SEGMENT + i] = (right[start + i] - mean) / dev;
    }
    const got = await run(input);
    for (let i = 0; i < n; i++) weight[start + i] += fade(i);
    out.forEach((pair, s) => pair.forEach((ch, c) => {
      const at = (s * 2 + c) * SEGMENT;
      for (let i = 0; i < n; i++) ch[start + i] += got[at + i] * fade(i);
    }));
    onProgress((k + 1) / starts.length);
  }
  for (const pair of out) for (const ch of pair) for (let i = 0; i < total; i++) ch[i] = (ch[i] / weight[i]) * dev;
  // Whatever no stem claimed goes to "other", so the four add back to the song exactly.
  const rest = out[STEMS.indexOf("other")];
  [left, right].forEach((mix, c) => {
    for (let i = 0; i < total; i++) rest[c][i] += mix[i] - out.reduce((sum, pair) => sum + pair[c][i], 0);
  });
  return Object.fromEntries(STEMS.map((name, s) => [name, out[s]]));
}

async function main(argv) {
  const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
  const model = opt("--model");
  const threads = Number(opt("--threads")) || Math.max(1, Math.min(8, os.cpus().length - 1));
  const [input, outDir] = argv;
  if (!input || !outDir || !model) { say({ ok: false, reason: "usage", detail: "separate.mjs <input.wav> <out_dir> --model <model.onnx>" }); return 2; }
  const started = Date.now();
  // The website comes first: splitting only takes processor time nobody else wants.
  try { os.setPriority(10); } catch { /* not allowed here */ }
  let wav;
  try {
    wav = readWav(input);
    if (!wav.channels[0].length) throw new Error("WAV is empty");
  } catch (e) { say({ ok: false, reason: "bad_input", detail: String(e.message || e) }); return 1; }
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const ort = createRequire(path.join(here, "../../server/package.json"))("onnxruntime-node");
    const session = await ort.InferenceSession.create(model, { intraOpNumThreads: threads, interOpNumThreads: 1 });
    const frames = wav.channels[0].length;
    const stereo = [wav.channels[0], wav.channels[1] || wav.channels[0]].map((c) => resample(c, wav.rate, MODEL_RATE));
    const stems = await separate(stereo[0], stereo[1], async (x) => {
      const r = await session.run({ mix: new ort.Tensor("float32", x, [1, 2, SEGMENT]) });
      return r.stems.data;
    }, (progress) => say({ progress }));
    fs.mkdirSync(outDir, { recursive: true });
    const paths = {};
    for (const [name, pair] of Object.entries(stems)) {
      const back = pair.map((c) => resample(c, MODEL_RATE, wav.rate, frames));
      const channels = wav.channels.length === 1 ? [back[0].map((v, i) => (v + back[1][i]) / 2)] : back;
      paths[name] = path.resolve(outDir, `${name}.wav`);
      writeWav(paths[name], channels, wav.rate);
    }
    say({ ok: true, stems: paths, seconds: Math.round((Date.now() - started) / 100) / 10 });
    return 0;
  } catch (e) { say({ ok: false, reason: "separation_error", detail: String(e?.message || e).slice(0, 500) }); return 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
