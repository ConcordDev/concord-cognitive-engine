// An empty Marketplace says one true thing: selling opens soon while paid
// sales are off, and nothing about that once they are on or while unknown.
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';

const h = vi.hoisted(() => ({ moneyLive: undefined as boolean | undefined }));
vi.mock('@/hooks/useClientConfig', () => ({ useClientConfig: () => ({ flags: { moneyLive: h.moneyLive } }) }));

import { EmptyShop } from '@/components/marketplace/EmptyShop';

afterEach(cleanup);

describe('EmptyShop', () => {
  it('says selling opens soon, and offers the free listing, while paid sales are off', () => {
    h.moneyLive = false;
    const onList = vi.fn();
    render(<EmptyShop onList={onList} />);
    expect(screen.getByRole('heading', { name: 'Selling opens soon' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Share something free' }));
    expect(onList).toHaveBeenCalledOnce();
  });

  it.each([true, undefined])('does not claim selling is closed when moneyLive is %s', (v) => {
    h.moneyLive = v;
    render(<EmptyShop onList={() => {}} />);
    expect(screen.queryByText(/opens soon/)).toBeNull();
    expect(screen.getByRole('heading', { name: 'Nothing listed yet' })).toBeTruthy();
  });
});
