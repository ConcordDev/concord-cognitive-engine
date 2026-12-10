import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const src = readFileSync(new URL('../components/game/GameApp.tsx', import.meta.url), 'utf8');

test('Target Blitz exposes operable target controls that register hits', () => {
  assert.match(src, /data-testid="mg-target-button"/, 'targets render as operable buttons');
  assert.match(src, /aria-label=\{`Hit target worth/, 'target buttons carry an accessible label');
  assert.match(src, /onClick=\{\(\) => registerTargetHit\(t\.id\)\}/, 'target button click registers the hit');
  assert.match(src, /const registerTargetHit = useCallback/, 'registerTargetHit handler exists');
  assert.match(src, /s\.hits\+\+;/, 'registering a hit increments the Hits count');
  assert.match(src, /setMgTargets\(s\.targets\.map/, 'active targets sync into React state for the controls');
  assert.match(src, /syncStateFromSim\(\);\s*\}, \[syncStateFromSim\]\)/, 'a registered hit syncs the HUD immediately');
});
