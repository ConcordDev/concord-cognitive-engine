// FIX-timeline-001 pin: the Post history axis had no zoom control at
// all — no zoom in/out buttons, slider, or percentage anywhere in the
// view — so same-date posts bunched on one spot with no way to spread
// them. Pin: with zoomable, Zoom in / Zoom out / Reset render, zooming
// in narrows the visible window (out-of-window events leave the axis
// and in-window events spread apart), and Reset restores the full span.
// Without zoomable, no zoom control renders (the pristine shape).
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TimelineView } from '@/components/viz/TimelineView';

// Ten-day span; b and c sit one hour apart at the midpoint, so at full
// span they bunch (~0.4% apart) and zooming in spreads them.
const EVENTS = [
  { id: 'a', label: 'Post A day zero', time: '2026-12-01T00:00:00Z' },
  { id: 'b', label: 'Post B midpoint', time: '2026-12-06T00:00:00Z' },
  { id: 'c', label: 'Post C midpoint plus one hour', time: '2026-12-06T01:00:00Z' },
  { id: 'd', label: 'Post D day ten', time: '2026-12-11T00:00:00Z' },
];

const leftPct = (label: string) => {
  const btn = screen.getByTitle(label);
  return parseFloat((btn as HTMLElement).style.left.replace('%', ''));
};

describe('FIX-timeline-001 — axis zoom control', () => {
  it('renders no zoom control without zoomable (pristine shape)', () => {
    render(<TimelineView events={EVENTS} />);
    expect(screen.queryByLabelText('Zoom in')).toBeNull();
    expect(screen.queryByLabelText('Zoom out')).toBeNull();
    expect(screen.queryByLabelText('Reset zoom')).toBeNull();
    // All four events still plot at full span.
    expect(screen.getByTitle('Post A day zero')).toBeTruthy();
    expect(screen.getByTitle('Post D day ten')).toBeTruthy();
  });

  it('renders zoom controls at 1x showing all events', () => {
    render(<TimelineView events={EVENTS} zoomable />);
    expect(screen.getByLabelText('Zoom in')).toBeTruthy();
    expect(screen.getByLabelText('Zoom out')).toBeTruthy();
    expect(screen.getByLabelText('Reset zoom')).toBeTruthy();
    expect(screen.getByLabelText('Zoom level').textContent).toBe('1×');
    expect(screen.getByText('4 of 4 events')).toBeTruthy();
    expect(screen.getByLabelText('Zoom out')).toHaveProperty('disabled', true);
  });

  it('zooming in narrows the window, spreads the cluster, and Reset restores it', () => {
    render(<TimelineView events={EVENTS} zoomable />);
    const gapFull = leftPct('Post C midpoint plus one hour') - leftPct('Post B midpoint');
    expect(gapFull).toBeGreaterThan(0);
    // 2x: window day 2.5–7.5 — the end posts leave the axis.
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(screen.getByLabelText('Zoom level').textContent).toBe('2×');
    expect(screen.getByText('2 of 4 events')).toBeTruthy();
    expect(screen.queryByTitle('Post A day zero')).toBeNull();
    expect(screen.queryByTitle('Post D day ten')).toBeNull();
    expect(screen.getByTitle('Post B midpoint')).toBeTruthy();
    expect(screen.getByTitle('Post C midpoint plus one hour')).toBeTruthy();
    // 4x: the one-hour gap spreads to 4x its full-span width.
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(screen.getByLabelText('Zoom level').textContent).toBe('4×');
    const gapZoomed = leftPct('Post C midpoint plus one hour') - leftPct('Post B midpoint');
    expect(gapZoomed).toBeGreaterThan(gapFull * 3);
    // Reset restores the full span and all four events.
    fireEvent.click(screen.getByLabelText('Reset zoom'));
    expect(screen.getByLabelText('Zoom level').textContent).toBe('1×');
    expect(screen.getByText('4 of 4 events')).toBeTruthy();
    expect(screen.getByTitle('Post A day zero')).toBeTruthy();
    expect(screen.getByTitle('Post D day ten')).toBeTruthy();
  });

  it('zooming in centres on the selected event', () => {
    render(<TimelineView events={EVENTS} zoomable />);
    fireEvent.click(screen.getByTitle('Post D day ten'));
    fireEvent.click(screen.getByLabelText('Zoom in'));
    // Window is centred on day ten: only D stays in view.
    expect(screen.getByTitle('Post D day ten')).toBeTruthy();
    expect(screen.queryByTitle('Post B midpoint')).toBeNull();
    expect(screen.getByText('1 of 4 events')).toBeTruthy();
    // The detail line still shows the selected event.
    expect(screen.getByText('Post D day ten', { selector: 'p span' })).toBeTruthy();
  });

  it('caps at 8x and Zoom out returns to 1x', () => {
    render(<TimelineView events={EVENTS} zoomable />);
    fireEvent.click(screen.getByLabelText('Zoom in'));
    fireEvent.click(screen.getByLabelText('Zoom in'));
    fireEvent.click(screen.getByLabelText('Zoom in'));
    expect(screen.getByLabelText('Zoom level').textContent).toBe('8×');
    expect(screen.getByLabelText('Zoom in')).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByLabelText('Zoom out'));
    expect(screen.getByLabelText('Zoom level').textContent).toBe('4×');
  });
});
