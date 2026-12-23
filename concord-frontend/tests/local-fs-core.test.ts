// Concord Local Tier 1 core pins. Each safety test names the guard it
// would catch being removed: never-list, containment, grant modes,
// approval binding/expiry/replay, conflict stop, binary/size guards,
// revoke. If a guard is deleted, the matching test must go red.
import { describe, expect, it } from "vitest";
import {
  checkPath,
  createMockFs,
  createWorkspace,
  diffText,
  fingerprint,
  neverListedWhy,
  pickDirectory,
  type GrantMode,
  type LocalWorkspace,
} from "../lib/local-fs";

function setup(mode: GrantMode = "read+write", now?: () => number) {
  const fs = createMockFs(
    {
      "README.md": "# Demo\nhello world\nTODO: ship it\n",
      src: {
        "app.ts": "export const x = 1;\n// TODO: rename\n",
        "util.ts": "export const y = 2;\n",
      },
      ".env": "SECRET=do-not-read\n",
      ".env.local": "SECRET=also-not\n",
      "cert.pem": "-----BEGIN-----\n",
      ".git": { config: "[core]\n" },
      secrets: { "token.txt": "hunter2\n" },
      "binary.bin": new Uint8Array([0x89, 0x50, 0x00, 0x47, 0x0d]),
      node_modules: { "dep.js": "TODO: in deps\n" },
    },
    { rootName: "demo" },
  );
  let seq = 0;
  const ws = createWorkspace({
    root: fs.root,
    mode,
    id: "ws_test",
    now,
    idGen: (p) => `${p}_${++seq}`,
  });
  return { fs, ws };
}

const approveAsUser = (ws: LocalWorkspace, proposalId: string) => {
  const r = ws.approve(proposalId, { actor: "user", approvedBy: "ramaj" });
  if (!r.ok) throw new Error(`approve failed: ${r.code}`);
  return r.approval;
};

describe("path containment + never-list (paths.ts)", () => {
  it("refuses absolute, drive, home and parent-segment paths", () => {
    for (const p of ["/etc/passwd", "C:/Windows/x", "C:\\Windows\\x", "~/secrets", "../outside", "src/../../outside", "src\\..\\..\\.env"]) {
      const c = checkPath(p);
      expect(c.ok, p).toBe(false);
      expect(c.code, p).toBe("path_escape");
    }
  });

  it("normalizes clean relative paths and root", () => {
    expect(checkPath("")).toMatchObject({ ok: true, path: "" });
    expect(checkPath("./src//app.ts")).toMatchObject({ ok: true, path: "src/app.ts" });
    expect(checkPath("src\\app.ts")).toMatchObject({ ok: true, path: "src/app.ts" });
  });

  it("never-lists credential material at any depth, case-insensitively", () => {
    for (const p of [
      ".env",
      ".env.production",
      "config/.env",
      "cert.pem",
      "keys/id_rsa",
      ".ssh/config",
      ".aws/credentials",
      ".git/config",
      "secrets/token.txt",
      "app/credentials.json",
      ".npmrc",
      "service-account-prod.json",
    ]) {
      expect(neverListedWhy(p), p).not.toBeNull();
      expect(checkPath(p).code, p).toBe("never_listed");
    }
    expect(neverListedWhy("src/env.ts")).toBeNull();
    expect(neverListedWhy("docs/secrets-management.md")).toBeNull();
  });
});

describe("list / read / search", () => {
  it("lists entries sorted, hiding never-listed existence", async () => {
    const { ws } = setup("read");
    const r = await ws.list("");
    if (!r.ok) throw new Error(r.code);
    const names = r.entries.map((e) => e.name);
    expect(names).toContain("README.md");
    expect(names).toContain("src");
    expect(names).not.toContain(".env");
    expect(names).not.toContain(".env.local");
    expect(names).not.toContain("cert.pem");
    expect(names).not.toContain(".git");
    expect(names).not.toContain("secrets");
    expect(r.hidden).toBeGreaterThanOrEqual(5);
    expect(r.entries.find((e) => e.name === "README.md")?.size).toBeGreaterThan(0);
  });

  it("recursive list does not descend node_modules or never-listed dirs", async () => {
    const { ws } = setup("read");
    const r = await ws.list("", { recursive: true });
    if (!r.ok) throw new Error(r.code);
    const paths = r.entries.map((e) => e.path);
    expect(paths).toContain("src/app.ts");
    expect(paths.some((p) => p.startsWith("node_modules/"))).toBe(false);
    expect(paths.some((p) => p.startsWith(".git/") || p.startsWith("secrets/"))).toBe(false);
  });

  it("reads a text file with fingerprint; refuses never-listed and escapes", async () => {
    const { ws } = setup("read");
    const ok = await ws.read("src/app.ts");
    if (!ok.ok) throw new Error(ok.code);
    expect(ok.content).toContain("export const x");
    expect(ok.fingerprint).toBe(fingerprint(ok.content));

    for (const [p, code] of [
      [".env", "never_listed"],
      ["secrets/token.txt", "never_listed"],
      ["../.env", "path_escape"],
      ["/etc/passwd", "path_escape"],
      ["missing.txt", "not_found"],
      ["src", "not_a_file"],
    ] as const) {
      const r = await ws.read(p);
      expect(r.ok, p).toBe(false);
      if (!r.ok) expect(r.code, p).toBe(code);
    }
  });

  it("refuses binary files instead of returning garbage", async () => {
    const { ws } = setup("read");
    const r = await ws.read("binary.bin");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("binary");
  });

  it("refuses oversized reads rather than silently truncating", async () => {
    const fs = createMockFs({ "big.txt": "x".repeat(5000) });
    const ws = createWorkspace({ root: fs.root, mode: "read", limits: { maxReadBytes: 1000 } });
    const r = await ws.read("big.txt");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("too_large");
  });

  it("search finds literal matches, skips never-listed/binary/deps, counts skips", async () => {
    const { ws } = setup("read");
    const r = await ws.search("TODO");
    if (!r.ok) throw new Error(r.code);
    const paths = r.matches.map((m) => m.path).sort();
    expect(paths).toEqual(["README.md", "src/app.ts"]);
    expect(r.matches[0].line).toBeGreaterThan(0);
    expect(r.skippedFiles).toBeGreaterThan(0);

    const secret = await ws.search("do-not-read");
    if (!secret.ok) throw new Error(secret.code);
    expect(secret.matches).toEqual([]);

    const bad = await ws.search("  ");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.code).toBe("invalid_query");
  });

  it("search caps matches and says truncated", async () => {
    const fs = createMockFs({ "a.txt": "hit\nhit\nhit\nhit\n" });
    const ws = createWorkspace({ root: fs.root, mode: "read", limits: { maxSearchMatches: 2 } });
    const r = await ws.search("hit");
    if (!r.ok) throw new Error(r.code);
    expect(r.matches).toHaveLength(2);
    expect(r.truncated).toBe(true);
  });
});

describe("grant modes", () => {
  it("read mode refuses propose/apply/write", async () => {
    const { ws } = setup("read");
    const p = await ws.propose("README.md", "new\n");
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.code).toBe("mode_denied");
    const w = await ws.write("README.md", "new\n");
    expect(w.ok).toBe(false);
  });

  it("read+propose produces a real diff but can never apply", async () => {
    const { fs, ws } = setup("read+propose");
    const p = await ws.propose("README.md", "# Demo\nhello world\nTODO: shipped\n");
    if (!p.ok) throw new Error(p.code);
    expect(p.proposal.diff).toContain("-TODO: ship it");
    expect(p.proposal.diff).toContain("+TODO: shipped");
    expect(p.proposal.addedLines).toBe(1);
    expect(p.proposal.removedLines).toBe(1);

    const a = ws.approve(p.proposal.id, { actor: "user", approvedBy: "ramaj" });
    expect(a.ok).toBe(false);
    if (!a.ok) expect(a.code).toBe("mode_denied");
    expect(fs.readText("README.md")).toContain("TODO: ship it");
  });

  it("default mode is read+propose (DESIGN.md default grant)", () => {
    const fs = createMockFs({});
    expect(createWorkspace({ root: fs.root }).mode).toBe("read+propose");
  });

  it("mode change is user-only and drops outstanding proposals", async () => {
    const { ws } = setup("read+write");
    const p = await ws.propose("README.md", "changed\n");
    if (!p.ok) throw new Error(p.code);
    const denied = ws.setMode("read", { actor: "model" });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.code).toBe("invalid_actor");
    expect(ws.setMode("read", { actor: "user" }).ok).toBe(true);
    const approval = ws.approve(p.proposal.id, { actor: "user", approvedBy: "ramaj" });
    expect(approval.ok).toBe(false); // proposal dropped + mode no longer write
  });
});

describe("propose → approve → apply", () => {
  it("applies exactly the approved diff, snapshots before-content, verifies after", async () => {
    const { fs, ws } = setup("read+write");
    const p = await ws.propose("src/app.ts", "export const x = 2;\n// TODO: rename\n");
    if (!p.ok) throw new Error(p.code);
    const applied = await ws.apply(p.proposal.id, approveAsUser(ws, p.proposal.id));
    if (!applied.ok) throw new Error(applied.code);
    expect(fs.readText("src/app.ts")).toContain("x = 2");
    expect(applied.beforeFingerprint).toBe(p.proposal.beforeFingerprint);
    expect(applied.afterFingerprint).toBe(p.proposal.afterFingerprint);
    const snaps = ws.listSnapshots();
    expect(snaps).toHaveLength(1);
    expect(snaps[0].beforeContent).toContain("x = 1");
  });

  it("creates a new file in a new directory only after approval", async () => {
    const { fs, ws } = setup("read+write");
    const p = await ws.propose("notes/day1.md", "hello\n");
    if (!p.ok) throw new Error(p.code);
    expect(p.proposal.createsNew).toBe(true);
    expect(p.proposal.diff).toContain("--- /dev/null");
    expect(fs.readText("notes/day1.md")).toBeNull(); // propose alone writes nothing
    const applied = await ws.apply(p.proposal.id, approveAsUser(ws, p.proposal.id));
    expect(applied.ok).toBe(true);
    expect(fs.readText("notes/day1.md")).toBe("hello\n");
  });

  it("apply without approval refuses and writes nothing", async () => {
    const { fs, ws } = setup("read+write");
    const p = await ws.propose("README.md", "hijacked\n");
    if (!p.ok) throw new Error(p.code);
    const r = await ws.apply(p.proposal.id, null);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe("needs_approval");
      expect(r.proposal?.id).toBe(p.proposal.id);
    }
    expect(fs.readText("README.md")).toContain("# Demo");
  });

  it("write() without approval proposes and refuses; with approval applies", async () => {
    const { fs, ws } = setup("read+write");
    const refused = await ws.write("README.md", "via write\n");
    expect(refused.ok).toBe(false);
    if (refused.ok || !refused.proposal) throw new Error("expected proposal on refusal");
    expect(refused.code).toBe("needs_approval");
    expect(fs.readText("README.md")).toContain("# Demo");

    const approval = approveAsUser(ws, refused.proposal.id);
    // Same approval, different content: binding must refuse.
    const mismatched = await ws.write("README.md", "different content\n", approval);
    expect(mismatched.ok).toBe(false);
    if (!mismatched.ok) expect(mismatched.code).toBe("approval_mismatch");

    const applied = await ws.write("README.md", "via write\n", approval);
    expect(applied.ok).toBe(true);
    expect(fs.readText("README.md")).toBe("via write\n");
  });

  it("only the user can approve (model actor refused)", async () => {
    const { ws } = setup("read+write");
    const p = await ws.propose("README.md", "x\n");
    if (!p.ok) throw new Error(p.code);
    for (const actor of ["model", "tool", ""]) {
      const r = ws.approve(p.proposal.id, { actor, approvedBy: "ramaj" });
      expect(r.ok, actor).toBe(false);
      if (!r.ok) expect(r.code).toBe("invalid_actor");
    }
  });

  it("approval is bound, expiring and single-use (no replay)", async () => {
    let t = 1_000_000;
    const { fs, ws } = setup("read+write", () => t);
    const p1 = await ws.propose("README.md", "one\n");
    const p2 = await ws.propose("src/util.ts", "export const y = 3;\n");
    if (!p1.ok || !p2.ok) throw new Error("propose failed");
    const approval = approveAsUser(ws, p1.proposal.id);

    // Approval for p1 cannot apply p2.
    const cross = await ws.apply(p2.proposal.id, approval);
    expect(cross.ok).toBe(false);
    if (!cross.ok) expect(cross.code).toBe("approval_mismatch");

    // Expired approval refused.
    t += 6 * 60 * 1000; // past 5-min approval TTL, inside 15-min proposal TTL
    const expired = await ws.apply(p1.proposal.id, approval);
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect(expired.code).toBe("approval_expired");

    // Fresh approval applies once; replay of the same approval refuses.
    const fresh = approveAsUser(ws, p1.proposal.id);
    expect((await ws.apply(p1.proposal.id, fresh)).ok).toBe(true);
    const replay = await ws.apply(p1.proposal.id, fresh);
    expect(replay.ok).toBe(false);
    expect(fs.readText("README.md")).toBe("one\n");
  });

  it("proposal expiry refuses approve/apply", async () => {
    let t = 0;
    const { ws } = setup("read+write", () => t);
    const p = await ws.propose("README.md", "late\n");
    if (!p.ok) throw new Error(p.code);
    t += 16 * 60 * 1000;
    const r = ws.approve(p.proposal.id, { actor: "user", approvedBy: "ramaj" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("proposal_expired");
  });

  it("conflict stop: file changed under the proposal → nothing written", async () => {
    const { fs, ws } = setup("read+write");
    const p = await ws.propose("README.md", "agent version\n");
    if (!p.ok) throw new Error(p.code);
    fs.writeText("README.md", "user edited meanwhile\n"); // external edit
    const r = await ws.apply(p.proposal.id, approveAsUser(ws, p.proposal.id));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("conflict");
    expect(fs.readText("README.md")).toBe("user edited meanwhile\n");
  });

  it("propose refuses never-listed targets, binary and oversized content", async () => {
    const { ws } = setup("read+write");
    const env = await ws.propose(".env", "SECRET=new\n");
    expect(env.ok).toBe(false);
    if (!env.ok) expect(env.code).toBe("never_listed");
    const bin = await ws.propose("x.txt", "a\0b");
    expect(bin.ok).toBe(false);
    if (!bin.ok) expect(bin.code).toBe("binary");
    const big = await ws.propose("x.txt", "x".repeat(1024 * 1024 + 1));
    expect(big.ok).toBe(false);
    if (!big.ok) expect(big.code).toBe("too_large");
    // Proposing over an existing binary file refuses rather than diffing a guess.
    const overBinary = await ws.propose("binary.bin", "text\n");
    expect(overBinary.ok).toBe(false);
    if (!overBinary.ok) expect(overBinary.code).toBe("binary");
  });

  it("rollback re-proposes snapshot content through the same gate", async () => {
    const { fs, ws } = setup("read+write");
    const p = await ws.propose("README.md", "v2\n");
    if (!p.ok) throw new Error(p.code);
    const applied = await ws.apply(p.proposal.id, approveAsUser(ws, p.proposal.id));
    if (!applied.ok) throw new Error(applied.code);
    const restore = await ws.proposeRestore(applied.snapshotId);
    if (!restore.ok) throw new Error(restore.code);
    expect(restore.proposal.diff).toContain("+# Demo");
    expect((await ws.apply(restore.proposal.id, approveAsUser(ws, restore.proposal.id))).ok).toBe(true);
    expect(fs.readText("README.md")).toContain("# Demo");
  });
});

describe("revoke + activity log", () => {
  it("revoke is instant and final; log stays readable", async () => {
    const { ws } = setup("read+write");
    const p = await ws.propose("README.md", "x\n");
    if (!p.ok) throw new Error(p.code);
    const approval = approveAsUser(ws, p.proposal.id);
    ws.revoke();
    ws.revoke(); // idempotent
    expect(ws.revoked).toBe(true);
    for (const r of [
      await ws.list(""),
      await ws.read("README.md"),
      await ws.search("TODO"),
      await ws.propose("README.md", "y\n"),
      await ws.apply(p.proposal.id, approval),
    ]) {
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.code).toBe("revoked");
    }
    expect(ws.activity().some((e) => e.op === "revoke" && e.ok)).toBe(true);
  });

  it("activity log records ops and refusals, never content", async () => {
    const { ws } = setup("read+write");
    await ws.read("README.md");
    await ws.read(".env");
    const p = await ws.propose("README.md", "secret-ish new content\n");
    if (!p.ok) throw new Error(p.code);
    await ws.apply(p.proposal.id, approveAsUser(ws, p.proposal.id));
    const log = ws.activity();
    expect(log.map((e) => e.op)).toEqual(
      expect.arrayContaining(["grant", "read", "propose", "approve", "apply"]),
    );
    const refused = log.find((e) => e.op === "read" && !e.ok);
    expect(refused?.code).toBe("never_listed");
    expect(refused?.path).toBeNull(); // never-listed path not echoed into the log
    const serialized = JSON.stringify(log);
    expect(serialized).not.toContain("secret-ish new content");
    expect(serialized).not.toContain("do-not-read");
    expect(log.every((e) => e.workspaceId === "ws_test")).toBe(true);
    expect(log.map((e) => e.seq)).toEqual([...log.map((e) => e.seq)].sort((a, b) => a - b));
  });
});

describe("diff + handles", () => {
  it("diffText: no-change, hunks with context, large-file fallback is labelled", () => {
    expect(diffText("a.txt", "same\n", "same\n").addedLines).toBe(0);
    const d = diffText("a.txt", "1\n2\n3\n4\n5\n", "1\n2\nthree\n4\n5\n");
    expect(d.text).toContain("@@ -");
    expect(d.text).toContain("-3");
    expect(d.text).toContain("+three");
    const big = diffText("a.txt", "x\n".repeat(3000), "y\n".repeat(3000));
    expect(big.truncated).toBe(true);
    expect(big.text).toContain("full diff omitted");
  });

  it("pickDirectory refuses honestly where File System Access is absent", async () => {
    const r = await pickDirectory();
    // Node/jsdom has no showDirectoryPicker: typed refusal, not a throw.
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("unsupported");
  });

  it("mock writable commits on close and discards on abort", async () => {
    const fs = createMockFs({ "a.txt": "old\n" });
    const file = await fs.root.getFileHandle("a.txt");
    const w1 = await file.createWritable!();
    await w1.write("aborted\n");
    await w1.abort!();
    expect(fs.readText("a.txt")).toBe("old\n");
    const w2 = await file.createWritable!();
    await w2.write("committed\n");
    await w2.close();
    expect(fs.readText("a.txt")).toBe("committed\n");
  });
});
