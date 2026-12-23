// Concord Local Tier 0.5 + grant persistence pins.
//
// Tier 0.5 (Safari/Firefox/phone): imported COPIES, never live —
// never-list/size/binary filtering at import, propose→approve-to-copy,
// export changed files only (individual + stored zip), OPFS
// persistence with re-vetting on load. Grant persistence: IndexedDB
// handle store, permission state machine (query without gesture,
// request only from the reconnect click), stale/denied cleanup.
// If a guard is deleted, the matching test must go red.
import { describe, expect, it } from "vitest";
import {
  candidatesFromDataTransfer,
  candidatesFromFiles,
  createIndexedDbGrantStore,
  createMemoryGrantStore,
  createMockFs,
  createStoredZip,
  createTier1Executor,
  crc32,
  deleteImportedFromOpfs,
  importCandidates,
  importRootName,
  loadImportedFromOpfs,
  persistImportedToOpfs,
  permissionModeFor,
  probePermission,
  reconnectGrant,
  restoreStoredGrants,
  validateStoredGrant,
  type ImportCandidate,
  type LocalDirHandle,
  type StoredGrantRecord,
} from "../lib/local-fs";

function candidate(path: string, content: string | Uint8Array): ImportCandidate {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return { path, size: bytes.byteLength, readBytes: async () => bytes };
}

function parseZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries: { path: string; method: number; crc: number; content: string }[] = [];
  let offset = 0;
  while (view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const crc = view.getUint32(offset + 14, true);
    const size = view.getUint32(offset + 22, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 30, offset + 30 + nameLen));
    const dataStart = offset + 30 + nameLen + extraLen;
    const content = new TextDecoder().decode(bytes.subarray(dataStart, dataStart + size));
    entries.push({ path: name, method, crc, content });
    offset = dataStart + size;
  }
  // Central directory + end record must follow, counts must agree.
  expect(view.getUint32(offset, true)).toBe(0x02014b50);
  const endOffset = bytes.byteLength - 22;
  expect(view.getUint32(endOffset, true)).toBe(0x06054b50);
  expect(view.getUint16(endOffset + 10, true)).toBe(entries.length);
  expect(view.getUint32(endOffset + 16, true)).toBe(offset);
  return entries;
}

describe("stored zip encoder", () => {
  it("CRC32 matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it("round-trips entries with paths, stored method, and correct CRCs", () => {
    const zip = createStoredZip([
      { path: "src/app.ts", content: "export const x = 2;\n" },
      { path: "README.md", content: "# hi\n" },
      { path: "ünïcode/文件.txt", content: "utf8 names\n" },
    ]);
    const entries = parseZip(zip);
    expect(entries.map((e) => e.path)).toEqual(["src/app.ts", "README.md", "ünïcode/文件.txt"]);
    expect(entries.every((e) => e.method === 0)).toBe(true);
    expect(entries[0].content).toContain("x = 2");
    expect(entries[0].crc).toBe(crc32(new TextEncoder().encode("export const x = 2;\n")));
  });

  it("refuses zip-slip, absolute, duplicate, and empty archives", () => {
    expect(() => createStoredZip([{ path: "../evil.txt", content: "x" }])).toThrow(/unsafe/);
    expect(() => createStoredZip([{ path: "/etc/passwd", content: "x" }])).toThrow(/relative/);
    expect(() => createStoredZip([{ path: "a\\b.txt", content: "x" }])).toThrow(/portable/);
    expect(() =>
      createStoredZip([
        { path: "a.txt", content: "1" },
        { path: "a.txt", content: "2" },
      ]),
    ).toThrow(/duplicate/);
    expect(() => createStoredZip([])).toThrow(/at least one/);
  });
});

describe("Tier 0.5 import filtering", () => {
  it("strips the picked root, drops never-list/skip/binary/oversized, counts every skip", async () => {
    const report = await importCandidates(
      [
        candidate("proj/README.md", "# Demo\nTODO here\n"),
        candidate("proj/src/app.ts", "export const x = 1;\n"),
        candidate("proj/.env", "SECRET=nope\n"),
        candidate("proj/.env.local", "SECRET=nope\n"),
        candidate("proj/cert.pem", "-----BEGIN-----\n"),
        candidate("proj/.git/config", "[core]\n"),
        candidate("proj/secrets/token.txt", "hunter2\n"),
        candidate("proj/node_modules/dep.js", "module.exports = 1;\n"),
        candidate("proj/logo.png", new Uint8Array([0x89, 0x50, 0x00, 0x47])),
        candidate("proj/big.txt", "x".repeat(2048)),
        candidate("proj/src/app.ts", "duplicate\n"),
      ],
      { limits: { maxFileBytes: 1024 } },
    );
    expect(report.workspace.name).toBe("proj");
    expect(report.acceptedFiles).toBe(2);
    expect(report.skipped.never_listed).toBe(5); // .env, .env.local, pem, .git, secrets/
    expect(report.skipped.skip_dir).toBe(1);
    expect(report.skipped.binary).toBe(1);
    expect(report.skipped.too_large).toBe(1);
    expect(report.skipped.duplicate).toBe(1);
    // Never-listed names do not leak through the report.
    expect(JSON.stringify(report.skipped)).not.toContain(".env");
    const listed = await report.workspace.list("", { recursive: true });
    expect(listed.ok && listed.entries.map((e) => e.path)).toEqual(["src", "src/app.ts", "README.md"]); // dirs first (core list order)
    const secret = await report.workspace.read(".env");
    expect(secret.ok).toBe(false);
  });

  it("caps are named truncation, not silent drops", async () => {
    const report = await importCandidates(
      [candidate("a.txt", "1"), candidate("b.txt", "2"), candidate("c.txt", "3")],
      { limits: { maxFiles: 2 } },
    );
    expect(report.acceptedFiles).toBe(2);
    expect(report.skipped.over_file_cap).toBe(1);
    expect(report.truncated).toBe(true);
    expect(report.workspace.name).toBe("Imported files"); // loose files: no shared root
  });

  it("importRootName only strips a genuinely shared root", () => {
    expect(importRootName(["proj/a.txt", "proj/src/b.txt"])).toBe("proj");
    expect(importRootName(["a.txt", "proj/b.txt"])).toBeNull();
    expect(importRootName(["one/a.txt", "two/b.txt"])).toBeNull();
  });

  it("webkitdirectory files and drag-drop entry traversal become candidates", async () => {
    const file = (name: string, rel: string, text: string) => ({
      name,
      size: text.length,
      webkitRelativePath: rel,
      arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
    });
    const fromPick = candidatesFromFiles([file("a.txt", "proj/a.txt", "hi")]);
    expect(fromPick[0].path).toBe("proj/a.txt");

    // Drag-drop: directory entry whose reader returns two batches.
    const entryFile = (name: string, text: string) => ({
      isFile: true,
      isDirectory: false,
      name,
      file: (ok: (f: unknown) => void) => ok(file(name, "", text)),
    });
    let batch = 0;
    const dirEntry = {
      isFile: false,
      isDirectory: true,
      name: "proj",
      createReader: () => ({
        readEntries: (ok: (entries: unknown[]) => void) => {
          batch++;
          if (batch === 1) ok([entryFile("a.txt", "a")]);
          else if (batch === 2) ok([entryFile("b.txt", "b")]);
          else ok([]);
        },
      }),
    };
    const fromDrop = await candidatesFromDataTransfer({
      items: [{ kind: "file", webkitGetAsEntry: () => dirEntry as never }],
    });
    expect(fromDrop.map((c) => c.path)).toEqual(["proj/a.txt", "proj/b.txt"]);

    // No entry API: flat file-list fallback.
    const fallback = await candidatesFromDataTransfer({ files: [file("x.txt", "", "x")] });
    expect(fallback.map((c) => c.path)).toEqual(["x.txt"]);
  });
});

describe("Tier 0.5 propose → approve-to-copy → export changed only", () => {
  async function setup() {
    const report = await importCandidates([
      candidate("proj/README.md", "# Demo\n"),
      candidate("proj/src/app.ts", "export const x = 1;\n"),
    ]);
    return report.workspace;
  }

  it("executor reads/searches the copy and labels it a copy; propose does not apply", async () => {
    const ws = await setup();
    const queue: unknown[] = [];
    const executor = createTier1Executor({
      listWorkspaces: () => [ws],
      onProposal: (item) => queue.push(item),
    });
    expect(executor.grants()).toEqual([
      { id: ws.id, name: "proj", mode: "read+propose", source: "imported-copy" },
    ]);
    const read = await executor.execute("file_read", { op: "read", path: "src/app.ts" });
    expect(read.ok).toBe(true);
    expect(read.workspace?.source).toBe("imported-copy");
    expect(read.receipt?.tier).toBe("0.5");
    expect(read.receipt?.source).toBe("imported-copy");

    const proposed = await executor.execute("file_write", {
      op: "propose",
      path: "src/app.ts",
      content: "export const x = 2;\n",
      approval: true, // stripped: a model cannot approve its own write
    });
    expect(proposed.ok).toBe(true);
    expect(proposed.text).toContain("imported COPY");
    expect(queue).toHaveLength(1);
    // Not applied until the user approves.
    expect((await ws.read("src/app.ts")).ok && (await ws.read("src/app.ts"))).toBeTruthy();
    const still = await ws.read("src/app.ts");
    expect(still.ok && still.content).toContain("x = 1");
    expect(await ws.changedFiles()).toEqual([]);
  });

  it("approval lands on the copy; export contains changed + new files only", async () => {
    const ws = await setup();
    await ws.approveToCopy("src/app.ts", "export const x = 2;\n");
    await ws.approveToCopy("src/new.ts", "export const y = 3;\n");
    const changed = await ws.changedFiles();
    expect(changed.map((c) => c.path)).toEqual(["src/app.ts", "src/new.ts"]);
    expect(changed[1].createsNew).toBe(true);

    const out = await ws.exportChangedZip();
    expect(out.filename).toBe("proj-changed.zip");
    expect(out.files).toEqual(["src/app.ts", "src/new.ts"]);
    const entries = parseZip(out.bytes);
    expect(entries.map((e) => e.path)).toEqual(["src/app.ts", "src/new.ts"]);
    expect(entries[0].content).toContain("x = 2");
    // README unchanged: not exported.
    expect(entries.some((e) => e.path === "README.md")).toBe(false);
  });

  it("export with no changes refuses honestly; revoke ends the copy", async () => {
    const ws = await setup();
    await expect(ws.exportChangedZip()).rejects.toThrow(/No changed files/);
    ws.revoke();
    const r = await ws.read("README.md");
    expect(r.ok).toBe(false);
  });
});

describe("OPFS persistence of imported copies", () => {
  it("persist → load round-trips originals + approved edits, labelled opfs", async () => {
    const root = createMockFs({}, { rootName: "opfs" }).root;
    const report = await importCandidates([
      candidate("proj/README.md", "# Demo\n"),
      candidate("proj/src/app.ts", "export const x = 1;\n"),
    ]);
    const ws = report.workspace;
    await ws.approveToCopy("src/app.ts", "export const x = 2;\n");
    expect((await persistImportedToOpfs(root, ws)).ok).toBe(true);
    expect(ws.persistence).toBe("opfs");

    const loaded = await loadImportedFromOpfs(root);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe("proj");
    expect(loaded[0].persistence).toBe("opfs");
    // Changed state survives: original x=1, copy x=2.
    expect((await loaded[0].changedFiles()).map((c) => c.path)).toEqual(["src/app.ts"]);

    await deleteImportedFromOpfs(root, ws.id);
    expect(await loadImportedFromOpfs(root)).toEqual([]);
  });

  it("tampered OPFS storage is re-vetted on load (never-list cannot smuggle back)", async () => {
    const fs = createMockFs(
      {
        "concord-local-imported": {
          imp_evil: {
            "meta.json": JSON.stringify({ id: "imp_evil", name: "evil", importedAt: 1 }),
            original: { "a.txt": "a\n", ".env": "SECRET=nope\n" },
            current: { "a.txt": "a\n", ".env": "SECRET=nope\n", "cert.pem": "key\n" },
          },
        },
      },
      { rootName: "opfs" },
    );
    const loaded = await loadImportedFromOpfs(fs.root);
    expect(loaded).toHaveLength(1);
    const listed = await loaded[0].list("", { recursive: true });
    expect(listed.ok && listed.entries.map((e) => e.path)).toEqual(["a.txt"]);
  });
});

// ── Grant persistence ─────────────────────────────────────────────────

function fakeHandle(
  name: string,
  query: string | (() => Promise<string>),
  request?: string,
): LocalDirHandle & { requests: number } {
  const fs = createMockFs({ "a.txt": "hi\n" }, { rootName: name });
  const handle = fs.root as LocalDirHandle & { requests: number };
  handle.requests = 0;
  handle.queryPermission = async () => (typeof query === "function" ? query() : query);
  handle.requestPermission = async () => {
    handle.requests++;
    return request ?? "denied";
  };
  return handle;
}

function record(id: string, handle: LocalDirHandle, mode: StoredGrantRecord["mode"] = "read+propose"): StoredGrantRecord {
  return { id, name: handle.name, mode, handle, savedAt: 1, lastSeenAt: 1 };
}

describe("permission state machine", () => {
  it("mode maps to the exact browser permission asked", () => {
    expect(permissionModeFor("read")).toBe("read");
    expect(permissionModeFor("read+propose")).toBe("read");
    expect(permissionModeFor("read+write")).toBe("readwrite");
  });

  it("probe never requests (no gesture); reconnect requests only from prompt", async () => {
    const prompt = fakeHandle("proj", "prompt", "granted");
    expect(await probePermission(prompt, "read+propose")).toBe("prompt");
    expect(prompt.requests).toBe(0);
    expect(await reconnectGrant(record("g1", prompt))).toBe("granted");
    expect(prompt.requests).toBe(1);

    const denied = fakeHandle("proj2", "denied", "granted");
    expect(await reconnectGrant(record("g2", denied))).toBe("denied");
    expect(denied.requests).toBe(0); // denied is final, no re-ask loop

    const noProbe = createMockFs({}, { rootName: "mock" }).root;
    expect(await probePermission(noProbe, "read")).toBe("unknown");
  });

  it("validateStoredGrant rejects malformed records", () => {
    expect(validateStoredGrant(null)).toBeNull();
    expect(validateStoredGrant({ id: "x", name: "p", mode: "exec", handle: fakeHandle("p", "granted") })).toBeNull();
    expect(validateStoredGrant({ id: "x", name: "p", mode: "read", handle: { kind: "file" } })).toBeNull();
    expect(validateStoredGrant(record("x", fakeHandle("p", "granted")))?.id).toBe("x");
  });
});

describe("restoreStoredGrants", () => {
  it("ready / needs-reconnect / stale-denied-malformed, with cleanup", async () => {
    const store = createMemoryGrantStore();
    await store.put(record("ready", fakeHandle("ready-proj", "granted")));
    await store.put(record("prompt", fakeHandle("prompt-proj", "prompt", "granted")));
    await store.put(record("denied", fakeHandle("denied-proj", "denied")));
    await store.put(record("dead", fakeHandle("dead-proj", () => Promise.reject(new Error("gone")))));
    // Malformed row smuggled straight into the backend.
    await store.put({ id: "junk", name: "junk", mode: "read", handle: null } as never);

    const report = await restoreStoredGrants(store, () => 999);
    expect(report.ready.map((r) => r.id)).toEqual(["ready"]);
    expect(report.ready[0].lastSeenAt).toBe(999);
    expect(report.needsReconnect.map((r) => r.id)).toEqual(["prompt"]);
    expect(report.staleRemoved.map((s) => s.id).sort()).toEqual(["dead", "denied", "junk"]);
    // Stale rows are gone from the store; live ones remain.
    const remaining = (await store.getAll()) as StoredGrantRecord[];
    expect(remaining.map((r) => r.id).sort()).toEqual(["prompt", "ready"]);
    expect(report.persistent).toBe(false); // memory backend labelled honestly
  });

  it("IndexedDB backend round-trips through a fake factory (structured-clone seam)", async () => {
    const rows = new Map<string, unknown>();
    const fakeDb = {
      objectStoreNames: { contains: () => true },
      createObjectStore: () => ({}),
      close: () => undefined,
      transaction: () => ({
        objectStore: () => ({
          put: (value: { id: string }) => defer(() => rows.set(value.id, value)),
          getAll: () => defer(() => [...rows.values()]),
          delete: (key: string) => defer(() => rows.delete(key)),
        }),
      }),
    };
    function defer<T>(fn: () => T) {
      const req: { result?: T; error: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
        error: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        req.result = fn();
        req.onsuccess?.();
      });
      return req;
    }
    const factory = {
      open: () => {
        const req = defer(() => fakeDb) as ReturnType<typeof defer> & {
          onupgradeneeded: (() => void) | null;
        };
        req.onupgradeneeded = null;
        return req;
      },
    };
    const store = createIndexedDbGrantStore(factory as never);
    expect(store.persistent).toBe(true);
    await store.put(record("g1", fakeHandle("proj", "granted")));
    expect(((await store.getAll()) as StoredGrantRecord[]).map((r) => r.id)).toEqual(["g1"]);
    await store.delete("g1");
    expect(await store.getAll()).toEqual([]);
  });
});
