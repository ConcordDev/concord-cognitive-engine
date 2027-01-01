// server/lib/conkay/sculpt/worker.js: makeDesign, off the main thread.
import { parentPort } from "node:worker_threads";
import { makeDesign } from "./make.js";

parentPort.on("message", async ({ id, design }) => {
  try { parentPort.postMessage({ id, made: await makeDesign(design) }); } catch (e) { parentPort.postMessage({ id, error: String(e?.message || e) }); }
});
