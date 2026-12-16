/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-canvas-008 — Export PNG was present and inert: exportCanvas read
 * the PNG bytes via fetch(canvas.toDataURL('image/png')), and the
 * site's Content-Security-Policy connect-src does not allow data:
 * URLs, so the fetch was blocked ("Fetch API cannot load
 * data:image/png..."), the async handler rejected silently, and no
 * download ever started. Reproduced live (builder06, live build
 * 576478da0): Export PNG click → CSP console error + TypeError:
 * Failed to fetch, downloads []. The cure reads the bytes with
 * canvas.toBlob — no network hop, nothing for the CSP to block.
 * exportCanvas is a component closure, so the gate pins the wiring at
 * the source (the geology-006 gate form): the fetch-of-data-URL call
 * is gone and the toBlob read is what feeds the receipt stamper.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(process.cwd(), 'components/whiteboard/WhiteboardStudio.tsx'),
  'utf8',
);
const exportFn = src.match(/const exportCanvas = async \(\) => \{[\s\S]{0,1200}/)?.[0] ?? '';

describe('FIX-canvas-008 — Export PNG reads canvas bytes without a data: fetch', () => {
  it('exportCanvas exists and no longer fetches a data URL', () => {
    expect(exportFn.length).toBeGreaterThan(0);
    expect(exportFn).not.toContain('fetch(canvas.toDataURL');
    expect(src).not.toContain("fetch(canvas.toDataURL('image/png'))");
  });

  it('exportCanvas obtains the PNG via canvas.toBlob and still stamps the receipt', () => {
    expect(exportFn).toContain('canvas.toBlob');
    expect(exportFn).toContain('wbPngWithReceipt');
    expect(exportFn).toContain('link.download');
  });
});
