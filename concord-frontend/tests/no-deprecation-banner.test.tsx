/**
 * Lens screens show no deprecation or merge notice (owner ruling,
 * Dec 17, 2026). The old LensShell banner read "This lens is
 * deprecated, it is scheduled to merge into ..." on every lens marked
 * deprecated in LENS_STATUS_MAP; its wording was broken and its merge
 * targets no longer match the shelf plan. The status taxonomy stays
 * in lib/lenses/lens-status.ts for internal use only.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { render, screen, cleanup } from '@testing-library/react';
import { LensShell } from '@/components/lens/LensShell';
import { getLensStatus, getDeprecatedLenses } from '@/lib/lenses/lens-status';

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), 'utf8');
afterEach(() => { cleanup(); });

const MARKED = ['daily', 'docs', 'feed', 'reflection', 'hypothesis', 'suffering', 'transfer'] as const;

describe('no deprecation banner on lens screens', () => {
  it('the status data is still there for internal use', () => {
    expect(getDeprecatedLenses().length).toBeGreaterThan(0);
    for (const lens of MARKED) expect(getLensStatus(lens)?.status).toBe('deprecated');
  });

  it('the shell no longer reads the status map', () => {
    const shell = read('components/lens/LensShell.tsx');
    expect(shell).not.toContain('getLensStatus');
    expect(shell).not.toContain('scheduled to merge');
  });

  it.each(MARKED)('the shell renders no notice for %s', (lens) => {
    render(
      <LensShell lensId={lens} disableAgentFab>
        <div>lens body</div>
      </LensShell>,
    );
    expect(screen.queryAllByRole('note')).toHaveLength(0);
    expect(screen.queryByText(/deprecated/i)).toBeNull();
    expect(screen.queryByText(/scheduled to merge/i)).toBeNull();
    expect(screen.getByText('lens body')).toBeInTheDocument();
  });

  it('no lens page mounts a notice of its own', () => {
    for (const lens of MARKED) expect(read(`app/lenses/${lens}/page.tsx`)).not.toContain('DeprecatedLensNotice');
  });
});
