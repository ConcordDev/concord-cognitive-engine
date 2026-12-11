/**
 * market-003-minus-five.test.ts — FIX-market-003 -5-leg guard (B8).
 *
 * The -5 leg: typing or pasting -5 into the Consign price field
 * silently coerced it to 5 (the minus was stripped on input), so a
 * negative price could never fail validation — it became a valid
 * 5 CC listing instead. Review 5 reproduced this live 2026-12-10
 * 07:41-07:44 ET (both methods + hard reload); the fix of record
 * 691623a9f does NOT hold. Governing verdict: Review 5 FAILING,
 * dossier 8388.
 *
 * Split record: this ticket's 0 leg is HELD pending Ramaj's word —
 * price 0 is a deliberate free-listing feature, so the 0 leg is NOT
 * in this build. This cure is -5 ONLY: the minus gets through the
 * input, -5 fails the existing priceOk (priceNum >= 0, with the 0
 * exception and the 0.01 floor already in main), the existing inline
 * invalid-price message shows, and Submit stays disabled (already
 * gated on !priceOk). The inline message is the existing
 * 'Prices are 0 (free) or from 0.01 CC.' — accurate for every
 * invalid price, including -5. It is deliberately NOT changed to the
 * ticket's literal 'price must be > 0': that wording would misstate
 * the rule while 0 is allowed (free), and the 0 leg's wording stays
 * with the held 0 leg for Ramaj's call.
 *
 * Each pin holds one leg in the source, in the same source-assertion
 * idiom as the CB-0463 silent-validation genus pins.
 */
import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const FE = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(FE, rel), 'utf8');

describe('FIX-market-003 -5 leg', () => {
  it('the price input lets a minus through (no silent -5 to 5 coercion)', () => {
    const src = read('components/market/house/ConsignRoom.tsx');
    expect(src).not.toContain("replace(/[^0-9.]/g, '')");
    expect(src).toContain('[^0-9.-]');
  });

  it('price 0 still passes as a free listing (the held 0 leg is untouched)', () => {
    const src = read('components/market/house/ConsignRoom.tsx');
    expect(src).toContain('priceNum >= 0 && (priceNum === 0 || priceNum >= 0.01)');
    expect(src).toContain('Free: buyers take it at no cost.');
  });

  it('an invalid price shows the inline message and Submit stays gated', () => {
    const src = read('components/market/house/ConsignRoom.tsx');
    expect(src).toContain('Prices are 0 (free) or from 0.01 CC.');
    expect(src).toContain('disabled={busy || !priceOk');
  });
});
