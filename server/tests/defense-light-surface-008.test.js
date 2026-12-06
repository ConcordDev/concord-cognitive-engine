// defense-008 pin — Light theme surfaces are light. Pristine
// behaviour: the workspace root paints bg-[#07090b], an arbitrary
// hex the light retrofit cannot flip, so Light keeps a near-black
// surface and flipped secondary text measures ~3.11:1.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../concord-frontend/components/defense/DefenseWorkspace.tsx', import.meta.url), 'utf8');

test('defense root surface flips with the theme', () => {
  assert.doesNotMatch(src, /bg-\[#07090b\]/, 'arbitrary dark hex removed');
  assert.match(src, /data-lens-theme="defense" className="relative min-h-full bg-zinc-950/, 'root uses the flipping zinc surface');
});
