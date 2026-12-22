// A client with no Concord account opens a link they were sent and answers it.
// Real server, bare fetch, no cookie and no Authorization header: the sign-in
// check, the write check and the CSRF check all run in front of these routes.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { armOrphanGuard } from "../lib/e2e-orphan-guard.js";

const SERVER_CWD = join(dirname(fileURLToPath(import.meta.url)), "../..");

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

async function startServer(dataDir) {
  const port = await freePort();
  const env = {
    ...process.env, PORT: String(port), NODE_ENV: "e2e-test", CONCORD_NO_LISTEN: "false", AUTH_MODE: "hybrid",
    CONCORD_LOAD_SHED_ENABLED: "0", CONCORD_ENFORCE_CSRF: "true", DATA_DIR: dataDir,
    LOG_LEVEL: "info", LOG_FORMAT: "json", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "",
  };
  // The child derives its own database from DATA_DIR; the preload's absolute paths would win over it.
  delete env.DB_PATH;
  delete env.STATE_PATH;
  delete env.CONCORD_DISABLE_CSRF;
  delete env.CONCORD_RATE_LIMIT_BYPASS;
  const child = spawn(process.execPath, ["server.js"], { env, cwd: SERVER_CWD, stdio: "ignore" });
  armOrphanGuard(child, dataDir);
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`server exited early (${child.exitCode})`);
    try { if ((await fetch(`${base}/health`)).status < 500) return { child, base }; } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill("SIGKILL");
  throw new Error("server did not become ready");
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  const gone = new Promise((r) => child.once("exit", r));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
  await gone;
  clearTimeout(timer);
}

async function call(base, method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method, signal: AbortSignal.timeout(15000),
    headers: { "Content-Type": "application/json", ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function register(base, label) {
  const username = `${label}${Date.now()}`;
  const r = await call(base, "POST", "/api/auth/register", {
    username, email: `${username}@example.com`, password: "CorrectHorseBattery9!", dateOfBirth: "1990-01-01", _t: Date.now() - 5000,
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return { Authorization: `Bearer ${r.body.token}` };
}

describe("E2E - client links work signed out", { timeout: 150000 }, () => {
  let base, child, dataDir, owner;
  const run = async (domain, action, input) => {
    const r = await call(base, "POST", "/api/lens/run", { domain, action, input }, owner);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const out = r.body.result?.result || r.body.result;
    assert.notEqual(out?.ok, false, JSON.stringify(out));
    return out;
  };

  before(async () => {
    dataDir = mkdtempSync(join(tmpdir(), "concord-e2e-links-"));
    ({ child, base } = await startServer(dataDir));
    owner = await register(base, "links");
  });
  after(async () => { await stopServer(child); rmSync(dataDir, { recursive: true, force: true }); });

  it("a client reads and signs their proposal", async () => {
    const { proposal } = await run("consulting", "proposal-create", { title: "Site refresh", client: "Acme", value: 4500 });
    await run("consulting", "proposal-update-section", { id: proposal.id, sectionKey: proposal.sections[0].key, content: "What we will do." });
    const token = (await run("consulting", "proposal-send", { id: proposal.id })).proposal.signToken;
    const seen = await call(base, "GET", `/api/consulting/portal/proposal/${token}`);
    assert.equal(seen.status, 200, JSON.stringify(seen.body));
    assert.equal(seen.body.result.proposal.title, "Site refresh");
    const signed = await call(base, "POST", `/api/consulting/portal/proposal/${token}/sign`, { signerName: "Ana Lopez", consent: true });
    assert.equal(signed.status, 200, JSON.stringify(signed.body));
    assert.equal(signed.body.result.proposal.signature.signerName, "Ana Lopez");
  });

  it("a client reads and approves a deliverable", async () => {
    const { share } = await run("consulting", "portal-share", { title: "Wireframes", client: "Acme" });
    const seen = await call(base, "GET", `/api/consulting/portal/${share.shareToken}`);
    assert.equal(seen.status, 200, JSON.stringify(seen.body));
    const answer = await call(base, "POST", `/api/consulting/portal/${share.shareToken}/respond`, { decision: "approved", name: "Ana Lopez" });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.body.result.share.approvalStatus, "approved");
  });

  it("a customer books an open time", async () => {
    const { link } = await run("services", "booking-link-create", { businessName: "Cut & Co", services: [{ name: "Trim", duration: 30, price: 20 }] });
    const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const page = await call(base, "GET", `/api/services/booking/${link.token}?date=${day}`);
    assert.equal(page.status, 200, JSON.stringify(page.body));
    const slot = page.body.result.slots[0];
    const booked = await call(base, "POST", `/api/services/booking/${link.token}/book`, { date: day, time: slot.time, staff: slot.staff, service: "Trim", name: "Ana Lopez", email: "ana@example.com" });
    assert.equal(booked.status, 200, JSON.stringify(booked.body));
    assert.equal(booked.body.result.booked.time, slot.time);
  });

  it("an unknown token is refused by the link, not by sign-in", async () => {
    for (const p of ["/api/consulting/portal/", "/api/consulting/portal/proposal/", "/api/services/booking/"]) {
      const r = await call(base, "GET", `${p}${"x".repeat(32)}`);
      assert.equal(r.status, 404, p);
      assert.notEqual(r.body.code, "AUTH_REQUIRED", p);
    }
  });

  it("nothing next to the links opens", async () => {
    for (const [m, p] of [["GET", "/api/consulting/portal"], ["POST", "/api/consulting/portal/tok"], ["POST", "/api/consulting/portal/tok/delete"], ["POST", "/api/services/booking/tok"], ["DELETE", "/api/services/booking/tok"]]) {
      assert.equal((await call(base, m, p, m === "GET" ? undefined : {})).status, 401, `${m} ${p}`);
    }
    const lens = await call(base, "POST", "/api/lens/run", { domain: "consulting", action: "proposal-list", input: {} });
    assert.equal(lens.status, 401);
  });
});
