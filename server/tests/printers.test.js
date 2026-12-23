// A part of a ConKay design, all the way to a person's own 3D printer: the lens
// actions, the real device registry and approvals, the real Concord Local
// daemon, a slicer and a printer that keeps state. Only the last two are stand-ins.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { beforeEach } from "node:test";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

import registerPrinterActions from "../domains/printers.js";
import { approvalCard, askFirst } from "../lib/ask-first.js";
import { classifyLensActionRisk } from "../lib/mcp-hermes-identity.js";
import { checkBuild, saveBuild } from "../lib/conkay/build/index.js";
import { _resetPrintJobsForTests } from "../lib/concord-local/printing.js";
import { approvalKindAllowed, effectivePolicy, setPolicy } from "../lib/concord-local/policy.js";
import { createApproval, decideApproval, listApprovals, pollApproval } from "../lib/concord-local/approvals.js";
import { _resetTier2RegistryForTests, claimPairing, heartbeat, poll, sanitizeDeviceRecord, sanitizePrinters, serializeDevices, startPairing, submitResult } from "../lib/concord-local/tier2-registry.js";
import { up as migrate518 } from "../migrations/518_conkay_builds.js";
import { pairDevice } from "../../tools/concord-local/lib/client.mjs";
import { createDaemon } from "../../tools/concord-local/lib/daemon.mjs";
import { addPrinter, setMaterial, setSlicer } from "../../tools/concord-local/lib/printers.mjs";
import { mockPrinter } from "../../tools/concord-local/tests/mock-printers.mjs";

const KEY_OPTS = { platform: "linux", env: { CONCORD_LOCAL_KEY_STORAGE: "file" } };
const SLICER = fileURLToPath(new URL("../../tools/concord-local/tests/fake-slicer.mjs", import.meta.url));
const actions = new Map();
registerPrinterActions((domain, action, fn) => actions.set(`${domain}.${action}`, fn));

const { privateKey } = crypto.generateKeyPairSync("ed25519");
process.env.CONCORD_LOCAL_APPROVAL_SIGNING_KEY = privateKey.export({ type: "pkcs8", format: "pem" });

beforeEach(() => { _resetTier2RegistryForTests(); _resetPrintJobsForTests(); });

async function until(fn, ms = 10_000) {
  for (const t0 = Date.now(); ; await new Promise((r) => { setTimeout(r, 25); })) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error("waited too long");
  }
}

/** The device half of routes/concord-local.js. */
async function deviceServer() {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x"), chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {};
    const auth = { deviceId: req.headers["x-device-id"], deviceToken: String(req.headers.authorization || "").replace(/^Bearer /, "") };
    const wait = Number(url.searchParams.get("wait") || 0), one = /^\/api\/local\/device\/approvals\/([^/]+)$/.exec(url.pathname)?.[1];
    const out = url.pathname === "/api/local/pair/claim" ? claimPairing(body)
      : url.pathname === "/api/local/device/heartbeat" ? heartbeat({ ...auth, ...body })
        : url.pathname === "/api/local/device/poll" ? await poll({ ...auth, waitMs: wait })
          : url.pathname === "/api/local/device/result" ? submitResult({ ...auth, ...body })
            : url.pathname === "/api/local/device/approvals" ? createApproval({ ...auth, ...body })
              : one ? await pollApproval({ ...auth, approvalId: one, waitMs: wait }) : { ok: false, status: 404 };
    res.writeHead(out.status > 99 ? out.status : 200, { "content-type": "application/json" });
    res.end(JSON.stringify(out.approval && out.ok && req.method === "POST" ? { ...out, id: out.approval.id } : out));
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

const part = (id, name, material, size) => ({ id, kind: "Part", name, material, position: { x: id === "A" ? 0 : "200 mm", y: 0, z: 0 }, geometry: { shape: "box", length: size[0], width: size[1], height: size[2] } });
async function design(nodes, userId) {
  const db = new Database(":memory:");
  migrate518(db);
  const ir = { design: { id: "d", name: "Cable clip" }, nodes, edges: [] };
  const ran = await checkBuild(ir, { text: "in mm", settle: false });
  assert.ok(ran.ok, JSON.stringify(ran.errors));
  return { db, id: saveBuild(db, { userId, brief: "in mm", answers: [], result: { ok: true, summary: "clip", ir, plan: { questions: [], assumptions: [], sources: [] }, report: ran.report } }) };
}
const CLIP = [part("A", "clip", "pla-plastic", ["40 mm", "20 mm", "8 mm"]), part("B", "rail", "steel-a36", ["40 mm", "20 mm", "20 mm"])];

async function shop(t, { nodes = CLIP, bed = "220x220x250" } = {}) {
  const mock = await mockPrinter("klipper"), server = await deviceServer(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "printers-"));
  await pairDevice({ configDir: dir, server: server.url, code: startPairing({ userId: "maker" }).code, deviceName: "Shop PC", keyOpts: KEY_OPTS });
  const { printer } = await addPrinter(dir, { kind: "klipper", address: mock.address, name: "Voron", code: mock.code, bed }, { keyOpts: KEY_OPTS });
  fs.writeFileSync(path.join(dir, "pla.ini"), "");
  setSlicer(dir, printer.id, SLICER, "prusa");
  setMaterial(dir, printer.id, "PLA", [path.join(dir, "pla.ini")]);
  const daemon = createDaemon({ configDir: dir, keyOpts: KEY_OPTS, pollWaitMs: 200, watch: false, approvalTimeoutMs: 20_000 });
  const running = daemon.start();
  t.after(async () => { daemon.stop(); await running; server.close(); await mock.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const { db, id } = await design(nodes, "maker");
  const act = (action, input = {}, userId = "maker") => actions.get(`printers.${action}`)({ db, actor: { userId } }, { data: {} }, input);
  await until(async () => (await act("list")).result.printers[0]);
  const waiting = () => until(() => listApprovals({ userId: "maker" }).approvals.find((a) => a.status === "pending"));
  return { mock, printer, act, buildId: id, waiting, dir };
}

test("design → approval on the person's account → printing → stop, with the printer's own words at each step", async (t) => {
  const { mock, printer, act, buildId, waiting } = await shop(t);
  const [listed] = (await act("list")).result.printers;
  assert.deepEqual([listed.name, listed.reachable, listed.tested, listed.materials], ["Voron", true, false, ["PLA"]]);
  assert.ok(!JSON.stringify(listed).includes("127.0.0.1"), "the server is never told the address");
  const { parts } = (await act("parts", { buildId })).result;
  assert.deepEqual(parts.map((p) => [p.name, "stl" in p]), [["clip", false]], "the steel rail is not a print");

  const sent = await act("print", { printerId: printer.id, buildId });
  assert.equal(sent.ok, true, sent.message);
  assert.deepEqual([sent.result.job.state, sent.result.job.material, sent.result.job.part], ["waiting", "PLA", "clip"]);
  const ask = await waiting();
  assert.deepEqual([ask.kind, ask.workspaceName], ["printer_print", "Voron"]);
  assert.match(ask.summary, /Print "clip" in PLA on Voron/);
  assert.equal((await act("print", { printerId: printer.id, buildId })).error, "already_waiting");
  // the device still answers while it waits for the person
  assert.equal((await act("status", { printerId: printer.id })).result.status.state, "idle");
  assert.equal(mock.stored, null);

  assert.equal(decideApproval({ userId: "maker", approvalId: ask.id, decision: "approved", via: "web" }).ok, true);
  const job = await until(async () => (await act("jobs")).result.jobs.find((j) => j.state !== "waiting"));
  assert.deepEqual([job.state, job.time, job.grams], ["sent", "42m 30s", 12.4]);
  assert.match(job.message, /Voron is printing "clip"/);
  assert.equal((await act("status", { printerId: printer.id })).result.status.state, "printing");
  const card = await approvalCard({ ctx: { actor: { userId: "maker" } }, lensActions: actions, domain: "printers", action: "stop", input: { printerId: printer.id } });
  assert.equal(card.title, "Stop this print");
  assert.match(card.about, /^Voron · printing · .+ · 25% done$/);
  assert.equal((await act("pause", { printerId: printer.id })).result.status.state, "paused");
  const stopped = (await act("stop", { printerId: printer.id })).result;
  assert.deepEqual([stopped.done, mock.state], [true, "stopped"]);
});

test("a no reaches the job, and nothing was sent to the printer", async (t) => {
  const { mock, printer, act, buildId, waiting } = await shop(t);
  await act("print", { printerId: printer.id, buildId, part: "clip", material: "pla" });
  decideApproval({ userId: "maker", approvalId: (await waiting()).id, decision: "rejected", via: "phone" });
  const job = await until(async () => (await act("jobs")).result.jobs.find((j) => j.state !== "waiting"));
  assert.equal(job.state, "refused");
  assert.deepEqual([mock.stored, mock.commands], [null, []]);
});

test("someone else cannot see, use or stop the printer, or print the design", async (t) => {
  const { printer, act, buildId } = await shop(t);
  assert.deepEqual((await act("list", {}, "stranger")).result.printers, []);
  for (const a of ["status", "pause", "resume", "stop"]) assert.equal((await act(a, { printerId: printer.id }, "stranger")).error, "printer_not_found", a);
  assert.equal((await act("print", { printerId: printer.id, buildId }, "stranger")).error, "printer_not_found");
  assert.equal((await act("parts", { buildId }, "stranger")).error, "not_found");
  assert.equal((await act("list", {}, null)).error, "auth_required");
});

test("the wrong part, material or size is refused in plain words", async (t) => {
  const { printer, act, buildId } = await shop(t);
  const print = (more) => act("print", { printerId: printer.id, buildId, ...more });
  assert.match((await print({ part: "rail" })).message, /which part: clip/);
  assert.match((await print({ material: "nylon" })).message, /not set up for nylon.*PLA/);
  assert.equal((await print({ buildId: "nope" })).error, "not_found");
});

test("printing in another material than the one checked has to be chosen", async (t) => {
  const { printer, act, buildId, waiting } = await shop(t, { nodes: [part("A", "clip", "abs-plastic", ["40 mm", "20 mm", "8 mm"])] });
  assert.equal((await act("print", { printerId: printer.id, buildId })).error, "which_material");
  assert.match((await act("print", { printerId: printer.id, buildId, material: "PLA" })).message, /checked in ABS Plastic\. In PLA those checks do not hold/);
  assert.equal((await act("print", { printerId: printer.id, buildId, material: "PLA", otherMaterial: true })).ok, true);
  await waiting();
});

test("a part too big for the plate comes straight back", async (t) => {
  const { printer, act, buildId } = await shop(t, { bed: "20x20x100" });
  assert.match((await act("print", { printerId: printer.id, buildId })).message, /run off Voron/);
});

test("what a device says about its printers is checked, kept over a restart, and gone when an institution says no", async (t) => {
  const { act } = await shop(t);
  const good = { id: "prn_1", kind: "klipper", name: "A", bedMm: [1, 2, 3], materials: ["PLA", 5], canSlice: true, address: "10.0.0.5", code: "secret" };
  assert.deepEqual(sanitizePrinters([good, good, { ...good, id: "../x" }, { ...good, id: "prn_2", kind: "laser" }, null]), [{ id: "prn_1", kind: "klipper", name: "A", model: null, bedMm: [1, 2, 3], materials: ["PLA"], canSlice: true }]);
  assert.equal(sanitizeDeviceRecord(serializeDevices()[0]).printers[0].name, "Voron");
  assert.ok((await act("list")).result.printers.length);
  const before = globalThis._concordSTATE;
  globalThis._concordSTATE = {};
  try {
    setPolicy({ patch: { printersAllowed: false }, updatedBy: "it" });
    assert.equal(effectivePolicy().printersAllowed, false);
    assert.equal(approvalKindAllowed("printer_print"), false);
  } finally { globalThis._concordSTATE = before; }
});

test("an agent may ask to print, but stopping someone's print waits for the person", () => {
  assert.equal(classifyLensActionRisk("printers", "print"), "write");
  assert.equal(classifyLensActionRisk("printers", "list"), "compute");
  assert.equal(classifyLensActionRisk("printers", "stop"), "high");
  assert.ok(askFirst("printers", "stop"));
});
