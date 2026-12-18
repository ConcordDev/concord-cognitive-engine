/**
 * FIX-mental-health-004 (closable legs) — the lens's manifest claimed
 * the Live tier ("Real, polled live from an external source") for
 * personal tracking data; the lens stated no privacy notice; and its
 * only public action (publishing a CDC stats card) fired without
 * confirmation or a clear public label. The tier now uses the
 * existing REAL_WORKSPACE vocabulary, the page carries the privacy
 * notice, and Publish arms for a confirming click first.
 * (Per-record visibility has no field in the record model — that leg
 * is a desk/design call, named in the slice completion post.)
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');

describe('FIX-mental-health-004 — privacy legs', () => {
  it('manifest tier is REAL_WORKSPACE, not REAL_LIVE', () => {
    const m = read('lib/lenses/manifest.ts');
    const seg = m.slice(m.indexOf("domain: 'mental-health'"), m.indexOf("domain: 'mental-health'") + 700);
    expect(seg).toContain("dataTier: 'REAL_WORKSPACE'");
    expect(seg).not.toContain("dataTier: 'REAL_LIVE'");
  });

  it('the page states records are private', () => {
    // Mind step 11 (changed on purpose): the page is now Mind; the notice lives in MindApp.
    const s = read('components/mind/MindApp.tsx');
    expect(s).toContain('Private to you');
  });

  // Mind step 9 (changed on purpose): Publish and DM were removed from the Toolkit, so
  // the old "publish needs a second click" pin became "nothing here can reach anyone".
  it('the Toolkit panel cannot publish or message anyone', () => {
    const s = read('components/mental-health/MentalHealthActionPanel.tsx');
    expect(s).not.toContain('/publish');
    expect(s).not.toContain('/api/social/dm');
    expect(s).not.toContain("'dtu'");
  });
});
