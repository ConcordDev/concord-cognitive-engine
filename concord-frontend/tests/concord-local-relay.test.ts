// Concord Local Tier 1 integration: mock grant → relay executor
// list/read/search/propose → panel queue → user approve/apply → revoke,
// plus receipt shape and catalog honesty. This is the in-browser half
// of ctx.concordLocalTier1; the socket round-trip is pinned server-side
// (server/tests/concord-local-tier1-relay.test.js).
import { describe, expect, it } from "vitest";
import {
  attachTier1Relay,
  canonicalJson,
  createMockFs,
  createProposalQueue,
  createTier1Executor,
  createWorkspace,
  sha256Hex,
  type GrantMode,
} from "../lib/local-fs";
import { TIER1_TOOLS } from "../components/concord-local/model";

function setup(mode: GrantMode = "read+write") {
  const fs = createMockFs(
    {
      "README.md": "# Demo\nhello world\nTODO: ship it\n",
      src: { "app.ts": "export const x = 1;\n// TODO: rename\n" },
      ".env": "SECRET=<redacted>\n",
    },
    { rootName: "demo" },
  );
  let seq = 0;
  const ws = createWorkspace({ root: fs.root, mode, id: "ws_test", idGen: (p) => `${p}_${++seq}` });
  const queue = createProposalQueue();
  let granted = true;
  const executor = createTier1Executor({
    listWorkspaces: () => (granted ? [ws] : []),
    onProposal: (item) => queue.add(item),
  });
  return { fs, ws, queue, executor, revoke: () => { granted = false; ws.revoke(); queue.clearWorkspace(ws.id); } };
}

describe("Tier 1 relay executor end-to-end (mock grant)", () => {
  it("list/read/search reach the granted folder; never-list stays hidden", async () => {
    const { executor } = setup();
    const list = await executor.execute("file_read", { op: "list", recursive: true });
    expect(list.ok).toBe(true);
    expect(list.text).toContain("README.md");
    expect(list.text).not.toContain(".env");

    const read = await executor.execute("file_read", { op: "read", path: "src/app.ts" });
    expect(read.ok).toBe(true);
    expect(read.content).toContain("export const x = 1");

    const search = await executor.execute("file_read", { op: "search", query: "TODO" });
    expect(search.ok).toBe(true);
    expect(search.text).toContain("README.md:3");
    expect(search.text).toContain("src/app.ts:2");

    const secret = await executor.execute("file_read", { op: "read", path: ".env" });
    expect(secret.ok).toBe(false);
    expect(secret.code).toBe("never_listed");
  });

  it("bare goal strings (agents executeRun shape) read/search/list, never propose", async () => {
    const { executor } = setup();
    expect((await executor.execute("file_read", "README.md")).content).toContain("# Demo");
    expect((await executor.execute("file_read", "search TODO")).ok).toBe(true);
    const write = await executor.execute("file_write", "change x to 2");
    expect(write.ok).toBe(false);
    expect(write.error).toMatch(/structured input/);
  });

  it("propose queues a diff and does not write — even with approval:true in the input", async () => {
    const { executor, queue, ws } = setup("read+write");
    const r = await executor.execute("file_write", {
      op: "propose",
      path: "src/app.ts",
      content: "export const x = 2;\n// TODO: rename\n",
      approval: true,
      actor: "user",
      approvedBy: "the-model",
    });
    expect(r.ok).toBe(true);
    expect(r.status).toBe("proposed_not_applied");
    expect(queue.list()).toHaveLength(1);
    expect(queue.list()[0].path).toBe("src/app.ts");
    expect(queue.list()[0].before).toContain("x = 1");
    // The file on "disk" is untouched until the user approves.
    const after = await ws.read("src/app.ts");
    expect(after.ok && after.content).toContain("x = 1");
  });

  it("user approve/apply through the core gate writes; queue drains", async () => {
    const { executor, queue, ws } = setup("read+write");
    await executor.execute("file_write", {
      path: "src/app.ts",
      content: "export const x = 2;\n",
      summary: "Bump x",
    });
    const item = queue.list()[0];
    // Panel apply path (core-seam applyApprovedWrite): re-propose the
    // approved text, approve as user from the click, apply.
    const proposed = await ws.propose(item.path, item.after);
    if (!proposed.ok) throw new Error(proposed.error);
    const approved = ws.approve(proposed.proposal.id, { actor: "user", approvedBy: "panel" });
    if (!approved.ok) throw new Error(approved.error);
    const applied = await ws.apply(proposed.proposal.id, approved.approval);
    expect(applied.ok).toBe(true);
    queue.remove(item.id);
    expect(queue.list()).toHaveLength(0);
    const read = await ws.read("src/app.ts");
    expect(read.ok && read.content).toBe("export const x = 2;\n");
  });

  it("read+propose: proposal queues, apply is mode-denied by the core", async () => {
    const { executor, queue, ws } = setup("read+propose");
    const r = await executor.execute("file_write", { path: "README.md", content: "# New\n" });
    expect(r.ok).toBe(true);
    expect(r.text).toMatch(/cannot write it/);
    expect(queue.list()).toHaveLength(1);
    const proposed = await ws.propose("README.md", "# New\n");
    if (!proposed.ok) throw new Error(proposed.error);
    // Even the user's approval cannot mint an apply in this mode:
    // the core refuses at approve time, the diff stands to apply elsewhere.
    const approved = ws.approve(proposed.proposal.id, { actor: "user", approvedBy: "panel" });
    expect(approved.ok).toBe(false);
  });

  it("revoke: executor reports not_connected and the queue is cleared", async () => {
    const { executor, queue, revoke } = setup();
    await executor.execute("file_write", { path: "README.md", content: "# New\n" });
    expect(queue.list()).toHaveLength(1);
    revoke();
    expect(queue.list()).toHaveLength(0);
    const r = await executor.execute("file_read", { op: "read", path: "README.md" });
    expect(r.ok).toBe(false);
    expect(r.code).toBe("not_connected");
    expect(r.error).toMatch(/Settings → Local files/);
  });

  it("no grant and code_execute are honest refusals", async () => {
    const executor = createTier1Executor({ listWorkspaces: () => [] });
    const r = await executor.execute("file_read", { op: "list" });
    expect(r).toMatchObject({ ok: false, code: "not_connected" });
    const exec = await executor.execute("code_execute", { op: "list" });
    expect(exec.ok).toBe(false);
    expect(exec.error).toMatch(/cannot run commands/);
  });

  it("socket binding: announces grants, answers tool calls on the ack", async () => {
    const { executor } = setup();
    const handlers = new Map<string, (...args: never[]) => void>();
    const emitted: { event: string; payload: unknown }[] = [];
    const socket = {
      on: (e: string, fn: (...args: never[]) => void) => handlers.set(e, fn),
      off: (e: string) => handlers.delete(e),
      emit: (event: string, payload: unknown) => emitted.push({ event, payload }),
    };
    const relay = attachTier1Relay(socket, executor);
    expect(emitted[0]).toMatchObject({
      event: "concord-local:grants",
      payload: { grants: [{ id: "ws_test", name: "demo", mode: "read+write" }] },
    });
    let acked: unknown = null;
    const onCall = handlers.get("concord-local:tool-call") as unknown as (
      p: unknown,
      ack: (r: unknown) => void,
    ) => Promise<void>;
    await onCall({ id: "1", tool: "file_read", input: { op: "read", path: "README.md" } }, (r) => {
      acked = r;
    });
    expect(acked).toMatchObject({ ok: true, path: "README.md" });
    relay.detach();
    expect(emitted.at(-1)).toMatchObject({ payload: { grants: [] } });
  });
});

describe("Tier 1 receipts (attest-compatible, labelled unsigned/client)", () => {
  it("receipt carries schema, DEVICE_EXECUTED/client labels, and a verifiable digest", async () => {
    const { executor } = setup();
    const r = await executor.execute("file_read", { op: "read", path: "README.md" });
    const receipt = r.receipt;
    expect(receipt).toBeTruthy();
    expect(receipt?.receiptSchema).toBe("concord-local-tier1-receipt/1");
    expect(receipt?.execution).toBe("DEVICE_EXECUTED");
    expect(receipt?.device).toMatchObject({ attestedBy: "client", runner: "browser" });
    expect(receipt?.signature.signature).toBeNull();
    expect(receipt?.signature.keyId).toBeNull();
    expect(receipt?.signature.reason).toMatch(/client_unsigned/);
    expect(receipt?.signature.canon).toBe("sorted-json-v1");
    // Digest re-derives from the body exactly as attest.js verifies.
    const { signature, ...body } = receipt as NonNullable<typeof receipt>;
    expect(await sha256Hex(canonicalJson(body))).toBe(signature.digest);
    // No file content in the receipt.
    expect(JSON.stringify(receipt)).not.toContain("hello world");
  });
});

describe("Tier 1 catalog honesty (client mirror)", () => {
  it("file_read/file_write live-with-grant, code_execute not live", () => {
    const byName = new Map(TIER1_TOOLS.map((t) => [t.name, t]));
    expect(byName.get("file_read")?.live).toBe(true);
    expect(byName.get("file_write")?.scope).toMatch(/approve the diff/);
    expect(byName.get("code_execute")?.live).toBe(false);
  });
});
