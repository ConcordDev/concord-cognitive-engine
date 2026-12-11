/// <reference types="@testing-library/jest-dom/vitest" />
// FIX-inheritance-009 residual — staggered dot covered by a shown
// label (B8 live premise-read 2026-12-11, Partner run 1048 seating;
// governing SPLIT dossier 8573 still stands in substance).
//
// The 11db04978 stagger cure moved colliding dots off the axis, but it
// moved them INTO the label bands: a dot staggered +14px below the axis
// sits inside the below-side label band ([axis+12, axis+12+H]), and a
// dot staggered -14px sits inside the above-side label band. Shown
// labels are siblings with zIndex 10 and their own click handler, so a
// label covering a staggered dot intercepts the click — the dot is
// refused as 'covered' in the real browser.
//
// Live fixture (the estate's 8 probate events, exact times from the
// 2026-12-11 premise-read): the twice-restored event
// ('PR5IN Fixture Will (restored) (restored) authored',
// 12/5/2026 12:34:05 PM) is refused as 'covered' 3x (2x method 1,
// 1x method 2) — only 3 seconds after the PR2 event (12:34:02 PM) on
// the ~35-day axis. Its staggered dot (+14) sits under the shown
// below-side label of the heir event ('Heir slot for tz1026211222hv —
// revoked', 12/5/2026 9:54:47 AM). Keyboard (Shift+Tab + Enter from
// the PR3 dot) still reaches it. The PR3 dot (8573's failing leg) now
// PASSES by mouse; the occlusion MOVED, it did not close.
//
// The click-covering itself is a real-browser hit-test property —
// jsdom has no hit-testing — so these pins assert the structural
// property that makes every dot clickable live: in paint order, no dot
// may sit under a label (a dot's z-index must exceed any label whose
// box overlaps the dot's box). The live re-walk verifies the clicks.
//
// Box math (documented assumptions): jsdom measures no layout, so the
// component falls back to W = 900 (its own fallback when plotW is 0);
// the plot is height - 32 = 88px with the axis at y = 44; a dot is
// 12x12; a shown label is single-line at W = 900 (widest fixture
// label is 331px) with height 15px (10px text). Label width uses the
// component's own estimate (label.length * 5.6 + 6, clamped to W).
// Overlap is strict (shared area > 0); boxes merely touching at an
// edge do not count.
import { describe, it, expect, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';

import { TimelineView, type TimelineEvent } from '@/components/viz/TimelineView';

afterEach(() => { cleanup(); });

// The live estate's 8 probate events, exact times from the 2026-12-11
// premise-read (Tester desktop, Probate Timeline).
const LONG = 'PR5IN Fixture Will (restored) (restored) (restored) authored';
const TWICE = 'PR5IN Fixture Will (restored) (restored) authored';
const EVENTS: TimelineEvent[] = [
  { id: 'e0', label: 'PR5IN Fixture Will authored', time: '2026-11-01T09:38:13-05:00' },
  { id: 'e1', label: 'PR5IN Fixture Will authored', time: '2026-11-01T09:38:49-05:00' },
  { id: 'e2', label: 'PR5IN Fixture Will (restored) authored', time: '2026-11-01T09:39:26-05:00' },
  { id: 'e3', label: 'Heir slot for tz1026211222hv — revoked', time: '2026-12-05T09:54:47-05:00' },
  { id: 'e4', label: 'PR2INH8-1205 probe authored', time: '2026-12-05T12:34:02-05:00' },
  { id: 'e5', label: TWICE, time: '2026-12-05T12:34:05-05:00' },
  { id: 'e6', label: 'PR3 probe draft QA only authored', time: '2026-12-06T03:23:21-05:00' },
  { id: 'e7', label: LONG, time: '2026-12-06T03:23:25-05:00' },
];

const W = 900; // component fallback when plotW is 0 (jsdom)
const AXIS_Y = 44; // (height 120 - 32) / 2
const DOT = 12;
const LABEL_H = 15; // single-line 10px text

interface Box { left: number; right: number; top: number; bottom: number; }

function parsePct(s: string): number {
  return parseFloat(s.replace('%', '')) / 100;
}

function parseTop(s: string): number {
  // '50%' -> axis; 'calc(50% - 14px)' / 'calc(50% + 14px)' -> offset
  const m = s.match(/calc\(50%\s*([+-])\s*(\d+)px\)/);
  if (!m) return AXIS_Y;
  return AXIS_Y + (m[1] === '-' ? -1 : 1) * parseInt(m[2], 10);
}

function parseShift(transform: string): number {
  const m = transform.match(/-50%\s*\+?\s*(-?\d+)px/);
  return m ? parseInt(m[1], 10) : 0;
}

function labelWidth(label: string): number {
  return Math.min(label.length * 5.6 + 6, W);
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

function readBoxes(container: HTMLElement): { dots: { title: string; box: Box; z: number }[]; labels: { text: string; box: Box; z: number }[] } {
  const dots = [...container.querySelectorAll('button[title]')].map((el) => {
    const h = el as HTMLElement;
    const cx = parsePct(h.style.left) * W;
    const top = parseTop(h.style.top);
    return {
      title: h.getAttribute('title') || '',
      box: { left: cx - DOT / 2, right: cx + DOT / 2, top, bottom: top + DOT },
      z: h.style.zIndex ? parseInt(h.style.zIndex, 10) : 0,
    };
  });
  // Shown labels are spans with the label text and an inline left.
  const labels = [...container.querySelectorAll('span')].filter((el) => {
    const h = el as HTMLElement;
    return h.style.left !== '' && h.textContent !== null && h.textContent.length > 0;
  }).map((el) => {
    const h = el as HTMLElement;
    const text = h.textContent || '';
    const w = labelWidth(text);
    const centerX = parsePct(h.style.left) * W + parseShift(h.style.transform);
    const above = h.style.top === '50%';
    return {
      text,
      box: {
        left: centerX - w / 2,
        right: centerX + w / 2,
        top: above ? AXIS_Y - LABEL_H : AXIS_Y + 12,
        bottom: above ? AXIS_Y : AXIS_Y + 12 + LABEL_H,
      },
      z: h.style.zIndex ? parseInt(h.style.zIndex, 10) : 0,
    };
  });
  return { dots, labels };
}

describe('FIX-inheritance-009 residual — staggered dot covered by a shown label', () => {
  it('no dot sits under a shown label in paint order — the twice-restored dot is clickable', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    const { dots, labels } = readBoxes(container);
    expect(dots).toHaveLength(8);
    expect(labels).toHaveLength(4);
    for (const dot of dots) {
      for (const label of labels) {
        if (overlaps(dot.box, label.box)) {
          // A dot overlapped by a label is clickable live only when
          // it paints above the label.
          expect(dot.z).toBeGreaterThan(label.z);
        }
      }
    }
    // The live failing dot, named: twice-restored, 12/5 12:34:05 PM.
    const twice = dots.find((d) => d.title === TWICE)!;
    const heir = labels.find((l) => l.text === 'Heir slot for tz1026211222hv — revoked')!;
    expect(overlaps(twice.box, heir.box)).toBe(true);
    expect(twice.z).toBeGreaterThan(heir.z);
  });

  it('every shown label keeps its centre clickable — the cure does not let dots swallow labels', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    const { dots, labels } = readBoxes(container);
    for (const label of labels) {
      const cx = (label.box.left + label.box.right) / 2;
      const cy = (label.box.top + label.box.bottom) / 2;
      for (const dot of dots) {
        const inside = cx > dot.box.left && cx < dot.box.right && cy > dot.box.top && cy < dot.box.bottom;
        expect(inside).toBe(false);
      }
    }
  });

  it('no two dot boxes overlap — the stagger still separates colliding dots', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    const { dots } = readBoxes(container);
    for (let i = 0; i < dots.length; i++) {
      for (let j = i + 1; j < dots.length; j++) {
        expect(overlaps(dots[i].box, dots[j].box)).toBe(false);
      }
    }
  });

  it('clicking the twice-restored dot selects the twice-restored event', () => {
    const { container } = render(<TimelineView events={EVENTS} height={120} />);
    const dot = container.querySelector(`button[title="${TWICE}"]`);
    fireEvent.click(dot!);
    const detail = container.querySelector('p');
    expect(detail?.textContent).toContain(TWICE);
    expect(detail?.textContent).toContain('12/5/2026');
  });
});
