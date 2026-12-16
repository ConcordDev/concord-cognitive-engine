// game-007 pin, converted to vitest in place (GB-1857): this file was a
// node:test file under concord-frontend/tests/, which vitest picked up and
// crashed on ("URL must be of scheme file"). The read now uses the repo's
// vitest idiom (process.cwd()), because new URL(..., import.meta.url) is
// not a file URL under vitest in this repo. Assertions unchanged.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from 'vitest';

const src = readFileSync(path.join(process.cwd(), 'components/game/GameApp.tsx'), 'utf8');

test('Target Blitz exposes operable target controls that register hits', () => {
  expect(src).toMatch(/data-testid="mg-target-button"/);
  expect(src).toMatch(/aria-label=\{`Hit target worth/);
  expect(src).toMatch(/onClick=\{\(\) => registerTargetHit\(t\.id\)\}/);
  expect(src).toMatch(/const registerTargetHit = useCallback/);
  expect(src).toMatch(/s\.hits\+\+;/);
  expect(src).toMatch(/setMgTargets\(s\.targets\.map/);
  expect(src).toMatch(/syncStateFromSim\(\);\s*\}, \[syncStateFromSim\]\)/);
});
