import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/food/FoodKitchenWorkbench', () => ({ FoodKitchenWorkbench: () => <p>old kitchen</p> }));
vi.mock('@/components/food/FoodYelpSection', () => ({ FoodYelpSection: () => <p>old directory</p> }));
vi.mock('@/components/food/FoodActionPanel', () => ({ FoodActionPanel: () => <p>old operations</p> }));
import { RestaurantTools } from '@/components/food/counter/RestaurantTools';

describe('Restaurant tools at the foot of Food', () => {
  it('points to Restaurant, and keeps the older tools folded for the records already in them', async () => {
    render(<RestaurantTools />);
    expect(screen.getByRole('link', { name: 'Restaurant' }).getAttribute('href')).toBe('/lenses/restaurant');
    expect(screen.queryByText('old kitchen')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Older restaurant tools' })); expect(await screen.findByText('old kitchen')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Restaurants' })); expect(await screen.findByText('old directory')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Operations' })); expect(await screen.findByText('old operations')).toBeTruthy();
  });
});
