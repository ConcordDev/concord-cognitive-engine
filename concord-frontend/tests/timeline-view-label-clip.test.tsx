// FIX-inheritance-009 pin: a long timeline label wraps inside the plot
// width instead of clipping at the viewport edges.
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TimelineView } from '@/components/viz/TimelineView';

describe('FIX-inheritance-009 timeline label clip', () => {
  it('caps the label width and allows wrapping', () => {
    render(
      <TimelineView
        events={[
          { id: 'e1', label: 'Executor RW INH009 Probe Executor With A Long Name For Timeline invited (pending)', time: '2026-12-01T00:00:00Z' },
        ]}
      />,
    );
    const label = screen.getByText(/Executor RW INH009/);
    expect(label.className).not.toContain('whitespace-nowrap');
    expect(label.className).toContain('whitespace-normal');
    expect(label.style.maxWidth).toBeTruthy();
  });
});
