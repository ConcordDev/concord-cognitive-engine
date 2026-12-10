import test from 'node:test';
import assert from 'node:assert/strict';

globalThis._concordSTATE = {
  uxSuite: {
    propOverrides: new Map([['u1', new Map([['AccessibilityPanel', { fontScale: 1.5 }]])]]),
    favourites: new Map([['u1', new Set(['SettingsPanel'])]]),
  },
};

const { collectLensExport } = await import('../lib/lens-export.js');
const { default: registerUxSuiteActions } = await import('../domains/ux-suite.js');
registerUxSuiteActions(() => {});

test('ux-suite export reports the caller items', async () => {
  const out = await collectLensExport({
    runMacro: async () => ({ ok: true, result: { items: [] } }),
    domain: 'ux-suite',
    ctx: { actor: { userId: 'u1' } },
  });
  const items = out.artifacts || out.items || [];
  assert.ok(items.some((i) => i.title === 'SettingsPanel'));
  assert.ok(items.some((i) => i.title === 'AccessibilityPanel'));
});
