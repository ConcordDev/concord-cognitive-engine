// NT-disputes-export_nothing-215 pin — the disputes lens export must
// carry the caller's cases. Pristine behaviour: cases live in a
// case-id-keyed shared Map, which the generic panel-state export
// never reads, so the export returns nothing over standing cases.
import { test } from 'node:test';
import assert from 'node:assert';
import registerDisputesActions from '../domains/disputes.js';
import { collectLensExport, _clearLensExportProvidersForTests } from '../lib/lens-export.js';

const runMacro = async (domain, action) => {
  if (domain === 'lens' && action === 'list') return { ok: true, artifacts: [] };
  if (domain === 'dtu' && action === 'list') return { ok: true, dtus: [] };
  return { ok: true };
};

function mkCase(id, claimantId) {
  return {
    id, caseNumber: 1, title: `Case ${id}`, disputeType: 'other', status: 'open',
    disputeAmount: 10, claimantId, respondentId: null, mediatorId: null, mediatorName: null,
    escrowFrozen: false, escrowAmount: 0, evidence: [], messages: [], offers: [],
    slaDeadline: null, outcome: null, openedAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z', resolvedAt: null,
  };
}

test('disputes export carries the caller cases, scoped to parties', async () => {
  _clearLensExportProvidersForTests();
  globalThis._concordSTATE = {
    disputesLens: {
      casesById: new Map([
        ['d1', mkCase('d1', 'u1')],
        ['d2', mkCase('d2', 'u2')],
      ]),
      publicIds: new Map(), userPublicIds: new Map(), seq: 3,
    },
  };
  registerDisputesActions(() => {});
  const out = await collectLensExport({ runMacro, domain: 'disputes', ctx: { actor: { userId: 'u1' } } });
  assert.equal(out.ok, true);
  const ids = (out.artifacts || []).map((a) => a.id);
  assert.ok(ids.includes('d1'), 'caller case rides the export');
  assert.ok(!ids.includes('d2'), "a non-party case never rides");
});
