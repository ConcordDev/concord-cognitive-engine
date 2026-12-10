// pets-001 pin — the exported health record carries the
// reminder text. Pristine behaviour: health-record-export
// renders vaccines/medications/visits/symptoms only, so a
// reminder's text never reaches the exported record.
import { test } from 'node:test';
import assert from 'node:assert';
import registerPets from '../domains/pets.js';

test('health record export carries reminder text', async () => {
  globalThis._concordSTATE = {};
  const handlers = new Map();
  registerPets((d, a, fn) => handlers.set(`${d}.${a}`, fn));
  const ctx = { actor: { userId: 'u1' } };
  const add = await handlers.get('pets.pet-add')(ctx, null, { name: 'Probe Pet', species: 'dog', weightKg: 10 });
  const petId = add.result.pet.id;
  await handlers.get('pets.reminder-create')(ctx, null, { petId, title: 'Probe reminder text', dueDate: '2027-01-01' });
  const out = await handlers.get('pets.health-record-export')(ctx, null, { petId });
  assert.equal(out.ok, true);
  assert.match(out.result.text, /Probe reminder text/, 'reminder text in exported text');
  assert.ok((out.result.record.reminders || []).some((r) => r.title === 'Probe reminder text'), 'reminder in record JSON');
});
