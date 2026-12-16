/**
 * FIX-docs-013: per-page export. The payload must carry the full page
 * document (title + blocks), and the filename derives from the title.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { pageExportPayload, pageExportFilename, downloadPageExport } from "@/components/docs/exportPages";

const page = {
  id: "pg_1", title: "Launch Notes!", icon: "📄", parentId: null,
  blocks: [{ id: "b1", type: "text", text: "Ship it", checked: false }],
  createdAt: "2026-11-12T00:00:00Z", updatedAt: "2026-11-12T01:00:00Z",
} as never;

describe("per-page export", () => {
  it("payload carries the full page document", () => {
    const payload = pageExportPayload(page);
    expect(payload.kind).toBe("concord-docs-page");
    expect((payload.page as { title: string }).title).toBe("Launch Notes!");
    expect((payload.page as { blocks: unknown[] }).blocks).toHaveLength(1);
  });
  it("filename slugs the title", () => {
    expect(pageExportFilename(page)).toBe("launch-notes.page.json");
    expect(pageExportFilename({ ...page, title: "" } as never)).toBe("untitled.page.json");
  });
});

// FIX-docs-013 (second pass): the first fix pinned the payload and the
// filename but never exercised the download itself — and the download is
// the leg that failed live. The old downloadPageExport clicked a detached
// anchor and revoked the object URL at once, which fires no download in
// the live app shell; the working header export appends the anchor to
// the document first. These tests fail on the old bytes (no appendChild,
// no filename returned) and pass on the cured bytes.
describe("per-page export download", () => {
  const createObjectURL = vi.fn(() => "blob:fake-url");
  const revokeObjectURL = vi.fn();
  const click = vi.fn();
  const appendChild = vi.fn();

  beforeEach(() => {
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    click.mockClear();
    appendChild.mockClear();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(click);
    vi.spyOn(document.body, "appendChild").mockImplementation(appendChild as unknown as typeof document.body.appendChild);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("appends the anchor to the document, clicks it, removes it, and revokes the URL", () => {
    const returned = downloadPageExport(page);
    expect(returned).toBe("launch-notes.page.json");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob.type).toBe("application/json");
    expect(appendChild).toHaveBeenCalledTimes(1);
    const anchor = appendChild.mock.calls[0][0] as HTMLAnchorElement;
    expect(anchor.tagName).toBe("A");
    expect(anchor.href).toBe("blob:fake-url");
    expect(anchor.download).toBe("launch-notes.page.json");
    expect(click).toHaveBeenCalledTimes(1);
    expect(document.body.querySelectorAll("a").length).toBe(0); // appended, clicked, then removed
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:fake-url");
  });

  it("the clicked anchor carries the blob URL and the slugged filename", async () => {
    downloadPageExport(page);
    expect(appendChild).toHaveBeenCalledTimes(1); // in the document before the click
    expect(click).toHaveBeenCalledTimes(1);
    const anchor = appendChild.mock.calls[0][0] as HTMLAnchorElement;
    expect(anchor.href).toBe("blob:fake-url");
    expect(anchor.download).toBe("launch-notes.page.json");
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    const parsed = JSON.parse(await blob.text());
    expect(parsed.kind).toBe("concord-docs-page");
    expect(parsed.page.title).toBe("Launch Notes!");
    expect(parsed.page.blocks).toHaveLength(1);
  });
});
