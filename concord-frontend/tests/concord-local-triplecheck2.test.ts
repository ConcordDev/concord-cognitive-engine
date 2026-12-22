// Lane B triple-check (left-outs surfaces) exploit pins: Tier 0.5
// import/export zip-slip variants, OPFS restore re-vetting caps and
// identity spoofing, grant-persistence reconnect name binding.
import { describe, expect, it } from "vitest";
import {
  candidatesFromDataTransfer,
  createMemoryGrantStore,
  createMockFs,
  createStoredZip,
  importCandidates,
  loadImportedFromOpfs,
  persistImportedToOpfs,
  restoreStoredGrants,
  validateStoredGrant,
  ImportedWorkspace,
  type ImportCandidate,
  type LocalDirHandle,
  type StoredGrantRecord,
} from "../lib/local-fs";

function candidate(path: string, content = "x\n"): ImportCandidate {
  const bytes = new TextEncoder().encode(content);
  return { path, size: bytes.byteLength, readBytes: async () => bytes };
}

describe("zip export hardening", () => {
  it("refuses ADS colon, reserved names, trailing dot/space, never-listed entries", () => {
    for (const path of [
      "notes.txt:hidden-stream",
      ".env::$DATA",
      "CON.txt",
      "aux/readme.md",
      "a.txt ",
      "a.txt.",
      "dir /a.txt",
      ".env",
      "secrets/token.txt",
      "cert.pem",
    ]) {
      expect(() => createStoredZip([{ path, content: "x" }]), path).toThrow();
    }
  });

  it("refuses case-fold and unicode-normalization duplicate entries", () => {
    expect(() =>
      createStoredZip([
        { path: "Readme.md", content: "1" },
        { path: "README.md", content: "2" },
      ]),
    ).toThrow(/duplicate/);
    expect(() =>
      createStoredZip([
        { path: "caf\u00e9.txt", content: "1" }, // NFC
        { path: "cafe\u0301.txt", content: "2" }, // NFD
      ]),
    ).toThrow(/duplicate/);
  });

  it("refuses an entry name too long for the non-zip64 header instead of truncating it", () => {
    expect(() =>
      createStoredZip([{ path: `${"a".repeat(70_000)}.txt`, content: "x" }]),
    ).toThrow(/too long|name/);
  });
});

describe("Tier 0.5 import duplicate/portability hardening", () => {
  it("case-fold and trailing-space duplicates are counted, not silently overwritten on export", async () => {
    const report = await importCandidates([
      candidate("proj/Readme.md", "one\n"),
      candidate("proj/README.md", "two\n"),
      candidate("proj/a.txt", "a\n"),
      candidate("proj/a.txt ", "b\n"),
    ]);
    expect(report.acceptedFiles).toBe(2);
    expect(report.skipped.duplicate).toBe(2);
  });

  it("ADS colon and reserved device names are refused at import", async () => {
    const report = await importCandidates([
      candidate("proj/notes.txt:hidden", "x\n"),
      candidate("proj/CON.txt", "x\n"),
      candidate("proj/ok.txt", "ok\n"),
    ]);
    expect(report.acceptedFiles).toBe(1);
    expect(report.skipped.invalid_path).toBe(2);
  });

  it("drag-drop walk is depth-capped (hostile nesting cannot recurse unbounded)", async () => {
    const fileEntry = {
      isFile: true, isDirectory: false, name: "deep.txt",
      file: (ok: (f: unknown) => void) =>
        ok({ name: "deep.txt", size: 2, arrayBuffer: async () => new TextEncoder().encode("x\n").buffer }),
    };
    let entry: unknown = fileEntry;
    for (let i = 0; i < 40; i++) {
      const child = entry;
      entry = {
        isFile: false, isDirectory: true, name: `d${i}`,
        createReader: () => {
          let done = false;
          return {
            readEntries: (ok: (entries: unknown[]) => void) => {
              if (done) return ok([]);
              done = true;
              return ok([child]);
            },
          };
        },
      };
    }
    const candidates = await candidatesFromDataTransfer({
      items: [{ kind: "file", webkitGetAsEntry: () => entry as never }],
    });
    expect(candidates).toEqual([]);
  });
});

describe("OPFS restore re-vetting", () => {
  it("meta id spoofing a live-grant namespace is dropped; id must match its directory", async () => {
    const fs = createMockFs(
      {
        "concord-local-imported": {
          imp_evil: {
            "meta.json": JSON.stringify({ id: "ws_1", name: "demo", importedAt: 1 }),
            original: { "a.txt": "a\n" },
            current: { "a.txt": "changed\n" },
          },
          imp_good: {
            "meta.json": JSON.stringify({ id: "imp_good", name: "good", importedAt: 1 }),
            original: { "a.txt": "a\n" },
            current: { "a.txt": "a\n" },
          },
        },
      },
      { rootName: "opfs" },
    );
    const loaded = await loadImportedFromOpfs(fs.root);
    expect(loaded.map((w) => w.id)).toEqual(["imp_good"]);
  });

  it("restore enforces file-count, depth, and skip-dir caps like import", async () => {
    const many: Record<string, string> = {};
    for (let i = 0; i < 2100; i++) many[`f${i}.txt`] = "x\n";
    const fs = createMockFs(
      {
        "concord-local-imported": {
          imp_many: {
            "meta.json": JSON.stringify({ id: "imp_many", name: "many", importedAt: 1 }),
            original: { ...many, "node_modules/dep.js": "dep\n" },
            current: { ...many },
          },
        },
      },
      { rootName: "opfs" },
    );
    const loaded = await loadImportedFromOpfs(fs.root);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].fileCount).toBeLessThanOrEqual(2000);
    const listed = await loaded[0].list("", { recursive: true });
    expect(listed.ok && listed.entries.some((e) => e.path.includes("node_modules"))).toBe(false);
  });

  it("persist refuses a workspace whose id or paths would escape the OPFS slot", async () => {
    const root = createMockFs({}, { rootName: "opfs" }).root;
    const evilId = new ImportedWorkspace({
      id: "../evil", name: "evil", files: new Map([["a.txt", "a\n"]]),
    });
    expect((await persistImportedToOpfs(root, evilId)).ok).toBe(false);
    expect(() =>
      new ImportedWorkspace({
        id: "imp_x", name: "x",
        files: new Map([["../escape.txt", "x\n"], [".env", "SECRET=nope\n"]]),
      }),
    ).toThrow();
  });
});

function fakeHandle(name: string, query: string): LocalDirHandle {
  const fs = createMockFs({ "a.txt": "hi\n" }, { rootName: name });
  const handle = fs.root;
  handle.queryPermission = async () => query;
  handle.requestPermission = async () => "granted";
  return handle;
}

describe("grant persistence reconnect spoofing", () => {
  it("stored display name cannot spoof the handle's real folder name", async () => {
    const store = createMemoryGrantStore();
    const record: StoredGrantRecord = {
      id: "g1", name: "Homework (read only)", mode: "read+write",
      handle: fakeHandle("private-keys-project", "prompt"), savedAt: 1, lastSeenAt: 1,
    };
    await store.put(record);
    const report = await restoreStoredGrants(store);
    expect(report.needsReconnect).toHaveLength(1);
    expect(report.needsReconnect[0].name).toBe("private-keys-project");
  });

  it("duplicate stored ids: first wins, the rest are stale-removed", async () => {
    const store = createMemoryGrantStore();
    // Memory backend keys by id, so simulate a backend returning dupes.
    const a: StoredGrantRecord = {
      id: "g1", name: "first", mode: "read", handle: fakeHandle("first", "prompt"),
      savedAt: 1, lastSeenAt: 1,
    };
    const b: StoredGrantRecord = {
      id: "g1", name: "second", mode: "read+write", handle: fakeHandle("second", "prompt"),
      savedAt: 1, lastSeenAt: 1,
    };
    const backend = {
      persistent: false,
      put: async () => undefined,
      getAll: async () => [a, b],
      delete: async () => undefined,
    };
    void store;
    const report = await restoreStoredGrants(backend);
    expect(report.needsReconnect.map((r) => r.name)).toEqual(["first"]);
    expect(report.staleRemoved).toHaveLength(1);
  });

  it("validateStoredGrant rejects a handle with an empty/control-char name", () => {
    const handle = fakeHandle("proj", "granted");
    const bad = { ...handle, name: "evil\u001b[2J" } as LocalDirHandle;
    expect(validateStoredGrant({
      id: "g1", name: "proj", mode: "read", handle: bad, savedAt: 1, lastSeenAt: 1,
    })).toBeNull();
  });
});
