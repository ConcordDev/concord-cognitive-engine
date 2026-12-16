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
// expected shifts below are exact: the 42-char label is 241px
// wide at the full rendered length, so the first event (center 0)
// shifts +121 and the last (center 900) shifts −121, while a
// mid-plot label does not shift at all. On the pre-cure component
// the labels carry no inline transform shift and these assertions
// fail.
//
// CL-F7 density remainder (re-walk, 2026-12-04): thinning used to
// run on unclamped boxes and the clamp shifted the survivors
// inward afterwards, so a right-hand cluster that cleared
// thinning unclamped collapsed onto itself and overprinted. The
// collision test now runs on the clamped boxes at the full
// rendered label length. The density leg below places two long
// labels on the same side at centers 600 and 900: unclamped
// boxes clear each other, clamped boxes overlap — the second
// label must thin out instead of painting over the first.

import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import React from 'react';

import { TimelineView, type TimelineEvent } from '@/components/viz/TimelineView';

afterEach(() => { cleanup(); });

describe('CL-F7 — edge labels clamp inside the plot', () => {
  it('first and last labels shift inward by half their width; a middle label stays centered', () => {
    const base = Date.parse('2026-12-03T15:00:00Z');
    const long = 'Assignment posted: PR2CLASS-ASSIGN-1101 xx'; // 42 chars → 42 × 5.6 + 6 = 241px
    const events: TimelineEvent[] = [
      { id: 'first', label: long, time: base },
      { id: 'mid', label: 'Mid', time: base + 50_000 },
      { id: 'last', label: long, time: base + 100_000 },
    ];
    const { container } = render(<TimelineView events={events} height={360} />);
    const spans = [...container.querySelectorAll('span')].filter((s) => s.textContent === long || s.textContent === 'Mid');
    expect(spans.length).toBe(3);
    const byText = (t: string) => spans.filter((s) => s.textContent === t);
    expect(byText(long)[0].style.transform).toContain('121px');
    expect(byText(long)[1].style.transform).toContain('-121px');
    expect(byText('Mid')[0].style.transform).toContain('0px');
  });

  it('a right-hand cluster thins on clamped boxes instead of overprinting', () => {
    const base = Date.parse('2026-12-03T15:00:00Z');
    const longA = 'Assignment posted: PR2CLASS-ASSIGN-1101 xx'; // center 600
    const longB = 'Quiz published: PR2CLASS-QUIZ-2202 yyyyyyy'; // center 900, same side as longA
    const events: TimelineEvent[] = [
      { id: 'anchor', label: 'A', time: base },
      { id: 'a', label: longA, time: base + 60_000 },
      { id: 'b', label: 'B', time: base + 75_000 },
      { id: 'c', label: longB, time: base + 100_000 },
    ];
    const { container } = render(<TimelineView events={events} height={360} />);
    const spans = [...container.querySelectorAll('span')];
    expect(spans.filter((s) => s.textContent === longA).length).toBe(1);
    // longB's clamped box overlaps longA's — it thins out (its dot
    // and title remain) rather than painting over longA.
    expect(spans.filter((s) => s.textContent === longB).length).toBe(0);
  });
});
