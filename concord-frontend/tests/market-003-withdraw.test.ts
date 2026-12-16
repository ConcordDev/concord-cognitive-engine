/**
 * market-003-withdraw.test.ts — FIX-market-003 Withdraw-leg guard (B8).
 *
 * The Withdraw bar: the control must actually withdraw the lot from
 * sale. Review 5 found it inert (single click on Lot 43D8, 2026-12-10
 * 07:44 ET: no confirmation, no toast, lot still on sale, catalogue
 * still 7 lots); the cause is a native window.confirm gate in MyRoom,
 * unanswerable in the walked browser. The cure is an armed-in-UI
 * confirm (same pattern as art-001/art-007 Delete).
 *
 * Split record: this ticket's price leg (price 0 / -5 coercion) is
 * HELD pending Ramaj's word — price 0 is a deliberate free-listing
 * feature in the UI copy itself, so enforcing "price must be > 0"
 * would remove a feature. The price-leg cure (ConsignRoom) is
 * preserved recoverably in the superseded stage copy
 * ~/workspace/b8-audit-fix/stage-market003 and in the filed Partner
 * reports; it is NOT in this branch. Each pin holds one leg in the
 * source, in the same source-assertion idiom as the CB-0463
 * silent-validation genus pins. Server note: house-withdraw
 * (market-house.js:488) already calls delistListing — no server
 * change is needed for this leg.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const FE = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(FE, rel), 'utf8');

describe('FIX-market-003 Withdraw', () => {
  it('Withdraw does not gate on a native window.confirm', () => {
    const src = read('components/market/house/MyRoom.tsx');
    expect(src).not.toContain('window.confirm');
  });

  it('Withdraw uses an armed-in-UI confirm', () => {
    const src = read('components/market/house/MyRoom.tsx');
    expect(src).toContain('confirming');
    expect(src).toContain('Confirm withdraw');
  });
});
