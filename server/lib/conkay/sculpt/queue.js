// server/lib/conkay/sculpt/queue.js
//
// One design is made at a time, in a worker thread with its own memory and time
// limits, so a heavy shape can slow down the next shape but never the site.

import { Worker } from "node:worker_threads";

export const TIME_LIMIT_MS = 75_000;
const WAITING_MOST = 12;
let worker = null, now = null, seq = 0;
const waiting = [];

function stop() { const w = worker; worker = null; w?.terminate().catch(() => {}); }
function finish(answer) { const job = now; now = null; if (!job) return; clearTimeout(job.timer); job.done(answer); next(); }
function next() {
  if (now || !waiting.length) { if (!now) worker?.unref(); return; }
  now = waiting.shift();
  if (!worker) {
    const w = new Worker(new URL("./worker.js", import.meta.url), { resourceLimits: { maxOldGenerationSizeMb: 900 } }); worker = w;
    w.on("message", (m) => { if (w === worker && m.id === now?.id) finish(m.error ? { ok: false, error: "make_failed", message: "That shape couldn't be made." , detail: m.error } : m.made); });
    const gone = (e) => { if (w !== worker) return; worker = null; finish({ ok: false, error: "too_big", message: "That shape needed more memory than one design is allowed. Ask for something simpler.", detail: String(e?.message || e) }); };
    w.on("error", gone); w.on("exit", gone);
  }
  worker.ref();
  now.timer = setTimeout(() => { stop(); finish({ ok: false, error: "too_slow", message: `That shape took longer than ${Math.round(now.limitMs / 1000)} seconds to make. Ask for something simpler.` }); }, now.limitMs);
  worker.postMessage({ id: now.id, design: now.design });
}

/** Make a checked design. Always answers; never throws. */
export function makeInWorker(design, { limitMs = TIME_LIMIT_MS } = {}) {
  if (waiting.length >= WAITING_MOST) return Promise.resolve({ ok: false, error: "busy", message: "A lot of shapes are being made right now. Try again in a minute." });
  return new Promise((done) => { waiting.push({ id: (seq += 1), design, limitMs, done }); next(); });
}

/** For tests and shutdown. */
export function stopSculptWorker() { stop(); }
