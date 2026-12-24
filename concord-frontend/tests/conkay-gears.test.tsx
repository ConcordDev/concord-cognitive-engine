/** The gears on Kay's front page are a set that would really turn. */
import { describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { GearSet, outline, RATIO, TEETH } from '@/components/conkay/workshop/GearSet';

describe('Kay\'s gear set', () => {
  it('has tooth counts that mesh and can be assembled with four planets', () => {
    expect(TEETH.ring).toBe(TEETH.sun + 2 * TEETH.planet);
    expect((TEETH.sun + TEETH.ring) % 4).toBe(0);
    expect(RATIO.planet * TEETH.planet).toBeCloseTo(-TEETH.sun);
    expect(RATIO.ring * TEETH.ring).toBeCloseTo(-TEETH.sun);
  });
  it('draws one tooth for each tooth it claims', () => {
    expect(outline(TEETH.sun).split('L')).toHaveLength(TEETH.sun * 4);
  });
  it('turns with the pointer and is still otherwise', () => {
    const { getByTestId } = render(<GearSet />);
    const svg = getByTestId('kay-gears') as unknown as SVGSVGElement;
    expect(svg.style.getPropertyValue('--turn')).toBe('');
    fireEvent(window, new MouseEvent('pointermove', { clientX: 120, clientY: 0 }));
    expect(Number(svg.style.getPropertyValue('--turn'))).toBeCloseTo(10);
  });
});
