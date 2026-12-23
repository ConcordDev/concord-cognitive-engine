// server/lib/concord-local/printing.js
//
// Sending a part of a ConKay design to the person's own 3D printer.
//
// This server never talks to a printer. It hands the part to Concord Local on
// the person's computer, which slices it with their settings, asks them, and
// only then prints (tools/concord-local/lib/printers.mjs). Slicing and waiting
// for a yes take minutes, so a print is a job: it starts here, and `jobs` says
// how it went in the device's own words.

import crypto from "node:crypto";
import { makePackForBuild } from "../conkay/build/index.js";
import { executorForUserTier2, printersForUser } from "./tier2-registry.js";

const PRINT_TIMEOUT_MS = 30 * 60_000;
const QUICK_TIMEOUT_MS = 20_000;
const CONTROL_TIMEOUT_MS = 40_000;
const JOBS_KEPT = 20;
const no = (error, message) => ({ ok: false, error, message });

/** userId → newest first. Kept in memory: the printer itself is the record of what is printing. */
const jobs = new Map();

/** Which families have printed a part for us on real hardware. Add one only after it has. */
export const TESTED_KINDS = new Set();

export function listPrinters(userId) {
  return printersForUser(userId).map((p) => ({
    id: p.id, name: p.name, kind: p.kind, model: p.model, bedMm: p.bedMm, materials: p.materials, canSlice: p.canSlice, computer: p.deviceName,
    tested: TESTED_KINDS.has(p.kind),
    reachable: p.online && !p.paused && !p.blocked,
    why: !p.online ? `Concord Local is not running on ${p.deviceName}.` : p.paused ? `Concord Local is paused on ${p.deviceName}.` : p.blocked ? `${p.deviceName} needs to be confirmed again in Settings.` : null,
  }));
}

function find(userId, printerId) {
  const p = printersForUser(userId).find((x) => x.id === String(printerId || ""));
  if (!p) return no("printer_not_found", "That printer is not set up on any of your computers.");
  const shown = listPrinters(userId).find((x) => x.id === p.id);
  return shown.reachable ? { ok: true, printer: p } : no("printer_offline", `${shown.why} Start it there, then try again.`);
}

async function onDevice(userId, p, tool, input, timeoutMs) {
  const ex = executorForUserTier2(userId, { deviceId: p.deviceId, timeoutMs });
  if (!ex) return no("printer_offline", `Concord Local is not running on ${p.deviceName}.`);
  const r = await ex.execute(tool, { ...input, printerId: p.id });
  if (r?.ok) return r;
  return no(r?.code || "printer_error", r?.error || r?.message || "The printer did not do that.");
}

export async function printerStatus(userId, printerId) {
  const f = find(userId, printerId);
  if (!f.ok) return f;
  const r = await onDevice(userId, f.printer, "printer_status", {}, QUICK_TIMEOUT_MS);
  return r.ok ? { printerId: f.printer.id, name: f.printer.name, status: r.status } : r;
}

function addJob(userId, job) {
  const list = jobs.get(userId) || [];
  const j = { id: `print_${crypto.randomUUID()}`, state: "waiting", startedAt: new Date().toISOString(), finishedAt: null, message: null, ...job };
  jobs.set(userId, [j, ...list].slice(0, JOBS_KEPT));
  return j;
}
const finish = (job, r) => Object.assign(job, {
  state: r.ok ? (r.started === false || r.reached === false ? "check" : "sent") : "refused",
  finishedAt: new Date().toISOString(), message: r.message || null, error: r.ok ? null : r.error, time: r.time ?? null, grams: r.grams ?? null,
});
/** The job, a moment later: an answer that comes straight back (a busy printer) is worth showing at once. */
async function begin(job, work) {
  const done = work.then((r) => finish(job, r), () => finish(job, no("printer_error", "That did not work. Try again.")));
  await Promise.race([done, new Promise((r) => { setTimeout(r, 1_500).unref?.(); })]);
  return job.state === "refused" ? no(job.error, job.message) : { job: { ...job } };
}

export const jobsForUser = (userId) => (jobs.get(String(userId)) || []).map((j) => ({ ...j }));
const waitingOn = (userId, printerId) => (jobs.get(userId) || []).find((j) => j.printerId === printerId && j.state === "waiting");

/** The parts of a design that are 3D printed, each with its file. */
export async function printableParts(db, userId, buildId) {
  if (!buildId) return no("design_needed", "Say which design to print from.");
  const r = await makePackForBuild(db, { id: buildId, userId });
  if (!r.ok) return no(r.error, r.error === "not_found" ? "That design wasn't found in your account." : r.message || "This design can't be opened yet.");
  const files = new Map(r.files.map((f) => [f.name, f.data]));
  const parts = r.pack.parts.filter((p) => p.how === "print").map((p) => {
    const stl = p.files.find((f) => f.endsWith(".stl"));
    return stl && files.has(stl) ? { name: p.name, names: p.names, qty: p.qty, size: p.size, material: p.material, file: stl, stl: files.get(stl) } : null;
  }).filter(Boolean);
  return { ok: true, buildId: r.id, design: r.pack.name, ready: r.pack.ready, parts };
}

const SAME = { POLYCARBONATE: "PC", PETG: "PET" };
const family = (m) => { const f = String(m || "").toUpperCase().match(/[A-Z]{2,}(?:-CF|-GF)?/)?.[0] || ""; return SAME[f] || f; };

export async function printPart(db, userId, { printerId, buildId, part, material, otherMaterial } = {}) {
  const f = find(userId, printerId);
  if (!f.ok) return f;
  const p = f.printer;
  if (waitingOn(userId, p.id)) return no("already_waiting", `${p.name} is already waiting on you. Approve or refuse that print first.`);
  if (!p.canSlice || !p.materials.length) return no("printer_not_ready", `${p.name} has no slicer settings yet. Finish its setup on ${p.deviceName}, or download the file and use your own slicer.`);
  const d = await printableParts(db, userId, buildId);
  if (!d.ok) return d;
  if (!d.parts.length) return no("nothing_to_print", "None of this design's parts are 3D printed.");
  const picked = part ? d.parts.find((x) => x.names.some((n) => n.toLowerCase() === String(part).toLowerCase()) || x.file === part) : d.parts.length === 1 ? d.parts[0] : null;
  if (!picked) return no("which_part", `Say which part: ${d.parts.map((x) => x.name).join(", ")}.`);
  const using = p.materials.find((m) => m.toLowerCase() === String(material || "").toLowerCase()) || (!material ? p.materials.find((m) => family(m) === family(picked.material)) : null);
  if (!using) return no("which_material", material ? `${p.name} is not set up for ${material}. It is set up for ${p.materials.join(", ")}.` : `Say which material: ${p.materials.join(", ")}.`);
  if (picked.material && family(using) !== family(picked.material) && otherMaterial !== true) {
    return no("other_material", `This part was checked in ${picked.material}. In ${using} those checks do not hold. Change the design's material, or choose to print it anyway.`);
  }
  const job = addJob(userId, { kind: "print", printerId: p.id, printer: p.name, part: picked.name, qty: picked.qty, material: using, design: d.design, buildId: d.buildId });
  return begin(job, onDevice(userId, p, "printer_print", {
    name: picked.name, material: using, modelBase64: picked.stl.toString("base64"), sha256: crypto.createHash("sha256").update(picked.stl).digest("hex"),
  }, PRINT_TIMEOUT_MS));
}

export async function controlPrinter(userId, printerId, action) {
  const f = find(userId, printerId);
  if (!f.ok) return f;
  if (action === "resume") {
    // Resuming heats and moves the printer, so the device asks first, like a print.
    if (waitingOn(userId, f.printer.id)) return no("already_waiting", `${f.printer.name} is already waiting on you.`);
    return begin(addJob(userId, { kind: "resume", printerId: f.printer.id, printer: f.printer.name }), onDevice(userId, f.printer, "printer_control", { action }, PRINT_TIMEOUT_MS));
  }
  const r = await onDevice(userId, f.printer, "printer_control", { action }, CONTROL_TIMEOUT_MS);
  return r.ok ? { printerId: f.printer.id, done: r.reached, message: r.message, status: r.status } : r;
}

export function _resetPrintJobsForTests() { jobs.clear(); }
