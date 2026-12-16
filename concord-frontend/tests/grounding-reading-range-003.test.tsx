/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-grounding-003 — the failing legs from B6's live walk (2026-11-29,
 * builder06): the Reality Anchor reading-value field had NO min, max or
 * step (999999999 accepted whole, unconstrained) and the calendar
 * datetime-local field had NO range. (The ticket's other legs held at
 * the walk: workbench actions disable on empty, and the sensor name is
 * capped at maxLength 100.) The server's record_reading macro checks
 * presence and ownership only, so the constraint belongs to the form:
 * the value field now carries min −1,000,000 / max 1,000,000 / step any,
 * an out-of-range value raises a visible message naming the range and
 * blocks the submit, and the datetime field carries a real range
 * (a year back, five years ahead).
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SensorGroundingPanel } from '@/components/grounding/SensorGroundingPanel';

vi.mock('@/lib/api/client', () => ({
  apiHelpers: {
    grounding: {
      status: vi.fn(async () => ({ data: {} })),
      sensors: vi.fn(async () => ({ data: { sensors: [] } })),
      readings: vi.fn(async () => ({ data: { readings: [] } })),
      addReading: vi.fn(async () => ({ data: { ok: true } })),
    },
  },
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: () => {} }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useQuery: (opts: { queryKey: string[] }) => {
    if (opts.queryKey[0] === 'grounding-sensors') {
      return { data: [{ id: 's1', name: 'Probe sensor', type: 'temperature', unit: '°C' }] };
    }
    if (opts.queryKey[0] === 'grounding-readings') return { data: [] };
    return { data: undefined };
  },
}));

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  motion: { div: ({ children }: { children: React.ReactNode }) => <div>{children}</div> },
}));

describe('FIX-grounding-003 — Reality Anchor field ranges', () => {
  it('the reading value field states its range', () => {
    render(<SensorGroundingPanel />);
    const input = screen.getByLabelText('Reading value') as HTMLInputElement;
    expect(input.min).toBe('-1000000');
    expect(input.max).toBe('1000000');
    expect(input.step).toBe('any');
  });

  it('999999999 is refused with the range named, and the submit blocked', () => {
    render(<SensorGroundingPanel />);
    fireEvent.change(screen.getByLabelText('Sensor'), { target: { value: 's1' } });
    const input = screen.getByLabelText('Reading value') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '999999999' } });
    expect(screen.getByRole('alert').textContent).toContain('between −1,000,000 and 1,000,000');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect((screen.getByRole('button', { name: /Add reading/ }) as HTMLButtonElement).disabled).toBe(true);
    // A physical value clears the message and unblocks the submit.
    fireEvent.change(input, { target: { value: '21.5' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect((screen.getByRole('button', { name: /Add reading/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('the calendar datetime field carries a range', () => {
    render(<SensorGroundingPanel />);
    const input = screen.getByLabelText('Calendar event start time') as HTMLInputElement;
    const shape = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
    expect(input.min).toMatch(shape);
    expect(input.max).toMatch(shape);
    expect(input.min < input.max).toBe(true);
  });
});
