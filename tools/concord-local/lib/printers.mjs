// 3D printers this computer looks after.
//
// The person adds each printer here, at their own computer: its address, its
// access code, and the slicer settings to use for each material. The address
// and settings live in printers.json; the code lives with the device key.
// Concord is told only the printer's name, family, size and materials.
//
// What Concord can ask for:
//   printer_status   read-only
//   printer_print    slice a model, then ALWAYS ask the person, then print
//   printer_control  pause and stop at once; resume asks the person
// Every command is followed by reading the printer again, and the answer says
// what the printer reports, not what it was told.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requestApproval } from './approvals.mjs';
import { ensureConfigDir, isPaused, readJson, writeJsonAtomic } from './config.mjs';
import { ToolError } from './grants.mjs';
import { getPrinterCode, setPrinterCode } from './keys.mjs';
import { CONNECTORS, printerAddress } from './printer-connectors.mjs';
import { sha256Hex } from './receipts.mjs';

export const PRINT_APPROVAL_TIMEOUT_MS = 5 * 60_000;
export const MAX_MODEL_BYTES = 24 * 1024 * 1024;
const SLICE_TIMEOUT_MS = 10 * 60_000;
const MAX_PRINTERS = 16;
const IDLE = new Set(['idle', 'finished']);

const file = (configDir) => path.join(configDir, 'printers.json');
const bad = (message) => { throw new ToolError('bad_printer', message); };
const materialName = (m) => String(m || '').trim().toUpperCase().replace(/[^A-Z0-9+ -]/g, '').slice(0, 24);
/** "PLA Matte" and "PLA+" are PLA to a printer; "PLA-CF" is not, because it needs a hard nozzle. */
const materialFamily = (m) => materialName(m).replace(/\+/g, '').split(' ')[0];

export function listPrinters(configDir) {
  const list = readJson(file(configDir), null)?.printers;
  return Array.isArray(list) ? list.filter((p) => p?.id && CONNECTORS[p.kind]) : [];
}
function save(configDir, printers) {
  ensureConfigDir(configDir);
  writeJsonAtomic(file(configDir), { version: 1, printers });
}
export function findPrinter(configDir, idOrName) {
  const list = listPrinters(configDir), key = String(idOrName ?? '').trim();
  const hit = list.find((p) => p.id === key) || list.find((p) => p.name.toLowerCase() === key.toLowerCase());
  if (!hit) throw new ToolError('printer_not_found', list.length ? 'That printer is not set up on this computer.' : 'No printer is set up on this computer yet.');
  return hit;
}

/** What Concord is told about a printer. No address, no code, no file paths. */
export function heartbeatPrinter(p) {
  return {
    id: p.id, name: p.name, kind: p.kind, model: p.model || null, bedMm: p.bedMm || null,
    materials: p.slicer ? Object.keys(p.materials || {}) : [], canSlice: Boolean(p.slicer),
  };
}

/** "220x220x250" -> [220, 220, 250] in mm. */
export function parseBed(text) {
  const v = String(text || '').toLowerCase().split(/[x,×]/).map((s) => Number(s.trim()));
  if (v.length !== 3 || v.some((n) => !(n > 10 && n < 5000))) bad('Give the print size as width x depth x height in mm, like 220x220x250.');
  return v;
}

const live = (configDir, p, { fetchImpl = fetch, keyOpts } = {}) => ({ address: p.address, serial: p.serial, code: getPrinterCode(configDir, p.id, keyOpts), fetch: fetchImpl });

/** Add a printer. It has to answer before it is saved, so a wrong address or code shows up now. */
export async function addPrinter(configDir, { kind, address, name, model, code, serial, bed, centreOrigin }, opts = {}) {
  const c = CONNECTORS[kind];
  if (!c) bad(`Concord Local does not know "${kind}". It knows: ${Object.keys(CONNECTORS).join(', ')}.`);
  const printers = listPrinters(configDir);
  if (printers.length >= MAX_PRINTERS) bad(`${MAX_PRINTERS} printers is the most one computer can look after.`);
  if (c.needs.code === 'required' && !code) bad(`This printer needs its ${c.needs.codeName}.`);
  if (c.needs.serial && !serial) bad('This printer needs its serial number: --serial SN…');
  const p = {
    id: `prn_${crypto.randomBytes(8).toString('hex')}`, kind,
    name: String(name || model || c.label).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) || c.label,
    model: model ? String(model).slice(0, 80) : null, address: printerAddress(kind, address),
    ...(serial ? { serial: String(serial).trim().slice(0, 80) } : {}),
    bedMm: parseBed(bed), ...(centreOrigin ? { centreOrigin: true } : {}),
    slicer: null, materials: {}, addedAt: new Date().toISOString(),
  };
  if (printers.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) bad(`A printer called "${p.name}" is already set up. Give this one another --name.`);
  const status = await c.status({ address: p.address, serial: p.serial, code: code || null, fetch: opts.fetchImpl || fetch });
  if (code) setPrinterCode(configDir, p.id, String(code), opts.keyOpts);
  save(configDir, [...printers, p]);
  return { printer: p, status };
}

export function removePrinter(configDir, idOrName, { keyOpts } = {}) {
  const p = findPrinter(configDir, idOrName);
  save(configDir, listPrinters(configDir).filter((x) => x.id !== p.id));
  try { setPrinterCode(configDir, p.id, null, keyOpts); } catch { /* no code was stored */ }
  return p;
}

function change(configDir, idOrName, patch) {
  const p = findPrinter(configDir, idOrName), next = { ...p, ...patch(p) };
  save(configDir, listPrinters(configDir).map((x) => (x.id === p.id ? next : x)));
  return next;
}
const existing = (f, what) => { const abs = path.resolve(String(f || '')); if (!f || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) bad(`${what} was not found: ${f}`); return abs; };

/** Which slicer program makes this printer's files. */
export function setSlicer(configDir, idOrName, program, family) {
  const app = existing(program, 'The slicer program');
  const kind = family || (/prusa|super/i.test(path.basename(app)) ? 'prusa' : 'orca');
  if (!['prusa', 'orca'].includes(kind)) bad('The slicer family is prusa or orca.');
  return change(configDir, idOrName, () => ({ slicer: { app, family: kind } }));
}
/** The slicer settings to use for one material. No settings files removes it. */
export function setMaterial(configDir, idOrName, material, files = []) {
  const m = materialName(material);
  if (!m) bad('Name the material, like PLA.');
  const abs = files.map((f) => existing(f, 'The settings file'));
  return change(configDir, idOrName, (p) => { const { [m]: _old, ...rest } = p.materials || {}; return { materials: abs.length ? { ...rest, [m]: abs } : rest }; });
}

// ── slicing ──────────────────────────────────────────────────────────────────

/** The slicer's command line. The program and settings files come only from printers.json. */
export function sliceArgs(p, settings, model, outDir) {
  // PrusaSlicer's command line puts a part at 0,0, the corner of most plates, unless told where the middle is.
  const middle = p.centreOrigin ? '0,0' : `${p.bedMm[0] / 2},${p.bedMm[1] / 2}`;
  if (p.slicer.family === 'prusa') return ['--export-gcode', ...settings.flatMap((f) => ['--load', f]), '--center', middle, '--output', path.join(outDir, 'print.gcode'), model];
  const filaments = [], rest = [];
  for (const f of settings) (readJson(f, null)?.type === 'filament' ? filaments : rest).push(f);
  return [...(rest.length ? ['--load-settings', rest.join(';')] : []), ...(filaments.length ? ['--load-filaments', filaments.join(';')] : []), '--slice', '0', '--outputdir', outDir, model];
}
const run = (app, args, timeout) => new Promise((resolve) => {
  execFile(app, args, { timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => resolve({ err, said: `${stderr || ''}\n${stdout || ''}` }));
});

/** Time and weight as the slicer wrote them into the file, or null. */
export function readEstimates(gcode) {
  const ends = `${gcode.subarray(0, 64 * 1024).toString('latin1')}\n${gcode.subarray(-256 * 1024).toString('latin1')}`;
  return {
    time: /; (?:estimated printing time(?: \(normal mode\))?|total estimated time)\s*[=:]\s*([0-9dhms ]+)/i.exec(ends)?.[1].trim() || null,
    grams: Number(/; (?:total )?filament used \[g\]\s*[=:]\s*([\d.]+)/i.exec(ends)?.[1]) || null,
  };
}

const PLATE_SLACK_MM = 5; // purge lines often start just off the plate

/**
 * Follow the print file and refuse it if it lays plastic off the plate or above the top.
 * Slicers run from the command line do not reliably refuse this themselves.
 */
export function assertFits(gcode, p) {
  const [w, d, h] = p.bedMm, x0 = p.centreOrigin ? -w / 2 : 0, y0 = p.centreOrigin ? -d / 2 : 0;
  let relative = false, eRelative = false, e = 0, laid = 0;
  const at = { X: null, Y: null, Z: null };
  for (const raw of gcode.toString('latin1').split('\n')) {
    const line = raw.split(';')[0].trim();
    if (!line) continue;
    const words = line.split(/\s+/), cmd = words[0].toUpperCase();
    if (cmd === 'G90') { relative = false; eRelative = false; } else if (cmd === 'G91') { relative = true; eRelative = true; } else if (cmd === 'M83') eRelative = true; else if (cmd === 'M82') eRelative = false;
    if (!['G0', 'G1', 'G2', 'G3', 'G92'].includes(cmd)) continue;
    let extrudes = false;
    for (const word of words.slice(1)) {
      const k = word[0].toUpperCase(), v = Number(word.slice(1));
      if (!Number.isFinite(v)) continue;
      if (k === 'E') { if (cmd === 'G92') e = v; else if (eRelative) extrudes = v > 0; else { extrudes = v > e; e = v; } } else if (k in at) at[k] = relative && cmd !== 'G92' ? (at[k] ?? 0) + v : v;
    }
    if (!extrudes || cmd === 'G92' || at.X === null || at.Y === null) continue;
    laid += 1;
    if (at.X < x0 - PLATE_SLACK_MM || at.X > x0 + w + PLATE_SLACK_MM || at.Y < y0 - PLATE_SLACK_MM || at.Y > y0 + d + PLATE_SLACK_MM || (at.Z ?? 0) > h + 0.5) {
      throw new ToolError('does_not_fit', `The print would run off ${p.name}'s ${w} x ${d} x ${h} mm space. Make the part smaller or split it. Nothing was started.`);
    }
  }
  if (!laid) throw new ToolError('slice_failed', 'The slicer made a file with nothing to print in it.');
}

async function slice(p, material, model, timeoutMs = SLICE_TIMEOUT_MS) {
  const settings = p.materials?.[material];
  if (!p.slicer) throw new ToolError('no_slicer', 'No slicer is set up for this printer. On this computer run: concord-local printer slicer');
  if (!settings) throw new ToolError('no_material', `No slicer settings are set up for ${material} on this printer. On this computer run: concord-local printer material`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'concord-print-'));
  try {
    const input = path.join(dir, 'model.stl'), out = path.join(dir, 'out');
    fs.mkdirSync(out);
    fs.writeFileSync(input, model, { mode: 0o600 });
    const { err, said } = await run(p.slicer.app, sliceArgs(p, settings, input, out), timeoutMs);
    const made = fs.readdirSync(out).find((f) => f.endsWith('.gcode'));
    if (err || !made) {
      const line = said.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).reverse().find((l) => /error|fail|outside|empty|cannot|unable|too /i.test(l));
      throw new ToolError('slice_failed', err?.killed ? 'The slicer took too long and was stopped.' : `The slicer could not make a print file${line ? `: ${line.replaceAll(dir, '').slice(0, 200)}` : '.'}`);
    }
    return fs.readFileSync(path.join(out, made));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// ── the tools ────────────────────────────────────────────────────────────────

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Read the printer until it reports one of `states`, or time runs out. Returns the last thing it said. */
async function readUntil(c, p, states, { tries = 10, everyMs = 2_000 } = {}) {
  let last = null;
  for (let i = 0; i < tries; i += 1) {
    try { last = await c.status(p); if (states.includes(last.state)) return { last, reached: true }; } catch { /* a busy printer may miss one read */ }
    if (i < tries - 1) await wait(everyMs);
  }
  return { last, reached: false };
}

function readyFor(s, material) {
  if (!IDLE.has(s.state)) throw new ToolError('printer_busy', s.state === 'error' ? s.message || 'The printer reports a fault. Look at its screen.' : `The printer is ${s.state === 'busy' ? 'busy' : s.state}. Nothing was started.`);
  if (!s.loaded) return null; // this printer cannot say what is in it
  // The file is made for the printer's first feed, so that is the one that has to match.
  const first = [...s.loaded].sort((a, b) => a.slot - b.slot)[0];
  if (!first || first.slot !== 1) throw new ToolError('wrong_material', `Load ${material} in the printer's first slot. Nothing was started.`);
  if (!first.type || first.type === '?') return null;
  if (materialFamily(first.type) !== materialFamily(material)) throw new ToolError('wrong_material', `The printer has ${first.type} in its first slot, and this print is set for ${material}. Nothing was started.`);
  return first.type;
}

async function print(configDir, p, input, ctx) {
  const c = CONNECTORS[p.kind], at = live(configDir, p, ctx), material = materialName(input.material);
  const title = String(input.name || 'part').replace(/[^\w .-]+/g, ' ').trim().slice(0, 60) || 'part';
  const model = Buffer.from(String(input.modelBase64 || ''), 'base64');
  if (!model.length) throw new ToolError('bad_input', 'There is no model to print.');
  if (model.length > MAX_MODEL_BYTES) throw new ToolError('too_large', 'That model file is too large to send to a printer.');
  const modelSha256 = sha256Hex(model);
  if (input.sha256 !== modelSha256) throw new ToolError('bad_input', 'The model did not arrive whole. Nothing was started.');
  readyFor(await c.status(at), material);
  const gcode = await slice(p, material, model, ctx.sliceTimeoutMs);
  assertFits(gcode, p);
  const est = readEstimates(gcode), gcodeSha256 = sha256Hex(gcode);
  const fileName = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'part'}-${gcodeSha256.slice(0, 6)}.gcode`;
  const approval = await requestApproval(configDir, {
    kind: 'printer_print', grant: { id: p.id, name: p.name },
    summary: `Print "${title}" in ${material} on ${p.name}${est.time || est.grams ? ` (${[est.time && `about ${est.time}`, est.grams && `${Math.round(est.grams)} g`].filter(Boolean).join(', ')})` : ''}`,
    detail: { warning: `Check that the plate is empty and ${material} is loaded. The printer will heat up and move on its own.`, material, time: est.time, grams: est.grams, printer: p.name },
    args: { printerId: p.id, fileName, material, modelSha256, gcodeSha256 },
    timeoutMs: ctx.approvalTimeoutMs ?? PRINT_APPROVAL_TIMEOUT_MS,
    onPending: ctx.onApprovalPending, remoteApprovalQueue: ctx.remoteApprovalQueue,
  });
  if (isPaused(configDir)) throw new ToolError('paused', 'Concord Local was paused, so nothing was started.');
  readyFor(await c.status(at), material); // minutes may have passed since the first look
  const stored = await c.upload(at, { name: fileName, data: gcode });
  await c.start(at, stored);
  const { last, reached } = await readUntil(c, at, ['printing'], ctx.reads);
  return {
    ok: true, op: 'print', printer: p.name, file: fileName, material, time: est.time, grams: est.grams, started: reached, status: last, via: approval.via, afterHash: gcodeSha256,
    message: reached ? `${p.name} is printing "${title}".` : last?.message || `The file was sent, but ${p.name} has not said it is printing yet. Look at the printer.`,
  };
}

async function control(configDir, p, action, ctx) {
  if (!['pause', 'resume', 'stop'].includes(action)) throw new ToolError('bad_input', 'A printer can pause, resume or stop.');
  const c = CONNECTORS[p.kind], at = live(configDir, p, ctx);
  const now = await c.status(at);
  const from = { pause: ['printing'], resume: ['paused'], stop: ['printing', 'paused', 'busy'] }[action];
  if (!from.includes(now.state)) throw new ToolError('wrong_state', action === 'resume' ? 'The printer is not paused.' : 'Nothing is printing.');
  if (action === 'resume') {
    await requestApproval(configDir, {
      kind: 'printer_print', grant: { id: p.id, name: p.name }, summary: `Resume ${now.file ? `"${now.file}"` : 'the print'} on ${p.name}`,
      detail: { warning: 'Check that nothing is touching the printer. It will heat up and move on its own.', printer: p.name },
      args: { printerId: p.id, action, file: now.file }, timeoutMs: ctx.approvalTimeoutMs ?? PRINT_APPROVAL_TIMEOUT_MS,
      onPending: ctx.onApprovalPending, remoteApprovalQueue: ctx.remoteApprovalQueue,
    });
    if (isPaused(configDir)) throw new ToolError('paused', 'Concord Local was paused, so nothing was resumed.');
  }
  await c.control(at, action);
  const want = { pause: ['paused'], resume: ['printing'], stop: ['idle', 'finished'] }[action];
  const { last, reached } = await readUntil(c, at, want, ctx.reads);
  const did = { pause: 'paused', resume: 'printing again', stop: 'stopped' }[action];
  return { ok: true, op: action, printer: p.name, reached, status: last, message: reached ? `${p.name} is ${did}.` : `${p.name} was told to ${action}, but has not said it did. Look at the printer.` };
}

export const PRINTER_TOOLS = new Set(['printer_status', 'printer_print', 'printer_control']);

/** Run one printer call. Refusals come back as { ok:false, errorCode, message }, like every other tool. */
export async function executePrinterTool({ configDir, tool, input = {}, policy = null, ...ctx }) {
  let p = null;
  try {
    p = findPrinter(configDir, input.printerId);
    if (policy?.printersAllowed === false) throw new ToolError('policy_forbidden', 'Your institution does not allow printers through Concord Local.');
    if (tool === 'printer_status') return { result: { ok: true, op: 'status', printer: p.name, status: await CONNECTORS[p.kind].status(live(configDir, p, ctx)), workspaceId: p.id } };
    const r = tool === 'printer_print' ? await print(configDir, p, input, ctx) : await control(configDir, p, input.action, ctx);
    return { result: { ...r, workspaceId: p.id } };
  } catch (err) {
    return { result: { ok: false, errorCode: err instanceof ToolError ? err.code : 'internal_error', message: err.message, ...(p ? { workspaceId: p.id } : {}) } };
  }
}
