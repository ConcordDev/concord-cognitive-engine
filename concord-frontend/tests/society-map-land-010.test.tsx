// §6-flagged fixer-authored gate for FIX-society-010 (B6).
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';

import { MapView } from '@/components/viz/MapView';

describe('FIX-society-010 map land layer', () => {
  it('renders country land outlines under the markers', () => {
    const { container } = render(<MapView markers={[{ id: 'a', lat: 40, lon: -74, label: 'NYC' }]} />);
    const land = container.querySelector('[data-testid="map-land"]');
    expect(land).toBeTruthy();
    expect((land?.getAttribute('d') || '').length).toBeGreaterThan(1000);
  });
});
