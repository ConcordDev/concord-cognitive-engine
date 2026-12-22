/// <reference types="@testing-library/jest-dom/vitest" />
// FIX-inheritance-009 — probate timeline labels stack and garble
// (dossier 8458, Review 3 re-walk 2026-12-08; live premise B8
// 2026-12-08 18:36-18:39 EST, Tester desktop).
//
// Live defect, exactly as filed: 8 event buttons in the DOM, only 4
// labels visible at rest; the other 4 events' buttons sit on top of
// the visible labels at the same positions, so clicks on three of
// the four visible labels are refused as "covered"; selecting the
// long event renders its label overlapping the right-side label
// below the line into garbled, doubled, unreadable text.
//
// Root causes in the shared TimelineView:
//  (a) a shown label is a CHILD of its dot button, so a later
//      (hidden-label) button at the same clustered position paints
//      above the earlier button's label and intercepts clicks meant
//      for it — the visible label is unclickable, while the hidden
//      button's click lands;
//  (b) the selected event's label is force-shown even when it
//      collides with the shown label on its side, overprinting it
//      into doubled text. The detail line below the plot already
//      renders the selected event's label + time cleanly.
//
// The cure: labels render as SIBLINGS of the dot buttons (positioned
// on the plot, above the dots, clicking one selects its own event),
// and a selected event's label shows on the axis only when it clears
// the collision test like any other — otherwise it appears in the
// detail line only. Thinning itself is preserved (TL-F1): clustered
// labels still thin, and every dot still selects with the full label
// in the detail line. The 5.6 px/char estimate and clamp math are
// untouched — CL-F7 pins their exact values.
//
// These pins FAIL on the pre-fix component (labels are button
// children; the long label duplicates on selection) and PASS with
// the fix. The click-covering itself is a real-browser hit-test
// property — jsdom has no hit-testing — so pin 1 asserts the
// structural property that makes the label clickable live (sibling
// layer above the dots); the live re-walk verifies the clicks.
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';

import { TimelineView, type TimelineEvent } from '@/components/viz/TimelineView';

afterEach(() => { cleanup(); });

// The live Tester estate's 8 probate events (dossier 8458 + B8
// premise 2026-12-08). Known times are exact; the other authored /
// restored events cluster with the 11/1 authoring, the probe with
// the 12/5 heir-slot event, as on the live lens.
const LONG = 'PR5IN Fixture Will (restored) (restored) (restored) authored';
const EVENTS: TimelineEvent[] = [
  { id: 'e1', label: 'PR5IN Fixture Will authored', time: '2026-11-01T09:00:00-05:00' },
  { id: 'e2', label: 'PR5IN Fixture Will authored', time: '2026-11-01T09:05:00-05:00' },
  { id: 'e3', label: 'PR5IN Fixture Will (restored) authored', time: '2026-11-01T09:39:26-05:00' },
  { id: 'e4', label: 'PR5IN Fixture Will (restored) (restored) authored', time: '2026-11-01T10:10:00-05:00' },
  { id: 'e5', label: 'PR3 probe draft QA only authored', time: '2026-11-02T09:00:00-05:00' },
  { id: 'e6', label: 'PR2INH8-1205 probe authored', time: '2026-12-05T09:30:00-05:00' },
  { id: 'e7', label: 'Heir slot for tz1026211222hv — revoked', time: '2026-12-05T09:54:47-05:00' },
  { id: 'e8', label: LONG, time: '2026-12-06T03:23:25-05:00' },
];

describe('FIX-inheritance-009 — timeline labels stack and garble', () => {
  it('shown labels are siblings of the dot buttons, above the dots — not children a later button can cover', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    const labelSpans = [...container.querySelectorAll('span')].filter(
      (s) => s.textContent?.includes('authored') || s.textContent?.includes('revoked'),
    );
    // Thinning still applies: fewer labels than events.
    expect(labelSpans.length).toBeGreaterThan(0);
    expect(labelSpans.length).toBeLessThan(EVENTS.length);
    for (const label of labelSpans) {
      // A label inside its dot button can be covered by a later
      // button at the same clustered position; a sibling on the plot
      // layer cannot.
      expect(label.parentElement?.tagName).not.toBe('BUTTON');
      expect(Number(label.style.zIndex) || 0).toBeGreaterThan(0);
    }
  });

  it('selecting the long event does not duplicate its label on the axis — it appears in the detail line only', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    // Pre-fix the long label is thinned at rest (absent from the
    // axis); selecting it force-shows it over the shown right-side
    // label, so the text appears twice (axis + detail line).
    expect(screen.queryAllByText(LONG)).toHaveLength(0);
    const longDot = container.querySelector(`button[title="${LONG}"]`);
    expect(longDot).not.toBeNull();
    fireEvent.click(longDot!);
    // Exactly one occurrence: the detail line. A second would be
    // the axis label overprinting the shown label below the line.
    expect(screen.getAllByText(LONG)).toHaveLength(1);
    const detail = container.querySelector('p');
    expect(detail?.textContent).toContain(LONG);
    expect(detail?.textContent).toContain('12/6/2026');
  });

  it('thinning is preserved: a hidden event still selects from its dot and shows its full label in the detail line', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    // The (restored) event's label is thinned at rest.
    expect(screen.queryByText('PR5IN Fixture Will (restored) authored')).not.toBeInTheDocument();
    const dot = container.querySelector('button[title="PR5IN Fixture Will (restored) authored"]');
    expect(dot).not.toBeNull();
    fireEvent.click(dot!);
    const detail = container.querySelector('p');
    expect(detail?.textContent).toContain('PR5IN Fixture Will (restored) authored');
    expect(detail?.textContent).toContain('11/1/2026');
  });

  it('clicking a visible label selects its own event', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    const label = screen.getByText('Heir slot for tz1026211222hv — revoked');
    fireEvent.click(label);
    const detail = container.querySelector('p');
    expect(detail?.textContent).toContain('Heir slot for tz1026211222hv — revoked');
    expect(detail?.textContent).toContain('12/5/2026');
  });
});
