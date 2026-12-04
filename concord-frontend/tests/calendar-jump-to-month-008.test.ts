/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit). Source-pin form follows this
 * component's own header-wrap test precedent.
 *
 * FIX-calendar-008 (jump leg) — the calendar's only month navigation
 * was the chevron pair, one month per click: a far month sat ~192
 * clicks away, and no jump-to-date existed anywhere in the lens (the
 * ticket's reset leg — the Today button — was already cured). The
 * cure adds a month input in the header beside Today: choosing a
 * month lands the grid (currentDate) and the selection
 * (selectedDate) on the first of that month in one action. On the
 * pristine component none of this wiring exists and the gate fails.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SRC = readFileSync(join(__dirname, '../components/calendar/CalendarGridWorkbench.tsx'), 'utf8');

describe('FIX-calendar-008 — a jump-to-month control exists beside the chevrons', () => {
  it('the header carries a labelled month input', () => {
    expect(SRC).toContain('type="month"');
    expect(SRC).toContain('aria-label="Jump to month"');
  });

  it('the input is bound to the displayed month and routes changes to the jump handler', () => {
    expect(SRC).toContain('onChange={(e) => jumpToMonth(e.target.value)}');
    expect(SRC).toContain('currentDate.getFullYear()');
  });

  it('the jump handler parses yyyy-mm and lands grid + selection on the first of the month', () => {
    const fn = SRC.match(/const jumpToMonth = \(value: string\) => \{[\s\S]{0,420}/)?.[0] ?? '';
    expect(fn).toContain('setCurrentDate(target)');
    expect(fn).toContain('setSelectedDate(target)');
    expect(fn).toContain('Number(m[2]) - 1');
  });

  it('the chevrons and the Today reset remain (the jump is an addition, not a replacement)', () => {
    expect(SRC).toContain('navigateMonth(-1)');
    expect(SRC).toContain('navigateMonth(1)');
    expect(SRC).toContain('onClick={goToToday}');
  });
});
