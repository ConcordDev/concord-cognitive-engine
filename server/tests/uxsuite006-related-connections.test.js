import test from 'node:test';
import assert from 'node:assert/strict';

import registerUxSuiteActions from '../domains/ux-suite.js';

test('preview connections are related same-group peers', () => {
  const handlers = {};
  registerUxSuiteActions((domain, action, fn) => { handlers[action] = fn; });
  const out = handlers.preview({ actor: { userId: 'u1' } }, null, { component: 'AccessibilityPanel' });
  assert.equal(out.ok, true);
  const related = out.result.related;
  assert.ok(Array.isArray(related) && related.length > 0);
  assert.ok(related.every((r) => r.group === 'settings'));
  assert.ok(!related.some((r) => r.name === 'AccessibilityPanel'));
});
