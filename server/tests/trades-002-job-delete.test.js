// FIX-trades-002: a Workbench job deleted from the Jobs tab must actually go.
// The defect: Workbench jobs live in the trades domain store (job-create /
// job-list), the Jobs tab merges them in with the domain id, but the card's
// delete called the artifact-store remove() — the id does not exist there,
// so the server answered 'not found'. And no job-delete verb existed at all.
// This pin exercises the real domain macros in-process: create a job, delete
// it through job-delete, and prove job-list no longer returns it.
// Pristine control: job-delete is not registered, so the first assertion fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import registerTradesActions from '../domains/trades.js';

// The domain state lives in globalThis._concordSTATE (in-memory Maps).
// saveTradesState() is a best-effort debounced save and no-ops here.
globalThis._concordSTATE = {};

const actions = new Map();
registerTradesActions((domain, name, handler) => {
  actions.set(`${domain}.${name}`, handler);
});

const ctx = (userId) => ({ actor: { userId } });
const call = (name, userId, params = {}) => {
  const handler = actions.get(`trades.${name}`);
  assert.ok(handler, `trades.${name} macro is registered`);
  return handler(ctx(userId), null, params);
};

test('FIX-trades-002: job-delete removes a domain job so job-list no longer shows it', () => {
  const user = 'pin-tester-trades-002';

  // The walk's shape: one customer, one job created for it.
  const cust = call('customer-upsert', user, {
    name: 'PR5TR Client Record',
    phone: '555-0100',
    email: 'test@example.com',
    address: '123 Test Street',
  });
  assert.equal(cust.ok, true, 'customer-upsert succeeds');
  const customerId = cust.result.customer.id;

  const created = call('job-create', user, {
    customerId,
    description: 'FIX-trades-002 probe',
    priority: 'normal',
    estimatedHours: 1,
  });
  assert.equal(created.ok, true, 'job-create succeeds');
  const job = created.result.job;
  assert.match(job.number, /^JOB-\d{5}$/, 'job carries a JOB-00002-style number');

  const listed = call('job-list', user, {});
  assert.equal(listed.ok, true, 'job-list succeeds');
  assert.ok(listed.result.jobs.some((j) => j.id === job.id), 'created job is listed');

  // The delete the Jobs tab could never perform before this fix.
  const deleted = call('job-delete', user, { id: job.id });
  assert.equal(deleted.ok, true, 'job-delete succeeds');
  assert.equal(deleted.result.deleted, job.id, 'job-delete names the deleted id');

  const after = call('job-list', user, {});
  assert.equal(after.ok, true, 'job-list succeeds after delete');
  assert.ok(!after.result.jobs.some((j) => j.id === job.id), 'deleted job is gone from job-list');
});

test('FIX-trades-002: job-delete refuses a missing id and another user\'s job', () => {
  const user = 'pin-tester-trades-002-b';
  const other = 'pin-tester-trades-002-other';

  const missing = call('job-delete', user, { id: 'job_does-not-exist' });
  assert.equal(missing.ok, false, 'missing id fails');
  assert.equal(missing.error, 'job not found', 'missing id reports job not found');

  const noId = call('job-delete', user, {});
  assert.equal(noId.ok, false, 'empty id fails');
  assert.equal(noId.error, 'job not found', 'empty id reports job not found');

  // Per-user scoping: a job belongs to its creator; another user cannot delete it.
  const cust = call('customer-upsert', other, { name: 'Other Customer' });
  const created = call('job-create', other, {
    customerId: cust.result.customer.id,
    description: 'other user job',
  });
  const cross = call('job-delete', user, { id: created.result.job.id });
  assert.equal(cross.ok, false, 'another user cannot delete the job');
  assert.equal(cross.error, 'job not found', 'cross-user delete reports job not found');
  const stillThere = call('job-list', other, {});
  assert.ok(stillThere.result.jobs.some((j) => j.id === created.result.job.id), 'other user job survives');
});
