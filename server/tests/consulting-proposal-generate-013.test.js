// FIX-consulting-013 pin — proposals must gain a generate path.
// Pristine behaviour: proposals can be created, filled and signed,
// but no verb assembles them into a document.
import { test } from 'node:test';
import assert from 'node:assert';
import registerConsultingActions from '../domains/consulting.js';

function handlers() {
  const map = new Map();
  registerConsultingActions((domain, action, fn) => map.set(`${domain}.${action}`, fn));
  return map;
}

test('proposal-generate assembles the proposal document', () => {
  globalThis._concordSTATE = {};
  const h = handlers();
  const ctx = { actor: { userId: 'u1' } };
  const made = h.get('consulting.proposal-create')(ctx, null, { title: 'Growth Plan', client: 'Acme', value: 5000, sections: ['scope-of-work', 'pricing'] });
  assert.equal(made.ok, true);
  const id = made.result.proposal.id;
  const filled = h.get('consulting.proposal-update-section')(ctx, null, { id, sectionKey: 'scope-of-work', content: 'Audit and roadmap.' });
  assert.equal(filled.ok, true);

  const generate = h.get('consulting.proposal-generate');
  assert.equal(typeof generate, 'function', 'proposal-generate is registered');
  const out = generate(ctx, null, { id });
  assert.equal(out.ok, true);
  assert.ok(out.result.document.includes('# Growth Plan'), 'title in document');
  assert.ok(out.result.document.includes('Client: Acme'), 'client in document');
  assert.ok(out.result.document.includes('Audit and roadmap.'), 'filled section in document');
  assert.ok(out.result.document.includes('_(not yet written)_'), 'empty section marked, not invented');
  assert.equal(out.result.completeness, 50);

  const other = generate({ actor: { userId: 'u2' } }, null, { id });
  assert.equal(other.ok, false, "another user's proposal does not generate");
});
