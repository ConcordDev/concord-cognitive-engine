/// <reference types="@testing-library/jest-dom/vitest" />
/** With no timeline yet, History asks what period you're working on instead of five zero counters. */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

let result: Record<string, number> = {};
vi.mock('@/hooks/useMacroDispatchFeedback', () => ({
  useMacroDispatchFeedback: () => ({ status: 'done', result, dispatch: vi.fn() }),
}));

import { HistoryDashboardStrip } from '@/components/history/HistoryDashboardStrip';

describe('History first screen', () => {
  it('no timeline yet: one question, no zero counters', () => {
    result = { timelines: 0, totalEvents: 0, totalEras: 0, publishedTimelines: 0, mappedEvents: 0 };
    render(<HistoryDashboardStrip />);
    expect(screen.getByTestId('history-first-timeline')).toHaveTextContent('What period are you working on?');
    expect(screen.queryByText('Mapped events')).toBeNull();
  });

  it('one timeline brings the counters back', () => {
    result = { timelines: 1, totalEvents: 0, totalEras: 0, publishedTimelines: 0, mappedEvents: 0 };
    render(<HistoryDashboardStrip />);
    expect(screen.getByText('Mapped events')).toBeInTheDocument();
  });
});
