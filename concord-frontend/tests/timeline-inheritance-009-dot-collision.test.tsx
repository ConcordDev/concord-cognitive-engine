/// <reference types="@testing-library/jest-dom/vitest" />
// FIX-inheritance-009 residual — occluded timeline dots (Review 3
// re-walk 2026-12-08, verdict SPLIT, dossier 8573, superseding
// governing SPLIT 8458; original label defect FIXED by PR #3122).
//
// Residual failing leg (criterion 4): the 'PR3 probe draft QA only
// authored' dot (12/6/2026 3:23:21 AM) is exactly occluded by the long
// event's dot ('PR5IN Fixture Will (restored) (restored) (restored)
// authored', 12/6/2026 3:23:25 AM) — 4 seconds apart on the ~35-day
// axis, so both dots plot at the same pixel. Mouse click refused as
// 'covered' (twice method 1, once method 2); a pixel-click at the dot
// selects the long event instead. Keyboard (Tab + Enter) reaches the
// probe and shows its full label. Reproduced on hard reload.
//
// The cure staggers colliding dots vertically so each dot is
// individually clickable by mouse: dots whose centres fall within one
// dot diameter (12px) of each other form a cluster, and the cluster's
// dots offset by 0, -14, +14, -28, +28px ... — each dot keeps its exact
// x (its time), only its y moves, so no dot can cover another.
//
// These pins FAIL on the pre-fix component (both dots sit at top 50%)
// and PASS with the fix. The click-covering itself is a real-browser
// hit-test property — jsdom has no hit-testing — so pin 1 asserts the
// structural property that makes the dot clickable live (distinct
// vertical positions for colliding dots); the live re-walk verifies
// the clicks.
import { describe, it, expect, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';

import { TimelineView, type TimelineEvent } from '@/components/viz/TimelineView';

afterEach(() => { cleanup(); });

// The live estate's 8 probate events (stacking pin) plus the 12/6
// 03:23:21 probe event Review 3's re-walk found occluded under the
// long event's dot (03:23:25) — 4 seconds apart on the 35-day axis.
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
  { id: 'e9', label: 'PR3 probe draft QA only authored', time: '2026-12-06T03:23:21-05:00' },
];

describe('FIX-inheritance-009 residual — occluded timeline dots', () => {
  it('dots 4 seconds apart on a 35-day axis sit at distinct vertical positions — neither covers the other', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    // Two probe dots exist (11/2 and 12/6); take the 12/6 one — the
    // last in DOM order, since events sort by time.
    const probeDots = [...container.querySelectorAll('button[title="PR3 probe draft QA only authored"]')];
    const occludedProbe = probeDots[probeDots.length - 1];
    const longDot = container.querySelector(`button[title="${LONG}"]`);
    expect(occludedProbe).not.toBeNull();
    expect(longDot).not.toBeNull();
    // Pre-fix both sit at top 50% — the later button covers the
    // earlier one exactly. Post-fix their tops differ by a full dot
    // diameter or more, so each is individually clickable.
    expect((occludedProbe as HTMLElement).style.top).not.toBe((longDot as HTMLElement).style.top);
  });

  it('clicking the occluded probe dot selects the probe, not the long event', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    const probeDots = [...container.querySelectorAll('button[title="PR3 probe draft QA only authored"]')];
    const occludedProbe = probeDots[probeDots.length - 1];
    fireEvent.click(occludedProbe!);
    const detail = container.querySelector('p');
    expect(detail?.textContent).toContain('PR3 probe draft QA only authored');
    expect(detail?.textContent).toContain('12/6/2026');
  });

  it('well-spaced dots stay on the axis — no stagger when nothing collides', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    // Cluster anchors stay at 50%: the 11/2 probe (a day after the
    // 11/1 cluster) and the 12/5 09:30 probe (weeks after it). The
    // 12/5 09:54 heir event is NOT a guard case — 24 minutes after
    // the 09:30 probe on a 35-day axis, its dot genuinely collides
    // and is correctly staggered.
    const firstDot = container.querySelector('button[title="PR5IN Fixture Will authored"]');
    const dec5Dot = container.querySelector('button[title="PR2INH8-1205 probe authored"]');
    expect((firstDot as HTMLElement).style.top).toBe('50%');
    expect((dec5Dot as HTMLElement).style.top).toBe('50%');
  });
});
