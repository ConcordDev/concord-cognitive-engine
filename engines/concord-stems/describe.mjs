#!/usr/bin/env node
// Work out a split song's tempo, bars, key, sections, chords, drum pattern,
// bass line, melody and best loops from its stems.
//
//   node describe.mjs <stem.wav...>      (files named vocals.wav, drums.wav, …)
//
// Prints {"progress":0..1} lines, then {"ok":true,"anatomy":{...}} or
// {"ok":false,"reason","detail"}.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { takeApart } from "./anatomy/index.mjs";
import { readWav } from "./wav.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Basic Pitch, ready to call, or null when it can't load here (the breakdown then has no notes or chords). */
export async function noteModel(threads = Math.max(1, Math.min(4, os.cpus().length - 1))) {
  try {
    const ort = createRequire(path.join(HERE, "../../server/package.json"))("onnxruntime-node");
    const session = await ort.InferenceSession.create(path.join(HERE, "models/basic-pitch.onnx"), { intraOpNumThreads: threads, interOpNumThreads: 1 });
    return async (x) => {
      const r = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", x, [1, x.length, 1]) });
      return { note: r["StatefulPartitionedCall:1"].data, onset: r["StatefulPartitionedCall:2"].data };
    };
  } catch { return null; }
}

async function main(files) {
  const say = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
  if (!files.length) { say({ ok: false, reason: "usage", detail: "describe.mjs <stem.wav...>" }); return 2; }
  try { os.setPriority(10); } catch { /* not allowed here */ }
  try {
    const stems = {};
    let rate = 0;
    for (const f of files) { const w = readWav(f); stems[path.basename(f, ".wav")] = w.channels; rate = w.rate; }
    const anatomy = await takeApart(stems, rate, await noteModel(), (progress) => say({ progress }));
    say({ ok: true, anatomy });
    return 0;
  } catch (e) { say({ ok: false, reason: "describe_error", detail: String(e?.message || e).slice(0, 500) }); return 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
