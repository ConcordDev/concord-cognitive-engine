// NT-training-room-export pin — the caller's skills ride
// the lens export. Pristine behaviour: skill DTUs sit in
// the dtus table with no export provider, so Export
// reports nothing beside present records.
import { test } from 'node:test';
import assert from 'node:assert';
import registerTrainingRoom from '../domains/training-room.js';
import { collectLensExport, _clearLensExportProvidersForTests } from '../lib/lens-export.js';

test('training-room export carries the caller skills', async () => {
  _clearLensExportProvidersForTests();
  const handlers = new Map();
  registerTrainingRoom((d, a, fn) => handlers.set(`${d}.${a}`, fn));
  const rows = [
    { id: 's1', title: 'Probe Skill', creator_id: 'u1', owner_user_id: null, type: 'skill' },
    { id: 's2', title: 'Other Skill', creator_id: 'u2', owner_user_id: null, type: 'skill' },
  ];
  const db = {
    prepare: () => ({
      all: (a, b) => rows.filter((r) => r.creator_id === a || r.owner_user_id === b),
      get: () => undefined,
      run: () => ({}),
    }),
  };
  const runMacro = async (domain) => ({ ok: true, result: domain === 'lens' ? { artifacts: [] } : { dtus: [] } });
  const out = await collectLensExport({ runMacro, domain: 'training-room', ctx: { db, actor: { userId: 'u1' } } });
  const names = (out.artifacts || []).map((r) => r.title || r.data?.name);
  assert.ok(names.includes('Probe Skill'), 'caller skill exported');
  assert.ok(!names.includes('Other Skill'), 'another user skill never exported');
});
