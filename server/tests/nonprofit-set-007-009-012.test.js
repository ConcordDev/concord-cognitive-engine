// Nonprofit set pins (Pair 7 draw 5, B4 filings):
// 007 donor-delete cascade must recalculate campaign aggregates.
// 009 the .dtu button must stay above the Export menu drop zone.
// 012 Communications must offer the Gmail connect route on the surface.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import registerNonprofitActions from '../domains/nonprofit.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ACTIONS = new Map();
registerNonprofitActions((domain, name, fn) => ACTIONS.set(`${domain}.${name}`, fn));
const ctx = { actor: { userId: 'u1' }, userId: 'u1' };
const call = (name, params = {}) => ACTIONS.get(`nonprofit.${name}`)(ctx, { id: null, data: {}, meta: {} }, params);

test('007: deleting a donor removes their campaign donations and raised total', () => {
  globalThis._concordSTATE = { dtus: new Map() };
  globalThis._concordSaveStateDebounced = () => {};
  const donor = call('donor-create', { name: 'Probe Donor' }).result.donor;
  const campaign = call('campaign-create', { name: 'Probe Campaign', goal: 100 }).result.campaign;
  call('donor-gift-log', { donorId: donor.id, amount: 25, campaign: campaign.id });
  assert.equal(call('campaign-list').result.campaigns[0].raised, 25);
  call('donor-delete', { id: donor.id });
  const after = call('campaign-list').result.campaigns[0];
  assert.equal(after.raised, 0, 'campaign raised recomputes after donor delete');
  assert.equal(after.donorCount, 0, 'campaign donor count recomputes after donor delete');
});

test('009: the nonprofit .dtu button carries the above-menu stacking class', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend', 'app', 'lenses', 'nonprofit', 'page.tsx'), 'utf8');
  assert.match(src, /DTUExportButton[^>]*className="relative z-\[60\]"/);
});

test('012: Communications offers the Gmail connect route outside the failure branch', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', '..', 'concord-frontend', 'components', 'nonprofit', 'NonprofitWorkbench.tsx'), 'utf8');
  const automation = src.slice(src.indexOf('Thank-you automation'), src.indexOf('Run thank-you sweep'));
  assert.match(automation, /Connect Gmail in the Integrations lens/);
});
