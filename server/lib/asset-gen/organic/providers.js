// server/lib/asset-gen/organic/providers.js
//
// Node → scripts/organic_gen_cli.py bridge. Same shape as
// lib/conkay/occ-bridge.js: execFile a venv Python with a JSON payload, read
// ONE JSON object back. The HF token is read from the environment or from
// ~/.zuko/secrets/huggingface.env at call time and passed only through the
// child's environment — never logged, never put on argv. Remote provider
// order and caps live in remote-3d.js; this file is the Hugging Face leg.

import fs from "fs";
import os from "os";
import path from "path";
import { execFile } from "child_process";
import { fileURLToPath } from "url";
import { generate3dRemote, gen3dConfig } from "./remote-3d.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(__dirname, "../../../scripts/organic_gen_cli.py");
const DEFAULT_PYTHON = path.join(os.homedir(), ".zuko", "venvs", "concord-gen", "bin", "python");
const SECRETS_FILE = path.join(os.homedir(), ".zuko", "secrets", "huggingface.env");
const TIMEOUT_MS = 10 * 60 * 1000;

export function resolvePython() {
  return process.env.CONCORD_GEN_PYTHON || DEFAULT_PYTHON;
}

const fsp = fs.promises;

/**
 * Read a file with a hard size cap: stat first, then stream and abort
 * past the cap. Provider output files are never read unbounded.
 */
export async function readFileCapped(filePath, maxBytes) {
  const stat = await fsp.stat(filePath);
  if (!stat.isFile() || stat.size > maxBytes) {
    const err = new Error(`file_too_large: ${path.basename(filePath)} exceeds ${maxBytes} bytes`);
    err.code = "file_too_large";
    throw err;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of fs.createReadStream(filePath)) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error(`file_too_large: ${path.basename(filePath)} exceeds ${maxBytes} bytes`);
      err.code = "file_too_large";
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readHfToken() {
  if (process.env.HF_TOKEN) return process.env.HF_TOKEN;
  try {
    const line = (await readFileCapped(SECRETS_FILE, 64 * 1024)).toString("utf8").split("\n").find((l) => l.startsWith("HF_TOKEN="));
    return line ? line.slice("HF_TOKEN=".length).trim() : null;
  } catch {
    return null;
  }
}

/** Run one CLI command; always resolves to a result object, never throws. */
export async function runGenCli(command, payload, { timeoutMs = TIMEOUT_MS } = {}) {
  const python = resolvePython();
  try { await fsp.access(python); } catch { return { ok: false, reason: "no_python_env", spent: false, python }; }
  const token = await readHfToken();
  const env = { ...process.env, PYTHONUNBUFFERED: "1" };
  if (token) env.HF_TOKEN = token;
  return new Promise((resolve) => {
    execFile(python, [CLI, command, JSON.stringify(payload)], { env, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        // The result is the last JSON line; anything a library prints first is ignored.
        const line = String(stdout || "").trim().split("\n").reverse().find((l) => l.startsWith("{"));
        if (line) {
          try { return resolve({ ...JSON.parse(line), authenticated: !!token }); } catch { /* fall through */ }
        }
        resolve({
          ok: false,
          reason: err?.killed ? "timeout" : "cli_failed",
          error: String(err?.message || stderr || "no output").slice(0, 400),
        });
      });
  });
}

// ── Hugging Face fallback ───────────────────────────────────────────────────
// The hosted open-weight path (FLUX.1-schnell concept, TRELLIS mesh) is the
// last resort behind the remote providers in remote-3d.js. It is also how a
// text request gets the reference image the image-only fallback needs.


export async function generateConcept(payload) {
  return runGenCli("concept", payload, { timeoutMs: 3 * 60 * 1000 });
}

export async function generateMesh(payload) {
  return runGenCli("mesh", payload);
}

/** Reference image for a text request, as base64 PNG bytes. */
export async function conceptImageFor3d({ prompt, seed = 0 } = {}) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "concord-gen3d-"));
  try {
    const out = path.join(dir, "concept.img");
    const r = await generateConcept({
      prompt: `a single object, product shot, plain white background, centered, full object visible, no text, ${prompt}`,
      out, seed, width: 512, height: 512,
    });
    if (!r.ok) return { ok: false, reason: r.reason || "concept_failed", error: r.error };
    const sharp = (await import("sharp")).default;
    const png = await sharp(await readFileCapped(out, gen3dConfig().maxImageBytes)).png().toBuffer();
    return { ok: true, imageB64: png.toString("base64"), provider: r.provider };
  } catch (err) {
    return { ok: false, reason: "concept_failed", error: String(err?.message || err) };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Hugging Face fallback for generate3dRemote: concept image (when the
 * request did not already supply one) -> TRELLIS mesh, GLB bytes back.
 */
export async function hfGenerate3d({ prompt = null, imageB64 = null, seed = 0 } = {}) {
  void prompt;
  // The concept image must arrive moderated from remote-3d.js; this leg
  // never generates its own unmoderated concept from a prompt.
  if (!imageB64) return { ok: false, reason: "concept_required", spent: false, error: "a moderated concept image is required" };
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "concord-gen3d-"));
  try {
    const conceptB64 = imageB64;
    const imagePath = path.join(dir, "concept.png");
    await fsp.writeFile(imagePath, Buffer.from(conceptB64, "base64"));
    const out = path.join(dir, "model.glb");
    const mesh = await generateMesh({ image: imagePath, out, seed });
    if (!mesh.ok) return { ok: false, reason: mesh.reason || "mesh_failed", spent: mesh.spent, error: mesh.error, attempts: mesh.attempts };
    return { ok: true, glbBuffer: await readFileCapped(out, gen3dConfig().maxGlbBytes), conceptB64, faces: mesh.faces };
  } catch (err) {
    return { ok: false, reason: "provider_error", error: String(err?.message || err) };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Full remote flow with the Hugging Face fallback wired in. */
export async function generate3dAsset(opts = {}) {
  return generate3dRemote({
    hfGenerate: hfGenerate3d,
    conceptImage: conceptImageFor3d,
    ...opts,
  });
}
