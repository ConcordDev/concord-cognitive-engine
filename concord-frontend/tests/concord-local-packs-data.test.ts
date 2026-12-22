// Concord Local Lane C: data-in-place analyzer + relay data_analyze.
//
// The load-bearing property: a raw cell value never appears in the
// profile or the relay result — no samples, no top values, no min/max,
// numeric summaries suppressed at small n. PII shapes are warned by
// kind, never echoed. Relay reads go through the workspace core, so
// never-list refusals and the labelled 1 MiB cap apply; binary/chunked
// file_write is refused as binary_requires_tier2 (text diff only).
import { describe, expect, it } from "vitest";
import { createMockFs, createTier1Executor, createWorkspace } from "../lib/local-fs";
import { analyzeDataText, detectDataFormat, DATA_PROFILE_CAPS } from "../lib/local-fs/data-profile";

const SECRET = "sk-live-RAWSECRETVALUE-12345";
const EMAIL = "ada.secretperson@example.com";

function csvWithSecrets(rows = 8): string {
  const lines = ["id,email,api_token,score"];
  for (let i = 0; i < rows; i++) {
    lines.push(`${i + 1},${EMAIL},${SECRET},${10 + i * 2}`);
  }
  return lines.join("\n");
}

describe("data-profile analyzer (aggregates only)", () => {
  it("raw secret and email values never appear in the profile", () => {
    const r = analyzeDataText(csvWithSecrets(), "csv");
    if (!r.ok) throw new Error(r.error);
    const serialized = JSON.stringify(r.profile);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).not.toContain(EMAIL);
    expect(serialized).not.toContain("example.com");
    expect(r.profile.egress).toBe("aggregates-only");
    expect(r.profile.rawRowsReturned).toBe(false);
    expect(r.profile.rowCount).toBe(8);
    expect(r.profile.columnCount).toBe(4);
    // No sample/top-value fields exist to leak through; text columns
    // carry no min/max (numeric score column may, per daemon contract).
    expect(serialized).not.toMatch(/sample|topValues/i);
    const emailCol = r.profile.columns.find((c) => c.name === "email");
    expect(emailCol?.numeric).toBeUndefined();
  });

  it("PII columns are warned by kind, values not echoed", () => {
    const r = analyzeDataText(csvWithSecrets(), "csv");
    if (!r.ok) throw new Error(r.error);
    const email = r.profile.columns.find((c) => c.name === "email");
    const token = r.profile.columns.find((c) => c.name === "api_token");
    expect(email?.piiWarning).toMatch(/email/);
    expect(token?.piiWarning).toMatch(/password\/secret/);
    expect(r.profile.warnings.join(" ")).toMatch(/email/);
    expect(r.profile.warnings.join(" ")).not.toContain(EMAIL);
  });

  it("small-n numeric summary is suppressed; enough values summarise (daemon shape)", () => {
    const small = analyzeDataText("salary\n100000\n200000\n300000\n", "csv");
    if (!small.ok) throw new Error(small.error);
    expect(small.profile.columns[0].numeric).toBeUndefined();
    expect(small.profile.columns[0].numericSuppressed).toMatch(/small-n/);
    expect(JSON.stringify(small.profile)).not.toContain("100000");

    const big = analyzeDataText("score\n2\n4\n4\n4\n5\n5\n7\n9\n", "csv");
    if (!big.ok) throw new Error(big.error);
    const numeric = big.profile.columns[0].numeric;
    expect(numeric?.count).toBe(8);
    expect(numeric?.mean).toBe(5);
    expect(numeric?.min).toBe(2);
    expect(numeric?.max).toBe(9);
  });

  it("quoted CSV, TSV, JSON and JSONL all profile; nulls and types counted", () => {
    const quoted = analyzeDataText('name,note\n"a,b","line1\nline2"\n"c",\n', "csv");
    if (!quoted.ok) throw new Error(quoted.error);
    expect(quoted.profile.rowCount).toBe(2);
    expect(quoted.profile.columns[1].nulls).toBe(1);
    expect(JSON.stringify(quoted.profile)).not.toContain("line1");

    const tsv = analyzeDataText("a\tb\n1\ttrue\n2\tfalse\n", "tsv");
    if (!tsv.ok) throw new Error(tsv.error);
    expect(tsv.profile.columns[1].type).toBe("boolean");

    const json = analyzeDataText(JSON.stringify([{ x: 1, y: "s" }, { x: 2 }, { x: 3, y: "t" }]), "json");
    if (!json.ok) throw new Error(json.error);
    expect(json.profile.rowCount).toBe(3);
    expect(json.profile.columns.find((c) => c.name === "y")?.nulls).toBe(1);

    const jsonl = analyzeDataText('{"x":1}\n{"x":2}\n', "jsonl");
    if (!jsonl.ok) throw new Error(jsonl.error);
    expect(jsonl.profile.rowCount).toBe(2);

    expect(analyzeDataText("", "csv").ok).toBe(false);
    expect(analyzeDataText("{nope", "json").ok).toBe(false);
    expect(detectDataFormat("data.csv", "")).toBe("csv");
    expect(detectDataFormat("data.ndjson", "")).toBe("jsonl");
    expect(detectDataFormat("notes.md", "# hi")).toBeNull();
  });

  it("row and column caps truncate with honest flags", () => {
    const manyRows = "n\n" + Array.from({ length: DATA_PROFILE_CAPS.maxRows + 5 }, (_, i) => String(i)).join("\n");
    const r = analyzeDataText(manyRows, "csv");
    if (!r.ok) throw new Error(r.error);
    expect(r.profile.rowsAnalyzed).toBe(DATA_PROFILE_CAPS.maxRows);
    expect(r.profile.rowsTruncated).toBe(true);
    expect(r.profile.warnings.join(" ")).toMatch(/Row cap/);

    const headers = Array.from({ length: DATA_PROFILE_CAPS.maxColumns + 3 }, (_, i) => `c${i}`).join(",");
    const wide = analyzeDataText(`${headers}\n${Array(DATA_PROFILE_CAPS.maxColumns + 3).fill("1").join(",")}`, "csv");
    if (!wide.ok) throw new Error(wide.error);
    expect(wide.profile.columns).toHaveLength(DATA_PROFILE_CAPS.maxColumns);
    expect(wide.profile.columnsTruncated).toBe(true);
  });
});

describe("relay data_analyze (mock grant)", () => {
  function setup() {
    const fs = createMockFs(
      {
        "people.csv": csvWithSecrets(),
        "notes.md": "# not data\n",
        ".env": "SECRET=never-read\n",
      },
      { rootName: "demo" },
    );
    let seq = 0;
    const ws = createWorkspace({ root: fs.root, mode: "read+propose", id: "ws_data", idGen: (p) => `${p}_${++seq}` });
    const executor = createTier1Executor({ listWorkspaces: () => [ws] });
    return { ws, executor };
  }

  it("returns aggregates + egress/cap labels, raw rows absent", async () => {
    const { executor } = setup();
    const r = await executor.execute("data_analyze", { path: "people.csv" });
    expect(r.ok).toBe(true);
    expect(r.op).toBe("analyze");
    expect(r.egress).toBe("aggregates-only");
    expect(r.rawRowsReturned).toBe(false);
    expect(r.readCapBytes).toBe(1024 * 1024);
    expect(r.text).toMatch(/raw rows never left/);
    expect(r.text).toMatch(/1 MiB/);
    const serialized = JSON.stringify(r);
    expect(serialized).not.toContain(SECRET);
    expect(serialized).not.toContain(EMAIL);
    const profile = r.profile as { rowCount: number; columns: unknown[] };
    expect(profile.rowCount).toBe(8);
    expect(profile.columns).toHaveLength(4);
    // Receipt carries no content either.
    expect(JSON.stringify(r.receipt)).not.toContain(SECRET);
  });

  it("never-listed and unsupported files refuse honestly", async () => {
    const { executor } = setup();
    const secret = await executor.execute("data_analyze", { path: ".env" });
    expect(secret.ok).toBe(false);
    expect(secret.code).toBe("never_listed");

    const notes = await executor.execute("data_analyze", { path: "notes.md" });
    expect(notes.ok).toBe(false);
    expect(notes.code).toBe("unsupported_format");

    const missing = await executor.execute("data_analyze", {});
    expect(missing.ok).toBe(false);
    expect(missing.code).toBe("invalid_input");
  });

  it("binary chunk file_write refused as binary_requires_tier2, nothing queued", async () => {
    const { executor } = setup();
    for (const input of [
      { path: "model.step", encoding: "base64", content: "AAAA" },
      { path: "model.step", chunkIndex: 0, totalChunks: 3, dataBase64: "AAAA" },
      { path: "model.step", binary: true, content: "x" },
      { path: "model.step", content: "a\u0000b" },
    ]) {
      const r = await executor.execute("file_write", input);
      expect(r.ok).toBe(false);
      expect(r.code).toBe("binary_requires_tier2");
      expect(r.error).toMatch(/Tier 2/);
      expect(r.error).toMatch(/text diff only/);
    }
    // Plain text propose still works through the same executor.
    const text = await executor.execute("file_write", { path: "notes.md", content: "# edited\n" });
    expect(text.ok).toBe(true);
    expect(text.status).toBe("proposed_not_applied");
  });
});
