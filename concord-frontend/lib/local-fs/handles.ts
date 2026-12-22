// Concord Local Tier 1 — File System Access handle abstraction.
//
// The core never touches `window` or the real FileSystem*Handle classes
// directly. It speaks to these structural interfaces, which the real
// Chrome/Edge handles satisfy as-is, and which `createMockFs` implements
// in memory for tests (and for UI development without a folder grant).
//
// Honest tier labelling: `showDirectoryPicker` exists in Chromium browsers
// only. `pickDirectory()` returns a typed refusal elsewhere instead of
// pretending — the UI's job is to say so plainly and offer uploads.

export interface LocalFileBlob {
  size: number;
  lastModified?: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface LocalWritable {
  write(data: string): Promise<void>;
  close(): Promise<void>;
  abort?(): Promise<void>;
}

export interface LocalFileHandle {
  kind: "file";
  name: string;
  getFile(): Promise<LocalFileBlob>;
  /** Absent on read-only handles; the core refuses writes as `unsupported`. */
  createWritable?(): Promise<LocalWritable>;
}

export interface LocalDirHandle {
  kind: "directory";
  name: string;
  values(): AsyncIterable<LocalHandle>;
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<LocalDirHandle>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<LocalFileHandle>;
  /** File System Access permission probes, when the platform offers them. */
  queryPermission?(opts: { mode: "read" | "readwrite" }): Promise<string>;
  requestPermission?(opts: { mode: "read" | "readwrite" }): Promise<string>;
  /** OPFS cleanup (Tier 0.5 imported copies); absent on some handles. */
  removeEntry?(name: string, opts?: { recursive?: boolean }): Promise<void>;
}

export type LocalHandle = LocalFileHandle | LocalDirHandle;

export function isLocalDirHandle(v: unknown): v is LocalDirHandle {
  if (!v || typeof v !== "object") return false;
  const h = v as Record<string, unknown>;
  return (
    h.kind === "directory" &&
    typeof h.name === "string" &&
    typeof h.values === "function" &&
    typeof h.getDirectoryHandle === "function" &&
    typeof h.getFileHandle === "function"
  );
}

export type PickResult =
  | { ok: true; root: LocalDirHandle }
  | { ok: false; code: "unsupported" | "cancelled"; error: string };

/**
 * Open the browser folder picker. Must be called from a user gesture.
 * `readwrite` asks the browser for write permission up front; grant modes
 * below read+write should pick with `read` so the browser prompt itself
 * matches what the user chose.
 */
export async function pickDirectory(mode: "read" | "readwrite" = "read"): Promise<PickResult> {
  const w = globalThis as unknown as {
    showDirectoryPicker?: (opts: { mode: string }) => Promise<unknown>;
  };
  if (typeof w.showDirectoryPicker !== "function") {
    return {
      ok: false,
      code: "unsupported",
      error:
        "This browser cannot grant folder access (File System Access is Chromium-only). " +
        "Upload files instead, or open Concord in Chrome/Edge for live folder work.",
    };
  }
  try {
    const handle = await w.showDirectoryPicker({ mode });
    if (!isLocalDirHandle(handle)) {
      return { ok: false, code: "unsupported", error: "The browser returned a handle Concord cannot use." };
    }
    return { ok: true, root: handle };
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === "AbortError") return { ok: false, code: "cancelled", error: "Folder pick cancelled." };
    return { ok: false, code: "unsupported", error: `Folder pick failed: ${String((e as Error)?.message || e)}` };
  }
}

/**
 * Re-check (and if needed re-request) the browser permission for a handle
 * restored from storage. Permission is session-scoped at this tier; a
 * "denied"/"prompt"-that-stays result means the workspace is not usable
 * until the user re-grants. Returns true when usable.
 */
export async function ensurePermission(
  root: LocalDirHandle,
  mode: "read" | "readwrite",
): Promise<boolean> {
  if (typeof root.queryPermission !== "function") return true; // mock / no probe: grant is the handle itself
  try {
    if ((await root.queryPermission({ mode })) === "granted") return true;
    if (typeof root.requestPermission !== "function") return false;
    return (await root.requestPermission({ mode })) === "granted";
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// In-memory mock filesystem. Same structural contract as the real handles:
// createWritable buffers and commits on close(), abort() discards, missing
// entries reject with a NotFoundError-named error like the platform does.
// ---------------------------------------------------------------------------

export type MockTree = { [name: string]: string | Uint8Array | MockTree };

class MockFileHandle implements LocalFileHandle {
  kind = "file" as const;
  constructor(
    public name: string,
    public bytes: Uint8Array,
    private clock: () => number,
  ) {}
  async getFile(): Promise<LocalFileBlob> {
    const bytes = this.bytes;
    return {
      size: bytes.byteLength,
      lastModified: this.clock(),
      arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
    };
  }
  async createWritable(): Promise<LocalWritable> {
    let buffer: string | null = null;
    let closed = false;
    return {
      write: async (data: string) => {
        if (closed) throw new Error("writable already closed");
        buffer = (buffer ?? "") + data;
      },
      close: async () => {
        if (closed) return;
        closed = true;
        if (buffer !== null) this.bytes = new TextEncoder().encode(buffer);
      },
      abort: async () => {
        closed = true;
        buffer = null;
      },
    };
  }
}

class MockDirHandle implements LocalDirHandle {
  kind = "directory" as const;
  children = new Map<string, LocalHandle>();
  constructor(
    public name: string,
    private clock: () => number,
  ) {}
  async *values(): AsyncIterable<LocalHandle> {
    for (const child of this.children.values()) yield child;
  }
  async getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<LocalDirHandle> {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== "directory") throw namedError("TypeMismatchError", `${name} is a file`);
      return existing;
    }
    if (!opts?.create) throw namedError("NotFoundError", `${name} not found`);
    const dir = new MockDirHandle(name, this.clock);
    this.children.set(name, dir);
    return dir;
  }
  async getFileHandle(name: string, opts?: { create?: boolean }): Promise<LocalFileHandle> {
    const existing = this.children.get(name);
    if (existing) {
      if (existing.kind !== "file") throw namedError("TypeMismatchError", `${name} is a directory`);
      return existing;
    }
    if (!opts?.create) throw namedError("NotFoundError", `${name} not found`);
    const file = new MockFileHandle(name, new Uint8Array(0), this.clock);
    this.children.set(name, file);
    return file;
  }
  async removeEntry(name: string): Promise<void> {
    if (!this.children.delete(name)) throw namedError("NotFoundError", `${name} not found`);
  }
}

function namedError(name: string, message: string): Error {
  const e = new Error(message);
  e.name = name;
  return e;
}

export interface MockFs {
  root: LocalDirHandle;
  /** Read a file's current text straight from the mock tree (test inspection). */
  readText(path: string): string | null;
  /** Overwrite/create a file behind the core's back (simulates external edits). */
  writeText(path: string, content: string): void;
}

export function createMockFs(tree: MockTree = {}, opts?: { rootName?: string; now?: () => number }): MockFs {
  const clock = opts?.now ?? (() => Date.now());
  const root = new MockDirHandle(opts?.rootName ?? "workspace", clock);
  const build = (dir: MockDirHandle, t: MockTree) => {
    for (const [name, value] of Object.entries(t)) {
      if (typeof value === "string" || value instanceof Uint8Array) {
        const bytes = typeof value === "string" ? new TextEncoder().encode(value) : value;
        dir.children.set(name, new MockFileHandle(name, bytes, clock));
      } else {
        const sub = new MockDirHandle(name, clock);
        dir.children.set(name, sub);
        build(sub, value);
      }
    }
  };
  build(root, tree);

  const lookup = (path: string): LocalHandle | null => {
    let cur: LocalHandle = root;
    for (const seg of path.split("/").filter(Boolean)) {
      if (cur.kind !== "directory") return null;
      const next = (cur as MockDirHandle).children.get(seg);
      if (!next) return null;
      cur = next;
    }
    return cur;
  };

  return {
    root,
    readText(path) {
      const h = lookup(path);
      if (!h || h.kind !== "file") return null;
      return new TextDecoder().decode((h as MockFileHandle).bytes);
    },
    writeText(path, content) {
      const segs = path.split("/").filter(Boolean);
      const fileName = segs.pop() as string;
      let cur = root;
      for (const seg of segs) {
        let next = cur.children.get(seg);
        if (!next) {
          next = new MockDirHandle(seg, clock);
          cur.children.set(seg, next);
        }
        cur = next as MockDirHandle;
      }
      cur.children.set(fileName, new MockFileHandle(fileName, new TextEncoder().encode(content), clock));
    },
  };
}
