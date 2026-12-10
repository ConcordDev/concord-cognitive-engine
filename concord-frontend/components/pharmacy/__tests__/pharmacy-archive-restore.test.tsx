/**
 * FIX-pharmacy-002 — archived medications stay findable and restorable.
 *
 * Governing verdict: Review 3 FAILING, dossier 6445 (Dec 6, live 95687a6b):
 * archiving asks for confirmation, but after reload the archived probe is not
 * findable in an archived view/filter or through search, and no
 * un-archive/restore path exists. The server already supports the cure
 * (med-list takes includeArchived; med-archive takes unarchive true), so the
 * cure is a frontend mount in RxMedicationsPanel only.
 *
 * The lensRun mock mirrors the server: med-list returns archived medications
 * ONLY when includeArchived is true, and med-archive flips the archived flag
 * (unarchive true restores). A cure that never passes includeArchived, or
 * that has no Archived section / Restore control, fails these pins.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent, waitFor, screen, within } from '@testing-library/react';
import React from 'react';

type MockMed = {
  id: string; name: string; strength: string | null; form: string;
  quantity: number; refillsRemaining: number; archived: boolean;
};

let mockMeds: MockMed[] = [];

const lensRunMock = vi.fn(async (domain: string, action: string, input: Record<string, unknown> = {}) => {
  if (domain !== 'pharmacy') return { data: { ok: true, result: {} } };
  if (action === 'med-list') {
    const list = input.includeArchived === true ? mockMeds : mockMeds.filter((m) => !m.archived);
    return { data: { ok: true, result: { medications: list.map((m) => ({ ...m, hasSchedule: false })), count: list.length } } };
  }
  if (action === 'med-archive') {
    const med = mockMeds.find((m) => m.id === input.id);
    if (!med) return { data: { ok: false, error: 'medication not found' } };
    med.archived = input.unarchive !== true;
    return { data: { ok: true, result: { medication: { ...med } } } };
  }
  if (action === 'today-doses') return { data: { ok: true, result: { doses: [] } } };
  if (action === 'adherence-report') return { data: { ok: true, result: { overall: null, perMed: [] } } };
  return { data: { ok: true, result: {} } };
});

vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn(() => Promise.resolve({ data: null })) },
  lensRun: (...args: unknown[]) => lensRunMock(...(args as [string, string, Record<string, unknown>])),
  isForbidden: () => false,
}));
vi.mock('@/components/ui', () => ({ ErrorState: () => null }));
vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const make = (name: string) => {
    const Icon = React.forwardRef<SVGSVGElement, Record<string, unknown>>((props, ref) =>
      React.createElement('span', { 'data-testid': `icon-${name}`, ref, ...props }));
    Icon.displayName = name;
    return Icon;
  };
  return new Proxy(actual, {
    get: (target, prop: string) => (prop in target ? make(prop) : (target as Record<string, unknown>)[prop]),
  });
});

import { RxMedicationsPanel } from '@/components/pharmacy/RxMedicationsPanel';

const activeMed = (id: string, name: string): MockMed => ({
  id, name, strength: '10mg', form: 'tablet', quantity: 30, refillsRemaining: 2, archived: false,
});
const archivedMed = (id: string, name: string): MockMed => ({ ...activeMed(id, name), archived: true });

beforeEach(() => {
  lensRunMock.mockClear();
  mockMeds = [];
});

describe('FIX-pharmacy-002 — archived medications findable and restorable', () => {
  it('ARCHIVED SECTION (002): an archived medication appears in an Archived section, not the active list, and med-list is called with includeArchived', async () => {
    mockMeds = [activeMed('m1', 'Amoxicillin'), archivedMed('m2', 'Lisinopril')];
    render(<RxMedicationsPanel onChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Amoxicillin')).toBeInTheDocument());
    expect(lensRunMock).toHaveBeenCalledWith('pharmacy', 'med-list', { includeArchived: true });
    const archived = screen.getByTestId('rx-archived');
    expect(within(archived).getByText('Lisinopril')).toBeInTheDocument();
    // Lisinopril appears exactly once — in Archived, not in the active list.
    expect(screen.getAllByText('Lisinopril')).toHaveLength(1);
  });

  it('RESTORE (002): restoring an archived medication calls med-archive with unarchive true and returns it to the active list', async () => {
    mockMeds = [activeMed('m1', 'Amoxicillin'), archivedMed('m2', 'Lisinopril')];
    render(<RxMedicationsPanel onChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('rx-archived')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Restore Lisinopril/i }));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('pharmacy', 'med-archive', { id: 'm2', unarchive: true }));
    await waitFor(() => expect(screen.queryByTestId('rx-archived')).not.toBeInTheDocument());
    expect(screen.getByText('Lisinopril')).toBeInTheDocument();
    expect(screen.getAllByText('Lisinopril')).toHaveLength(1);
  });

  it('SEARCH COVERS ARCHIVED (002): a query matching only the archived medication finds it in the Archived section', async () => {
    mockMeds = [
      activeMed('m1', 'Amoxicillin'), activeMed('m3', 'Metformin'), activeMed('m4', 'Atorvastatin'),
      archivedMed('m2', 'Lisinopril'),
    ];
    render(<RxMedicationsPanel onChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Amoxicillin')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText(/Filter medications/i), { target: { value: 'lisinopril' } });
    await waitFor(() => expect(screen.getByTestId('rx-archived')).toBeInTheDocument());
    expect(within(screen.getByTestId('rx-archived')).getByText('Lisinopril')).toBeInTheDocument();
    expect(screen.getByText(/No medications match "lisinopril"/i)).toBeInTheDocument();
  });

  it('ARCHIVE MOVES TO ARCHIVED (002): confirming archive moves the medication out of the active list into Archived', async () => {
    mockMeds = [activeMed('m1', 'Amoxicillin'), activeMed('m3', 'Metformin')];
    render(<RxMedicationsPanel onChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Amoxicillin')).toBeInTheDocument());
    expect(screen.queryByTestId('rx-archived')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Archive Amoxicillin/i }));
    fireEvent.click(screen.getByText('Archive?'));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('pharmacy', 'med-archive', { id: 'm1' }));
    await waitFor(() => expect(screen.getByTestId('rx-archived')).toBeInTheDocument());
    expect(within(screen.getByTestId('rx-archived')).getByText('Amoxicillin')).toBeInTheDocument();
    expect(screen.getAllByText('Amoxicillin')).toHaveLength(1);
  });
});
