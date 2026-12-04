/// <reference types="@testing-library/jest-dom/vitest" />
// CL-F7 — the classroom Class timeline strip clipped its edge
// labels (Review 5, Pair 3 Draw 5, 2026-12-03): the strip is the
// shared TimelineView, and while TL-F1's collision pass thinned
// overlapping labels, a shown label at either end still centered on
// its dot and painted half outside the plot — "cut at both edges,
// full labels render only in the cards below".
//
// The cure is in the shared component (the batch PR names it a
// shared-layer cure, as with TL-F1): every shown label carries a
// horizontal shift that clamps its box inside the plot — clamped
// center = min(max(center, w/2), W − w/2). In jsdom the plot width
// measures 0, so the component's 900px fallback governs and the
// expected shifts below are exact: a 40-char label is 230px wide,
// so the first event (center 0) shifts +115 and the last (center
// 900) shifts −115, while a mid-plot label does not shift at all.
// On the pre-cure component the labels carry no inline transform
// shift and these assertions fail.

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import React from 'react';

import { TimelineView, type TimelineEvent } from '@/components/viz/TimelineView';

afterEach(() => { cleanup(); });

describe('CL-F7 — edge labels clamp inside the plot', () => {
  it('first and last labels shift inward by half their width; a middle label stays centered', () => {
    const base = Date.parse('2026-12-03T15:00:00Z');
    const long = 'Assignment posted: PR2CLASS-ASSIGN-1101 xx'; // 42 chars → width capped at 40 chars = 230px
    const events: TimelineEvent[] = [
      { id: 'first', label: long, time: base },
      { id: 'mid', label: 'Mid', time: base + 50_000 },
      { id: 'last', label: long, time: base + 100_000 },
    ];
    const { container } = render(<TimelineView events={events} height={360} />);
    const spans = [...container.querySelectorAll('span')].filter((s) => s.textContent === long || s.textContent === 'Mid');
    expect(spans.length).toBe(3);
    const byText = (t: string) => spans.filter((s) => s.textContent === t);
    expect(byText(long)[0].style.transform).toContain('115px');
    expect(byText(long)[1].style.transform).toContain('-115px');
    expect(byText('Mid')[0].style.transform).toContain('0px');
  });
});
