// goddess-004 pin — dispatches ride the lens export.
// Pristine behaviour: dispatches live in the
// goddess_dispatches table with no export provider, so
// Export reports nothing beside 100 present dispatches.
import { test } from 'node:test';
import assert from 'node:assert';
import registerGoddess from '../domains/goddess.js';
import { collectLensExport, _clearLensExportProvidersForTests } from '../lib/lens-export.js';

test('goddess export carries dispatches', async () => {
  _clearLensExportProvidersForTests();
  const handlers = new Map();
  registerGoddess((d, a, fn) => handlers.set(`${d}.${a}`, fn));
  const rows = [
    { id: 7, world_id: 'w1', tone: 'serene', ecosystem_score: 0.5, refusal_strength: 0.1, drift_kind: 'none', body: 'Probe dispatch body', composed_at: '2026-12-01T00:00:00Z' },
  ];
  const db = { prepare: () => ({ all: () => rows, get: () => undefined, run: () => ({}) }) };
  const runMacro = async (domain) => ({ ok: true, result: domain === 'lens' ? { artifacts: [] } : { dtus: [] } });
  const out = await collectLensExport({ runMacro, domain: 'goddess', ctx: { db, actor: { userId: 'u1' } } });
  const names = (out.artifacts || []).map((r) => r.title || r.data?.name);
  assert.ok(names.some((n) => /Dispatch 7/.test(n)), 'dispatch exported');
});
