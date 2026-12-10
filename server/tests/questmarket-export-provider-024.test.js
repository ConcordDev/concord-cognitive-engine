// NT-questmarket-export_nothing-024 pin — the questmarket lens-wide
// export must carry the caller's quest records. Pristine behaviour:
// quests/claims live in record-id-keyed Maps, which the generic
// panel-state export never reads, so the export returns nothing over
// standing quests.
import { test } from 'node:test';
import assert from 'node:assert';
import registerQuestmarketActions from '../domains/questmarket.js';
import { collectLensExport, _clearLensExportProvidersForTests } from '../lib/lens-export.js';

const runMacro = async (domain, action) => {
  if (domain === 'lens' && action === 'list') return { ok: true, artifacts: [] };
  if (domain === 'dtu' && action === 'list') return { ok: true, dtus: [] };
  return { ok: true };
};

function seed() {
  globalThis._concordSTATE = {
    questmarketLens: {
      quests: new Map([
        ['q1', { id: 'q1', kind: 'quest', title: 'Harbour run', description: 'd', reward: 10, difficulty: 'easy', tags: [], maxClaimants: 1, poster: 'u1', status: 'open', escrowReleased: false, claims: [], createdAt: '2026-12-05T00:00:00.000Z', guildId: null }],
        ['q2', { id: 'q2', kind: 'quest', title: 'Not yours', description: 'd', reward: 5, difficulty: 'easy', tags: [], maxClaimants: 1, poster: 'u2', status: 'open', escrowReleased: false, claims: ['c1'], createdAt: '2026-12-05T00:00:00.000Z', guildId: null }],
      ]),
      claims: new Map([
        ['c1', { id: 'c1', questId: 'q2', claimant: 'u1', status: 'accepted', proof: null, acceptedAt: '2026-12-05T01:00:00.000Z', submittedAt: null, verifiedAt: null, verdictNote: null }],
        ['c2', { id: 'c2', questId: 'q1', claimant: 'u2', status: 'accepted', proof: null, acceptedAt: '2026-12-05T01:00:00.000Z', submittedAt: null, verifiedAt: null, verdictNote: null }],
      ]),
      wallets: new Map(), guilds: new Map(), guildMembers: new Map(),
      reputation: new Map(), achievements: new Map(), ledger: [],
    },
  };
}

test('questmarket export carries the caller quests and claims, scoped to the caller', async () => {
  _clearLensExportProvidersForTests();
  seed();
  registerQuestmarketActions(() => {});
  const out = await collectLensExport({ runMacro, domain: 'questmarket', ctx: { actor: { userId: 'u1' } } });
  assert.equal(out.ok, true);
  const ids = (out.artifacts || []).map((a) => a.id);
  assert.ok(ids.includes('q1'), 'caller quest rides the export');
  assert.ok(ids.includes('c1'), 'caller claim rides the export');
  assert.ok(!ids.includes('q2'), "another user's quest never rides");
  assert.ok(!ids.includes('c2'), "another user's claim never rides");
});
