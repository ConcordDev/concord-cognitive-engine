// FIX-masonry-015 / FIX-masonry-017: in-place editing for change orders and
// inspections. Drives the REAL masonry domain module against an in-memory
// _concordSTATE (the domain's own state shape: per-user Maps of arrays).
import test from 'node:test';
import assert from 'node:assert';
import registerMasonryActions from '../domains/masonry.js';

const actions = new Map();
registerMasonryActions((domain, action, handler) => {
  assert.equal(domain, 'masonry');
  actions.set(action, handler);
});
const ctx = { actor: { userId: 'u-test' } };
const run = (action, params = {}) => actions.get(action)(ctx, null, params);

function setup() {
  globalThis._concordSTATE = {};
  const job = run('schedule-add', { title: 'Edit Job', startDate: '2026-12-10', durationDays: 2 });
  assert.equal(job.ok, true);
  return job.result;
}

test('change-order-update exists and recomputes amounts from edited fields', () => {
  setup();
  const co = run('change-order-create', { description: 'Extra footing work', laborHours: 2, laborRate: 50, materialCost: 100, scheduleImpactDays: 1 }).result;
  assert.equal(co.amount, 200); // 2*50 + 100
  const upd = run('change-order-update', { id: co.id, description: 'Extra footing + rebar', laborHours: 4, materialCost: 250 });
  assert.equal(upd.ok, true);
  assert.equal(upd.result.description, 'Extra footing + rebar');
  assert.equal(upd.result.laborHours, 4);
  assert.equal(upd.result.laborCost, 200); // 4 * 50 (rate unchanged)
  assert.equal(upd.result.amount, 450); // 200 + 250
  const listed = run('change-order-list', {}).result.changeOrders;
  assert.equal(listed[0].amount, 450);
});

test('change-order-update refuses approved change orders and unknown ids', () => {
  setup();
  const co = run('change-order-create', { description: 'Signed scope', laborHours: 1 }).result;
  const signed = run('change-order-sign', { id: co.id, status: 'approved', signedBy: 'Client' });
  assert.equal(signed.ok, true);
  const upd = run('change-order-update', { id: co.id, description: 'rewrite the signed record' });
  assert.equal(upd.ok, false);
  assert.match(upd.error, /pending/i);
  const missing = run('change-order-update', { id: 'co_nope', description: 'x' });
  assert.equal(missing.ok, false);
});

test('inspection-update edits fields without a result (FIX-masonry-017)', () => {
  const job = setup();
  const insp = run('inspection-add', {
    jobId: job.id, inspectionType: 'footing_foundation', inspector: 'Jane AHJ', scheduledDate: '2026-12-12',
  }).result;
  const upd = run('inspection-update', {
    id: insp.id, inspectionType: 'final_walkthrough', inspector: 'John AHJ', scheduledDate: '2026-12-20', notes: 'moved by client',
  });
  assert.equal(upd.ok, true);
  assert.equal(upd.result.inspectionType, 'final_walkthrough');
  assert.equal(upd.result.inspector, 'John AHJ');
  assert.equal(upd.result.scheduledDate, '2026-12-20');
  assert.equal(upd.result.notes, 'moved by client');
  assert.equal(upd.result.result, 'pending'); // result untouched
});

test('inspection-update validates field edits exactly like inspection-add', () => {
  const job = setup();
  const insp = run('inspection-add', {
    jobId: job.id, inspectionType: 'footing_foundation', inspector: 'Jane AHJ', scheduledDate: '2026-12-12',
  }).result;
  assert.equal(run('inspection-update', { id: insp.id, inspectionType: 'bogus_type' }).ok, false);
  assert.equal(run('inspection-update', { id: insp.id, inspector: '   ' }).ok, false);
  assert.equal(run('inspection-update', { id: insp.id, jobId: 'sch_missing' }).ok, false);
  assert.equal(run('inspection-update', { id: insp.id }).ok, false); // neither fields nor result
});

test('inspection result flow still works after the extension', () => {
  const job = setup();
  const insp = run('inspection-add', {
    jobId: job.id, inspectionType: 'footing_foundation', inspector: 'Jane AHJ', scheduledDate: '2026-12-12',
  }).result;
  const passed = run('inspection-update', { id: insp.id, result: 'pass' });
  assert.equal(passed.ok, true);
  assert.equal(passed.result.result, 'pass');
  const failedNoNotes = run('inspection-update', { id: insp.id, result: 'fail' });
  assert.equal(failedNoNotes.ok, false); // deficiency notes still required on fail
});
