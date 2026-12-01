/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-manufacturing-011, WIP leg (post-queue) —
// FIXER-AUTHORED, flagged per BUILDER-RULES-V1 §6 (tests/fixtures are
// read-only to the fixer; this file is offered as gate evidence).
//
// The inventory upsert form sent `name: form.name || form.sku`, so a
// blank Name silently produced an item named after its SKU. Save item
// now requires a name, with a role="note" hint naming the unmet
// condition (the schema-003 form). On the pristine panel the button
// enables with SKU alone and no hint exists. The Gantt leg is gated
// separately in server/tests/manufacturing-gantt-persist-011.test.js.
//
// Run: ./node_modules/.bin/vitest run tests/manufacturing-wip-name-011.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const lensRun = vi.fn(async () => ({ data: { ok: true, result: { items: [], itemCount: 0, wipCount: 0, totalValue: 0 }, error: null } }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRun(...a) }));

import ShopFloorSuite from '@/components/manufacturing/ShopFloorSuite';

describe('FIX-manufacturing-011 — the WIP form requires a name in words', () => {
  it('SKU alone leaves Save disabled with the name hint standing', async () => {
    render(<ShopFloorSuite />);
    fireEvent.click(await screen.findByRole('button', { name: /wip inventory/i }));

    const save = await screen.findByRole('button', { name: /save item/i });
    const card = screen.getByText('Upsert inventory item').closest('div')!.parentElement!;
    const inputs = card.querySelectorAll('input');
    const sku = inputs[0];
    const name = inputs[1];

    fireEvent.change(sku, { target: { value: 'B6-SKU-001' } });
    expect(save).toBeDisabled();
    expect(screen.getByRole('note')).toHaveTextContent(/give the item a name/i);

    fireEvent.change(name, { target: { value: 'B6 WIP probe' } });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(save).not.toBeDisabled();
  });
});
